import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ClipboardList,
  Edit2,
  Eye,
  PackagePlus,
  Plus,
  Power,
  RefreshCw,
  Search,
  Trash2,
  Truck,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ManagerPinPrompt } from "@/components/ManagerPinPrompt";
import { PendingInbox } from "@/components/pending/PendingInbox";
import { CategoriesCard } from "@/components/CategoriesCard";
import { useI18n, type DictKey } from "@/lib/i18n";
import { formatDateTime } from "@/lib/format/date";
import {
  formatQuantity,
  stockStatus,
  stockStatusClasses,
  type StockStatus,
} from "@/lib/inventory/status";
import { receiveLineToStock } from "@/lib/inventory/receiving";
import { belowParCount, buildOrderList } from "@/lib/inventory/order";
import { formatMoney } from "@/lib/money";
import { loadCategoriesWithSeed } from "@/lib/register/categories";
import { seedDemoCatalogIfEmpty, seedDemoInventoryIfEmpty } from "@/lib/register/demoCatalog";
import { pos } from "@/lib/tauri";
import { assertLeaseActive } from "@/lib/pos/lease";
import { nudgeSync } from "@/lib/sync/worker";
import { useSettings } from "@/store/settings";
import { useSession } from "@/store/session";
import { INVENTORY_UNITS } from "@/lib/types";
import type {
  CatalogItem,
  CatalogModifier,
  CatalogStockLink,
  Category,
  Recipe,
  InventoryItem,
  InventoryUnit,
  InventoryValuation,
  InventoryCount,
  StockMovement,
} from "@/lib/types";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const DISABLED_FIELD_CLASS =
  "w-full px-3 py-2 border rounded-lg bg-gray-100 text-sm text-gray-500 cursor-not-allowed";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";

const REASON_LABEL: Record<string, DictKey> = {
  "Receiving from Supplier": "catalog.reasonReceiving",
  "Stock Correction": "catalog.reasonCorrection",
  Transfer: "catalog.reasonTransfer",
  Other: "catalog.reasonOther",
  "Spoilage / Expiry": "catalog.reasonSpoilage",
  "Damaged during prep": "catalog.reasonDamaged",
  "Overstock / Old Batch": "catalog.reasonOverstock",
};

const KIND_LABEL: Record<string, DictKey> = {
  add: "catalog.kindAdd",
  remove: "catalog.kindRemove",
  waste: "catalog.kindWaste",
};

const STATUS_KEY: Record<StockStatus, DictKey> = {
  critical: "catalog.critical",
  low: "catalog.lowStock",
  stable: "catalog.stable",
};

const ADJUST_REASONS = [
  "Receiving from Supplier",
  "Stock Correction",
  "Transfer",
];
const WASTE_REASONS = [
  "Spoilage / Expiry",
  "Damaged during prep",
  "Overstock / Old Batch",
];

type InventoryTab = "stock" | "menu" | "inbox";

type StockDialog =
  | { mode: "new" }
  | { mode: "edit"; item: InventoryItem }
  | { mode: "adjust"; item: InventoryItem }
  | { mode: "waste"; item: InventoryItem }
  | { mode: "view"; item: InventoryItem }
  | null;

type MenuDialog = { mode: "new" } | { mode: "edit"; item: CatalogItem } | null;

interface StockForm {
  id?: string;
  name: string;
  sku: string;
  categoryId: string;
  unit: InventoryUnit;
  quantity: string;
  minThreshold: string;
  unitCost: string;
  parLevel: string;
  supplier: string;
  purchaseUnit: string;
  purchaseToStock: string;
  usageUnit: string;
  active: boolean;
}

interface ModifierForm {
  id: string;
  name: string;
  price: string;
}

interface MenuForm {
  id?: string;
  modifiers: ModifierForm[];
  name: string;
  price: string;
  taxable: boolean;
  categoryId: string;
  station: "" | "kitchen" | "bar";
  status: "active" | "inactive";
  linkStockId: string;
  linkQty: string;
  manual86: boolean;
  recipeLines: { stockItemId: string; qty: string; usageUnit: string }[];
}

interface AdjustForm {
  kind: "add" | "remove";
  quantity: string;
  unitCost: string;
  vendor: string;
  expenseCategory: string;
  reason: string;
  customReason: string;
  note: string;
}

interface WasteForm {
  quantity: string;
  unitCost: string;
  reason: string;
  note: string;
}

/** Local [month start, next month start) as ISO strings for period totals. */
function currentMonthBounds(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

function parseDecimal(value: string): number | null {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return null;
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function statusChipClasses(active: boolean): string {
  return active
    ? "inline-flex items-center px-2.5 py-1 rounded-full bg-green-50 text-green-700 text-xs font-bold border border-green-100 shadow-sm"
    : "inline-flex items-center px-2.5 py-1 rounded-full bg-red-50 text-red-700 text-xs font-bold border border-red-100 shadow-sm";
}

export function CatalogScreen() {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const settings = useSettings((s) => s.settings);
  const money = (cents: number) => formatMoney(cents, locale);
  const devMode = session?.devMode ?? false;

  const [activeTab, setActiveTab] = useState<InventoryTab>("stock");
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [valuation, setValuation] = useState<InventoryValuation | null>(null);
  const [countOpen, setCountOpen] = useState(false);
  const [countInputs, setCountInputs] = useState<Record<string, string>>({});
  const [countQuery, setCountQuery] = useState("");
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [receiveVendor, setReceiveVendor] = useState("");
  const [receiveLines, setReceiveLines] = useState<
    { key: string; itemId: string; qty: string; cost: string }[]
  >([]);
  const [savingReceive, setSavingReceive] = useState(false);
  const [priorCount, setPriorCount] = useState<InventoryCount | null>(null);
  const [savingCount, setSavingCount] = useState(false);
  const [counts, setCounts] = useState<InventoryCount[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);

  const [stockQuery, setStockQuery] = useState("");
  const [stockCategory, setStockCategory] = useState("all");
  const [stockFilter, setStockFilter] = useState<"all" | StockStatus>("all");
  const [belowParOnly, setBelowParOnly] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [orderQty, setOrderQty] = useState<Record<string, string>>({});

  const [menuQuery, setMenuQuery] = useState("");
  const [menuCategory, setMenuCategory] = useState("all");

  const [stockDialog, setStockDialog] = useState<StockDialog>(null);
  const [stockForm, setStockForm] = useState<StockForm | null>(null);
  const [adjustForm, setAdjustForm] = useState<AdjustForm | null>(null);
  const [wasteForm, setWasteForm] = useState<WasteForm | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [menuDialog, setMenuDialog] = useState<MenuDialog>(null);
  const [menuForm, setMenuForm] = useState<MenuForm | null>(null);
  const [links, setLinks] = useState<Record<string, CatalogStockLink>>({});
  const [recipes, setRecipes] = useState<Record<string, Recipe>>({});
  const [managerGate, setManagerGate] = useState<{ run: () => void } | null>(null);
  const [saving, setSaving] = useState(false);

  /** Counts and corrections are manager-only; waste stays open to all roles. */
  function requireManager(action: () => void) {
    if (session?.staffRole === "manager") action();
    else setManagerGate({ run: action });
  }

  function openAdjust(item: InventoryItem) {
    requireManager(() => {
    setAdjustForm({ kind: "add", quantity: "", unitCost: "", vendor: "", expenseCategory: "", reason: ADJUST_REASONS[0], customReason: "", note: "" });
    setStockDialog({ mode: "adjust", item });
    });
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (devMode) {
        await seedDemoCatalogIfEmpty();
        await seedDemoInventoryIfEmpty();
      }
      const [catalogItems, stockItems, categoryList] = await Promise.all([
        pos.listCatalog(false),
        pos.listInventory(false),
        loadCategoriesWithSeed(),
      ]);
      setCatalog(catalogItems);
      setInventory(stockItems);
      setCategories(categoryList);
      setLinks(
        Object.fromEntries(
          (await pos.listCatalogStockLinks().catch(() => [] as CatalogStockLink[])).map((l) => [l.catalogItemId, l]),
        ),
      );
      setRecipes(
        Object.fromEntries(
          (await pos.listRecipes().catch(() => [] as Recipe[])).map((r) => [r.catalogItemId, r]),
        ),
      );
      setCounts(await pos.listInventoryCounts(6).catch(() => counts));
      const month = currentMonthBounds();
      const value = await pos
        .inventoryValuation(month.start, month.end)
        .catch(() => null);
      if (value) setValuation(value);
    } catch {
      setCatalog([]);
      setInventory([]);
    } finally {
      setLoading(false);
    }
  }, [devMode]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (stockDialog?.mode === "view") {
      pos
        .listStockMovements(stockDialog.item.id, 20)
        .then(setMovements)
        .catch(() => setMovements([]));
    } else {
      setMovements([]);
    }
  }, [stockDialog]);

  const categoryName = useCallback(
    (id?: string | null) => {
      if (!id) return "--";
      const found = categories.find((category) => category.id === id);
      if (!found) return id;
      return found.name;
    },
    [categories],
  );

  const localizedItem = (item: CatalogItem) => item.name;

  const statusCounts = useMemo(() => {
    const counts = { critical: 0, low: 0, stable: 0 } as Record<StockStatus, number>;
    for (const item of inventory) counts[stockStatus(item)] += 1;
    return counts;
  }, [inventory]);

  const visibleStock = useMemo(() => {
    const needle = stockQuery.trim().toLowerCase();
    return inventory
      .filter((item) => {
        if (stockCategory !== "all" && item.categoryId !== stockCategory) return false;
        if (stockFilter !== "all" && stockStatus(item) !== stockFilter) return false;
        if (belowParOnly && !(item.parLevel > 0 && item.quantity < item.parLevel)) return false;
        if (!needle) return true;
        return (
          item.name.toLowerCase().includes(needle) ||
          (item.sku ?? "").toLowerCase().includes(needle) ||
          categoryName(item.categoryId).toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [inventory, stockQuery, stockCategory, stockFilter, categoryName, locale]);

  const visibleMenu = useMemo(() => {
    const needle = menuQuery.trim().toLowerCase();
    return catalog
      .filter((item) => {
        if (menuCategory !== "all" && item.categoryId !== menuCategory) return false;
        if (!needle) return true;
        return (
          item.name.toLowerCase().includes(needle) ||
          categoryName(item.categoryId).toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [catalog, menuQuery, menuCategory, categoryName, locale]);

  function openNewStock() {
    requireManager(() => {
      setStockForm({
      name: "",
      sku: "",
      categoryId: "",
      unit: "pcs",
      quantity: "0",
      minThreshold: "0",
      unitCost: "",
      parLevel: "0",
      supplier: "",
      purchaseUnit: "",
      purchaseToStock: "",
      usageUnit: "",
      active: true,
    });
    setStockDialog({ mode: "new" });
    });
  }

  function openEditStock(item: InventoryItem) {
    requireManager(() => {
      setStockForm({
      id: item.id,
      name: item.name,
      sku: item.sku ?? "",
      categoryId: item.categoryId ?? "",
      unit: item.unit,
      quantity: String(item.quantity),
      minThreshold: String(item.minThreshold),
      unitCost: (item.unitCostCents / 100).toFixed(2),
      parLevel: String(item.parLevel ?? 0),
      supplier: item.supplier ?? "",
      purchaseUnit: item.purchaseUnit ?? "",
      purchaseToStock: item.purchaseToStock != null ? String(item.purchaseToStock) : "",
      usageUnit: item.usageUnit ?? "",
      active: item.active,
    });
    setStockDialog({ mode: "edit", item });
    });
  }

  function openNewMenu() {
    requireManager(() => {
      setMenuForm({
      modifiers: [],
      name: "",
      price: "",
      taxable: true,
      categoryId: "",
      station: "kitchen",
      status: "active",
      linkStockId: "",
      linkQty: "1",
      manual86: false,
      recipeLines: [],
    });
    setMenuDialog({ mode: "new" });
    });
  }

  function openEditMenu(item: CatalogItem) {
    const link = links[item.id];
    requireManager(() => {
      setMenuForm({
      id: item.id,
      modifiers: item.modifiers.map((m) => ({
        id: m.id,
        name: m.name,
        price: m.priceCents > 0 ? (m.priceCents / 100).toFixed(2) : "",
      })),
      name: item.name,
      price: (item.priceCents / 100).toFixed(2),
      taxable: item.taxable,
      categoryId: item.categoryId ?? "",
      station: item.station ?? "",
      status: item.status,
      linkStockId: link?.stockItemId ?? "",
      linkQty: link ? String(link.qty) : "1",
      manual86: (item.manual86 ?? item.manual_86) ?? false,
      recipeLines: (recipes[item.id]?.lines ?? []).map((l) => ({ stockItemId: l.stockItemId, qty: String(l.quantity), usageUnit: l.usageUnit ?? "" })),
    });
    setMenuDialog({ mode: "edit", item });
    });
  }

  async function saveStockForm(event: FormEvent) {
    event.preventDefault();
    if (!stockForm || !stockDialog) return;
    const name = stockForm.name.trim();
    if (!name) {
      toast.error(t("catalog.nameRequired"));
      return;
    }
    const threshold = parseDecimal(stockForm.minThreshold);
    if (threshold === null || threshold < 0) {
      toast.error(t("catalog.thresholdInvalid"));
      return;
    }
    const unitCostCents = Math.round((parseDecimal(stockForm.unitCost) ?? NaN) * 100);
    if (!Number.isFinite(unitCostCents) || unitCostCents < 0) {
      toast.error(t("catalog.costInvalid"));
      return;
    }
    const parLevel = parseDecimal(stockForm.parLevel) ?? NaN;
    if (!Number.isFinite(parLevel) || parLevel < 0) {
      toast.error(t("catalog.parInvalid"));
      return;
    }
    const purchaseUnit = stockForm.purchaseUnit || null;
    const purchaseToStock =
      stockForm.purchaseToStock.trim() === "" ? null : parseDecimal(stockForm.purchaseToStock);
    if (purchaseUnit && (purchaseToStock === null || !(purchaseToStock > 0))) {
      toast.error(t("catalog.conversionInvalid"));
      return;
    }
    const quantity =
      stockDialog.mode === "edit"
        ? stockDialog.item.quantity
        : parseDecimal(stockForm.quantity) ?? 0;

    setSaving(true);
    try {
      await pos.upsertInventoryItem({
        id: stockForm.id ?? "",
        sku: stockForm.sku.trim() || null,
        name,
        categoryId: stockForm.categoryId || null,
        unit: stockForm.unit,
        quantity,
          minThreshold: threshold,
          active: stockForm.active,
          unitCostCents,
          parLevel,
          purchaseUnit,
          purchaseToStock,
          usageUnit: stockForm.usageUnit || null,
          supplier: stockForm.supplier.trim() || null,
          createdAt: 0,
          updatedAt: 0,
        });
      toast.success(stockForm.id ? t("catalog.stockUpdated") : t("catalog.stockCreated"));
      setStockDialog(null);
      setStockForm(null);
      await load();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveAdjust(event: FormEvent) {
    event.preventDefault();
    if (!adjustForm || stockDialog?.mode !== "adjust") return;
    const quantity = parseDecimal(adjustForm.quantity);
    if (quantity === null || quantity <= 0) {
      toast.error(t("catalog.qtyPositive"));
      return;
    }
    const reason =
      adjustForm.reason === "Other"
        ? adjustForm.customReason.trim()
        : adjustForm.reason;
    if (!reason) {
      toast.error(t("catalog.reasonRequired"));
      return;
    }
    setSaving(true);
    try {
      const unitCostCents = adjustForm.unitCost.trim()
        ? Math.round((parseDecimal(adjustForm.unitCost) ?? 0) * 100)
        : 0;
      await pos.adjustStock({
        itemId: stockDialog.item.id,
        kind: adjustForm.kind,
        quantity,
        reason,
        note: adjustForm.note.trim() || null,
        staffId: session?.staffId ?? null,
        unitCostCents: adjustForm.kind === "add" ? unitCostCents : 0,
        vendor: adjustForm.kind === "add" ? adjustForm.vendor.trim() || null : null,
        expenseCategory:
          adjustForm.kind === "add" ? adjustForm.expenseCategory.trim() || null : null,
      });
      toast.success(t("catalog.stockAdjusted"));
      setStockDialog(null);
      setAdjustForm(null);
      await load();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveWaste(event: FormEvent) {
    event.preventDefault();
    if (!wasteForm || stockDialog?.mode !== "waste") return;
    const quantity = parseDecimal(wasteForm.quantity);
    if (quantity === null || quantity <= 0) {
      toast.error(t("catalog.qtyPositive"));
      return;
    }
    if (!wasteForm.reason) {
      toast.error(t("catalog.reasonRequired"));
      return;
    }
    setSaving(true);
    try {
      const unitCostCents = wasteForm.unitCost.trim()
        ? Math.round((parseDecimal(wasteForm.unitCost) ?? 0) * 100)
        : 0;
      await pos.adjustStock({
        itemId: stockDialog.item.id,
        kind: "waste",
        quantity,
        reason: wasteForm.reason,
        note: wasteForm.note.trim() || null,
        staffId: session?.staffId ?? null,
        unitCostCents,
      });
      toast.success(t("catalog.wasteLogged"));
      setStockDialog(null);
      setWasteForm(null);
      await load();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  }

  function openCountDialog() {
    requireManager(() => {
    const initial: Record<string, string> = {};
    for (const item of inventory) {
      if (item.active) initial[item.id] = String(item.quantity);
    }
    setCountInputs(initial);
    setCountQuery("");
    pos
      .listInventoryCounts(1)
      .then((rows) => setPriorCount(rows[0] ?? null))
      .catch(() => setPriorCount(null));
    setCountOpen(true);
    });
  }

  const countClosingCents = useMemo(() => {
    let sum = 0;
    for (const item of inventory) {
      const raw = countInputs[item.id];
      if (raw === undefined || raw.trim() === "") continue;
      const q = parseDecimal(raw);
      if (q === null) continue;
      sum += Math.round(q * item.unitCostCents);
    }
    return sum;
  }, [countInputs, inventory]);

  const countCogsCents =
    (priorCount?.closingValueCents ?? 0) +
    (valuation?.purchasesValueCents ?? 0) -
    countClosingCents -
    (valuation?.wasteValueCents ?? 0);

  async function saveCount() {
    if (!session?.staffId) return;
    const month = currentMonthBounds();
    const items = inventory
      .filter((i) => i.active)
      .map((i) => ({
        itemId: i.id,
        quantity: parseDecimal(countInputs[i.id] ?? "") ?? 0,
      }));
    setSavingCount(true);
    try {
      const c = await pos.createInventoryCount({
        periodStart: month.start,
        periodEnd: month.end,
        staffId: session.staffId,
        items,
      });
      toast.success(t("catalog.countSaved", { cogs: money(c.cogsCents) }));
      setCountOpen(false);
      await load();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSavingCount(false);
    }
  }

  function openReceiveDialog() {
    requireManager(() => {
    setReceiveVendor("");
    setReceiveLines([{ key: crypto.randomUUID(), itemId: "", qty: "", cost: "" }]);
    setReceiveOpen(true);
    });
  }

  async function saveReceive() {
    if (!session?.staffId) return;
    const vendor = receiveVendor.trim();
    const rows: { item: InventoryItem; stockQty: number; unitCostCents: number }[] = [];
    for (const line of receiveLines) {
      if (!line.itemId) continue;
      const item = inventory.find((i) => i.id === line.itemId);
      if (!item) continue;
      try {
        const computed = receiveLineToStock(
          { unit: item.unit, purchaseUnit: item.purchaseUnit ?? null, purchaseToStock: item.purchaseToStock ?? null },
          {
            purchaseQty: parseDecimal(line.qty) ?? NaN,
            invoiceCostCents: Math.round((parseDecimal(line.cost) ?? NaN) * 100),
          },
        );
        rows.push({ item, stockQty: computed.stockQty, unitCostCents: computed.unitCostCents });
      } catch (err) {
        toast.error(`${item.name}: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    if (rows.length === 0) {
      toast.error(t("catalog.receiveEmpty"));
      return;
    }
    setSavingReceive(true);
    try {
      for (const row of rows) {
        await pos.adjustStock({
          itemId: row.item.id,
          kind: "add",
          quantity: row.stockQty,
          reason: "Receiving from Supplier",
          staffId: session.staffId,
          unitCostCents: row.unitCostCents,
          vendor: vendor || null,
        });
      }
      toast.success(t("catalog.received", { count: rows.length }));
      setReceiveOpen(false);
      await load();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSavingReceive(false);
    }
  }

  function expenseFor(
    count: InventoryCount,
    kind: "cogs" | "waste",
  ): Record<string, unknown> | null {
    if (!session) return null;
    const amountCents = kind === "cogs" ? count.cogsCents : count.wasteValueCents;
    if (!amountCents) return null;
    const date = count.periodEnd.slice(0, 10);
    const id = `EXP-${kind === "cogs" ? "COGS" : "WASTE"}-${date.replace(/-/g, "")}`;
    return {
      id,
      companyId: session.companyId,
      createdBy: session.userId,
      userId: session.userId,
      issueDate: date,
      date,
      description:
        kind === "cogs"
          ? `Cost of goods sold (${date})`
          : `Inventory waste (${date})`,
      category: kind === "cogs" ? "Cost of Goods Sold" : "Waste / Shrinkage",
      vendor: "Internal - Inventory",
      subtotal: amountCents / 100,
      taxAmount: 0,
      totalAmount: amountCents / 100,
      status: "paid",
      locationId: session.locationId,
      locationName: session.locationName ?? session.companyName ?? session.locationId,
      source: "pos",
      notes: `From inventory count ${count.id}`,
    };
  }

  async function postCount(count: InventoryCount) {
    const cogs = expenseFor(count, "cogs");
    if (!cogs) {
      toast.error(t("catalog.nothingToPost"));
      return;
    }
    const waste = expenseFor(count, "waste");
    try {
      await assertLeaseActive();
      const res = await pos.postCountExpenses(count.id, cogs, waste);
      nudgeSync();
      toast.success(t("catalog.postedCogs", { id: res.cogsExpenseId }));
      setCounts(await pos.listInventoryCounts(6).catch(() => counts));
    } catch (err) {
      toast.error(String(err));
    }
  }

  async function saveMenuForm(event: FormEvent) {
    event.preventDefault();
    if (!menuForm) return;
    const name = menuForm.name.trim();
    if (!name) {
      toast.error(t("catalog.nameRequired"));
      return;
    }
    const priceCents = Math.round((parseDecimal(menuForm.price) ?? -1) * 100);
    if (priceCents < 0) {
      toast.error(t("catalog.priceInvalid"));
      return;
    }
    const modifiers: CatalogModifier[] = [];
    for (const modifier of menuForm.modifiers) {
      const modifierName = modifier.name.trim();
      if (!modifierName) continue;
      const modifierPrice = Math.round((parseDecimal(modifier.price) ?? 0) * 100);
      if (modifierPrice < 0) {
        toast.error(t("catalog.modifierPriceInvalid", { name: modifierName }));
        return;
      }
      modifiers.push({
        id: modifier.id,
        name: modifierName,
        priceCents: modifierPrice,
        sort: modifiers.length,
      });
    }
    setSaving(true);
    try {
      const itemId = menuForm.id ?? `c-${crypto.randomUUID()}`;
      await pos.upsertCatalogItem({
        id: itemId,
        name,
        priceCents,
        taxable: menuForm.taxable,
        categoryId: menuForm.categoryId || undefined,
        station: menuForm.station || undefined,
        status: menuForm.status,
        manual86: menuForm.manual86,
        modifiers,
      });
      const linkQty = parseDecimal(menuForm.linkQty) ?? NaN;
      if (menuForm.linkStockId && (!Number.isFinite(linkQty) || linkQty <= 0)) {
        throw new Error(t("catalog.linkQtyInvalid"));
      }
      await pos.setCatalogStockLink({
        catalogItemId: itemId,
        stockItemId: menuForm.linkStockId || null,
        qty: menuForm.linkStockId ? linkQty : null,
      });
      const recipeLines = menuForm.recipeLines
        .filter((r) => r.stockItemId)
        .map((r) => ({
          stockItemId: r.stockItemId,
          quantity: parseDecimal(r.qty) ?? NaN,
          usageUnit: r.usageUnit || null,
        }));
      for (const rl of recipeLines) {
        if (!Number.isFinite(rl.quantity) || rl.quantity <= 0) throw new Error(t("catalog.recipeQtyInvalid"));
      }
      await pos.setRecipe(itemId, recipeLines);
      toast.success(menuForm.id ? t("catalog.menuUpdated") : t("catalog.menuCreated"));
      setMenuDialog(null);
      setMenuForm(null);
      await load();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleMenuStatus(item: CatalogItem) {
    const next = item.status === "active" ? "inactive" : "active";
    try {
      await pos.setCatalogStatus(item.id, next);
      await load();
    } catch (err) {
      toast.error(String(err));
    }
  }

  async function toggleManual86(item: CatalogItem) {
    const next = !((item as unknown as { manual86?: boolean; manual_86?: boolean }).manual86 ?? (item as unknown as { manual_86?: boolean }).manual_86 ?? false);
    try {
      await pos.setManual86(item.id, next);
      await load();
      toast.success(next ? t("catalog.marked86") : t("catalog.unmarked86"));
    } catch (err) {
      toast.error(String(err));
    }
  }

  const currentName = session?.staffName || session?.companyName || "RDZ POS";
  const roleLabel = session?.staffRole === "manager" ? t("staff.manager") : t("staff.cashier");

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <header className="h-20 flex items-center justify-between px-4 shrink-0 bg-white border-b border-gray-200">
        <div className="relative flex flex-1 shrink items-center max-w-2xl">
          <Search className="absolute left-3 w-4 h-4 text-gray-400" />
          <Input
            type="search"
            placeholder={activeTab === "stock" ? t("catalog.searchStock") : t("catalog.searchMenu")}
            value={activeTab === "stock" ? stockQuery : menuQuery}
            onChange={(event) =>
              activeTab === "stock"
                ? setStockQuery(event.target.value)
                : setMenuQuery(event.target.value)
            }
            className="w-full pl-10 pr-4 py-2 bg-gray-100 border rounded-lg text-gray-500 focus:bg-white focus:border-orange-300 transition-all outline-none"
          />
        </div>

        <div className="flex items-center gap-4 ml-4">
          <Button
            variant="ghost"
            title={t("common.refresh")}
            onClick={() => void load()}
            className="p-2 hover:bg-gray-100 rounded-full"
          >
            <RefreshCw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
          </Button>

          <div className="flex items-center gap-3 bg-white px-4 py-2 border border-gray-100 rounded-xl shadow-sm">
            <span className="w-10 h-10 rounded-full bg-orange-500 text-white text-sm font-bold flex items-center justify-center">
              {currentName.slice(0, 1).toUpperCase()}
            </span>
            <div className="flex flex-col">
              <span className="text-sm font-bold leading-none">{currentName}</span>
              <span className="text-[10px] text-gray-400 uppercase">{roleLabel}</span>
            </div>
          </div>
        </div>
      </header>

      <div className="bg-white border-b px-4 py-3 flex items-center justify-between gap-3 overflow-x-auto shrink-0">
        <div className="flex gap-2">
          {(
            [
              { id: "stock", label: "catalog.tabStock" },
              { id: "menu", label: "catalog.tabMenu" },
              { id: "inbox", label: "catalog.tabInbox" as DictKey },
            ] as { id: InventoryTab; label: DictKey }[]
          ).map(({ id, label }) => (
            <Button
              key={id}
              variant="ghost"
              onClick={() => setActiveTab(id)}
              className={`h-auto px-4 py-1.5 rounded-full text-sm font-medium border transition ${
                activeTab === id
                  ? "bg-orange-50 text-orange-700 border-orange-200"
                  : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
              }`}
            >
              {t(label)}
            </Button>
          ))}
        </div>

        {activeTab !== "inbox" ? (
          <Button
            onClick={() => (activeTab === "stock" ? openNewStock() : openNewMenu())}
            className="bg-orange-500 hover:bg-orange-600 text-white px-3 py-2 rounded-lg text-sm font-bold flex items-center gap-2 shadow-md shrink-0"
          >
            <Plus className="w-4 h-4" />
            {activeTab === "stock" ? t("catalog.newStockItem") : t("catalog.newMenuItem")}
          </Button>
        ) : null}
      </div>

      <div className="flex-1 overflow-y-auto p-6 bg-white">
        {activeTab === "stock" ? (
          <>
            <div className="flex justify-between items-center mb-4 flex-wrap gap-3">
              <h1 className="text-xl font-bold text-gray-900">{t("catalog.tabStock")}</h1>
              <div className="flex items-center gap-2">
                <span className="px-3 py-1 rounded-full bg-orange-50 text-orange-600 text-xs font-semibold border border-orange-100 shadow-sm">
                  {t("catalog.stockedItems", { count: inventory.filter((item) => item.active).length })}
                </span>
                <Button
                  variant="outline"
                  onClick={() => {
                    const groups = buildOrderList(inventory);
                    const initial: Record<string, string> = {};
                    for (const g of groups) for (const l of g.lines) initial[l.itemId] = String(l.suggested);
                    setOrderQty(initial);
                    setOrderOpen(true);
                  }}
                  className="h-auto px-3 py-1.5 rounded-full text-xs font-bold border-gray-200 text-gray-700 hover:bg-gray-50 flex items-center gap-1"
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  {t("catalog.orderList")} ({belowParCount(inventory)})
                </Button>
                <Button
                  variant="outline"
                  onClick={openReceiveDialog}
                  className="h-auto px-3 py-1.5 rounded-full text-xs font-bold border-gray-200 text-gray-700 hover:bg-gray-50 flex items-center gap-1"
                >
                  <Truck className="w-3.5 h-3.5" />
                  {t("catalog.receive")}
                </Button>
                <Button
                  variant="outline"
                  onClick={openCountDialog}
                  className="h-auto px-3 py-1.5 rounded-full text-xs font-bold border-gray-200 text-gray-700 hover:bg-gray-50"
                >
                  {t("catalog.stockCount")}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 mb-4 text-center">
              <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
                <div className="text-lg font-bold text-gray-900">
                  {money(valuation?.inventoryValueCents ?? 0)}
                </div>
                <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">
                  {t("catalog.inventoryValue")}
                </div>
              </div>
              <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
                <div className="text-lg font-bold text-green-700">
                  {money(valuation?.purchasesValueCents ?? 0)}
                </div>
                <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">
                  {t("catalog.purchasedMonth")}
                </div>
              </div>
              <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
                <div className="text-lg font-bold text-red-600">
                  {money(valuation?.wasteValueCents ?? 0)}
                </div>
                <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">
                  {t("catalog.wasteMonth")}
                </div>
              </div>
            </div>

            {counts.length > 0 ? (
              <div className="mb-4 rounded-xl border border-gray-100 bg-white p-4">
                <h3 className="text-sm font-bold text-gray-900 mb-2">
                  {t("catalog.inventoryCounts")}
                </h3>
                <ul className="divide-y divide-gray-100">
                  {counts.map((count) => (
                    <li
                      key={count.id}
                      className="py-2 flex items-center justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-gray-800">
                          {count.periodEnd.slice(0, 10)}
                        </div>
                        <div className="text-xs text-gray-400">
                          {t("catalog.cogsLine", {
                            cogs: money(count.cogsCents),
                            closing: money(count.closingValueCents),
                          })}
                        </div>
                      </div>
                      {count.expenseId ? (
                        <span className="shrink-0 rounded-full bg-green-50 border border-green-200 text-green-700 text-[10px] font-bold px-2 py-1 uppercase">
                          {t("catalog.posted")}
                        </span>
                      ) : (
                        <Button
                          variant="outline"
                          onClick={() => void postCount(count)}
                          className="h-auto px-3 py-1.5 rounded-lg text-xs font-bold text-orange-600 border-orange-200 hover:bg-orange-50"
                        >
                          {t("catalog.postCogs")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}


            <div className="flex justify-between items-center mb-6 flex-wrap gap-3">
              <div className="flex gap-2 flex-wrap">
                <Button
                  onClick={() => setStockCategory("all")}
                  className={
                    stockCategory === "all"
                      ? "px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                      : "px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                  }
                >
                  {t("catalog.all")}
                </Button>
                {categories.map((category) => (
                  <Button
                    key={category.id}
                    onClick={() => setStockCategory(category.id)}
                    className={
                      stockCategory === category.id
                        ? "px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                        : "px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                    }
                  >
                    {category.name}
                  </Button>
                ))}
              </div>

              <div className="flex gap-2 flex-wrap ml-auto">
                {(
                  [
                    { id: "all", label: "catalog.all", count: inventory.length },
                    { id: "critical", label: "catalog.critical", count: statusCounts.critical },
                    { id: "low", label: "catalog.lowStock", count: statusCounts.low },
                    { id: "stable", label: "catalog.stable", count: statusCounts.stable },
                  ] as { id: "all" | StockStatus; label: DictKey; count: number }[]
                ).map(({ id, label, count }) => (
                  <Button
                    key={id}
                    onClick={() => setStockFilter(id)}
                    className={
                      stockFilter === id
                        ? "px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                        : "px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                    }
                  >
                    {t(label)} ({count})
                  </Button>
                ))}
                <Button
                  onClick={() => setBelowParOnly(!belowParOnly)}
                  className={
                    belowParOnly
                      ? "px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                      : "px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                  }
                >
                  {t("catalog.belowPar")} ({belowParCount(inventory)})
                </Button>
              </div>
            </div>

            <div className="border border-gray-200 rounded-xl overflow-hidden bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] border-collapse text-left">
                  <thead>
                    <tr className="bg-gray-50 text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200">
                      <th className="text-left py-3 pl-4 pr-4 whitespace-nowrap">{t("catalog.thItem")}</th>
                      <th className="text-left py-3 px-4 whitespace-nowrap">{t("catalog.thCategory")}</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">{t("catalog.thQuantity")}</th>
                      <th className="text-center py-3 px-4 whitespace-nowrap">{t("catalog.thUnit")}</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">{t("catalog.thMin")}</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">{t("catalog.costCol")}</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">{t("catalog.thStatus")}</th>
                      <th className="text-right py-3 pl-4 pr-4 whitespace-nowrap">{t("catalog.thActions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-sm">
                    {visibleStock.map((item) => {
                      const status = stockStatus(item);
                      return (
                        <tr
                          key={item.id}
                          onClick={(event) => {
                            if (!(event.target as HTMLElement).closest("button")) {
                              setStockDialog({ mode: "view", item });
                            }
                          }}
                          className="hover:bg-orange-50/30 transition-colors cursor-pointer"
                        >
                          <td className="py-3 pl-4 pr-4">
                            <div className="font-bold text-gray-900">{item.name}</div>
                            <div className="text-xs text-gray-400 mt-0.5">
                              SKU: {item.sku ?? "--"}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-gray-600">
                            {categoryName(item.categoryId)}
                          </td>
                          <td
                            className={`text-right py-3 px-4 font-medium ${
                              item.quantity < 0 ? "text-red-600" : "text-gray-700"
                            }`}
                          >
                            {formatQuantity(item.quantity, locale)}
                            {item.quantity < 0 ? (
                              <span className="ml-2 text-[10px] font-bold uppercase text-red-500">
                                {t("catalog.negative")}
                              </span>
                            ) : null}
                          </td>
                          <td className="text-center py-3 px-4 text-gray-500">{item.unit}</td>
                          <td className="text-right py-3 px-4 text-gray-500">
                            {formatQuantity(item.minThreshold, locale)}
                          </td>
                          <td className="text-right py-3 px-4">
                            <div className="font-medium text-gray-800">{money(item.unitCostCents)}</div>
                            <div className="text-[11px] text-gray-400">
                              {money(Math.round(item.quantity * item.unitCostCents))}
                            </div>
                          </td>
                          <td className="text-right py-3 px-4">
                            <span className={statusChipClasses(item.active)}>
                              {item.active ? t("catalog.active") : t("catalog.inactive")}
                            </span>
                            <span className={`ml-2 ${stockStatusClasses(status)}`}>
                              {t(STATUS_KEY[status])}
                            </span>
                          </td>
                          <td className="text-right py-3 pl-4 pr-4">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                title={t("catalog.view")}
                                onClick={() => setStockDialog({ mode: "view", item })}
                                className="p-1.5 hover:bg-gray-100 rounded text-gray-600 transition"
                              >
                                <Eye className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                title={t("catalog.adjustStock")}
                                onClick={() => openAdjust(item)}
                                className="p-1.5 hover:bg-orange-100 rounded text-gray-600 hover:text-orange-600 transition"
                              >
                                <PackagePlus className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                title={t("catalog.logWaste")}
                                onClick={() => {
                                  setWasteForm({ quantity: "", unitCost: "", reason: WASTE_REASONS[0], note: "" });
                                  setStockDialog({ mode: "waste", item });
                                }}
                                className="p-1.5 hover:bg-red-100 rounded text-gray-600 hover:text-red-600 transition"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                title={t("staff.edit")}
                                onClick={() => openEditStock(item)}
                                className="p-1.5 hover:bg-orange-100 rounded text-gray-600 hover:text-orange-600 transition"
                              >
                                <Edit2 className="w-4 h-4" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {visibleStock.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-sm text-gray-400">
                          {loading ? t("catalog.loadingStock") : t("catalog.noStockMatch")}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : activeTab === "inbox" ? (
          <PendingInbox />
        ) : (
          <>
            <div className="flex justify-between items-center mb-4">
              <h1 className="text-xl font-bold text-gray-900">{t("catalog.tabMenu")}</h1>
              <span className="px-3 py-1 rounded-full bg-orange-50 text-orange-600 text-xs font-semibold border border-orange-100 shadow-sm">
                {t("catalog.sellableItems", { count: catalog.filter((item) => item.status === "active").length })}
              </span>
            </div>

            <div className="flex gap-2 flex-wrap mb-6">
              <Button
                onClick={() => setMenuCategory("all")}
                className={
                  menuCategory === "all"
                    ? "px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                    : "px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                }
              >
                {t("catalog.all")}
              </Button>
              {categories.map((category) => (
                <Button
                  key={category.id}
                  onClick={() => setMenuCategory(category.id)}
                  className={
                    menuCategory === category.id
                      ? "px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                      : "px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                  }
                >
                  {category.name}
                </Button>
              ))}
            </div>

            <div className="mb-6">
              <CategoriesCard
                onChanged={() => {
                  void loadCategoriesWithSeed()
                    .then(setCategories)
                    .catch(() => undefined);
                }}
              />
            </div>

            <div className="border border-gray-200 rounded-xl overflow-hidden bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-left">
                  <thead>
                    <tr className="bg-gray-50 text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200">
                      <th className="text-left py-3 pl-4 pr-4 whitespace-nowrap">{t("catalog.thItem")}</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">{t("catalog.thPrice")}</th>
                      <th className="text-left py-3 px-4 whitespace-nowrap">{t("catalog.thCategory")}</th>
                      <th className="text-center py-3 px-4 whitespace-nowrap">{t("catalog.thStation")}</th>
                      <th className="text-center py-3 px-4 whitespace-nowrap">{t("catalog.thTaxable")}</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">{t("catalog.thStatus")}</th>
                      <th className="text-right py-3 pl-4 pr-4 whitespace-nowrap">{t("catalog.thActions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-sm">
                    {visibleMenu.map((item) => (
                      <tr
                        key={item.id}
                        onClick={(event) => {
                          if (!(event.target as HTMLElement).closest("button")) {
                            openEditMenu(item);
                          }
                        }}
                        className="hover:bg-orange-50/30 transition-colors cursor-pointer"
                      >
                        <td className="py-3 pl-4 pr-4">
                          <div className="font-bold text-gray-900">{localizedItem(item)}</div>
                          {item.modifiers.length > 0 ? (
                            <div className="text-xs text-gray-400 mt-0.5">
                              {t("catalog.modifierCount", { count: item.modifiers.length })}
                            </div>
                          ) : null}
                        </td>
                        <td className="text-right py-3 px-4 font-medium text-gray-700">
                          {money(item.priceCents)}
                        </td>
                        <td className="py-3 px-4 text-gray-600">
                          {categoryName(item.categoryId)}
                        </td>
                        <td className="text-center py-3 px-4 text-gray-500 capitalize">
                          {item.station ?? "--"}
                        </td>
                        <td className="text-center py-3 px-4 text-gray-500">
                          {item.taxable ? t("catalog.yes") : t("catalog.no")}
                        </td>
                        <td className="text-right py-3 px-4">
                          <span className={statusChipClasses(item.status === "active")}>
                            {item.status === "active" ? t("catalog.active") : t("catalog.inactive")}
                          </span>
                        </td>
                        <td className="text-right py-3 pl-4 pr-4">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              title={t("staff.edit")}
                              onClick={() => openEditMenu(item)}
                              className="p-1.5 hover:bg-orange-100 rounded text-gray-600 hover:text-orange-600 transition"
                            >
                              <Edit2 className="w-4 h-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              title={item.status === "active" ? t("catalog.deactivate") : t("catalog.activate")}
                              onClick={() => void toggleMenuStatus(item)}
                              className="p-1.5 hover:bg-red-100 rounded text-gray-600 hover:text-red-600 transition"
                            >
                              <Power className="w-4 h-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              title={t("catalog.toggle86")}
                              onClick={() => void toggleManual86(item)}
                              className={`p-1.5 rounded transition ${((item as unknown as { manual86?: boolean }).manual86 ?? (item as unknown as { manual_86?: boolean }).manual_86) ? "bg-amber-100 text-amber-700" : "hover:bg-amber-50 text-gray-600 hover:text-amber-600"}`}
                            >
                              86
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {visibleMenu.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-sm text-gray-400">
                          {loading ? t("catalog.loadingMenu") : t("register.catalogEmpty")}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Stock item create/edit */}
      <Dialog
        open={stockDialog?.mode === "new" || stockDialog?.mode === "edit"}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setStockDialog(null);
            setStockForm(null);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {stockForm?.id ? t("catalog.editStockItem") : t("catalog.newStockItem")}
            </DialogTitle>
            <DialogDescription>
              {t("catalog.stockDesc")}
            </DialogDescription>
          </DialogHeader>
          {stockForm ? (
            <form onSubmit={(event) => void saveStockForm(event)} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>{t("settings.name")}</label>
                  <input
                    autoFocus
                    type="text"
                    value={stockForm.name}
                    onChange={(event) => setStockForm({ ...stockForm, name: event.target.value })}
                    className={FIELD_CLASS}
                    placeholder={t("catalog.namePlaceholder")}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>SKU</label>
                  <input
                    type="text"
                    value={stockForm.sku}
                    onChange={(event) => setStockForm({ ...stockForm, sku: event.target.value })}
                    className={FIELD_CLASS}
                    placeholder={t("catalog.skuPlaceholder")}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.category")}</label>
                  <select
                    value={stockForm.categoryId}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, categoryId: event.target.value })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="">{t("catalog.noCategory")}</option>
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.unit")}</label>
                  <select
                    value={stockForm.unit}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, unit: event.target.value as InventoryUnit })
                    }
                    className={FIELD_CLASS}
                  >
                    {INVENTORY_UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>
                    {stockForm.id ? t("catalog.quantityAdjustOnly") : t("catalog.initialQuantity")}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={stockForm.quantity}
                    disabled={Boolean(stockForm.id)}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, quantity: event.target.value })
                    }
                    className={stockForm.id ? DISABLED_FIELD_CLASS : FIELD_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.minThreshold")}</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={stockForm.minThreshold}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, minThreshold: event.target.value })
                    }
                    className={FIELD_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.unitCost")}</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={stockForm.unitCost}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, unitCost: event.target.value })
                    }
                    className={FIELD_CLASS}
                    placeholder={t("catalog.unitCostPh")}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.parLevel")}</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={stockForm.parLevel}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, parLevel: event.target.value })
                    }
                    className={FIELD_CLASS}
                    placeholder={t("catalog.parPlaceholder")}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.supplier")}</label>
                  <input
                    type="text"
                    value={stockForm.supplier}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, supplier: event.target.value })
                    }
                    className={FIELD_CLASS}
                    placeholder={t("catalog.supplierPlaceholder")}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.purchaseUnit")}</label>
                  <select
                    value={stockForm.purchaseUnit}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, purchaseUnit: event.target.value })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="">{t("catalog.noneUnit")}</option>
                    {INVENTORY_UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.purchaseToStock")}</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={stockForm.purchaseToStock}
                    disabled={!stockForm.purchaseUnit}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, purchaseToStock: event.target.value })
                    }
                    className={stockForm.purchaseUnit ? FIELD_CLASS : DISABLED_FIELD_CLASS}
                    placeholder={t("catalog.purchaseToStockPh")}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.usageUnit")}</label>
                  <select
                    value={stockForm.usageUnit}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, usageUnit: event.target.value })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="">{t("catalog.noneUnit")}</option>
                    {INVENTORY_UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={stockForm.active}
                  onChange={(event) => setStockForm({ ...stockForm, active: event.target.checked })}
                  className="h-4 w-4 rounded accent-orange-500"
                />
                {t("catalog.active")}
              </label>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setStockDialog(null);
                    setStockForm(null);
                  }}
                >
                  {t("common.cancel")}
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? t("settings.saving") : t("catalog.saveItem")}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Adjust stock */}
      <Dialog
        open={stockDialog?.mode === "adjust"}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setStockDialog(null);
            setAdjustForm(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("catalog.adjustStock")}</DialogTitle>
            {stockDialog?.mode === "adjust" ? (
              <DialogDescription>
                {t("catalog.currentOf", {
                  name: stockDialog.item.name,
                  quantity: stockDialog.item.quantity,
                  unit: stockDialog.item.unit,
                })}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {adjustForm && stockDialog?.mode === "adjust" ? (
            <form onSubmit={(event) => void saveAdjust(event)} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.adjustmentType")}</label>
                  <select
                    value={adjustForm.kind}
                    onChange={(event) =>
                      setAdjustForm({
                        ...adjustForm,
                        kind: event.target.value as "add" | "remove",
                      })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="add">{t("catalog.addStockIn")}</option>
                    <option value="remove">{t("catalog.removeStockOut")}</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.quantityUnit", { unit: stockDialog.item.unit })}</label>
                  <input
                    autoFocus
                    type="number"
                    step="any"
                    min="0"
                    value={adjustForm.quantity}
                    onChange={(event) =>
                      setAdjustForm({ ...adjustForm, quantity: event.target.value })
                    }
                    className={FIELD_CLASS}
                    placeholder={t("catalog.qtyPlaceholder")}
                  />
                </div>
              </div>
              {adjustForm.kind === "add" ? (
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className={LABEL_CLASS}>{t("catalog.unitCost")}</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={adjustForm.unitCost}
                      onChange={(event) =>
                        setAdjustForm({ ...adjustForm, unitCost: event.target.value })
                      }
                      className={FIELD_CLASS}
                      placeholder="0.00"
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>{t("catalog.vendor")}</label>
                    <input
                      type="text"
                      value={adjustForm.vendor}
                      onChange={(event) =>
                        setAdjustForm({ ...adjustForm, vendor: event.target.value })
                      }
                      className={FIELD_CLASS}
                      placeholder={t("catalog.vendorPlaceholder")}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>{t("catalog.costCategory")}</label>
                    <input
                      type="text"
                      value={adjustForm.expenseCategory}
                      onChange={(event) =>
                        setAdjustForm({ ...adjustForm, expenseCategory: event.target.value })
                      }
                      className={FIELD_CLASS}
                      placeholder={t("catalog.costCategoryPlaceholder")}
                    />
                  </div>
                </div>
              ) : null}
              <div>
                <label className={LABEL_CLASS}>{t("catalog.reason")}</label>
                <select
                  value={adjustForm.reason}
                  onChange={(event) =>
                    setAdjustForm({ ...adjustForm, reason: event.target.value })
                  }
                  className={FIELD_CLASS}
                >
                  {ADJUST_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {t(REASON_LABEL[reason] ?? "catalog.reasonOther")}
                    </option>
                  ))}
                  <option value="Other">{t("catalog.otherSpecify")}</option>
                </select>
                {adjustForm.reason === "Other" ? (
                  <input
                    type="text"
                    placeholder={t("catalog.describeReason")}
                    value={adjustForm.customReason}
                    onChange={(event) =>
                      setAdjustForm({ ...adjustForm, customReason: event.target.value })
                    }
                    className={`${FIELD_CLASS} mt-2`}
                  />
                ) : null}
              </div>
              <div>
                <label className={LABEL_CLASS}>{t("tabs.notesOptional")}</label>
                <textarea
                  rows={2}
                  value={adjustForm.note}
                  onChange={(event) =>
                    setAdjustForm({ ...adjustForm, note: event.target.value })
                  }
                  className={`${FIELD_CLASS} resize-none`}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setStockDialog(null);
                    setAdjustForm(null);
                  }}
                >
                  {t("common.cancel")}
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? t("settings.saving") : t("catalog.saveAdjustment")}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Log waste */}
      <Dialog
        open={stockDialog?.mode === "waste"}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setStockDialog(null);
            setWasteForm(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("catalog.logWaste")}</DialogTitle>
            {stockDialog?.mode === "waste" ? (
              <DialogDescription>
                {t("catalog.currentOf", {
                  name: stockDialog.item.name,
                  quantity: stockDialog.item.quantity,
                  unit: stockDialog.item.unit,
                })}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {wasteForm && stockDialog?.mode === "waste" ? (
            <form onSubmit={(event) => void saveWaste(event)} className="space-y-4">
              <div>
                <label className={LABEL_CLASS}>{t("catalog.quantityUnit", { unit: stockDialog.item.unit })}</label>
                <input
                  autoFocus
                  type="number"
                  step="any"
                  min="0"
                  value={wasteForm.quantity}
                  onChange={(event) => setWasteForm({ ...wasteForm, quantity: event.target.value })}
                  className={FIELD_CLASS}
                  placeholder={t("catalog.wasteQtyPlaceholder")}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>{t("catalog.unitCostLoss")}</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={wasteForm.unitCost}
                  onChange={(event) => setWasteForm({ ...wasteForm, unitCost: event.target.value })}
                  className={FIELD_CLASS}
                  placeholder={t("catalog.unitCostOptional")}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>{t("catalog.reason")}</label>
                <select
                  value={wasteForm.reason}
                  onChange={(event) => setWasteForm({ ...wasteForm, reason: event.target.value })}
                  className={FIELD_CLASS}
                >
                  {WASTE_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {t(REASON_LABEL[reason] ?? "catalog.reasonOther")}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={LABEL_CLASS}>{t("catalog.noteOptional")}</label>
                <input
                  type="text"
                  value={wasteForm.note}
                  onChange={(event) => setWasteForm({ ...wasteForm, note: event.target.value })}
                  className={FIELD_CLASS}
                  placeholder={t("catalog.notePlaceholder")}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setStockDialog(null);
                    setWasteForm(null);
                  }}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="submit"
                  disabled={saving}
                  className="bg-red-600 hover:bg-red-700 text-white"
                >
                  {saving ? t("settings.saving") : t("catalog.logWaste")}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Stock item view */}
      <Dialog
        open={stockDialog?.mode === "view"}
        onOpenChange={(open) => {
          if (!open) setStockDialog(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{stockDialog?.mode === "view" ? stockDialog.item.name : ""}</DialogTitle>
            <DialogDescription>{t("catalog.stockDetail")}</DialogDescription>
          </DialogHeader>
          {stockDialog?.mode === "view" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <span className={LABEL_CLASS}>SKU</span>
                  <p className="text-gray-700">{stockDialog.item.sku ?? "--"}</p>
                </div>
                <div>
                  <span className={LABEL_CLASS}>{t("catalog.category")}</span>
                  <p className="text-gray-700">{categoryName(stockDialog.item.categoryId)}</p>
                </div>
                <div>
                  <span className={LABEL_CLASS}>{t("catalog.thQuantity")}</span>
                  <p
                    className={
                      stockDialog.item.quantity < 0 ? "text-red-600 font-bold" : "text-gray-700"
                    }
                  >
                    {formatQuantity(stockDialog.item.quantity, locale)} {stockDialog.item.unit}
                  </p>
                </div>
                <div>
                  <span className={LABEL_CLASS}>{t("catalog.thStatus")}</span>
                  <p className="text-gray-700">
                    {t(STATUS_KEY[stockStatus(stockDialog.item)])}
                  </p>
                </div>
              </div>

              <div>
                <span className={LABEL_CLASS}>{t("catalog.recentMovements")}</span>
                {movements.length === 0 ? (
                  <p className="text-sm text-gray-400">{t("catalog.noMovements")}</p>
                ) : (
                  <ul className="max-h-48 overflow-y-auto divide-y divide-gray-100 text-sm">
                    {movements.map((movement) => (
                      <li key={movement.id} className="py-2 flex justify-between gap-3">
                        <div className="min-w-0">
                          <span className="font-medium text-gray-800 capitalize">
                            {t(KIND_LABEL[movement.kind] ?? "catalog.kindRemove")}
                          </span>
                          <span className="text-gray-500"> — {t(REASON_LABEL[movement.reason] ?? "catalog.reasonOther")}</span>
                          {movement.note ? (
                            <div className="text-xs text-gray-400 truncate">{movement.note}</div>
                          ) : null}
                        </div>
                        <div className="text-right shrink-0">
                          <span
                            className={
                              movement.kind === "add"
                                ? "text-green-700 font-bold"
                                : "text-red-600 font-bold"
                            }
                          >
                            {movement.kind === "add" ? "+" : "-"}
                            {formatQuantity(movement.quantity, locale)} {movement.unit}
                          </span>
                          <div className="text-xs text-gray-400">
                            {formatDateTime(movement.createdAt, settings.dateFormat, locale)}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => {
                    const item = stockDialog.item;
                    setStockDialog(null);
                    openEditStock(item);
                  }}
                >
                  {t("catalog.editItem")}
                </Button>
                <Button
                  onClick={() => { const item = stockDialog.item; openAdjust(item); }}
                >
                  {t("catalog.adjustStock")}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Menu item create/edit */}
      <Dialog
        open={menuDialog !== null}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setMenuDialog(null);
            setMenuForm(null);
          }
        }}
      >
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{menuForm?.id ? t("catalog.editMenuItem") : t("catalog.newMenuItem")}</DialogTitle>
            <DialogDescription>
              {t("catalog.menuDesc")}
            </DialogDescription>
          </DialogHeader>
          {menuForm ? (
            <form onSubmit={(event) => void saveMenuForm(event)} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>{t("settings.name")}</label>
                  <input
                    autoFocus
                    type="text"
                    value={menuForm.name}
                    onChange={(event) => setMenuForm({ ...menuForm, name: event.target.value })}
                    className={FIELD_CLASS}
                    placeholder={t("catalog.menuNamePlaceholder")}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.priceUsd")}</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={menuForm.price}
                    onChange={(event) => setMenuForm({ ...menuForm, price: event.target.value })}
                    className={FIELD_CLASS}
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.category")}</label>
                  <select
                    value={menuForm.categoryId}
                    onChange={(event) =>
                      setMenuForm({ ...menuForm, categoryId: event.target.value })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="">{t("catalog.noCategory")}</option>
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.thStation")}</label>
                  <select
                    value={menuForm.station}
                    onChange={(event) =>
                      setMenuForm({
                        ...menuForm,
                        station: event.target.value as MenuForm["station"],
                      })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="">{t("catalog.unassigned")}</option>
                    <option value="kitchen">{t("catalog.kitchen")}</option>
                    <option value="bar">{t("catalog.bar")}</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.thStatus")}</label>
                  <select
                    value={menuForm.status}
                    onChange={(event) =>
                      setMenuForm({
                        ...menuForm,
                        status: event.target.value as MenuForm["status"],
                      })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="active">{t("catalog.active")}</option>
                    <option value="inactive">{t("catalog.inactive")}</option>
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={menuForm.taxable}
                  onChange={(event) => setMenuForm({ ...menuForm, taxable: event.target.checked })}
                  className="h-4 w-4 rounded accent-orange-500"
                />
                {t("catalog.taxable")}
              </label>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.linkedStock")}</label>
                  <select
                    value={menuForm.linkStockId}
                    onChange={(event) =>
                      setMenuForm({ ...menuForm, linkStockId: event.target.value })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="">{t("catalog.noLink")}</option>
                    {inventory
                      .filter((i) => i.active)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.unit})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("catalog.linkQty")}</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={menuForm.linkQty}
                    disabled={!menuForm.linkStockId}
                    onChange={(event) =>
                      setMenuForm({ ...menuForm, linkQty: event.target.value })
                    }
                    className={menuForm.linkStockId ? FIELD_CLASS : DISABLED_FIELD_CLASS}
                    placeholder="1"
                  />
                </div>
              </div>
              <p className="text-xs text-gray-400">{t("catalog.linkHint")}</p>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={menuForm.manual86}
                  onChange={(event) => setMenuForm({ ...menuForm, manual86: event.target.checked })}
                  className="h-4 w-4 rounded accent-orange-500"
                />
                {t("catalog.manual86")}
              </label>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label className={LABEL_CLASS}>{t("catalog.recipe")}</label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setMenuForm({
                        ...menuForm,
                        recipeLines: [...menuForm.recipeLines, { stockItemId: "", qty: "", usageUnit: "" }],
                      })
                    }
                  >
                    <Plus className="mr-1 h-4 w-4" />
                    {t("catalog.addIngredient")}
                  </Button>
                </div>
                {menuForm.recipeLines.length === 0 ? (
                  <p className="text-xs text-gray-400">{t("catalog.recipeHint")}</p>
                ) : (
                  <div className="space-y-2">
                    {menuForm.recipeLines.map((row, index) => (
                      <div key={index} className="grid grid-cols-[minmax(0,1fr)_5rem_5rem_2.5rem] gap-2 items-center">
                        <select
                          value={row.stockItemId}
                          onChange={(event) =>
                            setMenuForm({
                              ...menuForm,
                              recipeLines: menuForm.recipeLines.map((r, i) =>
                                i === index ? { ...r, stockItemId: event.target.value } : r,
                              ),
                            })
                          }
                          className={FIELD_CLASS}
                        >
                          <option value="">{t("catalog.pickStock")}</option>
                          {inventory.filter((i) => i.active).map((i) => (
                            <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={row.qty}
                          placeholder={t("catalog.qtyPlaceholder")}
                          onChange={(event) =>
                            setMenuForm({
                              ...menuForm,
                              recipeLines: menuForm.recipeLines.map((r, i) =>
                                i === index ? { ...r, qty: event.target.value } : r,
                              ),
                            })
                          }
                          className={FIELD_CLASS}
                        />
                        <select
                          value={row.usageUnit}
                          onChange={(event) =>
                            setMenuForm({
                              ...menuForm,
                              recipeLines: menuForm.recipeLines.map((r, i) =>
                                i === index ? { ...r, usageUnit: event.target.value } : r,
                              ),
                            })
                          }
                          className={FIELD_CLASS}
                        >
                          <option value="">{t("catalog.noneUnit")}</option>
                          {INVENTORY_UNITS.map((u) => (
                            <option key={u} value={u}>{u}</option>
                          ))}
                        </select>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() =>
                            setMenuForm({
                              ...menuForm,
                              recipeLines: menuForm.recipeLines.filter((_, i) => i !== index),
                            })
                          }
                          className="h-auto p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label className={LABEL_CLASS}>{t("catalog.modifiers")}</label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setMenuForm({
                        ...menuForm,
                        modifiers: [
                          ...menuForm.modifiers,
                          { id: `m-${crypto.randomUUID()}`, name: "", price: "" },
                        ],
                      })
                    }
                  >
                    <Plus className="mr-1 h-4 w-4" />
                    {t("catalog.addModifier")}
                  </Button>
                </div>
                {menuForm.modifiers.length === 0 ? (
                  <p className="text-xs text-gray-400">
                    {t("catalog.modifierHint")}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {menuForm.modifiers.map((modifier, index) => (
                      <div
                        key={modifier.id}
                        className="grid grid-cols-[minmax(0,1fr)_5.5rem_2.75rem] gap-2 items-center"
                      >
                        <input
                          type="text"
                          value={modifier.name}
                          placeholder={t("catalog.modifierNamePlaceholder")}
                          onChange={(event) =>
                            setMenuForm({
                              ...menuForm,
                              modifiers: menuForm.modifiers.map((m, i) =>
                                i === index ? { ...m, name: event.target.value } : m,
                              ),
                            })
                          }
                          className={`${FIELD_CLASS} w-full min-w-0`}
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={modifier.price}
                          placeholder="0.00"
                          title={t("catalog.modifierPriceTitle")}
                          onChange={(event) =>
                            setMenuForm({
                              ...menuForm,
                              modifiers: menuForm.modifiers.map((m, i) =>
                                i === index ? { ...m, price: event.target.value } : m,
                              ),
                            })
                          }
                          className={`${FIELD_CLASS} w-full min-w-0`}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          className="h-auto w-full p-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-600"
                          aria-label={t("catalog.removeModifier")}
                          onClick={() =>
                            setMenuForm({
                              ...menuForm,
                              modifiers: menuForm.modifiers.filter((_, i) => i !== index),
                            })
                          }
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setMenuDialog(null);
                    setMenuForm(null);
                  }}
                >
                  {t("common.cancel")}
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? t("settings.saving") : menuForm.id ? t("staff.saveChanges") : t("catalog.addItem")}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Order up to par, grouped by supplier */}
      <Dialog open={orderOpen} onOpenChange={(o) => !o && setOrderOpen(false)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("catalog.orderTitle")}</DialogTitle>
            <DialogDescription>{t("catalog.orderDesc")}</DialogDescription>
          </DialogHeader>
          {(() => {
            const groups = buildOrderList(inventory);
            if (groups.length === 0) {
              return <p className="text-sm text-gray-400 py-4 text-center">{t("catalog.orderEmpty")}</p>;
            }
            return (
              <div className="space-y-4">
                {groups.map((group) => (
                  <div key={group.supplier ?? ""}>
                    <div className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-2">
                      {group.supplier ?? t("catalog.noSupplier")}
                    </div>
                    <div className="space-y-2">
                      {group.lines.map((line) => (
                        <div key={line.itemId} className="grid grid-cols-[minmax(0,1fr)_6rem_5.5rem] gap-2 items-center">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-gray-800 truncate">{line.name}</div>
                            <div className="text-[11px] text-gray-400">
                              {t("catalog.onHandPar", { onHand: formatQuantity(line.onHand, locale), par: formatQuantity(line.par, locale), unit: line.unit })}
                            </div>
                          </div>
                          <div className="text-right text-sm font-bold text-gray-800">
                            {formatQuantity(parseDecimal(orderQty[line.itemId] ?? "") ?? line.suggested, locale)} {line.unit}
                          </div>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={orderQty[line.itemId] ?? String(line.suggested)}
                            onChange={(event) =>
                              setOrderQty({ ...orderQty, [line.itemId]: event.target.value })
                            }
                            className={FIELD_CLASS}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOrderOpen(false)}>
              {t("common.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receive delivery -> stock + latest cost */}
      <Dialog open={receiveOpen} onOpenChange={(o) => !o && !savingReceive && setReceiveOpen(false)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("catalog.receiveTitle")}</DialogTitle>
            <DialogDescription>{t("catalog.receiveDesc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLASS}>{t("catalog.supplier")}</label>
              <input
                type="text"
                value={receiveVendor}
                onChange={(event) => setReceiveVendor(event.target.value)}
                className={FIELD_CLASS}
                placeholder={t("catalog.supplierPlaceholder")}
              />
            </div>
            {receiveLines.map((row, index) => {
              const item = inventory.find((i) => i.id === row.itemId);
              const unitLabel = item?.purchaseUnit || item?.unit || "";
              let preview: string | null = null;
              if (item && row.qty.trim() && row.cost.trim()) {
                try {
                  const computed = receiveLineToStock(
                    { unit: item.unit, purchaseUnit: item.purchaseUnit ?? null, purchaseToStock: item.purchaseToStock ?? null },
                    {
                      purchaseQty: parseDecimal(row.qty) ?? NaN,
                      invoiceCostCents: Math.round((parseDecimal(row.cost) ?? NaN) * 100),
                    },
                  );
                  preview = `+${formatQuantity(computed.stockQty, locale)} ${computed.displayUnit} · ${money(computed.unitCostCents)}/${item.unit}`;
                } catch {
                  preview = null;
                }
              }
              return (
                <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_2rem] gap-2 items-start">
                  <select
                    value={row.itemId}
                    onChange={(event) =>
                      setReceiveLines(receiveLines.map((r, i) => (i === index ? { ...r, itemId: event.target.value } : r)))
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="">{t("catalog.receivePickItem")}</option>
                    {inventory
                      .filter((i) => i.active)
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name}
                        </option>
                      ))}
                  </select>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={row.qty}
                    placeholder={unitLabel || t("catalog.quantityUnit", { unit: "?" })}
                    onChange={(event) =>
                      setReceiveLines(receiveLines.map((r, i) => (i === index ? { ...r, qty: event.target.value } : r)))
                    }
                    className={FIELD_CLASS}
                    title={unitLabel ? t("catalog.quantityUnit", { unit: unitLabel }) : undefined}
                  />
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={row.cost}
                    placeholder={t("catalog.costPh")}
                    onChange={(event) =>
                      setReceiveLines(receiveLines.map((r, i) => (i === index ? { ...r, cost: event.target.value } : r)))
                    }
                    className={FIELD_CLASS}
                    title={t("catalog.invoiceCost")}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={receiveLines.length <= 1}
                    onClick={() => setReceiveLines(receiveLines.filter((_, i) => i !== index))}
                    className="h-auto p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-30"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                  {preview ? (
                    <p className="col-span-4 -mt-1 text-xs text-emerald-700">{preview}</p>
                  ) : null}
                </div>
              );
            })}
            <Button
              type="button"
              variant="outline"
              onClick={() => setReceiveLines([...receiveLines, { key: crypto.randomUUID(), itemId: "", qty: "", cost: "" }])}
              className="h-auto px-3 py-1.5 rounded-lg text-xs font-bold"
            >
              <Plus className="w-3.5 h-3.5 mr-1" /> {t("catalog.receiveAddLine")}
            </Button>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={savingReceive} onClick={() => setReceiveOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={savingReceive} onClick={() => void saveReceive()}>
              {savingReceive ? t("settings.saving") : t("catalog.receiveSave")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Stock count -> COGS */}
      <Dialog open={countOpen} onOpenChange={(o) => !o && !savingCount && setCountOpen(false)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("catalog.countTitle")}</DialogTitle>
            <DialogDescription>
              {t("catalog.countDesc")}
            </DialogDescription>
          </DialogHeader>
          {inventory.filter((i) => i.active).length === 0 ? (
            <p className="text-sm text-gray-400 py-4 text-center">
              {t("catalog.noActiveStock")}
            </p>
          ) : (
            <div className="space-y-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <Input
                  type="search"
                  value={countQuery}
                  onChange={(event) => setCountQuery(event.target.value)}
                  placeholder={t("catalog.countSearch")}
                  className="w-full pl-10 pr-4 py-2 bg-gray-100 border rounded-lg text-gray-500 focus:bg-white focus:border-orange-300 transition-all outline-none"
                />
              </div>
              {(() => {
                const q = countQuery.trim().toLowerCase();
                const visible = inventory
                  .filter((i) => i.active)
                  .filter(
                    (i) =>
                      q === "" ||
                      i.name.toLowerCase().includes(q) ||
                      (i.sku ?? "").toLowerCase().includes(q),
                  );
                if (visible.length === 0) {
                  return (
                    <p className="text-sm text-gray-400 py-4 text-center">
                      {t("catalog.countNoMatch")}
                    </p>
                  );
                }
                return visible.map((item) => (
                  <div
                    key={item.id}
                    className="grid grid-cols-[minmax(0,1fr)_7rem_6rem] gap-2 items-center"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-gray-800 truncate">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-gray-400">
                        {t("catalog.onHandCost", {
                          quantity: item.quantity,
                          unit: item.unit,
                          cost: money(item.unitCostCents),
                        })}
                      </div>
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={countInputs[item.id] ?? ""}
                      onChange={(event) =>
                        setCountInputs({ ...countInputs, [item.id]: event.target.value })
                      }
                      className={FIELD_CLASS}
                    />
                    <span className="text-right text-sm text-gray-600">
                      {money(
                        Math.round((parseDecimal(countInputs[item.id] ?? "") ?? 0) * item.unitCostCents),
                      )}
                    </span>
                  </div>
                ));
              })()}
            </div>
          )}
          <div className="rounded-xl bg-gray-50 border border-gray-100 p-3 text-sm space-y-1">
            <div className="flex justify-between">
              <span className="text-gray-500">{t("catalog.openingLast")}</span>
              <span>{money(priorCount?.closingValueCents ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">{t("catalog.purchasesMonth")}</span>
              <span>{money(valuation?.purchasesValueCents ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">{t("catalog.wasteMonth")}</span>
              <span>-{money(valuation?.wasteValueCents ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">{t("catalog.closingCounted")}</span>
              <span>-{money(countClosingCents)}</span>
            </div>
            <div className="flex justify-between border-t border-gray-200 pt-1 font-bold">
              <span>{t("catalog.cogs")}</span>
              <span className={countCogsCents < 0 ? "text-red-600" : "text-gray-900"}>
                {money(countCogsCents)}
              </span>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={savingCount} onClick={() => setCountOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={savingCount} onClick={() => void saveCount()}>
              {savingCount ? t("settings.saving") : t("catalog.saveCount")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ManagerPinPrompt
        open={managerGate !== null}
        onOpenChange={(open) => { if (!open) setManagerGate(null); }}
        onVerified={() => { managerGate?.run(); setManagerGate(null); }}
      />
    </div>
  );
}
