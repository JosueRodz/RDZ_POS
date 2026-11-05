import { beforeEach, describe, expect, it, vi } from "vitest";

const { staff } = vi.hoisted(() => ({
  staff: [] as Array<{
    id: string;
    name: string;
    role: string;
    active: boolean;
    pinSet: boolean;
    pin: string;
  }>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === "list_staff") {
      return staff.map(({ pin, ...member }) => member);
    }
    if (command === "verify_pin") {
      const member = staff.find((s) => s.id === args.staffId);
      return Boolean(member && member.active && member.pin === args.pin);
    }
    throw new Error(`unexpected command ${command}`);
  }),
}));

import { verifyManagerPin } from "./manager";

beforeEach(() => {
  staff.length = 0;
  staff.push(
    { id: "m1", name: "Ana", role: "manager", active: true, pinSet: true, pin: "1234" },
    { id: "c1", name: "Beto", role: "cashier", active: true, pinSet: true, pin: "2345" },
    { id: "m2", name: "Carmen", role: "manager", active: false, pinSet: true, pin: "9999" },
  );
});

describe("verifyManagerPin", () => {
  it("accepts an active manager PIN", async () => {
    expect(await verifyManagerPin("1234")).toBe(true);
  });

  it("rejects a cashier PIN even when correct", async () => {
    expect(await verifyManagerPin("2345")).toBe(false);
  });

  it("rejects an inactive manager PIN", async () => {
    expect(await verifyManagerPin("9999")).toBe(false);
  });

  it("rejects short or unknown PINs without checking staff", async () => {
    expect(await verifyManagerPin("12")).toBe(false);
    expect(await verifyManagerPin("0000")).toBe(false);
  });
});
