import { deleteDoc, doc, setDoc } from "firebase/firestore";
import { getDb } from "@/lib/firebase/profile";
import { COMPANIES_COLLECTION, companyCollection } from "@/lib/firebase/paths";
import { pos } from "@/lib/tauri";
import { useSync } from "@/store/sync";

const POLL_INTERVAL_MS = 5_000;
const BATCH_SIZE = 25;

type OutboxRoute =
  | { kind: "subcollection" }
  | { kind: "company"; merge: true };

/** Explicit entity routing. Unknown types fail loudly instead of writing to an
 * unintended path. */
const OUTBOX_ROUTES: Record<string, OutboxRoute> = {
  posSales: { kind: "subcollection" },
  posReversals: { kind: "subcollection" },
  posTabs: { kind: "subcollection" },
  posCloseouts: { kind: "subcollection" },
  posCatalog: { kind: "subcollection" },
  posInvoiceLinks: { kind: "subcollection" },
  invoices: { kind: "subcollection" },
  expenses: { kind: "subcollection" },
  posStaff: { kind: "subcollection" },
  posSettings: { kind: "subcollection" },
  posCategories: { kind: "subcollection" },
  posInventory: { kind: "subcollection" },
  posStockMovements: { kind: "subcollection" },
  posReservations: { kind: "subcollection" },
  companyProfile: { kind: "company", merge: true },
};

let timer: ReturnType<typeof setInterval> | null = null;
let draining = false;
let activeCompanyId: string | null = null;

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
 * One outbox pass. Subcollection entities are written with setDoc to
 * companies/{companyId}/{entityType}/{entityId}; companyProfile targets the
 * root companies/{companyId} document with merge semantics. A payload carrying
 * __delete is removed from the cloud instead.
 */
export async function drainOutbox(companyId: string): Promise<DrainResult> {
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
      const target =
        route.kind === "company"
          ? doc(db, COMPANIES_COLLECTION, companyId)
          : doc(db, companyCollection(companyId, entry.entityType), entry.entityId);

      if (payload.__delete === true) {
        await deleteDoc(target);
      } else if (route.kind === "company") {
        await setDoc(target, payload, { merge: route.merge });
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
    await drainOutbox(activeCompanyId);
  } catch {
    useSync.getState().setStatus("offline");
  } finally {
    draining = false;
  }
}

export function startSyncWorker(companyId: string): void {
  activeCompanyId = companyId;
  if (timer !== null) return;
  void runPass();
  timer = setInterval(() => void runPass(), POLL_INTERVAL_MS);
}

export function stopSyncWorker(): void {
  if (timer !== null) clearInterval(timer);
  timer = null;
  activeCompanyId = null;
}

/** Trigger an immediate pass (e.g. right after a sale commits). */
export function nudgeSync(): void {
  if (timer !== null) void runPass();
}

export function isSyncWorkerRunning(): boolean {
  return timer !== null;
}
