import { beforeEach, describe, expect, it, vi } from "vitest";

const mockState = vi.hoisted(() => ({
  invokeCalls: [] as { command: string; args: Record<string, unknown> | undefined }[],
  openTabs: [] as TabRecord[],
  sales: [] as SaleRecord[],
  tabsById: {} as Record<string, TabRecord>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args?: Record<string, unknown>) => {
    mockState.invokeCalls.push({ command, args });
    if (command === "list_tabs") {
      const byId = new Map<string, TabRecord>();
      mockState.openTabs.forEach((tab) => byId.set(tab.id, tab));
      Object.values(mockState.tabsById).forEach((tab) => byId.set(tab.id, tab));
      const tabs = [...byId.values()];
      if (args?.status === "open") return tabs.filter((tab) => tab.status === "open");
      return tabs;
    }
    if (command === "upsert_tab") {
      const tab = args?.tab as TabRecord;
      if (!tab) throw new Error("tab required");
      mockState.tabsById[tab.id] = tab;
      return tab;
    }
    if (command === "void_tab") {
      const tab = mockState.tabsById[args?.tabId as string];
      if (!tab) throw new Error("tab not found");
      const voided = { ...tab, status: "voided" as const };
      mockState.tabsById[voided.id] = voided;
      return voided;
    }
    if (command === "cancel_tab") {
      const tab = mockState.tabsById[args?.tabId as string];
      if (!tab) throw new Error("tab not found");
      if (tab.lines.length > 0) throw new Error("Only empty tabs can be discarded");
      const cancelled = { ...tab, status: "cancelled" as const };
      mockState.tabsById[cancelled.id] = cancelled;
      return cancelled;
    }
    if (command === "create_sale") {
      const sale = args?.sale as SaleRecord;
      if (!sale) throw new Error("sale required");
      mockState.sales.push(sale);
      return sale;
    }
    if (command === "outbox_summary") {
      return { pending: 1, failed: 0, synced: 0 };
    }
    throw new Error(`unexpected command ${command}`);
  }),
}));

import {
  cancelTab,
  groupTabsByTable,
  loadOpenTabsForSession,
  openTab,
  payTab,
  syncOpenTab,
  tableNumberFromLabel,
  tabTableNumber,
  tableLabelForNumber,
  voidTab,
} from "./tabs";
import type { CartLine, PaymentType, SaleRecord, TabRecord } from "@/lib/types";
import type { Session } from "@/store/session";
import { DEFAULT_TABLE_COUNT, MAX_TABLE_COUNT, MIN_TABLE_COUNT } from "@/store/session";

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
  taxes: [],
  tableCount: DEFAULT_TABLE_COUNT,
};

function makeTab(
  id: string,
  partial: Partial<TabRecord> = {},
): TabRecord {
  return {
    id,
    label: "Table 4",
    status: "open",
    tabType: "dine_in",
    tableNumber: 4,
    lines: [],
    companyId: "comp-1",
    userId: "user-1",
    staffId: "staff-1",
    terminalId: "term-1",
    locationId: "loc-1",
    openedAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

function makeLine(unitPriceCents: number): CartLine {
  return {
    id: "line-fixed",
    catalogItemId: "c1",
    name: "Item",
    unitPriceCents,
    quantity: 1,
    taxable: true,
    modifiers: [],
  };
}

beforeEach(() => {
  mockState.invokeCalls.length = 0;
  mockState.openTabs = [];
  mockState.sales = [];
  mockState.tabsById = {};
});

describe("label helpers", () => {
  it("normalizes table numbers and labels", () => {
    expect(tableNumberFromLabel("Table 7")).toBe(7);
    expect(tableNumberFromLabel("Table 99")).toBeNull();
    expect(tableNumberFromLabel("Booth 1")).toBeNull();
    expect(tableLabelForNumber(0)).toBe("Table " + MIN_TABLE_COUNT);
    expect(tableLabelForNumber(MAX_TABLE_COUNT + 1)).toBe("Table " + MAX_TABLE_COUNT);
  });

  it("prefers the tableNumber column and falls back to the label", () => {
    expect(tabTableNumber(makeTab("t1", { tableNumber: 9 }))).toBe(9);
    expect(tabTableNumber(makeTab("t2", { tableNumber: null }))).toBe(4);
    expect(tabTableNumber(makeTab("t3", { tabType: "takeout", tableNumber: null }))).toBeNull();
  });
});

describe("openTab", () => {
  it("requires a guest name", async () => {
    await expect(
      openTab({ session, tabType: "dine_in", tableNumber: 2, guestName: "  " }),
    ).rejects.toThrow(/Guest name/);
  });

  it("creates unique tab ids with the table number and guest name", async () => {
    const first = await openTab({
      session,
      tabType: "dine_in",
      tableNumber: 2,
      guestName: "Marta",
    });
    const second = await openTab({
      session,
      tabType: "dine_in",
      tableNumber: 2,
      guestName: "Jorge",
    });
    expect(first.id).toMatch(/^tab-/);
    expect(second.id).toMatch(/^tab-/);
    expect(first.id).not.toBe(second.id);
    expect(first.tableNumber).toBe(2);
    expect(first.guestName).toBe("Marta");
    expect(first.label).toBe("Table 2");
  });

  it("takeout tabs have no table number", async () => {
    const takeout = await openTab({
      session,
      tabType: "takeout",
      guestName: "Pickup",
    });
    expect(takeout.tableNumber).toBeNull();
    expect(takeout.tabType).toBe("takeout");
    expect(takeout.label).toBe("Takeout");
  });

  it("rejects tables above the configured count", async () => {
    await expect(
      openTab({ session, tabType: "dine_in", tableNumber: 99, guestName: "Ana" }),
    ).rejects.toThrow(/outside/);
  });
});

describe("groupTabsByTable", () => {
  it("groups multiple tabs per table and separates takeout", () => {
    const groups = groupTabsByTable([
      makeTab("a", { tableNumber: 3 }),
      makeTab("b", { tableNumber: 3 }),
      makeTab("c", { tableNumber: 5 }),
      makeTab("d", { tabType: "takeout", tableNumber: null, label: "Takeout" }),
    ]);
    expect(groups.byTable.get(3)?.map((tab) => tab.id)).toEqual(["a", "b"]);
    expect(groups.byTable.get(5)?.map((tab) => tab.id)).toEqual(["c"]);
    expect(groups.takeout.map((tab) => tab.id)).toEqual(["d"]);
  });

  it("legacy tabs resolve from the label", () => {
    const groups = groupTabsByTable([
      makeTab("legacy", { tableNumber: null, label: "Table 11" }),
    ]);
    expect(groups.byTable.get(11)?.map((tab) => tab.id)).toEqual(["legacy"]);
  });
});

describe("loadOpenTabsForSession", () => {
  it("filters open tabs to the session scope", async () => {
    mockState.openTabs = [
      makeTab("mine", { tableNumber: 1 }),
      makeTab("foreign", { tableNumber: 2, terminalId: "other-terminal" }),
    ];
    const loaded = await loadOpenTabsForSession(session);
    expect(loaded.map((tab) => tab.id)).toEqual(["mine"]);
  });

  it("returns empty without a session", async () => {
    expect(await loadOpenTabsForSession(null)).toEqual([]);
  });
});

describe("syncOpenTab", () => {
  it("persists changed lines and skips no-op writes", async () => {
    const tab = makeTab("t1");
    const result = await syncOpenTab({ tab, session, lines: [makeLine(1000)] });
    expect(result.changed).toBe(true);
    expect(result.tab.lines).toHaveLength(1);

    const again = await syncOpenTab({ tab: result.tab, session, lines: result.tab.lines });
    expect(again.changed).toBe(false);
  });

  it("refuses tabs outside the session scope", async () => {
    const foreign = makeTab("f", { terminalId: "other" });
    const result = await syncOpenTab({ tab: foreign, session, lines: [] });
    expect(result.synced).toBe(false);
  });
});

describe("payTab", () => {
  it("commits a sale with the tab id and freezes only that tab", async () => {
    const tabA = makeTab("tab-a", { tableNumber: 4 });
    const tabB = makeTab("tab-b", { tableNumber: 4 });
    mockState.openTabs = [tabA, tabB];

    const result = await payTab({
      tab: tabA,
      session,
      lines: [makeLine(1000)],
      tipCents: 100,
      paymentType: "cash",
      rates: [],
    });
    expect(result.tab.status).toBe("paid");
    expect(mockState.sales[0].tabId).toBe("tab-a");
    expect(mockState.sales[0].id).toBe(mockState.sales[0].id);

    const remaining = await loadOpenTabsForSession(session);
    expect(remaining.map((tab) => tab.id)).toEqual(["tab-b"]);
  });

  it("rejects paying a foreign-scope tab", async () => {
    const foreign = makeTab("f", { terminalId: "other" });
    await expect(
      payTab({
        tab: foreign,
        session,
        lines: [makeLine(100)],
        tipCents: 0,
        paymentType: "cash" as PaymentType,
        rates: [],
      }),
    ).rejects.toThrow(/cannot pay/);
  });
});

describe("void and cancel", () => {
  it("voids a non-empty tab through the command", async () => {
    mockState.tabsById["v1"] = makeTab("v1", { lines: [makeLine(1500)] });
    const voided = await voidTab(mockState.tabsById["v1"], 1650, "guest left", "staff-1");
    expect(voided.status).toBe("voided");
    const call = mockState.invokeCalls.find((entry) => entry.command === "void_tab");
    expect(call?.args).toMatchObject({
      tabId: "v1",
      reason: "guest left",
      amountCents: 1650,
      staffId: "staff-1",
    });
  });

  it("discards empty tabs without a reversal", async () => {
    mockState.tabsById["c1"] = makeTab("c1");
    const cancelled = await cancelTab(makeTab("c1"));
    expect(cancelled.status).toBe("cancelled");
    expect(
      mockState.invokeCalls.some((entry) => entry.command === "cancel_tab"),
    ).toBe(true);
  });

  it("refuses to discard a non-empty tab", async () => {
    mockState.tabsById["c2"] = makeTab("c2", { lines: [makeLine(500)] });
    await expect(cancelTab(makeTab("c2", { lines: [makeLine(500)] }))).rejects.toThrow(
      /Only empty tabs/,
    );
  });
});
