import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRightLeft, ChefHat, GitMerge, Minus, Pencil, Plus, ReceiptText, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { DEFAULT_IVU_RATES, formatMoney, lineDiscountCents, lineNetCents, lineTotalCents, saleTotals } from "@/lib/money";
import { LineDiscountDialog, OrderDiscountDialog } from "@/components/DiscountDialogs";
import type { OrderDiscount } from "@/lib/types";
import { refreshSyncStatus } from "@/lib/register/commitSale";
import { seedDemoCatalogIfEmpty } from "@/lib/register/demoCatalog";
import { pos } from "@/lib/tauri";
import type { CartLine, CatalogItem, Category, InventoryItem, PaymentType, Recipe, SaleRecord, TabRecord } from "@/lib/types";
import { useCart } from "@/store/cart";
import { enabledPaymentMethodList } from "@/lib/settings/model";
import { useSettings } from "@/store/settings";
import { useSession } from "@/store/session";
import {
  loadOpenTabsForSession,
  mergePreview,
  mergeTabs,
  moveTabLine,
  payTab,
  siblingOpenTabs,
  syncOpenTab,
  tabTotalCents,
  tableNumberFromLabel,
} from "@/lib/register/tabs";
import { MergeTabsDialog, MoveLineDialog, type SiblingTabRow } from "./TabActionsDialogs";
import { loadCategoriesWithSeed } from "@/lib/register/categories";
import { registerTabFlush } from "@/lib/idle";
import {
  enqueueCartReceipt,
  enqueueKitchenTicket,
  enqueueReceipt,
  hasUnfiredLines,
  sendToKitchen,
} from "@/lib/print/kitchen";
import { unfiredLines } from "@/lib/print/tickets";
import { CatalogGrid } from "./CatalogGrid";
import { ItemDialog, type ItemDialogResult } from "./ItemDialog";
import { PaymentDialog } from "./PaymentDialog";

const TIP_PERCENTS = [0, 10, 15, 20];

export function RegisterScreen() {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const settings = useSettings((s) => s.settings);
  const rates = session?.taxes ?? DEFAULT_IVU_RATES;
  const { lines, addFromCatalog, updateQuantity, setNote, setLines, clear } = useCart();
  const [orderDiscount, setOrderDiscount] = useState<OrderDiscount | null>(null);
  const [tipPercent, setTipPercent] = useState(0);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [lineDiscountFor, setLineDiscountFor] = useState<CartLine | null>(null);
  const baseTotals = saleTotals(lines, rates, 0, orderDiscount);
  const tipCents = Math.round((baseTotals.subtotalCents * tipPercent) / 100);
  const totals = saleTotals(lines, rates, tipCents, orderDiscount);
  const hasLineDiscounts = lines.some((l) => !!l.discount);
  const money = (cents: number) => formatMoney(cents, locale);

  const [items, setItems] = useState<CatalogItem[]>([]);
  const [categoryList, setCategoryList] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [stockById, setStockById] = useState<Record<string, InventoryItem>>({});
  const [recipeByCatalogId, setRecipeByCatalogId] = useState<Record<string, Recipe>>({});
  const [selectedItem, setSelectedItem] = useState<CatalogItem | null>(null);
  const [itemDialogOpen, setItemDialogOpen] = useState(false);
  const [noteLineId, setNoteLineId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [sendingKitchen, setSendingKitchen] = useState(false);
  const [printingBill, setPrintingBill] = useState(false);
  const [lastSale, setLastSale] = useState<SaleRecord | null>(null);
  const [activeTab, setActiveTab] = useState<TabRecord | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const requestedTabId =
    (location.state as { tabId?: string } | null)?.tabId ?? null;

  const devMode = session?.devMode ?? false;
  const activeOpenTab = activeTab !== null && activeTab.status === "open";
  const categories = useMemo(
    () => categoryList.map((c) => c.id).sort((a, b) => a.localeCompare(b, locale)),
    [categoryList, locale],
  );
  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (category !== "all" && !categories.includes(category)) return [];
    return items.filter((item) => {
      if ((item as unknown as { manual86?: boolean; manual_86?: boolean }).manual86 || (item as unknown as { manual_86?: boolean }).manual_86) return false;
      const recipe = recipeByCatalogId[item.id];
      if (recipe && recipe.lines.length > 0) {
        for (const line of recipe.lines) {
          const stock = stockById[line.stockItemId];
          if (stock && stock.quantity <= 0) return false;
        }
      } else {
        // 1:1 sellable fallback already handled by stock quantity via manual stock? keep visible
      }
      if (category !== "all" && item.categoryId !== category) return false;
      if (query.length === 0) return true;
      return item.name.toLowerCase().includes(query);
    });
  }, [items, category, categories, search, recipeByCatalogId, stockById]);
  useEffect(() => {
    if (category !== "all" && !categories.includes(category)) setCategory("all");
  }, [category, categories]);

  const loadCatalog = useCallback(async () => {
    if (devMode) await seedDemoCatalogIfEmpty();
    const [catalog, inv, rec] = await Promise.all([
      pos.listCatalog(true),
      pos.listInventory(false).catch(() => [] as InventoryItem[]),
      pos.listRecipes().catch(() => [] as Recipe[]),
    ]);
    setItems(catalog);
    setStockById(Object.fromEntries(inv.map((i) => [i.id, i])));
    setRecipeByCatalogId(Object.fromEntries(rec.map((r) => [r.catalogItemId, r])));
    try {
      setCategoryList(await loadCategoriesWithSeed());
    } catch {
      setCategoryList([]);
    }
  }, [devMode]);

  const displayTableLabel = (label: string) => {
    const tableNumber = tableNumberFromLabel(label);
    return tableNumber === null ? label : t("tabs.tableLabel", { number: tableNumber });
  };

  useEffect(() => {
    loadCatalog().catch(() => setItems([]));
    refreshSyncStatus().catch(() => {});
  }, [loadCatalog]);

  // Tables is the switching hub: resolve the requested tab (or the most
  // recently opened one) and load its lines. No tab -> back to Tables.
  // Runs on mount/navigation only; session identity changes (e.g. settings
  // saves) must not reload the cart over an in-progress order.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  // Latest cart state for the idle-lock flush (shell reads via idle registry).
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const orderDiscountRef = useRef(orderDiscount);
  orderDiscountRef.current = orderDiscount;

  // Idle lock: persist the in-progress check to its tab before staff clears.
  useEffect(() => {
    registerTabFlush(async () => {
      const tab = activeTabRef.current;
      const current = sessionRef.current;
      if (!current || !tab || tab.status !== "open" || linesRef.current.length === 0) return;
      await syncOpenTab({
        tab,
        session: current,
        lines: linesRef.current,
        orderDiscount: orderDiscountRef.current,
      }).catch(() => {});
    });
    return () => registerTabFlush(null);
  }, []);

  // Sibling open tabs on this table — move/merge destinations.
  const [siblingTabs, setSiblingTabs] = useState<TabRecord[]>([]);
  const [moveLine, setMoveLine] = useState<CartLine | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);

  const refreshSiblings = useCallback(async () => {
    const current = sessionRef.current;
    const active = activeTabRef.current;
    if (!current || !active) {
      setSiblingTabs([]);
      return;
    }
    try {
      const open = await loadOpenTabsForSession(current);
      setSiblingTabs(siblingOpenTabs(open, active));
    } catch {
      setSiblingTabs([]);
    }
  }, []);

  useEffect(() => {
    if (activeTab?.id) void refreshSiblings();
  }, [activeTab?.id, refreshSiblings]);

  const siblingRows: SiblingTabRow[] = useMemo(
    () =>
      siblingTabs.map((tab) => ({
        tab,
        label: displayTableLabel(tab.label),
        guestLabel: tab.guestName ?? tab.customerName ?? tab.label,
        totalCents: tabTotalCents(tab),
        hasOrderDiscount: !!tab.orderDiscount,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [siblingTabs, locale],
  );

  const mergeRows: SiblingTabRow[] = useMemo(() => {
    if (!activeTab) return [];
    const sourceForPreview: TabRecord = { ...activeTab, lines, orderDiscount };
    return siblingTabs.map((tab) => {
      const preview = mergePreview(sourceForPreview, tab, rates);
      return {
        tab,
        label: displayTableLabel(tab.label),
        guestLabel: tab.guestName ?? tab.customerName ?? tab.label,
        totalCents: tabTotalCents(tab),
        hasOrderDiscount: !!tab.orderDiscount,
        previewTotalCents: preview.totalCents,
        droppedCents: preview.droppedCents,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siblingTabs, activeTab, lines, orderDiscount, rates, locale]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const current = sessionRef.current;
      if (!current) return;
      const open = await loadOpenTabsForSession(current);
      if (cancelled) return;
      if (open.length === 0) {
        navigate("/tabs", { replace: true });
        return;
      }
      const wanted = requestedTabId
        ? open.find((tab) => tab.id === requestedTabId)
        : null;
      const fallback = [...open].sort((a, b) =>
        a.openedAt.localeCompare(b.openedAt),
      )[open.length - 1];
      const resolvedTab = wanted ?? fallback;
      setActiveTab(resolvedTab);
      setLines(resolvedTab.lines);
      setOrderDiscount(resolvedTab.orderDiscount ?? null);
      setTipPercent(0);
    })();
    return () => {
      cancelled = true;
    };
  }, [requestedTabId, navigate, setLines]);

  // Leaving the Register clears the cart; the tab keeps the authoritative
  // lines and they are reloaded on the next visit.
  useEffect(() => () => clear(), [clear]);

  useEffect(() => {
    if (lines.length === 0 && orderDiscount) setOrderDiscount(null);
  }, [lines.length, orderDiscount]);

  // Background tab persistence is silent and debounced so the payment area
  // never flickers; the Rust terminal-tab freeze guard keeps stale writes safe.
  useEffect(() => {
    const tabToSync = activeTab;
    const syncSession = session;
    if (!syncSession || !tabToSync || tabToSync.status !== "open" || lines.length === 0) return;
    const handle = setTimeout(() => {
      void syncOpenTab({ tab: tabToSync, session: syncSession, lines, orderDiscount }).catch(() => {});
    }, 500);
    return () => clearTimeout(handle);
  }, [session, activeTab, lines, orderDiscount]);

  function onSelectItem(item: CatalogItem) {
    setSelectedItem(item);
    setItemDialogOpen(true);
  }

  function onAddItem(result: ItemDialogResult) {
    if (!selectedItem) return;
    if (result.discount && orderDiscount) {
      toast.error(t("discount.mutuallyExclusive"));
      return;
    }
    addFromCatalog(
      selectedItem,
      result.modifiers,
      result.note,
      result.quantity,
      result.discount ?? null,
    );
    setItemDialogOpen(false);
  }

  async function onConfirmPayment(paymentType: PaymentType) {
    if (!session || !activeOpenTab || !activeTab) {
      setPaymentOpen(false);
      toast.error(t("register.noTabToPay"));
      return;
    }
    const paidTab = activeTab;
    setCommitting(true);
    try {
      const result = await payTab({
        tab: paidTab,
        session,
        lines,
        tipCents,
        paymentType,
        rates,
        orderDiscount,
      });
      clear();
      setOrderDiscount(null);
      setTipPercent(0);
      setPaymentOpen(false);
      setActiveTab(null);
      setLastSale(result.sale);
      // Fire any lines never sent to the kitchen so the cook sees the full order.
      const remainder = unfiredLines(lines);
      if (remainder.length > 0) {
        await enqueueKitchenTicket(result.tab, remainder, lines.some((l) => l.fired));
      }
      toast.success(
        `${result.tab.label} paid · ${result.sale.id.slice(0, 8)}`,
      );
    } catch (err) {
      toast.error(
        t("register.saleFailed", {
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setCommitting(false);
    }
  }

  async function onSendToKitchen() {
    if (!session || !activeOpenTab || !activeTab) return;
    setSendingKitchen(true);
    try {
      const result = await sendToKitchen(activeTab, session, lines);
      if (result.firedCount === 0) {
        toast.info(t("register.nothingNew"));
        return;
      }
      setLines(lines.map((l) => ({ ...l, fired: true })));
      setActiveTab(result.tab);
      toast.success(`Sent ${result.firedCount} item(s) to the kitchen`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSendingKitchen(false);
    }
  }

  async function onPrintBill() {
    if (!session || !activeOpenTab || lines.length === 0) return;
    setPrintingBill(true);
    try {
      await enqueueCartReceipt({
        storeName: session.companyName ?? "",
        staffId: session.staffId,
        lines,
        subtotalCents: totals.subtotalCents,
        taxes: totals.taxes,
        tipCents,
        totalCents: totals.totalCents,
        refId: activeTab?.id ?? null,
        orderDiscount,
      });
      toast.success(t("register.billQueued"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPrintingBill(false);
    }
  }

  async function onPrintLastReceipt() {
    if (!lastSale || !session) return;
    try {
      await enqueueReceipt({ sale: lastSale, storeName: session.companyName ?? "" });
      toast.success(t("register.receiptQueued"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function onMoveLineConfirm(destinationTabId: string, quantity: number) {
    if (!moveLine || !session?.staffId || !activeTab || moveBusy) return;
    setMoveBusy(true);
    try {
      const result = await moveTabLine({
        sourceTabId: activeTab.id,
        destinationTabId,
        lineId: moveLine.id,
        quantity,
        staffId: session.staffId,
      });
      setMoveLine(null);
      toast.success(t("tabs.moveSuccess"));
      if (result.source.status === "cancelled") {
        clear();
        setOrderDiscount(null);
        navigate("/tabs", { replace: true });
        return;
      }
      setActiveTab(result.source);
      setLines(result.source.lines);
      setOrderDiscount(result.source.orderDiscount ?? null);
      await refreshSiblings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setMoveBusy(false);
    }
  }

  async function onMergeConfirm(destinationTabId: string) {
    if (!session?.staffId || !activeTab || mergeBusy) return;
    setMergeBusy(true);
    try {
      const result = await mergeTabs({
        sourceTabId: activeTab.id,
        destinationTabId,
        staffId: session.staffId,
      });
      setMergeOpen(false);
      toast.success(t("tabs.mergedInto", { label: displayTableLabel(result.destination.label) }));
      navigate("/register", { state: { tabId: result.destination.id }, replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setMergeBusy(false);
    }
  }

  const noteLine = lines.find((l) => l.id === noteLineId) ?? null;

  const tabDate = (() => {
    if (!activeTab?.openedAt) return null;
    try {
      return new Date(activeTab.openedAt).toLocaleString(locale);
    } catch {
      return activeTab.openedAt;
    }
  })();

  return (
    <div className="flex flex-col flex-1 grow-1 shrink-0 min-w-0 min-h-0 w-full bg-white text-gray-800 overflow-hidden">
      <header className="w-full shrink-0 grow-0 h-20 flex items-center justify-between gap-4 py-4 px-6 bg-white border-b border-gray-200 text-sm text-gray-600">
        <div className="flex w-full flex-1 min-w-0 shrink-1 grow-1 items-center">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("register.searchProductsPlaceholder")}
            className="flex-1 min-w-0 w-full h-12 rounded-lg border border-gray-200 bg-gray-100 px-4 py-3 text-base text-gray-700 outline-none transition transition-colors focus:bg-white focus:border-orange-300"
            autoFocus
          />
        </div>
        <div className="flex items-center justify-end gap-6 shrink-0 min-w-0">
          <Button
            disabled
            size="icon"
            className="h-12 w-12 rounded-full border border-gray-200 bg-gray-50 text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition-colors"
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
          <div className="flex items-center gap-3 rounded-md border border-gray-200 bg-white px-3 py-3 flex-shrink">
            <span className="h-10 w-10 rounded-full bg-gray-200 flex items-center justify-center text-center text-xs font-bold text-gray-600">
              {((session?.staffName ?? t("register.cashier")).charAt(0)).toUpperCase()}
            </span>
            <div className="flex flex-col gap-1 leading-none flex-1 min-w-0">
              <span className="truncate font-medium text-gray-800">{session?.staffName ?? "—"}</span>
              <span className="text-xs text-gray-500 uppercase tracking-wider">{t("register.cashier")}</span>
            </div>
          </div>
        </div>
      </header>
      <div className="flex flex-1 min-h-0 min-w-0 lg:flex-row">
        <div className="flex flex-col flex-1 grow-1 shrink-1 min-h-0 min-w-0 gap-3 p-4 bg-white text-sm text-gray-800 border-e border-gray-200 overflow-x-hidden overflow-y-auto lg:flex-[2.5] lg:basis-auto xl:flex-[2.5] xl:basis-auto">
          <div className="bg-white border-b border-gray-200 p-3 flex items-center justify-between gap-3 overflow-x-auto mb-3">
            {activeTab ? (
              <div className="flex items-center gap-2 rounded-md border border-gray-200 bg-orange-50 px-3 py-3 flex-shrink text-gray-800">
                <span className="truncate font-medium leading-none">
                  {displayTableLabel(activeTab.label)}
                </span>
                {activeTab.guestName ?? activeTab.customerName ? (
                  <span className="truncate text-xs text-gray-500 leading-none">
                    {activeTab.guestName ?? activeTab.customerName}
                  </span>
                ) : null}
                <span className="truncate text-xs text-gray-500 leading-none">
                  {activeOpenTab ? "Active" : activeTab.status}
                </span>
              </div>
            ) : (
              <span className="text-sm text-gray-400">{t("register.noTabLoaded")}</span>
            )}
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="outline"
                className="h-9 shrink-0 rounded-md px-3 text-sm font-medium whitespace-nowrap flex items-center gap-1.5"
                disabled={!activeOpenTab || lines.length === 0 || siblingTabs.length === 0 || committing}
                onClick={() => setMergeOpen(true)}
              >
                <GitMerge className="h-4 w-4" /> {t("tabs.mergeTabs")}
              </Button>
              <Button
                variant="outline"
                className="h-9 shrink-0 rounded-md px-3 text-sm font-medium whitespace-nowrap"
                disabled={committing}
                onClick={() => navigate("/tabs")}
              >
                {t("nav.tabs")}
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 lg:flex-row">
            <Button
              key="all"
              className="flex-1 rounded-md border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 hover:border-gray-300 transition-colors"
              onClick={() => setCategory("all")}
            >
              {t("register.allMenu")}
            </Button>
            {categoryList.map((cat) => (
            <Button
              key={cat.id}
              className={cn(
                "flex-1 rounded-md border bg-white px-3 py-2 text-sm font-medium transition-colors",
                category === cat.id
                  ? "border-orange-200 bg-orange-50 text-orange-700"
                  : "border-gray-200 text-gray-700 hover:bg-gray-100 hover:border-gray-300",
              )}
              onClick={() => setCategory(cat.id)}
            >
              {cat.name}
            </Button>
            ))}
          </div>
          {filteredItems.length === 0 ? (
            <div className="flex flex-col flex-1 items-center justify-center h-full py-8 text-center text-gray-400">
              {search.trim() || category !== "all" ? t("register.noResults") : t("register.catalogEmpty")}
            </div>
          ) : (
            <CatalogGrid items={filteredItems} onSelect={onSelectItem} />
          )}
        </div>

        <div className="flex flex-col grow-0 shrink-1 min-w-0 min-h-0 p-4 bg-white border-s border-gray-200 overflow-x-hidden overflow-y-auto lg:basis-[45%] xl:basis-[45%]">
          <div className="flex items-center gap-3 text-lg font-bold text-gray-800">
            {t("register.order")}
            <span className="rounded-full bg-gray-100 px-2 text-xs font-medium text-gray-600">
              {lines.length}
            </span>
          </div>
          <div
            className="flex min-h-0 flex-1 flex-col gap-3"
          >
            <div className="flex flex-col gap-2 rounded-lg border border-gray-200 p-3 text-sm">
              <div className="grid grid-cols-3 gap-x-3 py-1 text-center text-gray-500 font-medium text-xs uppercase tracking-wider">
                <span className="flex-none">{t("register.tableHeader")}</span>
                <span className="flex-none">{t("register.dateHeader")}</span>
                <span className="flex-none">{t("register.guests")}</span>
              </div>
              {activeOpenTab && activeTab ? (
                <div className="flex justify-between gap-3 items-center text-base">
                  <span className="truncate text-sm text-gray-600 flex-1">
                    {displayTableLabel(activeTab.label)}
                  </span>
                  <span className="truncate text-sm text-gray-600 flex-1">
                    {tabDate ?? "—"}
                  </span>
                  <span className="truncate text-sm text-gray-600 flex-1">{lines.length}</span>
                </div>
              ) : null}
              {activeTab?.customerName && (
                <div className="truncate text-sm text-gray-600">
                  {t("tabs.customerName")}: {activeTab.customerName}
                </div>
              )}
              {activeOpenTab && activeTab ? (
                <span className="block text-sm text-gray-500 truncate">{t("tabs.confirmPayTable")}</span>
              ) : null}
            </div>
            <ScrollArea className="min-h-0 flex-1 rounded-lg pb-1 pr-3">
            {lines.length === 0 ? (
              <p className="block py-8 text-center text-gray-400 text-sm italic">
                {t("register.empty")}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {lines.map((line) => (
                  <div
                    key={line.id}
                    className="flex items-center gap-2 rounded-md border border-gray-100 bg-white p-2 shadow-sm"
                  >
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="block truncate font-bold text-gray-800">{line.name}</span>
                      {line.modifiers.length > 0 ? (
                        <span className="block truncate text-xs text-gray-500">
                          {line.modifiers.map((m) => `+ ${m.name}`).join("   ")}
                        </span>
                      ) : null}
                      {line.note ? (
                        <span className="block truncate text-xs italic text-gray-600">
                          · {line.note}
                        </span>
                      ) : null}
                      {line.discount ? (
                        <span className="block truncate text-xs text-green-700">
                          {t("discount.lineTitle")}: −{money(lineDiscountCents(line))} · {line.discount.reasonText}
                        </span>
                      ) : null}
                      <span className="mt-1 text-sm font-bold text-gray-800">
                        {money(lineNetCents(line))}
                      </span>
                      <button
                        type="button"
                        className="mt-0.5 w-fit text-[11px] font-semibold text-orange-600 hover:text-orange-700"
                        onClick={() => {
                          if (orderDiscount && !line.discount) {
                            toast.error(t("discount.mutuallyExclusive"));
                            return;
                          }
                          setLineDiscountFor(line);
                        }}
                      >
                        {line.discount ? t("discount.lineTitle") : `+ ${t("discount.lineTitle")}`}
                      </button>
                    </div>
                    <div className="flex h-10 shrink-0 items-center gap-1 rounded-md border border-gray-200 bg-gray-50 px-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title={t("tabs.moveItem")}
                        aria-label={t("tabs.moveItem")}
                        disabled={siblingTabs.length === 0 || !activeOpenTab || moveBusy}
                        className="rounded-md border-0 bg-transparent text-gray-400 hover:bg-gray-100 hover:text-orange-600 transition-colors disabled:opacity-40"
                        onClick={() => setMoveLine(line)}
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="rounded-md border-0 bg-transparent text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors"
                        onClick={() => {
                          setNoteLineId(line.id);
                          setNoteDraft(line.note ?? "");
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        className="rounded-md text-gray-500 hover:bg-gray-100 transition-colors"
                        onClick={() => updateQuantity(line.id, line.quantity - 1)}
                      >
                        <Minus className="h-3 w-3" />
                      </Button>
                      <span className="inline-flex w-8 items-center justify-center text-base font-bold text-gray-800">
                        {line.quantity}
                      </span>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        className="rounded-md text-gray-500 hover:bg-gray-100 transition-colors"
                        onClick={() => updateQuantity(line.id, line.quantity + 1)}
                      >
                        <Plus className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>

          <Separator />

          <div className="flex w-full flex-wrap gap-2 items-center">
            <span className="truncate text-sm text-muted-foreground">
              {t("register.tip")}
            </span>
            <div className="flex flex-wrap gap-1">
              {TIP_PERCENTS.map((p) => (
                <Button
                  key={p}
                  variant="outline"
                  size="xs"
                  className={
                    tipPercent === p
                      ? "h-8 min-w-9 shrink-1 bg-orange-500 border-orange-500 text-white hover:bg-orange-600"
                      : "h-8 min-w-9 shrink-1"
                  }
                  onClick={() => setTipPercent(p)}
                >
                  {p === 0 ? t("register.tipNone") : `${p}%`}
                </Button>
              ))}
            </div>
            <Button
              variant="outline"
              size="xs"
              className="h-8 shrink-1 text-orange-600 border-orange-200 hover:bg-orange-50"
              disabled={lines.length === 0}
              onClick={() => {
                if (hasLineDiscounts && !orderDiscount) {
                  toast.error(t("discount.mutuallyExclusive"));
                  return;
                }
                setDiscountOpen(true);
              }}
            >
              {t("discount.orderBtn")}
              {orderDiscount ? ` · ${orderDiscount.code}` : ""}
            </Button>
          </div>

          <div className="flex flex-col gap-1 text-base">
            {totals.discountCents > 0 ? (
              <>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{t("discount.grossSubtotal")}</span>
                  <span>{money(totals.grossSubtotalCents)}</span>
                </div>
                {totals.lineDiscountCents > 0 ? (
                  <div className="flex justify-between text-green-700">
                    <span>{t("discount.lineDiscounts")}</span>
                    <span>−{money(totals.lineDiscountCents)}</span>
                  </div>
                ) : null}
                {totals.orderDiscountCents > 0 ? (
                  <div className="flex justify-between text-green-700">
                    <span>{t("discount.orderDiscount")}{orderDiscount ? ` (${orderDiscount.code})` : ""}</span>
                    <span>−{money(totals.orderDiscountCents)}</span>
                  </div>
                ) : null}
              </>
            ) : null}
            <div className="flex justify-between">
              <span className="text-muted-foreground">
                {t("register.subtotal")}
              </span>
              <span>{money(totals.subtotalCents)}</span>
            </div>
            {totals.taxes.map((tax) => (
              <div key={tax.name} className="flex justify-between">
                <span className="text-muted-foreground">
                  {tax.name} ({tax.percentage}%)
                </span>
                <span>{money(tax.amountCents)}</span>
              </div>
            ))}
            {tipCents > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  {t("register.tip")}
                </span>
                <span>{money(tipCents)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1 text-xl font-bold">
              <span>{t("register.total")}</span>
              <span>{money(totals.totalCents)}</span>
            </div>
          </div>

          {lastSale && !activeOpenTab && lines.length === 0 ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-green-200 bg-green-50 p-3">
              <span className="text-sm font-semibold text-green-800 truncate">
                Paid · {lastSale.id.slice(0, 8)}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="outline"
                  className="h-auto px-3 py-1.5 rounded-lg text-xs font-bold text-green-700 border-green-200 bg-white hover:bg-green-100 flex items-center gap-1.5"
                  onClick={() => void onPrintLastReceipt()}
                >
                  <ReceiptText className="w-3.5 h-3.5" /> Print receipt
                </Button>
                <Button
                  variant="outline"
                  className="h-auto px-3 py-1.5 rounded-lg text-xs font-bold text-orange-700 border-orange-200 bg-white hover:bg-orange-50 flex items-center gap-1.5"
                  onClick={() => navigate("/reversals", { state: { refundSaleId: lastSale.id } })}
                >
                  {t("refunds.newRefund")}
                </Button>
                <Button
                  variant="ghost"
                  className="h-auto px-3 py-1.5 rounded-lg text-xs font-bold text-gray-600 hover:bg-white"
                  onClick={() => setLastSale(null)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ) : null}

          {activeOpenTab && lines.length > 0 ? (
            <div className="flex gap-2">
              {hasUnfiredLines(activeTab, lines) ? (
                <Button
                  variant="outline"
                  className="min-w-0 flex-1 py-2.5 rounded-lg border-gray-200 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-gray-50"
                  disabled={sendingKitchen || committing || paymentOpen}
                  onClick={() => void onSendToKitchen()}
                >
                  <ChefHat className="w-4 h-4 text-orange-500" />
                  {sendingKitchen ? t("register.sending") : t("register.sendToKitchen")}
                </Button>
              ) : null}
              <Button
                variant="outline"
                className="min-w-0 flex-1 py-2.5 rounded-lg border-gray-200 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-gray-50"
                disabled={printingBill || committing || paymentOpen || sendingKitchen}
                onClick={() => void onPrintBill()}
              >
                <ReceiptText className="w-4 h-4 text-orange-500" />
                {printingBill ? t("register.printing") : t("register.printBill")}
              </Button>
            </div>
          ) : null}

          <Button
            className="w-full py-3 rounded-lg bg-orange-500 text-white text-sm font-semibold leading-none whitespace-normal hover:bg-orange-600 shadow-lg transition active:scale-95"
            disabled={lines.length === 0 || committing || !activeOpenTab}
            onClick={() => setPaymentOpen(true)}
          >
            {t(activeOpenTab ? "tabs.payTable" : "register.payment")} — {money(totals.totalCents)}
          </Button>
          </div>
        </div>
      </div>

      <MoveLineDialog
        open={moveLine !== null}
        onOpenChange={(o) => !o && setMoveLine(null)}
        line={moveLine}
        siblings={siblingRows}
        money={money}
        busy={moveBusy}
        onConfirm={(destinationTabId, quantity) => void onMoveLineConfirm(destinationTabId, quantity)}
      />

      <MergeTabsDialog
        open={mergeOpen}
        onOpenChange={setMergeOpen}
        sourceLabel={activeTab ? displayTableLabel(activeTab.label) : ""}
        siblings={mergeRows}
        money={money}
        busy={mergeBusy}
        onConfirm={(destinationTabId) => void onMergeConfirm(destinationTabId)}
      />

      <ItemDialog
        item={selectedItem}
        open={itemDialogOpen}
        onOpenChange={setItemDialogOpen}
        onAdd={onAddItem}
        hasOrderDiscount={!!orderDiscount}
      />

      <OrderDiscountDialog
        open={discountOpen}
        onOpenChange={setDiscountOpen}
        subtotalGrossCents={baseTotals.grossSubtotalCents}
        hasLineDiscounts={hasLineDiscounts}
        current={orderDiscount}
        cashierStaffId={session?.staffId ?? ""}
        onApply={(d) => setOrderDiscount(d)}
        onRemove={() => setOrderDiscount(null)}
      />

      <LineDiscountDialog
        open={lineDiscountFor !== null}
        onOpenChange={(o) => !o && setLineDiscountFor(null)}
        grossCents={lineDiscountFor ? lineTotalCents(lineDiscountFor) : 0}
        existing={lineDiscountFor?.discount ?? null}
        blockedByOrder={!!orderDiscount}
        onApply={(d) => {
          if (!lineDiscountFor) return;
          setLines(lines.map((l) => (l.id === lineDiscountFor.id ? { ...l, discount: d } : l)));
          setLineDiscountFor(null);
        }}
      />

      <PaymentDialog
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        totalCents={totals.totalCents}
        busy={committing}
        onConfirm={onConfirmPayment}
        enabledTypes={enabledPaymentMethodList(settings)}
      />

      <Dialog
        open={noteLine !== null}
        onOpenChange={(open) => !open && setNoteLineId(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("register.addNote")}</DialogTitle>
          </DialogHeader>
          <Input
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder={t("register.notePlaceholder")}
            className="h-11"
            maxLength={140}
            autoFocus
          />
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" onClick={() => setNoteLineId(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => {
                if (noteLine) setNote(noteLine.id, noteDraft.trim());
                setNoteLineId(null);
              }}
            >
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
