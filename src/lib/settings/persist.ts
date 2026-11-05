import { pos } from "@/lib/tauri";
import { useSession } from "@/store/session";
import { useSettings } from "@/store/settings";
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

/** Load cached settings/profile, falling back to the live session for legacy
 * installs that only persisted the table count and taxes. */
export async function loadSettings(): Promise<void> {
  const [rawSettings, rawProfile] = await Promise.all([
    pos.kvGet(SETTINGS_KEY),
    pos.kvGet(COMPANY_PROFILE_KEY),
  ]);

  const settings = parseOperationalSettings(rawSettings);
  const profile = parseCompanyProfile(rawProfile);
  const session = useSession.getState().session;

  if (!rawSettings && session) {
    settings.tableCount = session.tableCount;
    settings.paymentMethods = { ...settings.paymentMethods };
  }
  if (!rawProfile && session) {
    profile.name = profile.name || session.companyName || "";
    profile.taxes = profile.taxes.length > 0 ? profile.taxes : session.taxes;
  }

  useSettings.getState().hydrate(settings, profile);
  const sessionState = useSession.getState();
  if (sessionState.session) {
    sessionState.setTableCount(settings.tableCount);
    if (rawProfile) {
      // The cached profile (possible pending local edits) wins at startup.
      sessionState.setSession({
        ...sessionState.session,
        companyName: profile.name || sessionState.session.companyName,
        taxes: profile.taxes,
      });
    }
  }
}

export async function hasPendingCompanyProfile(): Promise<boolean> {
  const entries = await pos.outboxPending(500);
  return entries.some((entry) => entry.entityType === "companyProfile");
}

/** Save operational settings locally and enqueue `posSettings/settings`. */
export async function saveOperationalSettings(
  settings: OperationalSettings,
  updatedBy?: string | null,
): Promise<OperationalSettings> {
  const updatedAt = Date.now();
  const payload = { ...settings, updatedAt, updatedBy: updatedBy ?? null };
  await pos.saveSettings(asRecord(payload));
  useSettings.getState().setSettings(settings);
  useSettings.getState().markSaved(updatedAt);
  useSession.getState().setTableCount(settings.tableCount);
  return settings;
}

/** Save the POS-owned business profile and enqueue a merge into the company doc. */
export async function saveCompanyProfile(
  profile: CompanyProfileCache,
  updatedBy?: string | null,
): Promise<CompanyProfileCache> {
  const updatedAt = Date.now();
  const next: CompanyProfileCache = {
    ...profile,
    updatedAt,
    updatedBy: updatedBy ?? null,
  };
  await pos.saveCompanyProfile(asRecord(next));
  useSettings.getState().setProfile(next);
  useSettings.getState().markSaved(updatedAt);
  const sessionState = useSession.getState();
  if (sessionState.session) {
    sessionState.setSession({
      ...sessionState.session,
      companyName: next.name,
      taxes: next.taxes,
    });
  }
  return next;
}

/** Cache the cloud company profile on startup unless a local edit is pending.
 * Bootstrap must not echo cloud data back into the outbox. */
export async function cacheCloudCompanyProfile(
  name: string,
  taxes: CompanyProfileCache["taxes"],
): Promise<void> {
  if (await hasPendingCompanyProfile()) return;
  const current = useSettings.getState().profile;
  const next: CompanyProfileCache = {
    ...current,
    name: name || current.name,
    taxes: taxes.length > 0 ? taxes : current.taxes,
  };
  await pos.cacheCompanyProfile(asRecord(next));
  useSettings.getState().setProfile(next);
  const sessionState = useSession.getState();
  if (sessionState.session) {
    sessionState.setSession({
      ...sessionState.session,
      companyName: next.name || sessionState.session.companyName,
      taxes: next.taxes,
    });
  }
}
