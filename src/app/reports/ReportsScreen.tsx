import { useCallback, useEffect, useMemo, useState } from "react";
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
import { useI18n } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { enqueueReceipt } from "@/lib/print/kitchen";
import { pos } from "@/lib/tauri";
import type {
  CartLine,
  InvoiceLink,
  PaymentType,
  SaleRecord,
  StaffRecord,
} from "@/lib/types";
import { useSession } from "@/store/session";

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

const RANGE_OPTIONS: { key: RangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "month", label: "This month" },
];

const PAYMENT_TYPES: PaymentType[] = ["cash", "card", "ath_movil"];

const PAYMENT_META: Record<
  PaymentType,
  { label: string; bar: string; chip: string }
> = {
  cash: {
    label: "Cash",
    bar: "bg-green-500",
    chip: "bg-green-50 text-green-700 border-green-100",
  },
  card: {
    label: "Card",
    bar: "bg-blue-500",
    chip: "bg-blue-50 text-blue-700 border-blue-100",
  },
  ath_movil: {
    label: "ATH Movil",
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

function rangeStartFor(key: RangeKey, now: Date): Date {
  const start = startOfDay(now);
  if (key === "today") return start;

  if (key === "month") {
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }

  start.setDate(start.getDate() - (key === "7d" ? 6 : 29));
  return start;
}

function previousRangeFor(key: RangeKey, now: Date): [Date, Date] {
  const start = rangeStartFor(key, now);

  if (key === "today") {
    const previousStart = new Date(start);
    previousStart.setDate(previousStart.getDate() - 1);
    return [previousStart, start];
  }

  const days = key === "7d" ? 7 : key === "30d" ? 30 : Math.max(now.getDate(), 1);
  const previousStart = new Date(start);
  previousStart.setDate(previousStart.getDate() - days);
  return [previousStart, start];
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
): TrendPoint[] {
  const language = locale === "es" ? "es" : "en";

  if (key === "today") {
    return [0, 4, 8, 12, 16, 20].map((hour) => {
      const start = new Date(now);
      start.setHours(hour, 0, 0, 0);
      const end = new Date(start);
      end.setHours(hour + 4, 0, 0, 0);
      const label = start.toLocaleTimeString(language, { hour: "numeric" });

      return {
        label,
        fullLabel: `${label} - ${end.toLocaleTimeString(language, { hour: "numeric" })}`,
        value: salesInRange(sales, start, end).reduce(
          (total, sale) => total + sale.totalCents,
          0,
        ),
      };
    });
  }

  const points: TrendPoint[] = [];
  const cursor = rangeStartFor(key, now);

  while (cursor <= now) {
    const next = new Date(cursor);
    next.setDate(next.getDate() + 1);
    const label = cursor.toLocaleDateString(language, {
      month: "short",
      day: "numeric",
    });

    points.push({
      label,
      fullLabel: cursor.toLocaleDateString(language, {
        weekday: "short",
        month: "short",
        day: "numeric",
      }),
      value: salesInRange(sales, cursor, next).reduce(
        (total, sale) => total + sale.totalCents,
        0,
      ),
    });

    cursor.setDate(cursor.getDate() + 1);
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

function formatDateTime(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "--";

  return date.toLocaleString(locale === "es" ? "es" : "en", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ReportsScreen() {
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const money = (cents: number) => formatMoney(cents, locale);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [range, setRange] = useState<RangeKey>("7d");
  const [isDemo, setIsDemo] = useState(true);
  const [loading, setLoading] = useState(true);
  const [invoiceLinks, setInvoiceLinks] = useState<Record<string, InvoiceLink>>(
    {},
  );
  const [receiptBusy, setReceiptBusy] = useState<string | null>(null);

  async function onPrintReceipt(sale: SaleRecord) {
    setReceiptBusy(sale.id);
    try {
      await enqueueReceipt({ sale, storeName: session?.companyName ?? "" });
      toast.success("Receipt queued for printing");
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
      const [remoteSales, remoteStaff] = await Promise.all([
        pos.listSales(500),
        pos.listStaff(),
      ]);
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
  const rangeStart = useMemo(() => rangeStartFor(range, now), [range, now]);
  const filteredSales = useMemo(
    () => salesInRange(sales, rangeStart, now),
    [sales, rangeStart, now],
  );
  const [previousStart, previousEnd] = useMemo(
    () => previousRangeFor(range, now),
    [range, now],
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
    () => buildTrend(sales, range, locale, now),
    [sales, range, locale, now],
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
  const recentSales = useMemo(
    () =>
      [...filteredSales]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 8),
    [filteredSales],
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
  const maxTrendValue = Math.max(...trend.map((point) => point.value), 1);
  const rangeLabel =
    RANGE_OPTIONS.find((option) => option.key === range)?.label ?? "7 days";
  const kpiCards = [
    {
      label: "Gross sales",
      value: money(summary.revenueCents),
      icon: DollarSign,
      tone: "bg-orange-50 text-orange-600",
      delta: deltaPercent(summary.revenueCents, previousSummary.revenueCents),
    },
    {
      label: "Orders",
      value: String(summary.orders),
      icon: ShoppingBag,
      tone: "bg-blue-50 text-blue-600",
      delta: deltaPercent(summary.orders, previousSummary.orders),
    },
    {
      label: "Average ticket",
      value: money(summary.averageCents),
      icon: ReceiptText,
      tone: "bg-violet-50 text-violet-600",
      delta: deltaPercent(
        summary.averageCents,
        previousSummary.averageCents,
      ),
    },
    {
      label: "Items sold",
      value: String(summary.items),
      icon: Package,
      tone: "bg-green-50 text-green-600",
      delta: deltaPercent(summary.items, previousSummary.items),
    },
  ];

  const exportCsv = () => {
    if (filteredSales.length === 0) return;

    const header = [
      "Order",
      "Date",
      "Cashier",
      "Payment",
      "Items",
      "Subtotal",
      "Tax",
      "Tip",
      "Total",
    ];
    const rows = filteredSales.map((sale) => {
      const itemCount = sale.items.reduce(
        (total, line) => total + line.quantity,
        0,
      );
      const taxCents = sale.taxes.reduce(
        (total, tax) => total + tax.amountCents,
        0,
      );
      return [
        sale.id,
        sale.createdAt,
        staffNames.get(sale.staffId) ?? sale.staffId,
        PAYMENT_META[sale.paymentType].label,
        itemCount,
        (sale.subtotalCents / 100).toFixed(2),
        (taxCents / 100).toFixed(2),
        (sale.tipCents / 100).toFixed(2),
        (sale.totalCents / 100).toFixed(2),
      ];
    });
    const csv = [header, ...rows]
      .map((row) =>
        row
          .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
          .join(","),
      )
      .join("\n");
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8;" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `rdz-sales-${range}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    toast.success("Sales report exported");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="h-20 bg-white border-b border-gray-200 px-4 flex items-center justify-between shrink-0">
        <div className="flex items-center flex-1 max-w-2xl">
          <div className="relative w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5" />
            <Input
              type="text"
              placeholder="Search reports..."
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
                Cashier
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
                  Reports & Analytics
                </h1>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                    isDemo
                      ? "border-blue-100 bg-blue-50 text-blue-700"
                      : "border-green-100 bg-green-50 text-green-700"
                  }`}
                >
                  {isDemo ? "Sample data" : "Local sales"}
                </span>
              </div>
              <p className="mt-1 text-sm text-gray-400">
                Sales performance for {rangeLabel.toLowerCase()}.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
                    {option.label}
                  </Button>
                ))}
              </div>
              <Button
                variant="ghost"
                onClick={exportCsv}
                disabled={filteredSales.length === 0}
                className="h-auto rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-bold text-gray-700 shadow-sm hover:bg-gray-50"
              >
                <Download className="w-4 h-4" /> Export CSV
              </Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {kpiCards.map(({ label, value, icon: Icon, tone, delta }) => (
              <div
                key={label}
                className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-gray-400">
                      {label}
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
                    <span className="text-gray-400">No previous data</span>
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
                      <span className="text-gray-400">vs previous period</span>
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
                    Sales trend
                  </h2>
                  <p className="text-xs text-gray-400">
                    Revenue grouped by {range === "today" ? "time of day" : "day"}.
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
                  Payment mix
                </h2>
                <p className="text-xs text-gray-400">
                  How customers paid in this period.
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
                            {meta.label}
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
                  Total collected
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
                    Top-selling items
                  </h2>
                  <p className="text-xs text-gray-400">
                    Ranked by revenue in this period.
                  </p>
                </div>
                <CalendarDays className="h-5 w-5 text-gray-300" />
              </div>

              {topItems.length === 0 ? (
                <EmptyPanel label="No item sales in this period." />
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
                  Staff performance
                </h2>
                <p className="text-xs text-gray-400">
                  Sales handled by each staff member.
                </p>
              </div>

              {staffPerformance.length === 0 ? (
                <EmptyPanel label="No staff sales in this period." />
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

          <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 p-5">
              <div>
                <h2 className="text-lg font-bold text-gray-900">
                  Recent transactions
                </h2>
                <p className="text-xs text-gray-400">
                  Latest sales within the selected period.
                </p>
              </div>
              <span className="rounded-full bg-gray-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {filteredSales.length} total
              </span>
            </div>

            {recentSales.length === 0 ? (
              <EmptyPanel label="No transactions in this period." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] text-sm">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50/70 text-left text-[10px] uppercase tracking-wider text-gray-400">
                      <th className="px-5 py-3 font-bold">Order</th>
                      <th className="px-4 py-3 font-bold">Date & time</th>
                      <th className="px-4 py-3 font-bold">Cashier</th>
                      <th className="px-4 py-3 font-bold">Payment</th>
                      <th className="px-4 py-3 font-bold">Items</th>
                      <th className="px-4 py-3 text-right font-bold">Total</th>
                      <th className="px-5 py-3 text-right font-bold">
                        Status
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
                            {formatDateTime(sale.createdAt, locale)}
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
                              {PAYMENT_META[sale.paymentType].label}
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
                                  Invoiced
                                </span>
                              ) : isRealSale ? (
                                <span
                                  className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-600"
                                  title="Included in the daily invoice when the register closes"
                                >
                                  Pending close
                                </span>
                              ) : (
                                <span className="inline-flex rounded-full bg-gray-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-gray-500">
                                  Completed
                                </span>
                              )}
                              {isRealSale ? (
                                <Button
                                  variant="outline"
                                  disabled={receiptBusy === sale.id}
                                  onClick={() => void onPrintReceipt(sale)}
                                  className="h-auto rounded-lg border-gray-200 px-2 py-1 text-[10px] font-bold text-gray-600 hover:bg-gray-50 flex items-center gap-1"
                                  title="Print a customer receipt"
                                >
                                  <ReceiptText className="w-3.5 h-3.5" />
                                  {receiptBusy === sale.id ? "..." : "Receipt"}
                                </Button>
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
