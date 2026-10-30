import { doc, setDoc } from "firebase/firestore";
import { getDb } from "@/lib/firebase/profile";
import { companyCollection } from "@/lib/firebase/paths";
import { pos } from "@/lib/tauri";
import { useSync } from "@/store/sync";

const POLL_INTERVAL_MS = 5_000;
const BATCH_SIZE = 25;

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
 * One outbox pass. Each entry is written with setDoc to
 * companies/{companyId}/{entityType}/{entityId} — the entity id IS the
 * Firestore doc id (client-generated UUID for sales), so a retried entry
 * overwrites the same document and can never double-book (integration doc §3).
 * Failures go back to the Rust outbox which owns attempts + backoff.
 */
export async function drainOutbox(companyId: string): Promise<DrainResult> {
  const db = getDb();
  if (!db) return { synced: 0, failed: 0, remaining: -1 };

  const entries = await pos.outboxPending(BATCH_SIZE);
  if (entries.length > 0) useSync.getState().setStatus("syncing");

  let synced = 0;
  let failed = 0;
  for (const entry of entries) {
    try {
      const payload = JSON.parse(entry.payload) as Record<string, unknown>;
      await setDoc(
        doc(db, companyCollection(companyId, entry.entityType), entry.entityId),
        payload,
      );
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
