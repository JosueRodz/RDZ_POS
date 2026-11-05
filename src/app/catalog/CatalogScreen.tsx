import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Edit2,
  Eye,
  PackagePlus,
  Plus,
  Power,
  RefreshCw,
  Search,
  Trash2,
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
import { useI18n } from "@/lib/i18n";
import { formatDateTime } from "@/lib/format/date";
import {
  STOCK_STATUS_LABEL,
  formatQuantity,
  stockStatus,
  stockStatusClasses,
  type StockStatus,
} from "@/lib/inventory/status";
import { formatMoney } from "@/lib/money";
import { loadCategoriesWithSeed } from "@/lib/register/categories";
import { seedDemoCatalogIfEmpty, seedDemoInventoryIfEmpty } from "@/lib/register/demoCatalog";
import { pos } from "@/lib/tauri";
import { useSettings } from "@/store/settings";
import { useSession } from "@/store/session";
import { INVENTORY_UNITS } from "@/lib/types";
import type {
  CatalogItem,
  Category,
  InventoryItem,
  InventoryUnit,
  StockMovement,
} from "@/lib/types";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const DISABLED_FIELD_CLASS =
  "w-full px-3 py-2 border rounded-lg bg-gray-100 text-sm text-gray-500 cursor-not-allowed";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";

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

type InventoryTab = "stock" | "menu";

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
  nameEs: string;
  sku: string;
  categoryId: string;
  unit: InventoryUnit;
  quantity: string;
  minThreshold: string;
  active: boolean;
}

interface MenuForm {
  id?: string;
  modifiers: CatalogItem["modifiers"];
  name: string;
  nameEs: string;
  price: string;
  taxable: boolean;
  categoryId: string;
  station: "" | "kitchen" | "bar";
  status: "active" | "inactive";
}

interface AdjustForm {
  kind: "add" | "remove";
  quantity: string;
  reason: string;
  customReason: string;
  note: string;
}

interface WasteForm {
  quantity: string;
  reason: string;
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
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);

  const [stockQuery, setStockQuery] = useState("");
  const [stockCategory, setStockCategory] = useState("all");
  const [stockFilter, setStockFilter] = useState<"all" | StockStatus>("all");

  const [menuQuery, setMenuQuery] = useState("");
  const [menuCategory, setMenuCategory] = useState("all");

  const [stockDialog, setStockDialog] = useState<StockDialog>(null);
  const [stockForm, setStockForm] = useState<StockForm | null>(null);
  const [adjustForm, setAdjustForm] = useState<AdjustForm | null>(null);
  const [wasteForm, setWasteForm] = useState<WasteForm | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [menuDialog, setMenuDialog] = useState<MenuDialog>(null);
  const [menuForm, setMenuForm] = useState<MenuForm | null>(null);
  const [saving, setSaving] = useState(false);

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
      return locale === "es" && found.nameEs ? found.nameEs : found.name;
    },
    [categories, locale],
  );

  const localizedItem = (item: CatalogItem) =>
    locale === "es" && item.nameEs ? item.nameEs : item.name;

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
        if (!needle) return true;
        return (
          item.name.toLowerCase().includes(needle) ||
          (item.nameEs ?? "").toLowerCase().includes(needle) ||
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
          (item.nameEs ?? "").toLowerCase().includes(needle) ||
          categoryName(item.categoryId).toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [catalog, menuQuery, menuCategory, categoryName, locale]);

  function openNewStock() {
    setStockForm({
      name: "",
      nameEs: "",
      sku: "",
      categoryId: "",
      unit: "pcs",
      quantity: "0",
      minThreshold: "0",
      active: true,
    });
    setStockDialog({ mode: "new" });
  }

  function openEditStock(item: InventoryItem) {
    setStockForm({
      id: item.id,
      name: item.name,
      nameEs: item.nameEs ?? "",
      sku: item.sku ?? "",
      categoryId: item.categoryId ?? "",
      unit: item.unit,
      quantity: String(item.quantity),
      minThreshold: String(item.minThreshold),
      active: item.active,
    });
    setStockDialog({ mode: "edit", item });
  }

  function openNewMenu() {
    setMenuForm({
      modifiers: [],
      name: "",
      nameEs: "",
      price: "",
      taxable: true,
      categoryId: "",
      station: "kitchen",
      status: "active",
    });
    setMenuDialog({ mode: "new" });
  }

  function openEditMenu(item: CatalogItem) {
    setMenuForm({
      id: item.id,
      modifiers: item.modifiers,
      name: item.name,
      nameEs: item.nameEs ?? "",
      price: (item.priceCents / 100).toFixed(2),
      taxable: item.taxable,
      categoryId: item.categoryId ?? "",
      station: item.station ?? "",
      status: item.status,
    });
    setMenuDialog({ mode: "edit", item });
  }

  async function saveStockForm(event: FormEvent) {
    event.preventDefault();
    if (!stockForm || !stockDialog) return;
    const name = stockForm.name.trim();
    if (!name) {
      toast.error("Item name is required");
      return;
    }
    const threshold = parseDecimal(stockForm.minThreshold);
    if (threshold === null || threshold < 0) {
      toast.error("Minimum threshold must be a non-negative number");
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
        nameEs: stockForm.nameEs.trim() || null,
        categoryId: stockForm.categoryId || null,
        unit: stockForm.unit,
        quantity,
        minThreshold: threshold,
        active: stockForm.active,
        createdAt: 0,
        updatedAt: 0,
      });
      toast.success(stockForm.id ? "Stock item updated" : "Stock item created");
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
      toast.error("Quantity must be greater than zero");
      return;
    }
    const reason =
      adjustForm.reason === "Other"
        ? adjustForm.customReason.trim()
        : adjustForm.reason;
    if (!reason) {
      toast.error("A reason is required");
      return;
    }
    setSaving(true);
    try {
      await pos.adjustStock({
        itemId: stockDialog.item.id,
        kind: adjustForm.kind,
        quantity,
        reason,
        note: adjustForm.note.trim() || null,
        staffId: session?.staffId ?? null,
      });
      toast.success("Stock adjusted");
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
      toast.error("Quantity must be greater than zero");
      return;
    }
    if (!wasteForm.reason) {
      toast.error("A reason is required");
      return;
    }
    setSaving(true);
    try {
      await pos.adjustStock({
        itemId: stockDialog.item.id,
        kind: "waste",
        quantity,
        reason: wasteForm.reason,
        note: null,
        staffId: session?.staffId ?? null,
      });
      toast.success("Waste logged");
      setStockDialog(null);
      setWasteForm(null);
      await load();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveMenuForm(event: FormEvent) {
    event.preventDefault();
    if (!menuForm) return;
    const name = menuForm.name.trim();
    if (!name) {
      toast.error("Item name is required");
      return;
    }
    const priceCents = Math.round((parseDecimal(menuForm.price) ?? -1) * 100);
    if (priceCents < 0) {
      toast.error("Price must be a non-negative number");
      return;
    }
    setSaving(true);
    try {
      await pos.upsertCatalogItem({
        id: menuForm.id ?? `c-${crypto.randomUUID()}`,
        name,
        nameEs: menuForm.nameEs.trim() || undefined,
        priceCents,
        taxable: menuForm.taxable,
        categoryId: menuForm.categoryId || undefined,
        station: menuForm.station || undefined,
        status: menuForm.status,
        modifiers: menuForm.modifiers,
      });
      toast.success(menuForm.id ? "Menu item updated" : "Menu item created");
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

  const currentName = session?.staffName || session?.companyName || "RDZ POS";
  const roleLabel = session?.staffRole === "manager" ? "Manager" : "Cashier";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <header className="h-20 flex items-center justify-between px-4 shrink-0 bg-white border-b border-gray-200">
        <div className="relative flex flex-1 shrink items-center max-w-2xl">
          <Search className="absolute left-3 w-4 h-4 text-gray-400" />
          <Input
            type="search"
            placeholder={activeTab === "stock" ? "Search stock..." : "Search menu items..."}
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
            title="Refresh"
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
              { id: "stock", label: "Stock" },
              { id: "menu", label: "Menu Items" },
            ] as { id: InventoryTab; label: string }[]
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
              {label}
            </Button>
          ))}
        </div>

        <Button
          onClick={() => (activeTab === "stock" ? openNewStock() : openNewMenu())}
          className="bg-orange-500 hover:bg-orange-600 text-white px-3 py-2 rounded-lg text-sm font-bold flex items-center gap-2 shadow-md shrink-0"
        >
          <Plus className="w-4 h-4" />
          {activeTab === "stock" ? "New Stock Item" : "New Menu Item"}
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-6 bg-white">
        {activeTab === "stock" ? (
          <>
            <div className="flex justify-between items-center mb-4 flex-wrap gap-3">
              <h1 className="text-xl font-bold text-gray-900">Stock</h1>
              <span className="px-3 py-1 rounded-full bg-orange-50 text-orange-600 text-xs font-semibold border border-orange-100 shadow-sm">
                {inventory.filter((item) => item.active).length} stocked items
              </span>
            </div>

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
                  All Items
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
                    {locale === "es" && category.nameEs ? category.nameEs : category.name}
                  </Button>
                ))}
              </div>

              <div className="flex gap-2 flex-wrap ml-auto">
                {(
                  [
                    { id: "all", label: `All (${inventory.length})` },
                    { id: "critical", label: `Critical (${statusCounts.critical})` },
                    { id: "low", label: `Low Stock (${statusCounts.low})` },
                    { id: "stable", label: `Stable (${statusCounts.stable})` },
                  ] as { id: "all" | StockStatus; label: string }[]
                ).map(({ id, label }) => (
                  <Button
                    key={id}
                    onClick={() => setStockFilter(id)}
                    className={
                      stockFilter === id
                        ? "px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                        : "px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                    }
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="border border-gray-200 rounded-xl overflow-hidden bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] border-collapse text-left">
                  <thead>
                    <tr className="bg-gray-50 text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200">
                      <th className="text-left py-3 pl-4 pr-4 whitespace-nowrap">Item</th>
                      <th className="text-left py-3 px-4 whitespace-nowrap">Category</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">Quantity</th>
                      <th className="text-center py-3 px-4 whitespace-nowrap">Unit</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">Min</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">Status</th>
                      <th className="text-right py-3 pl-4 pr-4 whitespace-nowrap">Actions</th>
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
                                negative
                              </span>
                            ) : null}
                          </td>
                          <td className="text-center py-3 px-4 text-gray-500">{item.unit}</td>
                          <td className="text-right py-3 px-4 text-gray-500">
                            {formatQuantity(item.minThreshold, locale)}
                          </td>
                          <td className="text-right py-3 px-4">
                            <span className={statusChipClasses(item.active)}>
                              {item.active ? "Active" : "Inactive"}
                            </span>
                            <span className={`ml-2 ${stockStatusClasses(status)}`}>
                              {STOCK_STATUS_LABEL[status]}
                            </span>
                          </td>
                          <td className="text-right py-3 pl-4 pr-4">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                title="View"
                                onClick={() => setStockDialog({ mode: "view", item })}
                                className="p-1.5 hover:bg-gray-100 rounded text-gray-600 transition"
                              >
                                <Eye className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                title="Adjust Stock"
                                onClick={() => {
                                  setAdjustForm({ kind: "add", quantity: "", reason: ADJUST_REASONS[0], customReason: "", note: "" });
                                  setStockDialog({ mode: "adjust", item });
                                }}
                                className="p-1.5 hover:bg-orange-100 rounded text-gray-600 hover:text-orange-600 transition"
                              >
                                <PackagePlus className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                title="Log Waste"
                                onClick={() => {
                                  setWasteForm({ quantity: "", reason: WASTE_REASONS[0] });
                                  setStockDialog({ mode: "waste", item });
                                }}
                                className="p-1.5 hover:bg-red-100 rounded text-gray-600 hover:text-red-600 transition"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                title="Edit"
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
                          {loading ? "Loading stock." : "No stock items match this view."}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex justify-between items-center mb-4">
              <h1 className="text-xl font-bold text-gray-900">Menu Items</h1>
              <span className="px-3 py-1 rounded-full bg-orange-50 text-orange-600 text-xs font-semibold border border-orange-100 shadow-sm">
                {catalog.filter((item) => item.status === "active").length} sellable items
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
                All Items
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
                  {locale === "es" && category.nameEs ? category.nameEs : category.name}
                </Button>
              ))}
            </div>

            <div className="border border-gray-200 rounded-xl overflow-hidden bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-left">
                  <thead>
                    <tr className="bg-gray-50 text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200">
                      <th className="text-left py-3 pl-4 pr-4 whitespace-nowrap">Item</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">Price</th>
                      <th className="text-left py-3 px-4 whitespace-nowrap">Category</th>
                      <th className="text-center py-3 px-4 whitespace-nowrap">Station</th>
                      <th className="text-center py-3 px-4 whitespace-nowrap">Taxable</th>
                      <th className="text-right py-3 px-4 whitespace-nowrap">Status</th>
                      <th className="text-right py-3 pl-4 pr-4 whitespace-nowrap">Actions</th>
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
                              {item.modifiers.length} modifier(s)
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
                          {item.taxable ? "Yes" : "No"}
                        </td>
                        <td className="text-right py-3 px-4">
                          <span className={statusChipClasses(item.status === "active")}>
                            {item.status === "active" ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="text-right py-3 pl-4 pr-4">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              title="Edit"
                              onClick={() => openEditMenu(item)}
                              className="p-1.5 hover:bg-orange-100 rounded text-gray-600 hover:text-orange-600 transition"
                            >
                              <Edit2 className="w-4 h-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              title={item.status === "active" ? "Deactivate" : "Activate"}
                              onClick={() => void toggleMenuStatus(item)}
                              className="p-1.5 hover:bg-red-100 rounded text-gray-600 hover:text-red-600 transition"
                            >
                              <Power className="w-4 h-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {visibleMenu.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-sm text-gray-400">
                          {loading ? "Loading menu." : t("register.catalogEmpty")}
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
              {stockForm?.id ? "Edit Stock Item" : "New Stock Item"}
            </DialogTitle>
            <DialogDescription>
              Raw goods tracked separately from sellable menu items. Quantity
              changes go through Adjust Stock or Log Waste.
            </DialogDescription>
          </DialogHeader>
          {stockForm ? (
            <form onSubmit={(event) => void saveStockForm(event)} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Name</label>
                  <input
                    autoFocus
                    type="text"
                    value={stockForm.name}
                    onChange={(event) => setStockForm({ ...stockForm, name: event.target.value })}
                    className={FIELD_CLASS}
                    placeholder="e.g. Fresh Hass Avocados"
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Spanish name (optional)</label>
                  <input
                    type="text"
                    value={stockForm.nameEs}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, nameEs: event.target.value })
                    }
                    className={FIELD_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>SKU</label>
                  <input
                    type="text"
                    value={stockForm.sku}
                    onChange={(event) => setStockForm({ ...stockForm, sku: event.target.value })}
                    className={FIELD_CLASS}
                    placeholder="e.g. AVOC-001"
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Category</label>
                  <select
                    value={stockForm.categoryId}
                    onChange={(event) =>
                      setStockForm({ ...stockForm, categoryId: event.target.value })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="">No category</option>
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Unit</label>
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
                    {stockForm.id ? "Quantity (use Adjust Stock)" : "Initial Quantity"}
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
                  <label className={LABEL_CLASS}>Minimum Threshold</label>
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
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={stockForm.active}
                  onChange={(event) => setStockForm({ ...stockForm, active: event.target.checked })}
                  className="h-4 w-4 rounded accent-orange-500"
                />
                Active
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
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving." : "Save Item"}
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
            <DialogTitle>Adjust Stock</DialogTitle>
            {stockDialog?.mode === "adjust" ? (
              <DialogDescription>
                {stockDialog.item.name} — current {stockDialog.item.quantity}{" "}
                {stockDialog.item.unit}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {adjustForm && stockDialog?.mode === "adjust" ? (
            <form onSubmit={(event) => void saveAdjust(event)} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Adjustment Type</label>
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
                    <option value="add">Add Stock (In)</option>
                    <option value="remove">Remove Stock (Out)</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Quantity ({stockDialog.item.unit})</label>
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
                    placeholder="e.g. 2 or 0.5"
                  />
                </div>
              </div>
              <div>
                <label className={LABEL_CLASS}>Reason</label>
                <select
                  value={adjustForm.reason}
                  onChange={(event) =>
                    setAdjustForm({ ...adjustForm, reason: event.target.value })
                  }
                  className={FIELD_CLASS}
                >
                  {ADJUST_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                  <option value="Other">Other (specify below)</option>
                </select>
                {adjustForm.reason === "Other" ? (
                  <input
                    type="text"
                    placeholder="Describe the reason"
                    value={adjustForm.customReason}
                    onChange={(event) =>
                      setAdjustForm({ ...adjustForm, customReason: event.target.value })
                    }
                    className={`${FIELD_CLASS} mt-2`}
                  />
                ) : null}
              </div>
              <div>
                <label className={LABEL_CLASS}>Notes (optional)</label>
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
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving." : "Save Adjustment"}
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
            <DialogTitle>Log Waste</DialogTitle>
            {stockDialog?.mode === "waste" ? (
              <DialogDescription>
                {stockDialog.item.name} — current {stockDialog.item.quantity}{" "}
                {stockDialog.item.unit}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {wasteForm && stockDialog?.mode === "waste" ? (
            <form onSubmit={(event) => void saveWaste(event)} className="space-y-4">
              <div>
                <label className={LABEL_CLASS}>Quantity ({stockDialog.item.unit})</label>
                <input
                  autoFocus
                  type="number"
                  step="any"
                  min="0"
                  value={wasteForm.quantity}
                  onChange={(event) => setWasteForm({ ...wasteForm, quantity: event.target.value })}
                  className={FIELD_CLASS}
                  placeholder="e.g. 2 pcs or 0.5 kg"
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Reason</label>
                <select
                  value={wasteForm.reason}
                  onChange={(event) => setWasteForm({ ...wasteForm, reason: event.target.value })}
                  className={FIELD_CLASS}
                >
                  {WASTE_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                </select>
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
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={saving}
                  className="bg-red-600 hover:bg-red-700 text-white"
                >
                  {saving ? "Saving." : "Log Waste"}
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
            <DialogDescription>Stock detail and recent movements.</DialogDescription>
          </DialogHeader>
          {stockDialog?.mode === "view" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <span className={LABEL_CLASS}>SKU</span>
                  <p className="text-gray-700">{stockDialog.item.sku ?? "--"}</p>
                </div>
                <div>
                  <span className={LABEL_CLASS}>Category</span>
                  <p className="text-gray-700">{categoryName(stockDialog.item.categoryId)}</p>
                </div>
                <div>
                  <span className={LABEL_CLASS}>Quantity</span>
                  <p
                    className={
                      stockDialog.item.quantity < 0 ? "text-red-600 font-bold" : "text-gray-700"
                    }
                  >
                    {formatQuantity(stockDialog.item.quantity, locale)} {stockDialog.item.unit}
                  </p>
                </div>
                <div>
                  <span className={LABEL_CLASS}>Status</span>
                  <p className="text-gray-700">
                    {STOCK_STATUS_LABEL[stockStatus(stockDialog.item)]}
                  </p>
                </div>
              </div>

              <div>
                <span className={LABEL_CLASS}>Recent Movements</span>
                {movements.length === 0 ? (
                  <p className="text-sm text-gray-400">No movements recorded yet.</p>
                ) : (
                  <ul className="max-h-48 overflow-y-auto divide-y divide-gray-100 text-sm">
                    {movements.map((movement) => (
                      <li key={movement.id} className="py-2 flex justify-between gap-3">
                        <div className="min-w-0">
                          <span className="font-medium text-gray-800 capitalize">
                            {movement.kind}
                          </span>
                          <span className="text-gray-500"> — {movement.reason}</span>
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
                  Edit Item
                </Button>
                <Button
                  onClick={() => {
                    const item = stockDialog.item;
                    setAdjustForm({ kind: "add", quantity: "", reason: ADJUST_REASONS[0], customReason: "", note: "" });
                    setStockDialog({ mode: "adjust", item });
                  }}
                >
                  Adjust Stock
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
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{menuForm?.id ? "Edit Menu Item" : "New Menu Item"}</DialogTitle>
            <DialogDescription>
              Sellable items shown in the Register. Modifiers are preserved.
            </DialogDescription>
          </DialogHeader>
          {menuForm ? (
            <form onSubmit={(event) => void saveMenuForm(event)} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Name</label>
                  <input
                    autoFocus
                    type="text"
                    value={menuForm.name}
                    onChange={(event) => setMenuForm({ ...menuForm, name: event.target.value })}
                    className={FIELD_CLASS}
                    placeholder="e.g. Mofongo"
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Spanish name (optional)</label>
                  <input
                    type="text"
                    value={menuForm.nameEs}
                    onChange={(event) => setMenuForm({ ...menuForm, nameEs: event.target.value })}
                    className={FIELD_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Price (USD)</label>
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
                  <label className={LABEL_CLASS}>Category</label>
                  <select
                    value={menuForm.categoryId}
                    onChange={(event) =>
                      setMenuForm({ ...menuForm, categoryId: event.target.value })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="">No category</option>
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Station</label>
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
                    <option value="">Unassigned</option>
                    <option value="kitchen">Kitchen</option>
                    <option value="bar">Bar</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Status</label>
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
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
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
                Taxable
              </label>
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
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving." : menuForm.id ? "Save Changes" : "Add Item"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
