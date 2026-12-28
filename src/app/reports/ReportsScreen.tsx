import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  Download,
  DollarSign,
  Package,
  ReceiptText,
  RefreshCw,
  Search,
  ShoppingBag,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { useI18n, type DictKey } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { formatDateTime } from "@/lib/format/date";
import { useSettings } from "@/store/settings";
import {
  bucketRangeDays,
  cogsForRange,
  closingBefore,
  costInBucket,
  purchasesBySupplier,
  topWasted,
} from "@/lib/reports/costs";
import { aggregateDiscounts } from "@/lib/reports/discounts";
import { buildOrderList } from "@/lib/inventory/order";
import { theoreticalUsage } from "@/lib/inventory/recipe";
import { salesToRows, toCsvContent } from "@/lib/reports/csv";
import { enqueueReceipt } from "@/lib/print/kitchen";
import { isTauri, pos } from "@/lib/tauri";
import type {
  CartLine,
  InventoryCount,
  InventoryItem,
  InventoryValuation,
  InvoiceLink,
  PaymentType,
  SaleRecord,
  StaffRecord,
  StockMovement,
} from "@/lib/types";
import { useSession } from "@/store/session";
import {
  addDaysToDateKey,
  dateKeyInTimezone,
  startOfDayInTimezone,
  zonedMidnightForKey,
} from "@/lib/time/locationTz";

type RangeKey = "today" | "7d" | "30d" | "month";

type Summary = {
  revenueCents: number;
  orders: number;
  averageCents: number;
  items: number;
};

type TrendPoint = {
  label: string;
  fullLabel: string;
  value: number;
};

type ItemPerformance = {
  name: string;
  quantity: number;
  revenueCents: number;
};

type StaffPerformance = {
  id: string;
  name: string;
  orders: number;
  revenueCents: number;
};

const RANGE_OPTIONS: { key: RangeKey; label: DictKey }[] = [
  { key: "today", label: "reports.today" },
  { key: "7d", label: "reports.last7" },
  { key: "30d", label: "reports.last30" },
  { key: "month", label: "reports.thisMonth" },
];

const PAYMENT_TYPES: PaymentType[] = ["cash", "card", "ath_movil"];

const PAYMENT_META: Record<
  PaymentType,
  { label: DictKey; bar: string; chip: string }
> = {
  cash: {
    label: "register.cash",
    bar: "bg-green-500",
    chip: "bg-green-50 text-green-700 border-green-100",
  },
  card: {
    label: "register.card",
    bar: "bg-blue-500",
    chip: "bg-blue-50 text-blue-700 border-blue-100",
  },
  ath_movil: {
    label: "register.ath",
    bar: "bg-orange-500",
    chip: "bg-orange-50 text-orange-700 border-orange-100",
  },
};

const DEMO_STAFF = [
  { id: "demo-staff-1", name: "Ana Torres" },
  { id: "demo-staff-2", name: "Luis Rivera" },
  { id: "demo-staff-3", name: "Maya Chen" },
  { id: "demo-staff-4", name: "Carlos Diaz" },
];

const DEMO_MENU = [
  { id: "menu-1", name: "Mofongo Relleno", priceCents: 1450 },
  { id: "menu-2", name: "Churrasco", priceCents: 2200 },
  { id: "menu-3", name: "Pollo Guisado", priceCents: 1375 },
  { id: "menu-4", name: "Arroz con Gandules", priceCents: 850 },
  { id: "menu-5", name: "Tostones", priceCents: 625 },
  { id: "menu-6", name: "Pina Colada", priceCents: 750 },
  { id: "menu-7", name: "Tres Leches", priceCents: 600 },
  { id: "menu-8", name: "Cafe con Leche", priceCents: 450 },
  { id: "menu-9", name: "Empanadilla", priceCents: 550 },
  { id: "menu-10", name: "Ensalada Cesar", priceCents: 1100 },
];

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const source = parts.length > 0 ? parts : ["R", "P"];
  return source
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

function startOfDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function rangeStartFor(key: RangeKey, now: Date, timeZone?: string | null): Date {
  const todayKey = dateKeyInTimezone(now, timeZone);
  if (key === "today") return zonedMidnightForKey(todayKey, timeZone);
  if (key === "month") return zonedMidnightForKey(`${todayKey.slice(0, 7)}-01`, timeZone);
  return zonedMidnightForKey(addDaysToDateKey(todayKey, key === "7d" ? -6 : -29), timeZone);
}

function previousRangeFor(key: RangeKey, now: Date, timeZone?: string | null): [Date, Date] {
  const start = rangeStartFor(key, now, timeZone);
  const startKey = dateKeyInTimezone(start, timeZone);
  if (key === "today") {
    return [zonedMidnightForKey(addDaysToDateKey(startKey, -1), timeZone), start];
  }
  const days = key === "7d" ? 7 : key === "30d" ? 30 : Math.max(Number(startKey.slice(8, 10)), 1);
  return [zonedMidnightForKey(addDaysToDateKey(startKey, -days), timeZone), start];
}

function salesInRange(sales: SaleRecord[], start: Date, end: Date): SaleRecord[] {
  return sales.filter((sale) => {
    const created = new Date(sale.createdAt);
    return !Number.isNaN(created.getTime()) && created >= start && created <= end;
  });
}

function summarize(sales: SaleRecord[]): Summary {
  const revenueCents = sales.reduce((total, sale) => total + sale.totalCents, 0);
  const items = sales.reduce(
    (total, sale) =>
      total +
      sale.items.reduce((lineTotal, line) => lineTotal + line.quantity, 0),
    0,
  );

  return {
    revenueCents,
    orders: sales.length,
    averageCents: sales.length > 0 ? Math.round(revenueCents / sales.length) : 0,
    items,
  };
}

function deltaPercent(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return ((current - previous) / previous) * 100;
}

function buildTrend(
  sales: SaleRecord[],
  key: RangeKey,
  locale: string,
  now: Date,
  timeZone?: string | null,
): TrendPoint[] {
  const language = locale === "es" ? "es" : "en";
  const tzOptions = timeZone ? { timeZone } : undefined;

  if (key === "today") {
    const dayStart = startOfDayInTimezone(now, timeZone);
    return [0, 4, 8, 12, 16, 20].map((hour) => {
      const start = new Date(dayStart.getTime() + hour * 3_600_000);
      const end = new Date(start.getTime() + 4 * 3_600_000);
      const label = start.toLocaleTimeString(language, { hour: "numeric", ...tzOptions });
      return {
        label,
        fullLabel: `${label} - ${end.toLocaleTimeString(language, { hour: "numeric", ...tzOptions })}`,
        value: salesInRange(sales, start, end).reduce(
          (total, sale) => total + sale.totalCents,
          0,
        ),
      };
    });
  }

  const points: TrendPoint[] = [];
  let cursorKey = dateKeyInTimezone(rangeStartFor(key, now, timeZone), timeZone);

  while (zonedMidnightForKey(cursorKey, timeZone) <= now) {
    const cursor = zonedMidnightForKey(cursorKey, timeZone);
    const next = zonedMidnightForKey(addDaysToDateKey(cursorKey, 1), timeZone);
    const label = cursor.toLocaleDateString(language, {
      month: "short",
      day: "numeric",
      ...tzOptions,
    });

    points.push({
      label,
      fullLabel: cursor.toLocaleDateString(language, {
        weekday: "short",
        month: "short",
        day: "numeric",
        ...tzOptions,
      }),
      value: salesInRange(sales, cursor, next).reduce(
        (total, sale) => total + sale.totalCents,
        0,
      ),
    });

    cursorKey = addDaysToDateKey(cursorKey, 1);
  }

  return points;
}

function aggregateItems(sales: SaleRecord[]): ItemPerformance[] {
  const items = new Map<string, ItemPerformance>();

  for (const sale of sales) {
    for (const line of sale.items) {
      const current = items.get(line.name) ?? {
        name: line.name,
        quantity: 0,
        revenueCents: 0,
      };
      current.quantity += line.quantity;
      current.revenueCents += line.unitPriceCents * line.quantity;
      items.set(line.name, current);
    }
  }

  return Array.from(items.values())
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .slice(0, 5);
}

function aggregateStaff(
  sales: SaleRecord[],
  names: Map<string, string>,
): StaffPerformance[] {
  const staff = new Map<string, StaffPerformance>();

  for (const sale of sales) {
    const current = staff.get(sale.staffId) ?? {
      id: sale.staffId,
      name: names.get(sale.staffId) ?? `Staff ${sale.staffId.slice(0, 4)}`,
      orders: 0,
      revenueCents: 0,
    };
    current.orders += 1;
    current.revenueCents += sale.totalCents;
    staff.set(sale.staffId, current);
  }

  return Array.from(staff.values())
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .slice(0, 4);
}

function seededRandom(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;

  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

function createDemoSales(): SaleRecord[] {
  const now = new Date();
  const seed = Number(
    `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
      now.getDate(),
    ).padStart(2, "0")}`,
  );
  const random = seededRandom(seed);
  const sales: SaleRecord[] = [];

  for (let dayOffset = 44; dayOffset >= 0; dayOffset -= 1) {
    const day = startOfDay(now);
    day.setDate(day.getDate() - dayOffset);
    const salesForDay = 8 + Math.floor(random() * 14);

    for (let index = 0; index < salesForDay; index += 1) {
      const createdAt = new Date(day);
      createdAt.setHours(
        8 + Math.floor(random() * 13),
        Math.floor(random() * 60),
        0,
        0,
      );
      if (createdAt > now) continue;

      const staff = DEMO_STAFF[Math.floor(random() * DEMO_STAFF.length)];
      const lineCount = 1 + Math.floor(random() * 4);
      const lines: CartLine[] = [];

      for (let lineIndex = 0; lineIndex < lineCount; lineIndex += 1) {
        const menuItem = DEMO_MENU[Math.floor(random() * DEMO_MENU.length)];
        lines.push({
          id: `demo-line-${dayOffset}-${index}-${lineIndex}`,
          catalogItemId: menuItem.id,
          name: menuItem.name,
          unitPriceCents: menuItem.priceCents,
          quantity: 1 + Math.floor(random() * 3),
          taxable: true,
          modifiers: [],
        });
      }

      const subtotalCents = lines.reduce(
        (total, line) => total + line.unitPriceCents * line.quantity,
        0,
      );
      const taxCents = Math.round(subtotalCents * 0.115);
      const tipCents =
        random() < 0.34 ? Math.round(subtotalCents * 0.1) : 0;
      const paymentRoll = random();
      const paymentType: PaymentType =
        paymentRoll < 0.48
          ? "cash"
          : paymentRoll < 0.84
            ? "card"
            : "ath_movil";

      sales.push({
        id: `demo-${day.toISOString().slice(0, 10)}-${index}`,
        companyId: "demo-company",
        userId: staff.id,
        staffId: staff.id,
        terminalId: "terminal-1",
        locationId: "main",
        items: lines,
        subtotalCents,
        taxes: [
          { name: "IVA", percentage: 11.5, amountCents: taxCents },
        ],
        tipCents,
        totalCents: subtotalCents + taxCents + tipCents,
        paymentType,
        createdAt: createdAt.toISOString(),
      });
    }
  }

  return sales;
}

export function ReportsScreen() {
  const navigate = useNavigate();
  const locale = useI18n((s) => s.locale);
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const settings = useSettings((s) => s.settings);
  const money = (cents: number) => formatMoney(cents, locale);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [range, setRange] = useState<RangeKey>("7d");
  const [searchQuery, setSearchQuery] = useState("");
  const [isDemo, setIsDemo] = useState(true);
  const [loading, setLoading] = useState(true);
  const [invoiceLinks, setInvoiceLinks] = useState<Record<string, InvoiceLink>>(
    {},
  );
  const [receiptBusy, setReceiptBusy] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [reportTab, setReportTab] = useState<"ventas" | "costos">("ventas");
  const [trendMode, setTrendMode] = useState<"ventas" | "costo" | "margen">("ventas");
  const [stockItems, setStockItems] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [counts, setCounts] = useState<InventoryCount[]>([]);
  const [valuationNow, setValuationNow] = useState<InventoryValuation | null>(null);
  const [recipeMap, setRecipeMap] = useState<Record<string, import("@/lib/types").Recipe>>({});
  const [catalogItems, setCatalogItems] = useState<import("@/lib/types").CatalogItem[]>([]);

  async function onPrintReceipt(sale: SaleRecord) {
    setReceiptBusy(sale.id);
    try {
      await enqueueReceipt({ sale, storeName: session?.companyName ?? "" });
      toast.success(t("register.receiptQueued"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setReceiptBusy(null);
    }
  }

  const loadReports = useCallback(async () => {
    setLoading(true);
    const devMode = session?.devMode ?? false;
    try {
      const [remoteSales, remoteStaff, stock, moves, countRows, valNow, recs, cat] = await Promise.all([
        pos.listSales(500),
        pos.listStaff(),
        pos.listInventory(false).catch(() => [] as InventoryItem[]),
        pos.listStockMovements(null, 1000).catch(() => [] as StockMovement[]),
        pos.listInventoryCounts(60).catch(() => [] as InventoryCount[]),
        pos.inventoryValuation().catch(() => null),
        pos.listRecipes().catch(() => [] as import("@/lib/types").Recipe[]),
        pos.listCatalog(false).catch(() => [] as import("@/lib/types").CatalogItem[]),
      ]);
      setStockItems(stock);
      setMovements(moves);
      setCounts(countRows);
      setValuationNow(valNow);
      setRecipeMap(Object.fromEntries(recs.map((r) => [r.catalogItemId, r])));
      setCatalogItems(cat);
      const useRealSales = remoteSales.length > 0;
      // Sample data is a dev-mode convenience only; online terminals show the
      // truth, even when that truth is an empty day.
      const reportSales = useRealSales
        ? remoteSales
        : devMode
          ? createDemoSales()
          : [];

      setSales(reportSales);
      setStaff(remoteStaff);
      setIsDemo(!useRealSales && devMode);

      if (useRealSales) {
        const links: Record<string, InvoiceLink> = {};
        await Promise.all(
          remoteSales.slice(0, 50).map(async (sale) => {
            try {
              const link = await pos.getInvoiceLink(sale.id);
              if (link) links[sale.id] = link;
            } catch {
              // Missing invoice links are expected until a sale is invoiced.
            }
          }),
        );
        setInvoiceLinks(links);
      } else {
        setInvoiceLinks({});
      }
    } catch {
      setSales(devMode ? createDemoSales() : []);
      setStaff([]);
      setIsDemo(devMode);
      setInvoiceLinks({});
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const now = useMemo(() => new Date(), [sales, range]);
  const locationTimeZone = session?.locationTimezone ?? null;
  const rangeStart = useMemo(() => rangeStartFor(range, now, locationTimeZone), [range, now, locationTimeZone]);
  const filteredSales = useMemo(
    () => salesInRange(sales, rangeStart, now),
    [sales, rangeStart, now],
  );
  const [previousStart, previousEnd] = useMemo(
    () => previousRangeFor(range, now, locationTimeZone),
    [range, now, locationTimeZone],
  );
  const previousSales = useMemo(
    () => salesInRange(sales, previousStart, previousEnd),
    [sales, previousStart, previousEnd],
  );
  const summary = useMemo(() => summarize(filteredSales), [filteredSales]);
  const previousSummary = useMemo(
    () => summarize(previousSales),
    [previousSales],
  );
  const trend = useMemo(
    () => buildTrend(sales, range, locale, now, locationTimeZone),
    [sales, range, locale, now, locationTimeZone],
  );
  const topItems = useMemo(() => aggregateItems(filteredSales), [filteredSales]);
  const staffNames = useMemo(() => {
    const names = new Map(DEMO_STAFF.map((member) => [member.id, member.name]));
    for (const member of staff) names.set(member.id, member.name);
    return names;
  }, [staff]);
  const staffPerformance = useMemo(
    () => aggregateStaff(filteredSales, staffNames),
    [filteredSales, staffNames],
  );
  const discountSummary = useMemo(() => aggregateDiscounts(filteredSales), [filteredSales]);
  const stockById = useMemo(() => Object.fromEntries(stockItems.map((i) => [i.id, i])), [stockItems]);
  const searchedSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q === "") return filteredSales;
    return filteredSales.filter((sale) => {
      const cashier = (staffNames.get(sale.staffId) ?? sale.staffId).toLowerCase();
      const payment = sale.paymentType.toLowerCase();
      const items = sale.items.map((line) => line.name.toLowerCase()).join(" ");
      return (
        sale.id.toLowerCase().includes(q) ||
        cashier.includes(q) ||
        payment.includes(q) ||
        items.includes(q)
      );
    });
  }, [filteredSales, searchQuery, staffNames]);
  const recentSales = useMemo(
    () =>
      [...searchedSales]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 8),
    [searchedSales],
  );
  const paymentBreakdown = useMemo(() => {
    const total = Math.max(summary.revenueCents, 1);
    return PAYMENT_TYPES.map((paymentType) => {
      const matching = filteredSales.filter(
        (sale) => sale.paymentType === paymentType,
      );
      const amountCents = matching.reduce(
        (sum, sale) => sum + sale.totalCents,
        0,
      );
      return {
        type: paymentType,
        amountCents,
        orders: matching.length,
        share: (amountCents / total) * 100,
      };
    });
  }, [filteredSales, summary.revenueCents]);

  const currentName = session?.staffName || session?.companyName || "RDZ POS";

  // ---- Costos e inventario (Phase 1 data: no recipes needed) ----
  const rangeMoves = useMemo(() => {
    const startMs = rangeStart.getTime();
    const endMs = now.getTime();
    return movements.filter((m) => {
      const at = new Date(m.createdAt).getTime();
      return !Number.isNaN(at) && at >= startMs && at <= endMs;
    });
  }, [movements, rangeStart, now]);
  const rangeStartIso = rangeStart.toISOString();
  const nowIso = now.toISOString();
  const countCloses = useMemo(
    () => counts.map((c) => ({ periodEnd: c.periodEnd, closingValueCents: c.closingValueCents })),
    [counts],
  );
  const openingCents = useMemo(() => closingBefore(countCloses, rangeStartIso), [countCloses, rangeStartIso]);
  const closingCents = useMemo(() => {
    const inRange = counts.filter((c) => c.periodEnd > rangeStartIso && c.periodEnd <= nowIso);
    if (inRange.length > 0) {
      return inRange.reduce((a, b) => (a.periodEnd > b.periodEnd ? a : b)).closingValueCents;
    }
    return valuationNow?.inventoryValueCents ?? 0;
  }, [counts, rangeStartIso, nowIso, valuationNow]);
  const rangePurchasesCents = useMemo(
    () => rangeMoves.filter((m) => m.kind === "add").reduce((s, m) => s + Math.round(m.quantity * m.unitCostCents), 0),
    [rangeMoves],
  );
  const rangeWasteCents = useMemo(
    () => rangeMoves.filter((m) => m.kind === "waste").reduce((s, m) => s + Math.round(m.quantity * m.unitCostCents), 0),
    [rangeMoves],
  );
  const cogsCents = useMemo(
    () => cogsForRange({ openingCents, purchasesCents: rangePurchasesCents, closingCents, wasteCents: rangeWasteCents }),
    [openingCents, rangePurchasesCents, closingCents, rangeWasteCents],
  );
  const foodCostPct = summary.revenueCents > 0 ? (cogsCents / summary.revenueCents) * 100 : 0;
  const marginCents = summary.revenueCents - cogsCents;
  const waste = useMemo(() => topWasted(rangeMoves.map((m) => ({ kind: m.kind, itemId: m.itemId, quantity: m.quantity, unit: m.unit, unitCostCents: m.unitCostCents }))), [rangeMoves]);
  const wasteNames = useMemo(() => {
    const names = new Map(stockItems.map((i) => [i.id, i.name]));
    return waste.lines.map((l) => ({ ...l, name: names.get(l.itemId) ?? l.itemId, unit: stockItems.find((i) => i.id === l.itemId)?.unit ?? l.unit }));
  }, [waste, stockItems]);
  const purchases = useMemo(
    () => purchasesBySupplier(rangeMoves.map((m) => ({ kind: m.kind, quantity: m.quantity, unitCostCents: m.unitCostCents, vendor: m.vendor ?? null }))),
    [rangeMoves],
  );
  const lowStock = useMemo(() => buildOrderList(stockItems), [stockItems]);
  const costBuckets = useMemo(() => {
    const buckets = bucketRangeDays(range, now, locationTimeZone);
    return buckets.map((b) => ({ ...b, revenue: 0, cost: costInBucket(rangeMoves, b.start, b.end) }));
  }, [range, now, rangeMoves]);
  // Align revenue per bucket with the existing sales trend labels.
  const varianceTheoretical = useMemo(() => theoreticalUsage(filteredSales as unknown as { items: { catalogItemId: string; quantity: number }[] }[], recipeMap), [filteredSales, recipeMap]);

  const costTrend = useMemo(() => {
    const labels = trend.map((p) => p.label);
    return costBuckets.map((b, i) => ({
      label: b.label,
      fullLabel: b.fullLabel,
      revenue: trend[i]?.value ?? 0,
      cost: b.cost,
      margin: (trend[i]?.value ?? 0) - b.cost,
      _key: labels[i] ?? b.label,
    }));
  }, [costBuckets, trend]);
  const maxTrendValue = Math.max(...trend.map((point) => point.value), 1);
  const rangeLabel =
    t(RANGE_OPTIONS.find((option) => option.key === range)?.label ?? "reports.last7");
  const kpiCards = [
    {
      label: "reports.grossSales",
      value: money(summary.revenueCents),
      icon: DollarSign,
      tone: "bg-orange-50 text-orange-600",
      delta: deltaPercent(summary.revenueCents, previousSummary.revenueCents),
    },
    {
      label: "reports.orders",
      value: String(summary.orders),
      icon: ShoppingBag,
      tone: "bg-blue-50 text-blue-600",
      delta: deltaPercent(summary.orders, previousSummary.orders),
    },
    {
      label: "reports.avgTicket",
      value: money(summary.averageCents),
      icon: ReceiptText,
      tone: "bg-violet-50 text-violet-600",
      delta: deltaPercent(
        summary.averageCents,
        previousSummary.averageCents,
      ),
    },
    {
      label: "reports.itemsSold",
      value: String(summary.items),
      icon: Package,
      tone: "bg-green-50 text-green-600",
      delta: deltaPercent(summary.items, previousSummary.items),
    },
  ];

  const exportCsv = async () => {
    if (exporting) return;
    if (searchedSales.length === 0) {
      toast.info(t("reports.nothingToExport"));
      return;
    }
    setExporting(true);
    try {
      const header = [
        t("reports.order"),
        t("reports.date"),
        t("reports.cashier"),
        t("reports.payment"),
        t("reports.items"),
        t("reports.itemDetails"),
        t("register.subtotal"),
        t("reports.taxBreakdown"),
        t("reports.taxTotal"),
        t("register.tip"),
        t("reports.total"),
        t("reports.invoiceStatus"),
        t("reports.invoiceId"),
        t("reports.tab"),
      ];
      const rows = salesToRows(searchedSales, {
        cashierName: (sale) => staffNames.get(sale.staffId) ?? sale.staffId,
        paymentLabel: (sale) => t(PAYMENT_META[sale.paymentType].label),
        invoiceLink: (sale) => invoiceLinks[sale.id],
        invoiceStatus: (sale, link) => {
          if (link) return t("reports.invoiced");
          if (!sale.id.startsWith("demo-")) return t("reports.pendingClose");
          return t("reports.sampleData");
        },
      });
      const csv = "\uFEFF" + toCsvContent([header, ...rows]);
      const day = new Date().toISOString().slice(0, 10);
      const fileName = `rdz-sales-${day}-${range}.csv`;
      if (isTauri()) {
        const { save } = await import("@tauri-apps/plugin-dialog");
        let path: string | null;
        try {
          path = await save({
            title: t("reports.exportCsv"),
            defaultPath: fileName,
            filters: [{ name: "CSV", extensions: ["csv"] }],
          });
        } catch (err) {
          throw new Error(
            `Save dialog failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        if (!path) {
          toast.info(t("reports.exportCancelled"));
          return;
        }
        if (!path.toLowerCase().endsWith(".csv")) path += ".csv";
        const short = path.split(/[/\\]/).pop() ?? fileName;
        toast.info(`Writing ${short}...`);
        let bytes: number;
        try {
          bytes = await pos.saveTextFile(path, csv);
        } catch (err) {
          throw new Error(
            `Write failed (${path}): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        toast.success(t("reports.exportedTo", { file: `${short} (${bytes} B)` }));
      } else {
        const url = URL.createObjectURL(
          new Blob([csv], { type: "text/csv;charset=utf-8;" }),
        );
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        toast.success(t("reports.exported"));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const exportCostCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const header = [t("reports.csvSection"), t("reports.csvDetail"), t("reports.csvAmount")];
      const rows: string[][] = [
        [t("reports.csvSummary"), t("reports.grossSales"), (summary.revenueCents / 100).toFixed(2)],
        [t("reports.csvSummary"), t("reports.cogs"), (cogsCents / 100).toFixed(2)],
        [t("reports.csvSummary"), t("reports.foodCostPct"), `${foodCostPct.toFixed(1)}%`],
        [t("reports.csvSummary"), t("reports.grossMargin"), (marginCents / 100).toFixed(2)],
        [t("reports.csvSummary"), t("reports.inventoryValueNow"), ((valuationNow?.inventoryValueCents ?? 0) / 100).toFixed(2)],
        ...wasteNames.slice(0, 10).map((w) => [
          t("reports.wastePanel"),
          `${w.name} (${w.quantity} ${w.unit})`,
          (w.valueCents / 100).toFixed(2),
        ]),
        ...lowStock
          .flatMap((g) => g.lines.map((l) => ({ group: g.supplier, line: l })))
          .slice(0, 10)
          .map(({ line: l }) => [
            t("reports.lowStockPanel"),
            `${l.name} (${t("catalog.onHandPar", { onHand: l.onHand, par: l.par, unit: l.unit })})`,
            `${l.suggested} ${l.unit}`,
          ]),
        ...purchases.suppliers.map((s) => [
          t("reports.purchasesPanel"),
          `${s.vendor ?? t("reports.noVendor")} (${s.lines})`,
          (s.valueCents / 100).toFixed(2),
        ]),
      ];
      const csv = "﻿" + toCsvContent([header, ...rows]);
      const day = new Date().toISOString().slice(0, 10);
      const fileName = `rdz-costs-${day}-${range}.csv`;
      if (isTauri()) {
        const { save } = await import("@tauri-apps/plugin-dialog");
        let path: string | null;
        try {
          path = await save({
            title: t("reports.exportCostCsv"),
            defaultPath: fileName,
            filters: [{ name: "CSV", extensions: ["csv"] }],
          });
        } catch (err) {
          throw new Error(`Save dialog failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (!path) {
          toast.info(t("reports.exportCancelled"));
          return;
        }
        if (!path.toLowerCase().endsWith(".csv")) path += ".csv";
        const short = path.split(/[/\\]/).pop() ?? fileName;
        toast.info(`Writing ${short}...`);
        const bytes = await pos.saveTextFile(path, csv);
        toast.success(t("reports.exportedTo", { file: `${short} (${bytes} B)` }));
      } else {
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        toast.success(t("reports.costExported"));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="h-20 bg-white border-b border-gray-200 px-4 flex items-center justify-between shrink-0">
        <div className="flex items-center flex-1 max-w-2xl">
          <div className="relative w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5" />
            <Input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t("reports.searchPlaceholder")}
              className="w-full pl-10 pr-4 py-2 bg-gray-100 border border-transparent rounded-lg focus:bg-white focus:border-orange-300 transition-all outline-none"
            />
          </div>
        </div>

        <div className="flex items-center gap-4 ml-4">
          <Button
            variant="ghost"
            onClick={() => void loadReports()}
            disabled={loading}
            className="p-2 text-gray-500 hover:bg-gray-100 rounded-full"
          >
            <RefreshCw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
          </Button>

          <div className="flex items-center gap-3 bg-white px-4 py-2 border border-gray-100 rounded-xl shadow-sm">
            <span className="w-10 h-10 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center text-sm font-bold border-2 border-orange-50">
              {initialsOf(currentName)}
            </span>
            <div className="flex flex-col justify-center">
              <span className="text-sm font-bold text-gray-900 leading-none">
                {currentName}
              </span>
              <span className="text-[10px] text-gray-400 uppercase tracking-wider font-medium mt-0.5">
                {t("reports.cashier")}
              </span>
            </div>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto bg-gray-50 p-6">
        <div className="mx-auto max-w-7xl space-y-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-extrabold text-gray-900">
                  {t("reports.title")}
                </h1>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                    isDemo
                      ? "border-blue-100 bg-blue-50 text-blue-700"
                      : "border-green-100 bg-green-50 text-green-700"
                  }`}
                >
                  {isDemo ? t("reports.sampleData") : t("reports.localSales")}
                </span>
              </div>
              <p className="mt-1 text-sm text-gray-400">
                {t("reports.salesPerformanceFor", { period: rangeLabel.toLowerCase() })}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white p-1 shadow-sm">
                {(
                  [
                    { key: "ventas", label: "reports.ventasTab" },
                    { key: "costos", label: "reports.costosTab" },
                  ] as const
                ).map((tab) => (
                  <Button
                    key={tab.key}
                    variant="ghost"
                    onClick={() => setReportTab(tab.key)}
                    className={`h-auto rounded-lg px-3 py-1.5 text-xs font-bold ${
                      reportTab === tab.key
                        ? "bg-orange-500 text-white hover:bg-orange-600 hover:text-white"
                        : "text-gray-500 hover:bg-gray-50 hover:text-gray-800"
                    }`}
                  >
                    {t(tab.label)}
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white p-1 shadow-sm">
                {RANGE_OPTIONS.map((option) => (
                  <Button
                    key={option.key}
                    variant="ghost"
                    onClick={() => setRange(option.key)}
                    className={`h-auto rounded-lg px-3 py-1.5 text-xs font-bold ${
                      range === option.key
                        ? "bg-orange-500 text-white hover:bg-orange-600 hover:text-white"
                        : "text-gray-500 hover:bg-gray-50 hover:text-gray-800"
                    }`}
                  >
                    {t(option.label)}
                  </Button>
                ))}
              </div>
              <Button
                variant="ghost"
                onClick={() => void exportCsv()}
                disabled={exporting}
                title={
                  searchedSales.length === 0
                    ? t("reports.nothingToExport")
                    : t("reports.exportCsv")
                }
                className="h-auto rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-bold text-gray-700 shadow-sm hover:bg-gray-50"
              >
                <Download className="w-4 h-4" />{" "}
                {exporting ? t("settings.exporting") : t("reports.exportCsv")}
              </Button>
            </div>
          </div>

          {reportTab === "ventas" ? (
          <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {kpiCards.map(({ label, value, icon: Icon, tone, delta }) => (
              <div
                key={label}
                className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-gray-400">
                      {t(label as DictKey)}
                    </p>
                    <p className="mt-2 text-2xl font-extrabold text-gray-900">
                      {value}
                    </p>
                  </div>
                  <span
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tone}`}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                </div>
                <div className="mt-4 flex items-center gap-1 text-xs">
                  {delta === null ? (
                    <span className="text-gray-400">{t("reports.noPrevious")}</span>
                  ) : (
                    <>
                      <span
                        className={`inline-flex items-center gap-0.5 font-bold ${
                          delta >= 0 ? "text-green-600" : "text-red-500"
                        }`}
                      >
                        {delta >= 0 ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        {Math.abs(delta).toFixed(1)}%
                      </span>
                      <span className="text-gray-400">{t("reports.vsPrevious")}</span>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm xl:col-span-2">
              <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">
                    {t("reports.salesTrend")}
                  </h2>
                  <p className="text-xs text-gray-400">
                    {t("reports.revenueGrouped", { group: range === "today" ? t("reports.timeOfDay") : t("reports.day") })}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-extrabold text-gray-900">
                    {money(summary.revenueCents)}
                  </p>
                  <p className="text-[11px] text-gray-400">
                    {summary.orders} orders
                  </p>
                </div>
              </div>

              <div className="flex h-52 items-end gap-1.5">
                {trend.map((point, index) => {
                  const height =
                    point.value > 0
                      ? Math.max(6, (point.value / maxTrendValue) * 100)
                      : 2;
                  return (
                    <div
                      key={`${point.label}-${index}`}
                      className="group flex h-full min-w-0 flex-1 items-end"
                      title={`${point.fullLabel}: ${money(point.value)}`}
                    >
                      <div
                        className="w-full rounded-t-md bg-linear-to-t from-orange-500 to-orange-300 transition-colors group-hover:from-orange-600 group-hover:to-orange-400"
                        style={{ height: `${height}%` }}
                      />
                    </div>
                  );
                })}
              </div>

              <div className="mt-2 flex gap-1.5 border-t border-gray-100 pt-2">
                {trend.map((point, index) => {
                  const labelEvery = Math.max(Math.ceil(trend.length / 7), 1);
                  const showLabel =
                    trend.length <= 8 ||
                    index === 0 ||
                    index === trend.length - 1 ||
                    index % labelEvery === 0;
                  return (
                    <span
                      key={`${point.label}-label-${index}`}
                      className={`min-w-0 flex-1 truncate text-center text-[10px] ${
                        showLabel ? "text-gray-400" : "text-transparent"
                      }`}
                    >
                      {point.label}
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <div className="mb-5">
                <h2 className="text-lg font-bold text-gray-900">
                  {t("reports.paymentMix")}
                </h2>
                <p className="text-xs text-gray-400">
                  {t("reports.paymentHow")}
                </p>
              </div>

              <div className="space-y-5">
                {paymentBreakdown.map(({ type, amountCents, orders, share }) => {
                  const meta = PAYMENT_META[type];
                  return (
                    <div key={type}>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-gray-800">
                            {t(meta.label)}
                          </p>
                          <p className="text-[10px] text-gray-400">
                            {orders} orders
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-bold text-gray-900">
                            {money(amountCents)}
                          </p>
                          <p className="text-[10px] text-gray-400">
                            {share.toFixed(1)}%
                          </p>
                        </div>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                        <div
                          className={`h-full rounded-full ${meta.bar}`}
                          style={{ width: `${Math.min(share, 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-6 rounded-xl border border-orange-100 bg-orange-50/60 p-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-orange-600">
                  {t("reports.totalCollected")}
                </p>
                <p className="mt-1 text-xl font-extrabold text-gray-900">
                  {money(summary.revenueCents)}
                </p>
              </div>
            </div>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">
                    {t("reports.topSelling")}
                  </h2>
                  <p className="text-xs text-gray-400">
                    {t("reports.rankedByRevenue")}
                  </p>
                </div>
                <CalendarDays className="h-5 w-5 text-gray-300" />
              </div>

              {topItems.length === 0 ? (
                <EmptyPanel label={t("reports.emptyItems")} />
              ) : (
                <div className="divide-y divide-gray-100">
                  {topItems.map((item, index) => {
                    const maxRevenue = topItems[0]?.revenueCents || 1;
                    return (
                      <div
                        key={item.name}
                        className="flex items-center gap-3 py-3"
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-orange-50 text-xs font-extrabold text-orange-600">
                          {index + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-3">
                            <p className="truncate text-sm font-bold text-gray-800">
                              {item.name}
                            </p>
                            <p className="shrink-0 text-sm font-bold text-gray-900">
                              {money(item.revenueCents)}
                            </p>
                          </div>
                          <div className="mt-1.5 flex items-center gap-3">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100">
                              <div
                                className="h-full rounded-full bg-orange-400"
                                style={{
                                  width: `${Math.max(
                                    6,
                                    (item.revenueCents / maxRevenue) * 100,
                                  )}%`,
                                }}
                              />
                            </div>
                            <span className="shrink-0 text-[10px] text-gray-400">
                              {item.quantity} sold
                            </span>
                            {(() => {
                              const cat = catalogItems.find((c) => c.name === item.name);
                              const recipe = cat ? recipeMap[cat.id] : undefined;
                              if (!recipe || recipe.lines.length === 0) return null;
                              let cost: number | null = 0;
                              for (const l of recipe.lines) {
                                const st = stockById[l.stockItemId];
                                if (!st) { cost = null; break; }
                                cost! += Math.round(l.quantity * st.unitCostCents);
                              }
                              if (cost === null) return null;
                              const margin = Math.round(item.revenueCents / Math.max(item.quantity,1) - cost);
                              return (
                                <span className="shrink-0 text-[10px] font-bold text-emerald-600">
                                  {cost !== null ? `cost ${money(cost)} · margin ${money(margin)}` : ""}
                                </span>
                              );
                            })()}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <div className="mb-4">
                <h2 className="text-lg font-bold text-gray-900">
                  {t("reports.staffPerformance")}
                </h2>
                <p className="text-xs text-gray-400">
                  {t("reports.staffHow")}
                </p>
              </div>

              {staffPerformance.length === 0 ? (
                <EmptyPanel label={t("reports.emptyStaff")} />
              ) : (
                <div className="divide-y divide-gray-100">
                  {staffPerformance.map((member) => (
                    <div
                      key={member.id}
                      className="flex items-center gap-3 py-3"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-bold text-gray-600">
                        {initialsOf(member.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-3">
                          <p className="truncate text-sm font-bold text-gray-800">
                            {member.name}
                          </p>
                          <p className="shrink-0 text-sm font-bold text-gray-900">
                            {money(member.revenueCents)}
                          </p>
                        </div>
                        <p className="text-[10px] text-gray-400">
                          {member.orders} orders ·{" "}
                          {money(
                            Math.round(member.revenueCents / member.orders),
                          )}{" "}
                          avg
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-lg font-bold text-gray-900">{t("reports.discountsTitle")}</h2>
              <span className="text-lg font-bold text-gray-900">
                {discountSummary.totalCents > 0 ? `−${money(discountSummary.totalCents)}` : money(0)}
              </span>
            </div>
            {discountSummary.totalCents === 0 ? (
              <EmptyPanel label={t("reports.discountsEmpty")} />
            ) : (
              <div className="grid md:grid-cols-2 gap-6">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-2">{t("reports.discountsByReason")}</h3>
                  <div className="divide-y divide-gray-100">
                    {discountSummary.byReason.map((b) => (
                      <div key={b.key} className="flex items-center justify-between py-2 text-sm">
                        <span className="text-gray-700 truncate">{b.label} <span className="text-gray-400">×{b.count}</span></span>
                        <span className="font-bold text-gray-900 shrink-0">−{money(b.amountCents)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-2">{t("reports.discountsByStaff")}</h3>
                  <div className="divide-y divide-gray-100">
                    {discountSummary.byStaff.map((b) => (
                      <div key={b.key} className="flex items-center justify-between py-2 text-sm">
                        <span className="text-gray-700 truncate">{staffNames.get(b.key) ?? b.label} <span className="text-gray-400">×{b.count}</span></span>
                        <span className="font-bold text-gray-900 shrink-0">−{money(b.amountCents)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 p-5">
              <div>
                <h2 className="text-lg font-bold text-gray-900">
                  {t("reports.recentTransactions")}
                </h2>
                <p className="text-xs text-gray-400">
                  {t("reports.latestWithin")}
                </p>
              </div>
              <span className="rounded-full bg-gray-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {searchedSales.length} total
              </span>
            </div>

            {recentSales.length === 0 ? (
              <EmptyPanel label={t("reports.emptyTransactions")} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] text-sm">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50/70 text-left text-[10px] uppercase tracking-wider text-gray-400">
                      <th className="px-5 py-3 font-bold">{t("reports.order")}</th>
                      <th className="px-4 py-3 font-bold">{t("reports.dateTime")}</th>
                      <th className="px-4 py-3 font-bold">{t("reports.cashier")}</th>
                      <th className="px-4 py-3 font-bold">{t("reports.payment")}</th>
                      <th className="px-4 py-3 font-bold">{t("reports.items")}</th>
                      <th className="px-4 py-3 text-right font-bold">{t("reports.total")}</th>
                      <th className="px-5 py-3 text-right font-bold">
                        {t("reports.status")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentSales.map((sale) => {
                      const isRealSale = !sale.id.startsWith("demo-");
                      const invoice = invoiceLinks[sale.id];
                      const itemCount = sale.items.reduce(
                        (total, line) => total + line.quantity,
                        0,
                      );

                      return (
                        <tr
                          key={sale.id}
                          className="border-b border-gray-50 last:border-0 hover:bg-gray-50/40"
                        >
                          <td className="px-5 py-3 font-bold text-gray-800">
                            {sale.id.slice(0, 8)}
                          </td>
                          <td className="px-4 py-3 text-gray-500">
                            {formatDateTime(sale.createdAt, settings.dateFormat, locale)}
                          </td>
                          <td className="px-4 py-3 text-gray-600">
                            {staffNames.get(sale.staffId) ??
                              `Staff ${sale.staffId.slice(0, 4)}`}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                                PAYMENT_META[sale.paymentType].chip
                              }`}
                            >
                              {t(PAYMENT_META[sale.paymentType].label)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-gray-600">
                            {itemCount}
                          </td>
                          <td className="px-4 py-3 text-right font-bold text-gray-900">
                            {money(sale.totalCents)}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <div className="flex items-center justify-end gap-2">
                              {invoice ? (
                                <span className="inline-flex rounded-full bg-green-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-green-700">
                                  {t("reports.invoiced")}
                                </span>
                              ) : isRealSale ? (
                                <span
                                  className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-600"
                                  title={t("reports.includedDailyInvoice")}
                                >
                                  {t("reports.pendingClose")}
                                </span>
                              ) : (
                                <span className="inline-flex rounded-full bg-gray-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-gray-500">
                                  {t("reports.completed")}
                                </span>
                              )}
                              {isRealSale ? (
                                <>
                                  <Button
                                    variant="outline"
                                    disabled={receiptBusy === sale.id}
                                    onClick={() => void onPrintReceipt(sale)}
                                    className="h-auto rounded-lg border-gray-200 px-2 py-1 text-[10px] font-bold text-gray-600 hover:bg-gray-50 flex items-center gap-1"
                                    title={t("reports.printReceipt")}
                                  >
                                    <ReceiptText className="w-3.5 h-3.5" />
                                    {receiptBusy === sale.id ? "..." : t("reports.receipt")}
                                  </Button>
                                  <Button
                                    variant="outline"
                                    onClick={() => navigate("/reversals", { state: { refundSaleId: sale.id } })}
                                    className="h-auto rounded-lg border-gray-200 px-2 py-1 text-[10px] font-bold text-orange-600 hover:bg-orange-50 flex items-center gap-1"
                                    title={t("refunds.newRefund")}
                                  >
                                    {t("refunds.newRefund")}
                                  </Button>
                                </>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          </div>
          ) : (
            <CostosPanel
              t={t}
              money={money}
              cogsCents={cogsCents}
              foodCostPct={foodCostPct}
              marginCents={marginCents}
              inventoryValueCents={valuationNow?.inventoryValueCents ?? 0}
              trend={costTrend}
              trendMode={trendMode}
              onTrendMode={setTrendMode}
              waste={waste}
              wasteNames={wasteNames}
              purchases={purchases}
              varianceMap={varianceTheoretical}
              stockById={stockById}
              lowStock={lowStock}
              onExport={() => void exportCostCsv()}
              exporting={exporting}
            />
          )}
          </div>
        </div>
      </div>
  );
}

function CostosPanel(props: {
  t: (key: DictKey, vars?: Record<string, string | number>) => string;
  money: (cents: number) => string;
  cogsCents: number;
  foodCostPct: number;
  marginCents: number;
  inventoryValueCents: number;
  trend: { label: string; fullLabel: string; revenue: number; cost: number; margin: number }[];
  trendMode: "ventas" | "costo" | "margen";
  onTrendMode: (mode: "ventas" | "costo" | "margen") => void;
  waste: { totalCents: number };
  wasteNames: { name: string; quantity: number; unit: string; valueCents: number }[];
  purchases: { totalCents: number; suppliers: { vendor: string | null; valueCents: number; lines: number }[] };
  varianceMap: Record<string, number>;
  stockById: Record<string, import("@/lib/types").InventoryItem>;
  lowStock: { supplier: string | null; lines: { itemId: string; name: string; unit: string; onHand: number; par: number; suggested: number }[] }[];
  onExport: () => void;
  exporting: boolean;
}) {
  const {
    t, money, cogsCents, foodCostPct, marginCents, inventoryValueCents,
    trend, trendMode, onTrendMode, waste, wasteNames,
    purchases, varianceMap, stockById, lowStock, onExport, exporting,
  } = props;
  const wasteTotalCents = waste.totalCents;
  const wasteLines = wasteNames;
  const purchasesTotalCents = purchases.totalCents;
  const purchasesSuppliers = purchases.suppliers;
  const lowStockGroups = lowStock;
  const activeValue = (p: { revenue: number; cost: number; margin: number }) =>
    trendMode === "ventas" ? p.revenue : trendMode === "costo" ? p.cost : p.margin;
  const maxTrend = Math.max(...trend.map((p) => Math.abs(activeValue(p))), 1);
  const cards = [
    { label: "reports.cogs", value: money(cogsCents), sub: t("reports.cogsHint") },
    { label: "reports.foodCostPct", value: `${foodCostPct.toFixed(1)}%`, sub: `${t("reports.cogs")} / ${t("reports.grossSales")}` },
    { label: "reports.grossMargin", value: money(marginCents), sub: `${t("reports.grossSales")} − ${t("reports.cogs")}` },
    { label: "reports.inventoryValueNow", value: money(inventoryValueCents), sub: t("reports.localSales") },
  ];
  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onExport}
          disabled={exporting}
          className="h-auto rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-bold text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-50"
        >
          <Download className="w-4 h-4 inline mr-1" />
          {exporting ? t("settings.exporting") : t("reports.exportCostCsv")}
        </button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ label, value, sub }) => (
          <div key={label} className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wider text-gray-400">{t(label as DictKey)}</p>
            <p className="mt-2 text-2xl font-extrabold text-gray-900">{value}</p>
            <p className="mt-4 text-xs text-gray-400">{sub}</p>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-gray-900">{t("reports.salesTrend")}</h2>
            <p className="text-xs text-gray-400">{t("reports.paymentHow")}</p>
          </div>
          <div className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white p-1 shadow-sm">
            {(
              [
                { key: "ventas", label: "reports.trendVentas" },
                { key: "costo", label: "reports.trendCosto" },
                { key: "margen", label: "reports.trendMargen" },
              ] as const
            ).map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => onTrendMode(option.key)}
                className={`h-auto rounded-lg px-3 py-1.5 text-xs font-bold ${
                  trendMode === option.key
                    ? "bg-orange-500 text-white hover:bg-orange-600 hover:text-white"
                    : "text-gray-500 hover:bg-gray-50 hover:text-gray-800"
                }`}
              >
                {t(option.label)}
              </button>
            ))}
          </div>
        </div>
        <div className="flex h-52 items-end gap-1.5">
          {trend.map((point, index) => {
            const value = activeValue(point);
            const height = Math.abs(value) > 0 ? Math.max(6, (Math.abs(value) / maxTrend) * 100) : 2;
            return (
              <div
                key={`${point.label}-${index}`}
                className="group flex h-full min-w-0 flex-1 items-end"
                title={`${point.fullLabel}: ${money(Math.round(value))}`}
              >
                <div
                  className={`w-full rounded-t-md transition-colors ${
                    trendMode === "margen" && value < 0
                      ? "bg-linear-to-t from-red-500 to-red-300"
                      : trendMode === "costo"
                        ? "bg-linear-to-t from-amber-500 to-amber-300"
                        : "bg-linear-to-t from-orange-500 to-orange-300"
                  }`}
                  style={{ height: `${height}%` }}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold text-gray-900">{t("reports.wastePanel")}</h2>
          <p className="text-xs text-gray-400">{t("reports.wasteHint")}</p>
          <p className="mt-2 text-xl font-extrabold text-red-600">{money(wasteTotalCents)}</p>
          {wasteLines.length === 0 ? (
            <p className="mt-3 text-sm text-gray-400">{t("reports.noWaste")}</p>
          ) : (
            <ul className="mt-3 divide-y divide-gray-100">
              {wasteLines.slice(0, 5).map((w) => (
                <li key={w.name} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="truncate font-medium text-gray-800">
                    {w.name} <span className="text-xs text-gray-400">· {w.quantity} {w.unit}</span>
                  </span>
                  <span className="shrink-0 font-bold text-gray-900">{money(w.valueCents)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold text-gray-900">{t("reports.lowStockPanel")}</h2>
          <p className="text-xs text-gray-400">{t("reports.lowStockHint")}</p>
          {lowStockGroups.length === 0 ? (
            <p className="mt-3 text-sm text-gray-400">{t("catalog.orderEmpty")}</p>
          ) : (
            <ul className="mt-3 max-h-64 space-y-3 overflow-y-auto">
              {lowStockGroups.slice(0, 3).map((group) => (
                <li key={group.supplier ?? "-"}>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    {group.supplier ?? t("reports.noVendor")}
                  </p>
                  <ul className="divide-y divide-gray-100">
                    {group.lines.slice(0, 6).map((l) => (
                      <li key={l.itemId} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                        <span className="truncate text-gray-700">
                          {l.name} <span className="text-xs text-gray-400">· {l.onHand}/{l.par} {l.unit}</span>
                        </span>
                        <span className="shrink-0 rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-700">
                          +{l.suggested} {l.unit}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold text-gray-900">Variance · theoretical vs stock</h2>
          <p className="text-xs text-gray-400">Theoretical usage from recipes in this period.</p>
          {Object.keys(varianceMap).length === 0 ? (
            <p className="mt-3 text-sm text-gray-400">No recipe usage in this period.</p>
          ) : (
            <ul className="mt-3 divide-y divide-gray-100">
              {Object.entries(varianceMap).slice(0,5).map(([id, qty]) => {
                const st = stockById[id];
                return (
                  <li key={id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="truncate font-medium text-gray-800">{st?.name ?? id}</span>
                    <span className="shrink-0 text-gray-600">{qty.toFixed(2)} {st?.unit ?? ""}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold text-gray-900">{t("reports.purchasesPanel")}</h2>
          <p className="text-xs text-gray-400">{t("reports.purchasesHint")}</p>
          <p className="mt-2 text-xl font-extrabold text-gray-900">{money(purchasesTotalCents)}</p>
          {purchasesSuppliers.length === 0 ? (
            <p className="mt-3 text-sm text-gray-400">{t("reports.noPurchases")}</p>
          ) : (
            <ul className="mt-3 divide-y divide-gray-100">
              {purchasesSuppliers.slice(0, 5).map((s) => (
                <li key={s.vendor ?? "-"} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="truncate font-medium text-gray-800">
                    {s.vendor ?? t("reports.noVendor")}{" "}
                    <span className="text-xs text-gray-400">· {s.lines}</span>
                  </span>
                  <span className="shrink-0 font-bold text-gray-900">{money(s.valueCents)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function EmptyPanel({ label }: { label: string }) {
  return (
    <div className="flex min-h-32 items-center justify-center rounded-xl border border-dashed border-gray-200 bg-gray-50/50 p-6 text-center text-sm text-gray-400">
      {label}
    </div>
  );
}
