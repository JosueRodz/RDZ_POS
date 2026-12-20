import { pos } from "@/lib/tauri";
import { TABLE_COUNT_KEY, useSession } from "@/store/session";
import { useSettings } from "@/store/settings";
import type { CompanyProfile } from "@/lib/firebase/profile";
import {
  COMPANY_PROFILE_KEY,
  SETTINGS_KEY,
  parseCompanyProfile,
  parseOperationalSettings,
  type CompanyProfileCache,
  type OperationalSettings,
} from "./model";

function asRecord(value: unknown): Record<string, unknown> {
  return value as unknown as Record<string, unknown>;
}

/**
 * Load operational settings (POS-owned) + the read-only business-identity
 * mirror of the Easy2Bill company record. When no settings are saved yet, the
 * live session (company taxes / table count) seeds the defaults.
 */
export async function loadSettings(): Promise<void> {
  const [rawSettings, rawProfile] = await Promise.all([
    pos.kvGet(SETTINGS_KEY),
    pos.kvGet(COMPANY_PROFILE_KEY),
  ]);

  const settings = parseOperationalSettings(rawSettings);
  const profile = parseCompanyProfile(rawProfile);
  const sessionState = useSession.getState();
  const session = sessionState.session;

  if (!rawSettings && session) {
    settings.tableCount = session.tableCount;
    if (session.taxes?.length) settings.taxes = session.taxes.map((t) => ({ ...t }));
  }
  if (!rawProfile && session && !profile.name) {
    profile.name = session.companyName || "";
  }

  useSettings.getState().hydrate(settings, profile);
  // Restore last-saved time from the persisted payload so the header never
  // regresses to "never" after a reload.
  if (rawSettings) {
    try {
      const parsed = JSON.parse(rawSettings) as { updatedAt?: unknown };
      if (typeof parsed.updatedAt === "number" && parsed.updatedAt > 0) {
        useSettings.getState().markSaved(parsed.updatedAt);
      }
    } catch {
      /* ignore malformed stored settings */
    }
  }
  if (session) {
    // Settings are the source of truth for tableCount. Spread the saved value
    // into the session object itself — a separate setTableCount() call followed
    // by setSession({...staleSession}) used to clobber it back to the old count.
    sessionState.setSession({
      ...session,
      companyName: profile.name || session.companyName,
      taxes: settings.taxes,
      tableCount: settings.tableCount,
    });
    // Reconcile the kv mirror so restoreSession reads the same value.
    await pos.kvSet(TABLE_COUNT_KEY, String(settings.tableCount)).catch(() => undefined);
  }
}

/** Save POS operational settings locally and enqueue `posSettings/settings`.
 * Also mirrors the (POS-owned) taxes into the live session immediately. */
export async function saveOperationalSettings(
  settings: OperationalSettings,
  updatedBy?: string | null,
): Promise<OperationalSettings> {
  const updatedAt = Date.now();
  const payload = { ...settings, updatedAt, updatedBy: updatedBy ?? null };
  await pos.saveSettings(asRecord(payload));
  useSettings.getState().setSettings(settings);
  useSettings.getState().markSaved(updatedAt);
  const sessionState = useSession.getState();
  if (sessionState.session) {
    sessionState.setSession({
      ...sessionState.session,
      taxes: settings.taxes,
      tableCount: settings.tableCount,
    });
  }
  await pos.kvSet(TABLE_COUNT_KEY, String(settings.tableCount));
  return settings;
}

/**
 * Cache the read-only business identity from the Easy2Bill company doc. This is
 * a local mirror only (kv), never an outbox write — the POS no longer owns or
 * writes company identity fields.
 */
export async function cacheCloudCompanyProfile(company: CompanyProfile): Promise<void> {
  const current = useSettings.getState().profile;
  const next: CompanyProfileCache = {
    name: company.name || current.name,
    email: company.email || current.email,
    phone: company.phone || current.phone,
    address: company.address || current.address,
    city: company.city || current.city,
    state: company.state || current.state,
    zipcode: company.zipcode || current.zipcode,
    website: company.website || current.website,
    updatedAt: Date.now(),
  };
  await pos.kvSet(COMPANY_PROFILE_KEY, JSON.stringify(next));
  useSettings.getState().setProfile(next);
  const sessionState = useSession.getState();
  if (sessionState.session && next.name) {
    sessionState.setSession({ ...sessionState.session, companyName: next.name });
  }
}
