import { signInWithTerminalCustomToken, signOutTerminal } from "@/lib/firebase/auth";
import { fetchCompanyProfile, fetchLocationRegistry, fetchStaffRoster } from "@/lib/firebase/profile";
import {
  clearStoredPairing,
  exchangePairingCode,
  exchangeTerminalToken,
  loadStoredPairing,
  saveStoredPairing,
  PairingError,
  type ExchangedTerminal,
} from "@/lib/pos/pairing";
import { DEFAULT_IVU_RATES, type TaxRate } from "@/lib/money";
import { cacheCloudCompanyProfile, loadSettings } from "@/lib/settings/persist";
import { stopSyncWorker } from "@/lib/sync/worker";
import { pos } from "@/lib/tauri";
import type { StaffRole } from "@/lib/types";
import { useSession, type Session, clampTableCount, TABLE_COUNT_KEY } from "@/store/session";

const KV = {
  companyId: "companyId",
  userId: "userId",
  terminalId: "terminalId",
  locationId: "locationId",
  devMode: "devMode",
  companyName: "companyName",
  locationName: "locationName",
  locationTimezone: "locationTimezone",
  taxes: "taxes",
  tableCount: "tableCount",
} as const;

function parseTableCount(value: string | null): number {
  return clampTableCount(Number(value));
}

export const DELETED_STAFF_KEY = "deletedStaffIds:v1";

/** Local-only staff deletions: ids suppressed so the next roster sync does not
 * resurrect them (deletion itself is local by design). */
export async function rememberDeletedStaffId(id: string): Promise<void> {
  const raw = await pos.kvGet(DELETED_STAFF_KEY).catch(() => null);
  let ids: string[] = [];
  try {
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    ids = [];
  }
  if (!ids.includes(id)) {
    await pos.kvSet(DELETED_STAFF_KEY, JSON.stringify([...ids, id]));
  }
}

async function loadDeletedStaffIds(): Promise<Set<string>> {
  const raw = await pos.kvGet(DELETED_STAFF_KEY).catch(() => null);
  try {
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export async function persistTableCount(value: unknown): Promise<void> {
  const tableCount = clampTableCount(value);
  await pos.kvSet(TABLE_COUNT_KEY, String(tableCount));
  useSession.getState().setTableCount(tableCount);
}

/** Online pair path: stored terminal token -> custom token -> paired session. */
export async function startPairedSession(): Promise<Session> {
  const stored = await loadStoredPairing();
  if (!stored?.token) throw new PairingError("not_paired", "This terminal is not paired.");
  const minted = await exchangeTerminalToken(stored.token);
  await signInWithTerminalCustomToken(minted.customToken);
  await saveStoredPairing({
    ...stored,
    companyId: minted.companyId,
    locationId: minted.locationId,
    terminalId: minted.terminalId,
    lease: minted.lease,
  });
  const company = await fetchCompanyProfile(minted.companyId).catch(() => null);
  const registry = await fetchLocationRegistry(minted.companyId, minted.locationId).catch(() => ({
    name: null,
    timezone: null,
  }));
  const session: Session = {
    companyId: minted.companyId,
    userId: minted.terminalId,
    terminalId: minted.terminalId,
    locationId: minted.locationId,
    staffId: null,
    staffName: null,
    staffRole: null,
    devMode: false,
    companyName: company?.name ?? null,
    locationName: registry.name ?? company?.name ?? minted.locationId,
    locationTimezone: registry.timezone ?? "America/Puerto_Rico",
    taxes: company?.taxes?.length ? company.taxes : DEFAULT_IVU_RATES,
    tableCount: parseTableCount(await pos.kvGet(TABLE_COUNT_KEY)),
  };
  await persistSession(session);
  await syncRoster(session.companyId);
  // Real sign-in supersedes any legacy seeded demo staff on this terminal.
  await pos.purgeDevStaff().catch(() => 0);
  useSession.getState().setSession(session);
  await loadSettings();
  if (company) await cacheCloudCompanyProfile(company);
  scheduleTokenRefresh(minted.expiresInSeconds);
  return session;
}

/** Exchange a pairing code and persist the token (session starts in completePairing). */
export async function exchangePairingCodeOnly(
  companyId: string,
  code: string,
): Promise<ExchangedTerminal> {
  const exchanged = await exchangePairingCode(companyId, code);
  await saveStoredPairing({
    token: exchanged.terminalToken,
    companyId: exchanged.companyId,
    locationId: exchanged.locationId,
    terminalId: exchanged.terminalId,
    lease: null,
  });
  await pos.kvSet(KV.terminalId, exchanged.terminalId);
  await pos.kvSet(KV.locationId, exchanged.locationId);
  return exchanged;
}

/** Finish pairing after exchange; optionally wipe prior-location business data first. */
export async function completePairing(wipe: boolean): Promise<Session> {
  if (wipe) await pos.wipeBusinessData();
  return startPairedSession();
}

/** Pair with a fresh 6-digit code in one step (no wipe prompt). */
export async function pairWithCode(
  companyId: string,
  code: string,
  opts?: { wipe?: boolean },
): Promise<Session> {
  await exchangePairingCodeOnly(companyId, code);
  return completePairing(opts?.wipe ?? false);
}

/**
 * Exchange-only first step for UI flows that must prompt before completing:
 * captures the previously bound location BEFORE the exchange overwrites it,
 * then reports whether the wipe prompt is needed. Finish with completePairing.
 */
export async function beginPairing(
  companyId: string,
  code: string,
): Promise<{ needsWipePrompt: boolean }> {
  const previousLocationId = await previousBoundLocationId();
  const exchanged = await exchangePairingCodeOnly(companyId, code);
  const needsWipePrompt =
    !!previousLocationId &&
    previousLocationId !== exchanged.locationId &&
    (await hasBusinessData());
  return { needsWipePrompt };
}

/** Location this terminal's local data currently belongs to (paired or legacy-minted). */
export async function previousBoundLocationId(): Promise<string | null> {
  const stored = await loadStoredPairing();
  if (stored?.locationId) return stored.locationId;
  return pos.kvGet(KV.locationId).catch(() => null);
}

export async function hasBusinessData(): Promise<boolean> {
  try {
    const [sales, tabs, catalog, inventory] = await Promise.all([
      pos.listSales(1),
      pos.listTabs("open"),
      pos.listCatalog(false),
      pos.listInventory(false),
    ]);
    return sales.length + tabs.length + catalog.length + inventory.length > 0;
  } catch {
    return false;
  }
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null;

export function stopTokenRefresh(): void {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}

function scheduleTokenRefresh(expiresInSeconds: number): void {
  stopTokenRefresh();
  const delayMs = Math.max(30_000, (expiresInSeconds - 600) * 1000);
  refreshTimer = setTimeout(() => {
    void startPairedSession().catch(() => undefined);
  }, delayMs);
}
export async function ensureTerminalIds(): Promise<{
  terminalId: string;
  locationId: string;
}> {
  let terminalId = await pos.kvGet(KV.terminalId);
  if (!terminalId) {
    terminalId = `term-${crypto.randomUUID()}`;
    await pos.kvSet(KV.terminalId, terminalId);
  }
  let locationId = await pos.kvGet(KV.locationId);
  if (!locationId) {
    locationId = `loc-${crypto.randomUUID()}`;
    await pos.kvSet(KV.locationId, locationId);
  }
  return { terminalId, locationId };
}

async function persistSession(session: Session): Promise<void> {
  await pos.kvSet(KV.companyId, session.companyId);
  await pos.kvSet(KV.userId, session.userId);
  await pos.kvSet(KV.terminalId, session.terminalId);
  await pos.kvSet(KV.locationId, session.locationId);
  await pos.kvSet(KV.devMode, session.devMode ? "1" : "0");
  await pos.kvSet(KV.taxes, JSON.stringify(session.taxes));
  await pos.kvSet(KV.tableCount, String(session.tableCount));
  if (session.companyName) await pos.kvSet(KV.companyName, session.companyName);
  if (session.locationName) await pos.kvSet(KV.locationName, session.locationName);
  if (session.locationTimezone) await pos.kvSet(KV.locationTimezone, session.locationTimezone);
}

/** Offline/dev path: no Firebase config on this terminal. Seeds a demo roster
 * so the register flow is usable end-to-end without cloud. */
export async function startDevSession(): Promise<Session> {
  const { terminalId, locationId } = await ensureTerminalIds();
  const session: Session = {
    companyId: "dev-company",
    userId: "dev-user",
    terminalId,
    locationId,
    staffId: null,
    staffName: null,
    staffRole: null,
    devMode: true,
    companyName: "Dev Restaurant",
    taxes: DEFAULT_IVU_RATES,
    tableCount: parseTableCount(await pos.kvGet(TABLE_COUNT_KEY)),
  };
  await persistSession(session);
  await seedDevStaff();
  useSession.getState().setSession(session);
  await loadSettings();
  return session;
}

async function seedDevStaff(): Promise<void> {
  const existing = await pos.listStaff();
  if (existing.length > 0) return;
  await pos.applyStaffRoster([
    {
      id: "dev-manager",
      name: "Ana (Manager)",
      pin: "1234",
      role: "manager",
      active: true,
    },
    {
      id: "dev-cashier",
      name: "Beto",
      pin: "2345",
      role: "cashier",
      active: true,
    },
  ]);
}

/** Pull posStaff roster into SQLite. PINs are never synced — they are local
 * per terminal. Offline-safe: failures leave the local roster usable. */
export async function syncRoster(companyId: string): Promise<number> {
  try {
    const suppressed = await loadDeletedStaffIds();
    const roster = (await fetchStaffRoster(companyId)).filter((m) => !suppressed.has(m.id));
    await pos.applyStaffRoster(
      roster.map((member) => ({
        id: member.id,
        name: member.name,
        pin: null,
        role: (member.role === "manager" ? "manager" : "cashier") as StaffRole,
        active: member.active,
      })),
    );
    return roster.length;
  } catch {
    return 0;
  }
}

/** Rebuild the session from kv on app start. staffId is never persisted —
 * every launch requires a fresh PIN entry on the register. */
export async function restoreSession(): Promise<Session | null> {
  const [companyId, userId, terminalId, locationId, devMode, companyName, taxesJson, tableCountValue, locationNameValue, locationTimezoneValue] =
    await Promise.all([
      pos.kvGet(KV.companyId),
      pos.kvGet(KV.userId),
      pos.kvGet(KV.terminalId),
      pos.kvGet(KV.locationId),
      pos.kvGet(KV.devMode),
      pos.kvGet(KV.companyName),
      pos.kvGet(KV.taxes),
      pos.kvGet(TABLE_COUNT_KEY),
      pos.kvGet(KV.locationName),
      pos.kvGet(KV.locationTimezone),
    ]);
  if (!companyId || !userId || !terminalId || !locationId) return null;

  // Enforce real-account-only: stored dev sessions are invalidated on launch
  // (the app is unusable without an Easy2Bill sign-in). Terminal/location ids
  // and tableCount are kept; the wipe-or-keep prompt runs after real sign-in.
  if (devMode === "1") {
    await Promise.all([
      pos.kvDelete(KV.companyId),
      pos.kvDelete(KV.userId),
      pos.kvDelete(KV.devMode),
      pos.kvDelete(KV.companyName),
      pos.kvDelete(KV.taxes),
    ]);
    return null;
  }

  // Pairing is the only authentication: a stored session without a paired
  // terminal token is a legacy password session — invalidate it (force
  // re-pair at upgrade). Local data and terminal/location/tableCount survive.
  const storedPairing = await loadStoredPairing();
  if (!storedPairing?.token) {
    await Promise.all([
      pos.kvDelete(KV.companyId),
      pos.kvDelete(KV.userId),
      pos.kvDelete(KV.devMode),
      pos.kvDelete(KV.companyName),
      pos.kvDelete(KV.taxes),
    ]);
    return null;
  }

  let taxes: TaxRate[] = DEFAULT_IVU_RATES;
  if (taxesJson) {
    try {
      const parsed = JSON.parse(taxesJson) as TaxRate[];
      if (Array.isArray(parsed) && parsed.length > 0) taxes = parsed;
    } catch {
      /* keep defaults */
    }
  }

  const session: Session = {
    companyId,
    userId,
    terminalId,
    locationId,
    staffId: null,
    staffName: null,
    staffRole: null,
    devMode: devMode === "1",
      companyName,
      locationName: locationNameValue,
      locationTimezone: locationTimezoneValue,
      taxes,
      tableCount: parseTableCount(tableCountValue),
    };
  useSession.getState().setSession(session);
  await loadSettings();
  return session;
}

/** Unpair: drop the terminal token + bound session; local data is preserved
 * and the next launch lands on the pairing wizard. */
export async function clearPairedSession(): Promise<void> {
  stopTokenRefresh();
  stopSyncWorker();
  try {
    await signOutTerminal();
  } catch {
    /* firebase not configured or already signed out */
  }
  await clearStoredPairing();
  await Promise.all([
    pos.kvDelete(KV.companyId),
    pos.kvDelete(KV.userId),
    pos.kvDelete(KV.devMode),
    pos.kvDelete(KV.companyName),
    pos.kvDelete(KV.taxes),
  ]);
  useSession.getState().clearSession();
}
