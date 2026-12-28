import { deleteDoc, doc, setDoc } from "firebase/firestore";
import { getDb } from "@/lib/firebase/profile";
import { COMPANIES_COLLECTION, companyCollection, locationCollection, POS_COLLECTIONS } from "@/lib/firebase/paths";
import { pos } from "@/lib/tauri";
import { useSync } from "@/store/sync";

const POLL_INTERVAL_MS = 5_000;
const BATCH_SIZE = 25;

type OutboxRoute =
  /** companies/{companyId}/locations/{locationId}/{entityType} (operational) */
  | { kind: "location" }
  /** companies/{companyId}/{entityType} (staff roster, invoices, expenses) */
  | { kind: "company" }
  | { kind: "companyMerge" };

/** Operational collections posted under the location path (spec §3.1). */
const LOCATION_COLLECTIONS = new Set<string>([
  POS_COLLECTIONS.sales,
  POS_COLLECTIONS.reversals,
  POS_COLLECTIONS.tabs,
  POS_COLLECTIONS.closeouts,
  POS_COLLECTIONS.catalog,
  POS_COLLECTIONS.catalogLinks,
  POS_COLLECTIONS.recipes,
  POS_COLLECTIONS.invoiceLinks,
  POS_COLLECTIONS.settings,
  POS_COLLECTIONS.categories,
  POS_COLLECTIONS.inventory,
  POS_COLLECTIONS.stockMovements,
  POS_COLLECTIONS.reservations,
]);

/** Company-level collections: roster + financial postings (tagged locationId). */
const COMPANY_COLLECTIONS = new Set<string>([
  POS_COLLECTIONS.staff,
  POS_COLLECTIONS.invoices,
  POS_COLLECTIONS.expenses,
]);

/** Single-source entity routing derived from POS_COLLECTIONS: every known
 * collection gets a route; expenses post company-level tagged locationId. */
const OUTBOX_ROUTES: Record<string, OutboxRoute> = {
  ...Object.fromEntries(
    Object.values(POS_COLLECTIONS).map((name): [string, OutboxRoute] => [
      name,
      COMPANY_COLLECTIONS.has(name)
        ? { kind: "company" }
        : LOCATION_COLLECTIONS.has(name)
          ? { kind: "location" }
          : { kind: "company" },
    ]),
  ),
  companyProfile: { kind: "companyMerge" },
};

let timer: ReturnType<typeof setInterval> | null = null;
let draining = false;
let activeCompanyId: string | null = null;
let activeLocationId: string | null = null;

function errorMessage(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const e = err as { code?: unknown; message?: unknown };
    if (typeof e.code === "string") return e.code;
    if (typeof e.message === "string") return e.message;
  }
  return String(err);
}

export interface DrainResult {
  synced: number;
  failed: number;
  remaining: number;
}

/**
 * One outbox pass. Location-routed entities write to
 * companies/{companyId}/locations/{locationId}/{entityType}/{entityId} — the
 * payload's stamped locationId wins over the session location (queued work
 * lands where it originated). Company-routed entities (roster, invoices,
 * expenses) write under companies/{companyId}/{entityType}; companyProfile
 * targets the root company doc with merge semantics. A payload carrying
 * __delete is removed from the cloud instead.
 */
export async function drainOutbox(
  companyId: string,
  locationId?: string | null,
): Promise<DrainResult> {
  const db = getDb();
  if (!db) return { synced: 0, failed: 0, remaining: -1 };

  const entries = await pos.outboxPending(BATCH_SIZE);
  if (entries.length > 0) useSync.getState().setStatus("syncing");

  let synced = 0;
  let failed = 0;
  for (const entry of entries) {
    const route = OUTBOX_ROUTES[entry.entityType];
    if (!route) {
      await pos.outboxMarkFailed(
        entry.id,
        `Unknown outbox entity type: ${entry.entityType}`,
      );
      failed++;
      continue;
    }
    try {
      const payload = JSON.parse(entry.payload) as Record<string, unknown>;
      let target;
      if (route.kind === "location") {
        const payloadLocation =
          typeof payload.locationId === "string" && payload.locationId ? payload.locationId : null;
        const effectiveLocation = payloadLocation ?? locationId ?? activeLocationId;
        if (!effectiveLocation) {
          await pos.outboxMarkFailed(entry.id, "No locationId available to route outbox entry");
          failed++;
          continue;
        }
        target = doc(
          db,
          locationCollection(companyId, effectiveLocation, entry.entityType),
          entry.entityId,
        );
      } else {
        target = doc(db, companyCollection(companyId, entry.entityType), entry.entityId);
      }
      if (route.kind === "companyMerge") {
        target = doc(db, COMPANIES_COLLECTION, companyId);
      }

      if (payload.__delete === true) {
        await deleteDoc(target);
      } else if (route.kind === "companyMerge") {
        await setDoc(target, payload, { merge: true });
      } else {
        await setDoc(target, payload);
      }
      await pos.outboxMarkSynced([entry.id]);
      synced++;
    } catch (err) {
      await pos.outboxMarkFailed(entry.id, errorMessage(err));
      failed++;
    }
  }

  const summary = await pos.outboxSummary();
  const pendingTotal = summary.pending + summary.failed;
  const sync = useSync.getState();
  if (synced > 0) sync.markSynced(pendingTotal);
  else sync.setPendingCount(pendingTotal);
  sync.setStatus(
    synced === 0 && failed > 0
      ? "offline"
      : summary.pending > 0
        ? "syncing"
        : "idle",
  );
  return { synced, failed, remaining: summary.pending };
}

async function runPass(): Promise<void> {
  if (draining || !activeCompanyId) return;
  draining = true;
  try {
    await drainOutbox(activeCompanyId, activeLocationId);
  } catch {
    useSync.getState().setStatus("offline");
  } finally {
    draining = false;
  }
}

export function startSyncWorker(companyId: string, locationId?: string | null): void {
  activeCompanyId = companyId;
  activeLocationId = locationId ?? null;
  if (timer !== null) return;
  void runPass();
  timer = setInterval(() => void runPass(), POLL_INTERVAL_MS);
}

export function stopSyncWorker(): void {
  if (timer !== null) clearInterval(timer);
  timer = null;
  activeCompanyId = null;
  activeLocationId = null;
}

/** Trigger an immediate pass (e.g. right after a sale commits). */
export function nudgeSync(): void {
  if (timer !== null) void runPass();
}

export function isSyncWorkerRunning(): boolean {
  return timer !== null;
}
