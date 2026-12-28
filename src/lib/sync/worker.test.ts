import { beforeEach, describe, expect, it, vi } from "vitest";

const { state } = vi.hoisted(() => ({
  state: {
    entries: [] as {
      id: number;
      entityType: string;
      entityId: string;
      payload: unknown;
      rawPayload?: string;
      status: string;
      attempts: number;
      nextRetryAt: number | null;
      lastError: string | null;
    }[],
    writes: [] as { path: string; payload: Record<string, unknown> }[],
    setDocFails: false,
    dbAvailable: true,
    now: 1_000_000,
  },
}));

vi.mock("@/lib/firebase/profile", () => ({
  getDb: () => (state.dbAvailable ? { name: "fake-db" } : null),
}));

vi.mock("firebase/firestore", () => ({
  doc: (_db: unknown, path: string, id: string) => ({ path: `${path}/${id}` }),
  setDoc: vi.fn(
    async (ref: { path: string }, payload: Record<string, unknown>) => {
      if (state.setDocFails) {
        throw { code: "unavailable", message: "Backend unavailable" };
      }
      state.writes.push({ path: ref.path, payload });
    },
  ),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown> = {}) => {
    switch (cmd) {
      case "outbox_pending": {
        const limit = (args.limit as number) ?? 25;
        return state.entries
          .filter(
            (e) =>
              e.status === "pending" &&
              (e.nextRetryAt === null || e.nextRetryAt <= state.now),
          )
          .slice(0, limit)
          .map((e) => ({
            id: e.id,
            entityType: e.entityType,
            entityId: e.entityId,
            idempotencyKey: e.entityId,
            payload: e.rawPayload ?? JSON.stringify(e.payload),
            status: e.status,
            attempts: e.attempts,
            nextRetryAt: e.nextRetryAt,
            lastError: e.lastError,
            createdAt: 0,
          }));
      }
      case "outbox_mark_synced": {
        const ids = args.ids as number[];
        for (const id of ids) {
          const entry = state.entries.find((e) => e.id === id);
          if (entry) entry.status = "synced";
        }
        return ids.length;
      }
      case "outbox_mark_failed": {
        const entry = state.entries.find((e) => e.id === (args.id as number));
        if (entry) {
          entry.attempts += 1;
          entry.lastError = args.error as string;
          entry.nextRetryAt = state.now + 30_000;
          if (entry.attempts >= 10) entry.status = "failed";
        }
        return null;
      }
      case "outbox_summary": {
        const count = (s: string) =>
          state.entries.filter((e) => e.status === s).length;
        return {
          pending: count("pending"),
          failed: count("failed"),
          synced: count("synced"),
        };
      }
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  }),
}));

import { drainOutbox, isSyncWorkerRunning, nudgeSync, startSyncWorker, stopSyncWorker } from "./worker";
import { useSync } from "@/store/sync";

let nextId = 1;
function pushEntry(
  entityType: string,
  entityId: string,
  payload: Record<string, unknown>,
): void {
  state.entries.push({
    id: nextId++,
    entityType,
    entityId,
    payload,
    status: "pending",
    attempts: 0,
    nextRetryAt: null,
    lastError: null,
  });
}

beforeEach(() => {
  state.entries = [];
  state.writes = [];
  state.setDocFails = false;
  state.dbAvailable = true;
  state.now = 1_000_000;
  nextId = 1;
  useSync.getState().setPendingCount(0);
  useSync.getState().setStatus("idle");
});

describe("drainOutbox", () => {
  it("writes entries to company-scoped paths and marks them synced", async () => {
    pushEntry("posSales", "sale-1", { id: "sale-1", total: 25.3, companyId: "comp-1" });
    pushEntry("posReversals", "rev-1", { id: "rev-1", type: "void" });

    const result = await drainOutbox("comp-1", "loc-1");

    expect(result).toEqual({ synced: 2, failed: 0, remaining: 0 });
    expect(state.writes.map((w) => w.path)).toEqual([
      "companies/comp-1/locations/loc-1/posSales/sale-1",
      "companies/comp-1/locations/loc-1/posReversals/rev-1",
    ]);
    expect(state.writes[0].payload.total).toBe(25.3);
    expect(state.entries.every((e) => e.status === "synced")).toBe(true);
    expect(useSync.getState().pendingCount).toBe(0);
    expect(useSync.getState().status).toBe("idle");
  });

  it("retried writes hit the same doc path (Firestore-level idempotency)", async () => {
    pushEntry("posSales", "sale-1", { id: "sale-1", total: 10 });

    state.setDocFails = true;
    await drainOutbox("comp-1", "loc-1");
    expect(state.writes).toHaveLength(0);
    expect(state.entries[0].attempts).toBe(1);
    expect(state.entries[0].lastError).toBe("unavailable");
    expect(useSync.getState().status).toBe("offline");

    // backoff window elapses, connectivity returns
    state.now += 31_000;
    state.setDocFails = false;
    const retry = await drainOutbox("comp-1", "loc-1");

    expect(retry.synced).toBe(1);
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0].path).toBe("companies/comp-1/locations/loc-1/posSales/sale-1");
  });

  it("respects the retry schedule (failed entries wait for backoff)", async () => {
    pushEntry("posSales", "sale-1", { id: "sale-1" });
    state.setDocFails = true;
    await drainOutbox("comp-1", "loc-1");

    state.setDocFails = false;
    const immediate = await drainOutbox("comp-1", "loc-1");
    expect(immediate.synced).toBe(0);
    expect(state.writes).toHaveLength(0);
  });

  it("marks malformed payloads as failed without writing", async () => {
    state.entries.push({
      id: nextId++,
      entityType: "posSales",
      entityId: "sale-bad",
      payload: {},
      rawPayload: "{not json",
      status: "pending",
      attempts: 0,
      nextRetryAt: null,
      lastError: null,
    });

    const result = await drainOutbox("comp-1", "loc-1");
    expect(result).toEqual({ synced: 0, failed: 1, remaining: 1 });
    expect(state.writes).toHaveLength(0);
    expect(state.entries[0].lastError).toBeTruthy();
  });

  it("is a no-op without a Firestore instance (dev terminals)", async () => {
    pushEntry("posSales", "sale-1", { id: "sale-1" });
    state.dbAvailable = false;

    const result = await drainOutbox("comp-1", "loc-1");
    expect(result).toEqual({ synced: 0, failed: 0, remaining: -1 });
    expect(state.writes).toHaveLength(0);
    expect(state.entries[0].status).toBe("pending");
  });

  it("payload locationId wins over the session location when routing", async () => {
    pushEntry("posSales", "sale-9", { id: "sale-9", total: 1, companyId: "comp-1", locationId: "loc-other" });
    pushEntry("posStaff", "staff-1", { id: "staff-1", name: "Ana" });
    pushEntry("invoices", "INV1", { id: "INV1", locationId: "loc-other", source: "pos" });

    const result = await drainOutbox("comp-1", "loc-1");
    expect(result.synced).toBe(3);
    expect(state.writes.map((w) => w.path)).toEqual([
      "companies/comp-1/locations/loc-other/posSales/sale-9",
      "companies/comp-1/posStaff/staff-1",
      "companies/comp-1/invoices/INV1",
    ]);
  });

  it("empty outbox stays idle", async () => {
    const result = await drainOutbox("comp-1", "loc-1");
    expect(result).toEqual({ synced: 0, failed: 0, remaining: 0 });
    expect(useSync.getState().status).toBe("idle");
  });
});

describe("worker lifecycle", () => {
  it("starts once, nudges, and stops cleanly", () => {
    expect(isSyncWorkerRunning()).toBe(false);
    startSyncWorker("comp-1");
    startSyncWorker("comp-1"); // idempotent
    expect(isSyncWorkerRunning()).toBe(true);
    nudgeSync(); // triggers an async pass; empty outbox → no writes
    stopSyncWorker();
    expect(isSyncWorkerRunning()).toBe(false);
  });
});
