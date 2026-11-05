import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Minus, Pencil, Plus, RefreshCw } from "lucide-react";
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
import { DEFAULT_IVU_RATES, formatMoney, lineTotalCents, saleTotals } from "@/lib/money";
import { refreshSyncStatus } from "@/lib/register/commitSale";
import { seedDemoCatalogIfEmpty } from "@/lib/register/demoCatalog";
import { pos } from "@/lib/tauri";
import type { CatalogItem, Category, PaymentType, TabRecord } from "@/lib/types";
import { useCart } from "@/store/cart";
import { enabledPaymentMethodList } from "@/lib/settings/model";
import { useSettings } from "@/store/settings";
import { useSession } from "@/store/session";
import {
  loadOpenTabsForSession,
  payTab,
  syncOpenTab,
  tableNumberFromLabel,
} from "@/lib/register/tabs";
import { loadCategoriesWithSeed } from "@/lib/register/categories";
import { CatalogGrid, localizedItemName } from "./CatalogGrid";
import { ItemDialog, type ItemDialogResult } from "./ItemDialog";
import { PaymentDialog } from "./PaymentDialog";

const TIP_PERCENTS = [0, 10, 15, 20];

export function RegisterScreen() {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const settings = useSettings((s) => s.settings);
  const rates = session?.taxes ?? DEFAULT_IVU_RATES;
  const {
    lines,
    tipCents,
    addFromCatalog,
    updateQuantity,
    setNote,
    setTipCents,
    setLines,
    clear,
  } = useCart();
  const totals = saleTotals(lines, rates, tipCents);
  const money = (cents: number) => formatMoney(cents, locale);

  const [items, setItems] = useState<CatalogItem[]>([]);
  const [categoryList, setCategoryList] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [selectedItem, setSelectedItem] = useState<CatalogItem | null>(null);
  const [itemDialogOpen, setItemDialogOpen] = useState(false);
  const [noteLineId, setNoteLineId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [committing, setCommitting] = useState(false);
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
      if (category !== "all" && item.categoryId !== category) return false;
      if (query.length === 0) return true;
      const primaryName = localizedItemName(item, locale).toLowerCase();
      const englishName = item.name.toLowerCase();
      const spanishName = (item.nameEs ?? "").toLowerCase();
      return primaryName.includes(query) || englishName.includes(query) || spanishName.includes(query);
    });
  }, [items, category, categories, locale, search]);
  useEffect(() => {
    if (category !== "all" && !categories.includes(category)) setCategory("all");
  }, [category, categories]);

  const loadCatalog = useCallback(async () => {
    if (devMode) await seedDemoCatalogIfEmpty();
    setItems(await pos.listCatalog(true));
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
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const current = sessionRef.current;
      if (!current) return;
      const open = await loadOpenTabsForSession(current);
      if (cancelled) return;
      if (open.length === 0) {
        toast.info("No open tabs. Start one from the Tables screen.");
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
    })();
    return () => {
      cancelled = true;
    };
  }, [requestedTabId, navigate, setLines]);

  // Leaving the Register clears the cart; the tab keeps the authoritative
  // lines and they are reloaded on the next visit.
  useEffect(() => () => clear(), [clear]);

  // Background tab persistence is silent and debounced so the payment area
  // never flickers; the Rust terminal-tab freeze guard keeps stale writes safe.
  useEffect(() => {
    const tabToSync = activeTab;
    const syncSession = session;
    if (!syncSession || !tabToSync || tabToSync.status !== "open" || lines.length === 0) return;
    const handle = setTimeout(() => {
      void syncOpenTab({ tab: tabToSync, session: syncSession, lines }).catch(() => {});
    }, 500);
    return () => clearTimeout(handle);
  }, [session, activeTab, lines]);

  function onSelectItem(item: CatalogItem) {
    setSelectedItem(item);
    setItemDialogOpen(true);
  }

  function onAddItem(result: ItemDialogResult) {
    if (!selectedItem) return;
    addFromCatalog(
      { ...selectedItem, name: localizedItemName(selectedItem, locale) },
      result.modifiers,
      result.note,
      result.quantity,
    );
    setItemDialogOpen(false);
  }

  async function onConfirmPayment(paymentType: PaymentType) {
    if (!session || !activeOpenTab || !activeTab) {
      setPaymentOpen(false);
      toast.error("No open tab to pay. Return to Tables and select a tab.");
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
      });
      clear();
      setPaymentOpen(false);
      setActiveTab(null);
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
              <span className="text-sm text-gray-400">No tab loaded</span>
            )}
            <Button
              variant="outline"
              className="h-9 shrink-0 rounded-md px-3 text-sm font-medium whitespace-nowrap"
              disabled={committing}
              onClick={() => navigate("/tabs")}
            >
              {t("nav.tabs")}
            </Button>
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
              {locale === "es" && cat.nameEs ? cat.nameEs : cat.name}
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
            <ScrollArea className="min-h-0 flex-1 flex-1 rounded-lg pb-1 pr-3">
            {lines.length === 0 ? (
              <p className="block py-8 text-center text-gray-400 text-sm italic">
                {t("register.empty")}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {lines.map((line) => (
                  <div
                    key={line.id}
                    className="w-full group flex items-center gap-2 rounded-md shadow-sm border-l border-gray-100"
                  >
                    <div className="flex min-w-0 flex-1 flex-col py-2">
                      <span className="truncate font-bold text-gray-800">{line.name}</span>
                      <span className="block text-gray-500 text-xs min-h-0 mt-1 flex-shrink-2 min-w-0">
                        <span className="truncate">{line.modifiers.map((m) => ` + ${m.name}`).join("")}</span>
                        {line.note ? (
                          <span className="truncate italic text-gray-600"> · {line.note}</span>
                        ) : null}
                      </span>
                      <span className="flex justify-between gap-2 mt-1 font-bold text-gray-800">
                        <span className="text-sm">{money(lineTotalCents(line))}</span>
                        <span className="inline-flex items-center justify-center rounded-md border border-gray-200 bg-gray-100 px-2 text-xs font-bold text-gray-800 shrink-1">x {line.quantity}</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-1 rounded-md border border-gray-200 bg-gray-50 h-10 min-w-0 flex-shrink-1">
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
                      <span className="inline-flex items-center justify-center rounded-md border border-gray-200 bg-gray-100 py-1 text-base font-bold text-gray-800">{line.quantity}</span>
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
                  className="h-8 min-w-9 shrink-1"
                  onClick={() =>
                    setTipCents(Math.round((totals.subtotalCents * p) / 100))
                  }
                >
                  {p === 0 ? t("register.tipNone") : `${p}%`}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1 text-base">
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

      <ItemDialog
        item={selectedItem}
        open={itemDialogOpen}
        onOpenChange={setItemDialogOpen}
        onAdd={onAddItem}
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
