import { beforeEach, describe, expect, it, vi } from "vitest";

const { kv, staffTable } = vi.hoisted(() => ({
  kv: new Map<string, string>(),
  staffTable: new Map<
    string,
    { id: string; name: string; role: string; active: boolean; pinSet: boolean }
  >(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown> = {}) => {
    switch (cmd) {
      case "kv_get":
        return kv.get(args.key as string) ?? null;
      case "kv_set":
        kv.set(args.key as string, args.value as string);
        return null;
      case "kv_delete":
        kv.delete(args.key as string);
        return null;
      case "list_staff":
        return [...staffTable.values()];
      case "upsert_staff":
      case "apply_staff_roster": {
        const list =
          cmd === "apply_staff_roster"
            ? (args.roster as Array<Record<string, unknown>>)
            : [args.staff as Record<string, unknown>];
        for (const s of list) {
          const id = (s.id as string | undefined) ?? crypto.randomUUID();
          const existing = staffTable.get(id);
          const rec = {
            id,
            name: s.name as string,
            role: s.role as string,
            active: s.active as boolean,
            pinSet: s.pin ? true : (existing?.pinSet ?? false),
          };
          staffTable.set(id, rec);
        }
        return cmd === "apply_staff_roster"
          ? list.length
          : staffTable.get((list[0].id as string | undefined) ?? "");
      }
      case "set_staff_pin": {
        const existing = staffTable.get(args.staffId as string);
        if (!existing) throw new Error("Staff member not found");
        existing.pinSet = true;
        return existing;
      }
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  }),
}));

import {
  ensureTerminalIds,
  clearPairedSession,
  restoreSession,
  startDevSession,
  syncRoster,
} from "./bootstrap";
import { useSession } from "@/store/session";

beforeEach(() => {
  kv.clear();
  staffTable.clear();
  useSession.getState().clearSession();
});

describe("ensureTerminalIds", () => {
  it("generates stable prefixed ids once and reuses them", async () => {
    const first = await ensureTerminalIds();
    expect(first.terminalId).toMatch(/^term-/);
    expect(first.locationId).toMatch(/^loc-/);
    const second = await ensureTerminalIds();
    expect(second).toEqual(first);
  });
});

describe("startDevSession", () => {
  it("stamps the session, persists kv, and seeds a demo roster", async () => {
    const session = await startDevSession();
    expect(session.companyId).toBe("dev-company");
    expect(session.userId).toBe("dev-user");
    expect(session.devMode).toBe(true);
    expect(session.staffId).toBeNull();
    expect(session.taxes.length).toBeGreaterThan(0);
    expect(useSession.getState().session?.companyId).toBe("dev-company");

    expect(kv.get("companyId")).toBe("dev-company");
    expect(kv.get("devMode")).toBe("1");

    const staff = [...staffTable.values()];
    expect(staff).toHaveLength(2);
    expect(staff.some((s) => s.role === "manager" && s.pinSet)).toBe(true);
  });

  it("does not re-seed staff on a second start", async () => {
    await startDevSession();
    await startDevSession();
    expect(staffTable.size).toBe(2);
  });
});

describe("restoreSession", () => {
  it("returns null on a fresh terminal", async () => {
    expect(await restoreSession()).toBeNull();
  });

  it("invalidates stored dev sessions (real-account-only enforcement)", async () => {
    await startDevSession();
    const terminalId = kv.get("terminalId");
    useSession.getState().setStaff("dev-manager", "Ana (Manager)");
    useSession.getState().clearSession();

    const restored = await restoreSession();
    expect(restored).toBeNull();
    expect(kv.get("companyId")).toBeUndefined();
    expect(kv.get("userId")).toBeUndefined();
    expect(kv.get("devMode")).toBeUndefined();
    // Terminal identity survives so the real sign-in reuses the same ids.
    expect(kv.get("terminalId")).toBe(terminalId);
  });

  it("invalidates legacy password sessions without a pairing token (force re-pair)", async () => {
    kv.set("companyId", "comp-legacy");
    kv.set("userId", "owner-uid");
    kv.set("terminalId", "term-legacy");
    kv.set("locationId", "loc-legacy");
    kv.set("devMode", "0");

    expect(await restoreSession()).toBeNull();
    expect(kv.get("companyId")).toBeUndefined();
    expect(kv.get("userId")).toBeUndefined();
    expect(kv.get("terminalId")).toBe("term-legacy");
  });

  it("restores a paired session from kv when a terminal token is stored", async () => {
    kv.set("companyId", "comp-1");
    kv.set("userId", "term-1");
    kv.set("terminalId", "term-1");
    kv.set("locationId", "loc-1");
    kv.set("devMode", "0");
    kv.set(
      "terminalToken:v1",
      JSON.stringify({ token: "e2bterm_abc", companyId: "comp-1", locationId: "loc-1", terminalId: "term-1", lease: null }),
    );

    const restored = await restoreSession();
    expect(restored?.companyId).toBe("comp-1");
    expect(restored?.userId).toBe("term-1");
    expect(restored?.staffId).toBeNull();
  });
});

describe("syncRoster", () => {
  it("is offline-safe without Firebase config", async () => {
    expect(await syncRoster("comp-1")).toBe(0);
  });
});

describe("clearPairedSession", () => {
  it("clears kv scope but keeps terminal identity", async () => {
    await startDevSession();
    const terminalId = kv.get("terminalId");
    await clearPairedSession();
    expect(useSession.getState().session).toBeNull();
    expect(kv.get("companyId")).toBeUndefined();
    expect(kv.get("terminalId")).toBe(terminalId);
    expect(await restoreSession()).toBeNull();
  });
});
