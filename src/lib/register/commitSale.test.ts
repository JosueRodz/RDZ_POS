import { beforeEach, describe, expect, it, vi } from "vitest";

const { calls, state } = vi.hoisted(() => ({
  calls: [] as Record<string, unknown>[],
  state: {
    summary: { pending: 3, failed: 1, synced: 5 },
    summaryThrows: false,
  },
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown> = {}) => {
    if (cmd === "create_sale") {
      calls.push(args.sale as Record<string, unknown>);
      return args.sale;
    }
    if (cmd === "outbox_summary") {
      if (state.summaryThrows) throw new Error("backend unavailable");
      return state.summary;
    }
    throw new Error(`unexpected command ${cmd}`);
  }),
}));

import { commitSale, refreshSyncStatus } from "./commitSale";
import { DEFAULT_IVU_RATES } from "@/lib/money";
import type { CartLine } from "@/lib/types";
import type { Session } from "@/store/session";
import { DEFAULT_TABLE_COUNT } from "@/store/session";
import { useSync } from "@/store/sync";

const session: Session = {
  companyId: "comp-1",
  userId: "user-1",
  terminalId: "term-1",
  locationId: "loc-1",
  staffId: "staff-1",
  staffName: "Ana",
  staffRole: "cashier",
  devMode: true,
  companyName: "Dev Restaurant",
  taxes: DEFAULT_IVU_RATES,
  tableCount: DEFAULT_TABLE_COUNT,
};

function line(partial: Partial<CartLine> & { unitPriceCents: number }): CartLine {
  return {
    id: crypto.randomUUID(),
    catalogItemId: "c1",
    name: "Item",
    quantity: 1,
    taxable: true,
    modifiers: [],
    ...partial,
  };
}

beforeEach(() => {
  calls.length = 0;
  state.summary = { pending: 3, failed: 1, synced: 5 };
  state.summaryThrows = false;
  useSync.getState().setPendingCount(0);
  useSync.getState().setStatus("idle");
});

describe("commitSale", () => {
  it("stamps scope, computes IVU totals, and writes through one command", async () => {
    const lines = [
      line({ unitPriceCents: 1000, quantity: 2, taxable: true }),
      line({ unitPriceCents: 500, quantity: 1, taxable: false }),
    ];
    const sale = await commitSale({
      lines,
      tipCents: 300,
      paymentType: "cash",
      session,
      rates: DEFAULT_IVU_RATES,
    });

    expect(calls).toHaveLength(1);
    expect(sale.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(sale.companyId).toBe("comp-1");
    expect(sale.userId).toBe("user-1");
    expect(sale.staffId).toBe("staff-1");
    expect(sale.terminalId).toBe("term-1");
    expect(sale.locationId).toBe("loc-1");
    // taxable base 2000 -> estatal 210 + municipal 20
    expect(sale.subtotalCents).toBe(2500);
    expect(sale.taxes).toEqual([
      { name: "IVU Estatal", percentage: 10.5, amountCents: 210 },
      { name: "IVU Municipal", percentage: 1, amountCents: 20 },
    ]);
    expect(sale.totalCents).toBe(2500 + 230 + 300);
    expect(sale.paymentType).toBe("cash");
    expect(Date.parse(sale.createdAt)).not.toBeNaN();
  });

  it("rejects empty carts", async () => {
    await expect(
      commitSale({ lines: [], tipCents: 0, paymentType: "cash", session, rates: DEFAULT_IVU_RATES }),
    ).rejects.toThrow(/empty/);
    expect(calls).toHaveLength(0);
  });

  it("rejects sessions without staff (PIN gate bypass)", async () => {
    await expect(
      commitSale({
        lines: [line({ unitPriceCents: 100 })],
        tipCents: 0,
        paymentType: "cash",
        session: { ...session, staffId: null },
        rates: DEFAULT_IVU_RATES,
      }),
    ).rejects.toThrow(/staff/);
  });

  it("uses company-configured taxes over defaults", async () => {
    const sale = await commitSale({
      lines: [line({ unitPriceCents: 10000 })],
      tipCents: 0,
      paymentType: "card",
      session,
      rates: [{ name: "IVU", percentage: 11.5 }],
    });
    expect(sale.taxes).toEqual([{ name: "IVU", percentage: 11.5, amountCents: 1150 }]);
    expect(sale.totalCents).toBe(11150);
  });
});

describe("refreshSyncStatus", () => {
  it("publishes pending+failed count to the sync badge", async () => {
    await refreshSyncStatus();
    expect(useSync.getState().pendingCount).toBe(4);
  });

  it("flips to offline when the backend is unreachable", async () => {
    state.summaryThrows = true;
    await refreshSyncStatus();
    expect(useSync.getState().status).toBe("offline");
  });
});
