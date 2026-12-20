import { signOutTerminal } from "@/lib/firebase/auth";
import {
  fetchCompanyProfile,
  fetchStaffRoster,
  fetchUserProfile,
} from "@/lib/firebase/profile";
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

export class NoCompanyError extends Error {
  constructor() {
    super("Account has no companyId — POS requires a company-scoped account");
    this.name = "NoCompanyError";
  }
}

/** v1: one terminal per location. Ids are generated once and reused forever
 * so every record carries a stable terminalId/locationId (integration doc §3). */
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
  await pos.kvSet(KV.devMode, session.devMode ? "1" : "0");
  await pos.kvSet(KV.taxes, JSON.stringify(session.taxes));
  await pos.kvSet(KV.tableCount, String(session.tableCount));
  if (session.companyName) await pos.kvSet(KV.companyName, session.companyName);
}

/** Online path: Firebase user → users/{uid}.companyId → company taxes → roster. */
export async function startTerminalSession(uid: string): Promise<Session> {
  const profile = await fetchUserProfile(uid);
  if (!profile?.companyId) throw new NoCompanyError();
  const { terminalId, locationId } = await ensureTerminalIds();
  const company = await fetchCompanyProfile(profile.companyId);
  const session: Session = {
    companyId: profile.companyId,
    userId: uid,
    terminalId,
    locationId,
    staffId: null,
    staffName: null,
    staffRole: null,
    devMode: false,
    companyName: company?.name ?? null,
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
  return session;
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
  const [companyId, userId, terminalId, locationId, devMode, companyName, taxesJson, tableCountValue] =
    await Promise.all([
      pos.kvGet(KV.companyId),
      pos.kvGet(KV.userId),
      pos.kvGet(KV.terminalId),
      pos.kvGet(KV.locationId),
      pos.kvGet(KV.devMode),
      pos.kvGet(KV.companyName),
      pos.kvGet(KV.taxes),
      pos.kvGet(TABLE_COUNT_KEY),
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
      taxes,
      tableCount: parseTableCount(tableCountValue),
    };
  useSession.getState().setSession(session);
  await loadSettings();
  return session;
}

export async function endTerminalSession(): Promise<void> {
  stopSyncWorker();
  try {
    await signOutTerminal();
  } catch {
    /* firebase not configured or already signed out */
  }
  await Promise.all([
    pos.kvDelete(KV.companyId),
    pos.kvDelete(KV.userId),
    pos.kvDelete(KV.devMode),
    pos.kvDelete(KV.companyName),
    pos.kvDelete(KV.taxes),
    pos.kvDelete(KV.tableCount),
  ]);
  useSession.getState().clearSession();
}
