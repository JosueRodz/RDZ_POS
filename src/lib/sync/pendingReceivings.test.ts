import { beforeEach, describe, expect, it, vi } from "vitest";

const { state } = vi.hoisted(() => ({
  state: {
    docsByPath: new Map<string, Array<{ id: string; data: Record<string, unknown> }>>(),
    failingPaths: new Set<string>(),
    upserted: [] as Array<Record<string, unknown>>,
  },
}));

vi.mock("@/lib/firebase/profile", () => ({
  getDb: () => ({}),
}));

vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, path: string) => path,
  doc: (_db: unknown, path: string, id: string) => `${path}/${id}`,
  getDocs: async (path: string) => {
    if (state.failingPaths.has(path)) {
      throw new Error("Missing or insufficient permissions.");
    }
    const docs = state.docsByPath.get(path) ?? [];
    return {
      docs: docs.map((d) => ({ id: d.id, data: () => d.data })),
      size: docs.length,
    };
  },
  setDoc: vi.fn(async () => undefined),
}));

vi.mock("@/lib/tauri", () => ({
  pos: {
    upsertPendingReceiving: async (pr: Record<string, unknown>) => {
      state.upserted.push(pr);
      return pr;
    },
  },
}));

import { syncPendingReceivings } from "./pendingReceivings";

const COMPANY = "comp-1";
const LOCATION = "loc-1";
const LEGACY_PATH = `companies/${COMPANY}/posPendingReceivings`;
const LOCATION_PATH = `companies/${COMPANY}/locations/${LOCATION}/posPendingReceivings`;

function doc(id: string, data: Record<string, unknown>) {
  return { id, data: { id, companyId: COMPANY, ...data } };
}

beforeEach(() => {
  state.docsByPath.clear();
  state.failingPaths.clear();
  state.upserted = [];
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("syncPendingReceivings dual-read", () => {
  it("survives a permission-denied legacy path for paired terminals", async () => {
    state.failingPaths.add(LEGACY_PATH);
    state.docsByPath.set(LOCATION_PATH, [
      doc("pr-1", { status: "pending", locationId: "", supplierName: "Sysco", fingerprint: "f1" }),
    ]);

    const n = await syncPendingReceivings(COMPANY, LOCATION);
    expect(n).toBe(1);
    expect(state.upserted).toHaveLength(1);
    // MCP docs carry locationId:"" — stamped with the session location.
    expect(state.upserted[0].locationId).toBe(LOCATION);
  });

  it("throws only when every path fails", async () => {
    state.failingPaths.add(LEGACY_PATH);
    state.failingPaths.add(LOCATION_PATH);
    await expect(syncPendingReceivings(COMPANY, LOCATION)).rejects.toThrow(
      "Missing or insufficient permissions.",
    );
  });

  it("per-location copy wins on id conflicts", async () => {
    state.docsByPath.set(LEGACY_PATH, [doc("pr-1", { status: "pending", locationId: "" })]);
    state.docsByPath.set(LOCATION_PATH, [doc("pr-1", { status: "confirmed", locationId: LOCATION })]);

    const n = await syncPendingReceivings(COMPANY, LOCATION);
    expect(n).toBe(1);
    expect(state.upserted[0].status).toBe("confirmed");
  });
});
