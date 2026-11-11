import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ClipboardList,
  Cloud,
  CreditCard,
  Database,
  Download,
  LayoutTemplate,
  Pencil,
  PlugZap,
  Plus,
  Printer,
  RefreshCw,
  Settings,
  Table as TableIcon,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ConnectorSection } from "@/components/connector/ConnectorSection";
import { TemplatesSection } from "@/components/templates/TemplatesSection";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useDirtyState } from "@/lib/hooks/useDirtyState";
import { DATE_FORMATS, formatDateTime, type DateFormat } from "@/lib/format/date";
import type { TaxRate } from "@/lib/money";
import { loadCategoriesWithSeed } from "@/lib/register/categories";
import { tableNumberFromLabel } from "@/lib/register/tabs";
import { loadSettings, saveOperationalSettings } from "@/lib/settings/persist";
import { fetchClients, type ClientOption } from "@/lib/firebase/profile";
import { LOCKED_CURRENCY } from "@/lib/settings/model";
import { isTauri, pos } from "@/lib/tauri";
import { nudgePrintWorker } from "@/lib/print/worker";
import { persistTableCount } from "@/lib/session/bootstrap";
import { useSync } from "@/store/sync";
import { nudgeSync } from "@/lib/sync/worker";
import { useSettings } from "@/store/settings";
import { MAX_TABLE_COUNT, MIN_TABLE_COUNT, useSession } from "@/store/session";
import type { Category, PaymentType, PrintJob, PrintJobStatus } from "@/lib/types";

const SETTINGS_TABS = [
  { id: "general", label: "General", icon: Settings },
  { id: "tables", label: "Tables", icon: TableIcon },
  { id: "menu", label: "Menu", icon: ClipboardList },
  { id: "payments", label: "Payments", icon: CreditCard },
  { id: "data", label: "Data", icon: Database },
  { id: "printing", label: "Printing", icon: Printer },
  { id: "templates", label: "Templates", icon: LayoutTemplate },
  { id: "connector", label: "Connector", icon: PlugZap },
] as const;

type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD =
  "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

const PAYMENT_LABELS: Record<PaymentType, string> = {
  cash: "Cash payments",
  card: "Card payments (record only)",
  ath_movil: "ATH Movil payments (record only)",
};

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const source = parts.length > 0 ? parts : ["R", "P"];
  return source
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

interface SectionProps {
  onDirtyChange: (dirty: boolean) => void;
}

function GeneralSection({ onDirtyChange }: SectionProps) {
  const settings = useSettings((s) => s.settings);
  const profile = useSettings((s) => s.profile);
  const session = useSession((s) => s.session);
  const [saving, setSaving] = useState(false);
  const [clients, setClients] = useState<ClientOption[]>([]);

  const saved = useMemo(
    () => ({
      taxes: settings.taxes,
      dateFormat: settings.dateFormat,
      receiptFooter: settings.receiptFooter,
      invoiceClient: settings.invoiceClient,
    }),
    [settings],
  );
  const { draft, setDraft, dirty } = useDirtyState(saved);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!session || session.devMode) return;
    fetchClients(session.companyId)
      .then(setClients)
      .catch(() => setClients([]));
  }, [session]);

  function setTax(index: number, patch: Partial<TaxRate>) {
    setDraft({
      ...draft,
      taxes: draft.taxes.map((tax, i) => (i === index ? { ...tax, ...patch } : tax)),
    });
  }

  function pickClient(clientId: string) {
    const found = clients.find((c) => c.id === clientId);
    setDraft({
      ...draft,
      invoiceClient: { clientId, clientName: found?.name ?? "" },
    });
  }

  async function save() {
    for (const tax of draft.taxes) {
      if (!Number.isFinite(tax.percentage) || tax.percentage < 0 || tax.percentage > 30) {
        toast.error("Tax percentages must be between 0 and 30");
        return;
      }
    }
    setSaving(true);
    try {
      await saveOperationalSettings(
        {
          ...settings,
          taxes: draft.taxes.filter((tax) => tax.name.trim().length > 0),
          dateFormat: draft.dateFormat,
          receiptFooter: draft.receiptFooter,
          invoiceClient: draft.invoiceClient,
        },
        session?.staffId ?? null,
      );
      toast.success("General settings saved");
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  }

  const businessAddress = [
    profile.address,
    [profile.city, profile.state].filter(Boolean).join(", "),
    profile.zipcode,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="space-y-6">
      {/* Read-only business identity mirrored from Easy2Bill */}
      <div className={`${SECTION_CARD} space-y-4`}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">Business Profile</h2>
          <span className="text-xs text-gray-400">Synced from Easy2Bill (read-only)</span>
        </div>
        <div className="grid md:grid-cols-2 gap-4 text-sm">
          <div>
            <span className={LABEL_CLASS}>Name</span>
            <p className="font-bold text-gray-800">{profile.name || "—"}</p>
          </div>
          <div>
            <span className={LABEL_CLASS}>Currency</span>
            <p className="font-bold text-gray-800">{LOCKED_CURRENCY} - US Dollar</p>
          </div>
          <div>
            <span className={LABEL_CLASS}>Email</span>
            <p className="text-gray-700">{profile.email || "—"}</p>
          </div>
          <div>
            <span className={LABEL_CLASS}>Phone</span>
            <p className="text-gray-700">{profile.phone || "—"}</p>
          </div>
          <div className="md:col-span-2">
            <span className={LABEL_CLASS}>Address</span>
            <p className="text-gray-700">{businessAddress || "—"}</p>
          </div>
          {profile.website ? (
            <div className="md:col-span-2">
              <span className={LABEL_CLASS}>Website</span>
              <p className="text-gray-700">{profile.website}</p>
            </div>
          ) : null}
        </div>
        <p className="text-xs text-gray-400">
          Edit business identity and taxes in Easy2Bill; the POS reads them here.
        </p>
      </div>

      {/* POS-owned operational settings */}
      <div className={`${SECTION_CARD} space-y-4`}>
        <h2 className="text-lg font-bold text-gray-900">Register Defaults</h2>

        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <label className={LABEL_CLASS}>Date Format</label>
            <select
              value={draft.dateFormat}
              onChange={(event) =>
                setDraft({ ...draft, dateFormat: event.target.value as DateFormat })
              }
              className={FIELD_CLASS}
            >
              {DATE_FORMATS.map((format) => (
                <option key={format} value={format}>
                  {format.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLASS}>Daily Invoice Client</label>
            {session && !session.devMode && clients.length > 0 ? (
              <select
                value={draft.invoiceClient.clientId}
                onChange={(event) => pickClient(event.target.value)}
                className={FIELD_CLASS}
              >
                <option value="">— none —</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={draft.invoiceClient.clientName}
                readOnly
                disabled
                className={`${FIELD_CLASS} cursor-not-allowed`}
                placeholder={
                  session?.devMode
                    ? "Available when connected to Easy2Bill"
                    : "No clients found"
                }
              />
            )}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className={`${LABEL_CLASS} mb-0`}>Tax Components</label>
            <Button
              type="button"
              variant="ghost"
              className="h-auto px-2 py-1 text-xs text-orange-600 hover:bg-orange-50"
              onClick={() =>
                setDraft({ ...draft, taxes: [...draft.taxes, { name: "", percentage: 0 }] })
              }
            >
              <Plus className="w-3.5 h-3.5 mr-1" /> Add tax
            </Button>
          </div>
          <div className="space-y-2">
            {draft.taxes.length === 0 ? (
              <p className="text-xs text-gray-400">
                No taxes configured. Sales will not include tax.
              </p>
            ) : null}
            {draft.taxes.map((tax, index) => (
              <div
                key={index}
                className="grid grid-cols-[minmax(0,1fr)_8rem_2.75rem] gap-2 items-center"
              >
                <input
                  type="text"
                  placeholder="Tax name, e.g. IVU Estatal"
                  value={tax.name}
                  onChange={(event) => setTax(index, { name: event.target.value })}
                  className={`${FIELD_CLASS} w-full min-w-0`}
                />
                <div className="relative">
                  <input
                    type="number"
                    min="0"
                    max="30"
                    step="0.001"
                    value={tax.percentage}
                    onChange={(event) =>
                      setTax(index, { percentage: Number(event.target.value) })
                    }
                    className={`${FIELD_CLASS} w-full pr-7`}
                  />
                  <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400">
                    %
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto w-full p-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-600"
                  onClick={() =>
                    setDraft({ ...draft, taxes: draft.taxes.filter((_, i) => i !== index) })
                  }
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            ))}
          </div>
        </div>

        <div>
          <label className={LABEL_CLASS}>Receipt Footer</label>
          <textarea
            rows={2}
            placeholder="Thank you for visiting!"
            value={draft.receiptFooter}
            onChange={(event) =>
              setDraft({ ...draft, receiptFooter: event.target.value })
            }
            className={FIELD_CLASS}
          />
        </div>

        <div className="flex items-center gap-3">
          <Button
            type="button"
            disabled={!dirty || saving}
            onClick={() => void save()}
            className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
          >
            {saving ? "Saving." : "Save General Settings"}
          </Button>
          {dirty ? (
            <span className="text-xs font-medium text-amber-600">Unsaved changes</span>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function TablesSection({ onDirtyChange }: SectionProps) {
  const settings = useSettings((s) => s.settings);
  const session = useSession((s) => s.session);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saved = useMemo(
    () => ({ tableCount: String(settings.tableCount) }),
    [settings.tableCount],
  );
  const { draft, setDraft, dirty } = useDirtyState(saved);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  async function save() {
    setError(null);
    const parsed = Math.trunc(Number(draft.tableCount));
    if (!Number.isFinite(parsed) || parsed < MIN_TABLE_COUNT || parsed > MAX_TABLE_COUNT) {
      setError(`Table count must be between ${MIN_TABLE_COUNT} and ${MAX_TABLE_COUNT}`);
      return;
    }
    setSaving(true);
    try {
      if (parsed < settings.tableCount) {
        const [openTabs, booked, seated] = await Promise.all([
          pos.listTabs("open"),
          pos.listReservations("booked"),
          pos.listReservations("seated"),
        ]);
        const blockingTabs = openTabs.filter((tab) => {
          const number = tab.tableNumber ?? tableNumberFromLabel(tab.label);
          return number !== null && number > parsed;
        });
        const blockingReservations = [...booked, ...seated].filter(
          (reservation) => reservation.tableNumber > parsed,
        );
        if (blockingTabs.length > 0 || blockingReservations.length > 0) {
          setError(
            `Cannot reduce to ${parsed}: ${blockingTabs.length} open tab(s) and ${blockingReservations.length} reservation(s) use higher tables. Pay or cancel them first.`,
          );
          return;
        }
      }
      await persistTableCount(parsed);
      await saveOperationalSettings(
        { ...settings, tableCount: parsed },
        session?.staffId ?? null,
      );
      toast.success("Table settings applied");
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  const previewCount = Math.min(Math.max(Math.trunc(Number(draft.tableCount)) || 0, 0), MAX_TABLE_COUNT);

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">Tables & Layout</h2>

        <div className="grid md:grid-cols-2 gap-4 mb-4">
          <div>
            <label className={LABEL_CLASS}>Total Tables</label>
            <input
              type="number"
              min={MIN_TABLE_COUNT}
              max={MAX_TABLE_COUNT}
              value={draft.tableCount}
              onChange={(event) => setDraft({ ...draft, tableCount: event.target.value })}
              className={FIELD_CLASS}
            />
          </div>
        </div>

        {error ? (
          <p className="text-sm font-medium text-destructive mb-3">{error}</p>
        ) : null}

        <div className="flex items-center gap-3 mb-4">
          <Button
            type="button"
            disabled={!dirty || saving}
            onClick={() => void save()}
            className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
          >
            {saving ? "Applying." : "Apply Table Settings"}
          </Button>
          {dirty ? (
            <span className="text-xs font-medium text-amber-600">Unsaved changes</span>
          ) : null}
        </div>

        <h3 className="text-xs uppercase tracking-wider text-gray-400 font-bold mb-2">
          Table Preview
        </h3>
        <div className="flex flex-wrap gap-2">
          {previewCount > 0 ? (
            Array.from({ length: previewCount }, (_, index) => (
              <span
                key={index}
                className="px-3 py-1 rounded-full bg-white border border-gray-200 text-xs font-medium text-gray-700"
              >
                Table #{String(index + 1).padStart(2, "0")}
              </span>
            ))
          ) : (
            <span className="text-xs text-gray-400">No tables configured.</span>
          )}
        </div>
      </div>
    </section>
  );
}

function PaymentsSection({ onDirtyChange }: SectionProps) {
  const settings = useSettings((s) => s.settings);
  const session = useSession((s) => s.session);
  const [saving, setSaving] = useState(false);

  const saved = useMemo(
    () => ({ paymentMethods: settings.paymentMethods }),
    [settings.paymentMethods],
  );
  const { draft, setDraft, dirty } = useDirtyState(saved);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const enabledCount = Object.values(draft.paymentMethods).filter(Boolean).length;

  function toggle(method: PaymentType) {
    const next = !draft.paymentMethods[method];
    if (!next && enabledCount <= 1) return;
    setDraft({
      ...draft,
      paymentMethods: { ...draft.paymentMethods, [method]: next },
    });
  }

  async function save() {
    setSaving(true);
    try {
      await saveOperationalSettings(
        { ...settings, paymentMethods: draft.paymentMethods },
        session?.staffId ?? null,
      );
      toast.success("Payment settings saved");
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">Payment Methods</h2>

        <div className="grid md:grid-cols-2 gap-3 mb-4">
          {(Object.keys(PAYMENT_LABELS) as PaymentType[]).map((method) => {
            const enabled = draft.paymentMethods[method];
            const lastEnabled = enabled && enabledCount <= 1;
            return (
              <label
                key={method}
                className={`flex items-center justify-between bg-gray-50 border border-gray-100 rounded-xl p-3 select-none ${
                  lastEnabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                }`}
              >
                <span className="text-sm font-medium text-gray-700">
                  {PAYMENT_LABELS[method]}
                </span>
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={lastEnabled}
                  onChange={() => toggle(method)}
                  className="h-4 w-4 rounded accent-orange-500"
                />
              </label>
            );
          })}
        </div>

        {enabledCount <= 1 ? (
          <p className="text-xs text-amber-600 mb-3">
            At least one payment method must stay enabled.
          </p>
        ) : null}

        <div className="flex items-center gap-3">
          <Button
            type="button"
            disabled={!dirty || saving}
            onClick={() => void save()}
            className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
          >
            {saving ? "Saving." : "Save Payment Settings"}
          </Button>
          {dirty ? (
            <span className="text-xs font-medium text-amber-600">Unsaved changes</span>
          ) : null}
        </div>
      </div>
    </section>
  );
}

interface RenameTarget {
  category: Category;
  name: string;
  nameEs: string;
}

function CategoriesSection() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [newNameEs, setNewNameEs] = useState("");
  const [adding, setAdding] = useState(false);
  const [rename, setRename] = useState<RenameTarget | null>(null);
  const [remove, setRemove] = useState<Category | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCategories(await loadCategoriesWithSeed());
    } catch {
      setCategories([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function addCategory(event: FormEvent) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setAdding(true);
    try {
      await pos.upsertCategory({
        id: "",
        name,
        nameEs: newNameEs.trim() || undefined,
        sort: categories.length,
        createdAt: 0,
        updatedAt: 0,
      });
      setNewName("");
      setNewNameEs("");
      await load();
      toast.success("Category added");
    } catch (err) {
      toast.error(String(err));
    } finally {
      setAdding(false);
    }
  }

  async function saveRename() {
    if (!rename) return;
    const name = rename.name.trim();
    if (!name) {
      toast.error("Category name is required");
      return;
    }
    try {
      await pos.upsertCategory({
        ...rename.category,
        name,
        nameEs: rename.nameEs.trim() || undefined,
      });
      setRename(null);
      await load();
      toast.success("Category renamed");
    } catch (err) {
      toast.error(String(err));
    }
  }

  async function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= categories.length) return;
    const a = categories[index];
    const b = categories[target];
    try {
      await pos.upsertCategory({ ...a, sort: target });
      await pos.upsertCategory({ ...b, sort: index });
      await load();
    } catch (err) {
      toast.error(String(err));
    }
  }

  async function confirmRemove() {
    if (!remove) return;
    setRemoving(true);
    try {
      await pos.deleteCategory(remove.id);
      setRemove(null);
      await load();
      toast.success("Category removed");
    } catch (err) {
      toast.error(String(err));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">Menu Categories</h2>

        <form onSubmit={(event) => void addCategory(event)} className="flex gap-3 mb-4 flex-wrap">
          <input
            type="text"
            placeholder="Add category, e.g. Drinks"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            className="flex-1 min-w-[160px] px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm"
          />
          <input
            type="text"
            placeholder="Spanish name (optional)"
            value={newNameEs}
            onChange={(event) => setNewNameEs(event.target.value)}
            className="flex-1 min-w-[160px] px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm"
          />
          <Button
            type="submit"
            disabled={adding || !newName.trim()}
            className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition flex items-center gap-2 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" /> Add Category
          </Button>
        </form>

        <ul className="space-y-2">
          {categories.map((category, index) => (
            <li
              key={category.id}
              className="flex items-center justify-between bg-white border border-gray-100 rounded-xl px-4 py-3 shadow-sm"
            >
              <div className="min-w-0">
                <span className="font-medium text-gray-800">{category.name}</span>
                {category.nameEs ? (
                  <span className="text-xs text-gray-400 ml-2">{category.nameEs}</span>
                ) : null}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  variant="ghost"
                  className="h-auto p-1.5 rounded text-gray-500 hover:bg-gray-100 disabled:opacity-30"
                  disabled={index === 0}
                  onClick={() => void move(index, -1)}
                  title="Move up"
                >
                  <ArrowUp className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  className="h-auto p-1.5 rounded text-gray-500 hover:bg-gray-100 disabled:opacity-30"
                  disabled={index === categories.length - 1}
                  onClick={() => void move(index, 1)}
                  title="Move down"
                >
                  <ArrowDown className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  className="h-auto p-1.5 rounded text-gray-500 hover:bg-orange-100 hover:text-orange-600"
                  onClick={() =>
                    setRename({
                      category,
                      name: category.name,
                      nameEs: category.nameEs ?? "",
                    })
                  }
                  title="Rename"
                >
                  <Pencil className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  className="h-auto p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600"
                  onClick={() => setRemove(category)}
                  title="Remove"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </li>
          ))}
          {categories.length === 0 ? (
            <li className="py-6 text-center text-sm text-gray-400">
              {loading ? "Loading categories." : "No categories yet. Add one above."}
            </li>
          ) : null}
        </ul>

        <p className="text-xs text-gray-400 mt-4">
          Individual products are managed from the Inventory screen. Categories
          control the menu filters used in the Register.
        </p>
      </div>

      <Dialog
        open={rename !== null}
        onOpenChange={(open) => {
          if (!open) setRename(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename Category</DialogTitle>
          </DialogHeader>
          {rename ? (
            <div className="space-y-3">
              <div>
                <label className={LABEL_CLASS}>Name</label>
                <input
                  autoFocus
                  type="text"
                  value={rename.name}
                  onChange={(event) => setRename({ ...rename, name: event.target.value })}
                  className={FIELD_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Spanish name (optional)</label>
                <input
                  type="text"
                  value={rename.nameEs}
                  onChange={(event) => setRename({ ...rename, nameEs: event.target.value })}
                  className={FIELD_CLASS}
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setRename(null)}>
                  Cancel
                </Button>
                <Button onClick={() => void saveRename()}>
                  <Check className="w-4 h-4 mr-1" /> Save
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={remove !== null}
        title="Remove category"
        description={
          remove
            ? `"${remove.name}" will be removed. This is blocked while menu items or stock items still use it.`
            : undefined
        }
        confirmLabel="Remove"
        destructive
        pending={removing}
        onOpenChange={(open) => {
          if (!open && !removing) setRemove(null);
        }}
        onConfirm={() => void confirmRemove()}
      />
    </section>
  );
}

const PRINT_JOB_STATUS_CHIP: Record<PrintJobStatus, string> = {
  pending: "bg-amber-50 border-amber-200 text-amber-700",
  sending: "bg-blue-50 border-blue-200 text-blue-700",
  sent: "bg-green-50 border-green-200 text-green-700",
  failed: "bg-red-50 border-red-200 text-red-700",
  canceled: "bg-gray-50 border-gray-200 text-gray-500",
};

const PRINT_JOB_KIND_LABEL: Record<string, string> = {
  kitchen: "Kitchen",
  zreport: "Z-Report",
  test: "Test",
};

function PrintingSection({ onDirtyChange }: SectionProps) {
  const locale = useI18n((s) => s.locale);
  const settings = useSettings((s) => s.settings);
  const [saved, setSaved] = useState({ host: "", port: "9100", width: "42" });
  const [form, setForm] = useState(saved);
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [busyJob, setBusyJob] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const config = await pos.getPrinterConfig().catch(() => null);
    const next = {
      host: config?.host ?? "",
      port: String(config?.port ?? 9100),
      width: String(config?.width ?? 42),
    };
    setSaved(next);
    setForm(next);
    setJobs(await pos.listPrintJobs(null, 30).catch(() => []));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const dirty =
    form.host.trim() !== saved.host.trim() ||
    form.port !== saved.port ||
    form.width !== saved.width;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  async function onSave() {
    const host = form.host.trim();
    const port = Math.trunc(Number(form.port));
    const width = Number(form.width);
    if (host && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      toast.error("Port must be between 1 and 65535");
      return;
    }
    setSaving(true);
    try {
      await pos.savePrinterConfig({ host, port, width });
      nudgePrintWorker();
      toast.success(host ? "Printer saved" : "Printer cleared");
      await refresh();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  }

  async function onTest() {
    setTesting(true);
    try {
      const job = await pos.enqueuePrintJob(
        "test",
        "== RDZ POS TEST ==\nIf you can read this, the printer works.",
        null,
      );
      nudgePrintWorker();
      const deadline = Date.now() + 8_000;
      for (;;) {
        const current = (await pos.listPrintJobs(null, 5)).find(
          (entry) => entry.id === job.id,
        );
        if (current?.status === "sent") {
          toast.success("Test ticket printed");
          break;
        }
        if (current && (current.status === "pending" || current.status === "failed")) {
          toast.error(current.lastError ?? "Printer did not accept the job");
          break;
        }
        if (Date.now() > deadline) {
          toast.info("Test queued; no printer response yet");
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
      await refresh();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setTesting(false);
    }
  }

  async function act(id: string, action: "reprint" | "cancel") {
    setBusyJob(id);
    try {
      if (action === "reprint") await pos.reprintPrintJob(id);
      else await pos.cancelPrintJob(id);
      nudgePrintWorker();
      await refresh();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setBusyJob(null);
    }
  }

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">Kitchen Printer</h2>
        <p className="text-xs text-gray-400 mb-4">
          Network ESC/POS printer on TCP port 9100. Use the printer's static IP
          (recommended) instead of a hostname. Clear the host to disable
          printing.
        </p>
        <div className="grid grid-cols-3 gap-3 mb-4">
          <div>
            <label className={LABEL_CLASS}>Host (IP)</label>
            <input
              type="text"
              value={form.host}
              onChange={(event) => setForm({ ...form, host: event.target.value })}
              className={FIELD_CLASS}
              placeholder="192.168.1.50"
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Port</label>
            <input
              type="number"
              value={form.port}
              onChange={(event) => setForm({ ...form, port: event.target.value })}
              className={FIELD_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Paper width</label>
            <select
              value={form.width}
              onChange={(event) => setForm({ ...form, width: event.target.value })}
              className={FIELD_CLASS}
            >
              <option value="42">80mm (42 chars)</option>
              <option value="32">58mm (32 chars)</option>
            </select>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Button
            onClick={() => void onSave()}
            disabled={!dirty || saving}
            className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
          >
            {saving ? "Saving." : "Save Printer"}
          </Button>
          <Button
            variant="outline"
            onClick={() => void onTest()}
            disabled={testing || !form.host.trim()}
            className="h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            {testing ? "Sending." : "Test Print"}
          </Button>
          {dirty ? (
            <span className="text-xs font-medium text-amber-600">Unsaved changes</span>
          ) : null}
        </div>
      </div>

      <div className={SECTION_CARD}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-gray-900">Print Queue</h2>
          <Button
            variant="ghost"
            onClick={() => void refresh()}
            className="h-auto p-2 rounded-lg text-gray-500 hover:bg-gray-100"
            title="Refresh queue"
          >
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
        {jobs.length === 0 ? (
          <p className="text-sm text-gray-400 py-4 text-center">
            No print jobs yet. Kitchen tickets appear here after the first send.
          </p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {jobs.map((job) => (
              <li key={job.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      {PRINT_JOB_KIND_LABEL[job.kind] ?? job.kind}
                    </span>
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${PRINT_JOB_STATUS_CHIP[job.status]}`}
                    >
                      {job.status}
                    </span>
                    {job.attempts > 0 && job.status !== "sent" ? (
                      <span className="text-[10px] text-gray-400">
                        {job.attempts} attempt(s)
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-gray-500 truncate mt-0.5">
                    {job.text.split("\n")[0] || job.id}
                  </div>
                  {job.lastError ? (
                    <div className="text-[10px] text-red-500 truncate">
                      {job.lastError}
                    </div>
                  ) : null}
                  <div className="text-[10px] text-gray-400">
                    {formatDateTime(job.createdAt, settings.dateFormat, locale)}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {(job.status === "failed" ||
                    job.status === "canceled" ||
                    job.status === "sent") ? (
                    <Button
                      variant="ghost"
                      disabled={busyJob === job.id}
                      onClick={() => void act(job.id, "reprint")}
                      className="h-auto px-2 py-1 text-xs font-bold text-orange-600 hover:bg-orange-50"
                    >
                      Reprint
                    </Button>
                  ) : null}
                  {(job.status === "pending" || job.status === "failed") ? (
                    <Button
                      variant="ghost"
                      disabled={busyJob === job.id}
                      onClick={() => void act(job.id, "cancel")}
                      className="h-auto px-2 py-1 text-xs font-bold text-gray-500 hover:bg-gray-100"
                    >
                      Cancel
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function DataSection() {
  const status = useSync((s) => s.status);
  const pendingCount = useSync((s) => s.pendingCount);
  const lastSyncAt = useSync((s) => s.lastSyncAt);
  const [summary, setSummary] = useState({ pending: 0, failed: 0, synced: 0 });
  const [busy, setBusy] = useState<"export" | "import" | "requeue" | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    snapshot: string;
    summary: string;
  } | null>(null);
  const desktop = isTauri();

  const refreshSummary = useCallback(() => {
    pos
      .outboxSummary()
      .then(setSummary)
      .catch(() => {
        /* non-tauri environments */
      });
  }, []);

  useEffect(() => {
    refreshSummary();
  }, [refreshSummary, pendingCount, status]);

  async function exportSnapshot() {
    setBusy("export");
    try {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const { writeTextFile } = await import("@tauri-apps/plugin-fs");
      const stamp = new Date().toISOString().slice(0, 10);
      const path = await save({
        defaultPath: `rdzpos-snapshot-${stamp}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      await writeTextFile(path, await pos.exportSnapshot());
      toast.success("Snapshot exported");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function chooseImport() {
    setBusy("import");
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const { readTextFile } = await import("@tauri-apps/plugin-fs");
      const selected = await open({
        multiple: false,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (typeof selected !== "string") return;
      const text = await readTextFile(selected);
      const parsed = JSON.parse(text) as {
        version?: number;
        data?: Record<string, unknown>;
      };
      if (parsed.version !== 1 || typeof parsed.data !== "object" || parsed.data === null) {
        throw new Error("Unsupported snapshot version or schema");
      }
      const data = parsed.data as Record<string, unknown[]>;
      const count = (key: string) => (Array.isArray(data[key]) ? data[key].length : 0);
      setPendingImport({
        fileName: selected,
        snapshot: text,
        summary: `${count("sales")} sales · ${count("tabs")} tabs · ${count(
          "catalogItems",
        )} menu items · ${count("inventoryItems")} stock items · ${count(
          "reservations",
        )} reservations · ${count("staff")} staff`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function confirmImport() {
    if (!pendingImport) return;
    setBusy("import");
    try {
      await pos.importSnapshot(pendingImport.snapshot);
      await loadSettings();
      setPendingImport(null);
      refreshSummary();
      toast.success("Snapshot imported; local data replaced");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function requeueFailed() {
    setBusy("requeue");
    try {
      const moved = await pos.outboxRequeueFailed();
      nudgeSync();
      refreshSummary();
      toast.success(
        moved > 0
          ? `Requeued ${moved} failed item(s) for sync`
          : "No failed items to retry",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">Data, Sync & Backup</h2>

        <div className="flex items-center gap-3 bg-gray-50 border border-gray-100 rounded-xl p-4 mb-4">
          <Cloud className="w-5 h-5 text-orange-500" />
          <div>
            <p className="text-sm font-bold text-gray-800">Local-first storage</p>
            <p className="text-xs text-gray-400">
              Settings, staff, catalog, sales, and tabs are stored in SQLite on
              this terminal and sync to the company workspace through the outbox.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 mb-4 text-center">
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <div className="text-xl font-bold text-gray-800">{summary.pending}</div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">
              Pending
            </div>
          </div>
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <div className="text-xl font-bold text-red-600">{summary.failed}</div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">
              Failed
            </div>
          </div>
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <div className="text-xl font-bold text-green-600">{summary.synced}</div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">
              Synced
            </div>
          </div>
        </div>

        <p className="text-xs text-gray-400 mb-3">
          Last cloud sync: {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : "never"}
        </p>

        <Button
          variant="outline"
          disabled={!desktop || busy !== null || summary.failed === 0}
          title={
            summary.failed > 0
              ? "Re-queue failed sync items (e.g. after a rules fix or outage)"
              : "No failed items to retry"
          }
          onClick={() => void requeueFailed()}
          className="mb-4 h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2 text-gray-700 border-gray-200 hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw className="w-4 h-4" />
          {busy === "requeue"
            ? "Retrying."
            : `Retry failed sync (${summary.failed})`}
        </Button>

        <div className="grid md:grid-cols-2 gap-3">
          <Button
            disabled={!desktop || busy !== null}
            title={desktop ? "Export a versioned JSON snapshot" : "Available in the desktop app"}
            onClick={() => void exportSnapshot()}
            className="h-auto bg-white border border-gray-200 text-gray-700 px-4 py-3 rounded-xl font-bold hover:bg-gray-50 transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {busy === "export" ? "Exporting." : "Export JSON"}
          </Button>
          <Button
            disabled={!desktop || busy !== null}
            title={desktop ? "Import a snapshot (replaces local data)" : "Available in the desktop app"}
            onClick={() => void chooseImport()}
            className="h-auto bg-white border border-gray-200 text-gray-700 px-4 py-3 rounded-xl font-bold hover:bg-gray-50 transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            {busy === "import" ? "Reading." : "Import JSON"}
          </Button>
        </div>

        <p className="text-xs text-gray-400 mt-4">
          Export includes sales, tabs, catalog, inventory, categories, staff
          metadata, settings, and reservations — never PIN hashes or pending
          sync rows. Import validates the snapshot version, replaces local
          business data after confirmation, keeps existing local PINs by staff
          id, and clears the outbox without replaying cloud sync. There is no
          data reset: the POS remains the source of truth for its company.
        </p>
      </div>

      <ConfirmDialog
        open={pendingImport !== null}
        title="Replace local business data?"
        description={
          pendingImport
            ? `Importing ${pendingImport.fileName} (${pendingImport.summary}) replaces all local business data and clears pending sync. Existing staff PINs on this terminal are kept.`
            : undefined
        }
        confirmLabel="Replace data"
        cancelLabel="Cancel"
        destructive
        pending={busy === "import"}
        onOpenChange={(open) => {
          if (!open && busy !== "import") setPendingImport(null);
        }}
        onConfirm={() => void confirmImport()}
      />
    </section>
  );
}

export function SettingsScreen() {
  const session = useSession((s) => s.session);
  const settings = useSettings((s) => s.settings);
  const lastSavedAt = useSettings((s) => s.lastSavedAt);
  const location = useLocation();
  const deepLinkTab = (location.state as { tab?: SettingsTab } | null)?.tab;
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    deepLinkTab && SETTINGS_TABS.some((item) => item.id === deepLinkTab)
      ? deepLinkTab
      : "general",
  );
  const [dirtyTabs, setDirtyTabs] = useState<Partial<Record<SettingsTab, boolean>>>({});
  const [pendingSwitch, setPendingSwitch] = useState<SettingsTab | null>(null);

  const currentName = session?.staffName || session?.companyName || "RDZ POS";

  const markDirty = useCallback(
    (tab: SettingsTab) => (dirty: boolean) => {
      setDirtyTabs((prev) =>
        prev[tab] === dirty ? prev : { ...prev, [tab]: dirty },
      );
    },
    [],
  );

  function requestTabChange(next: SettingsTab) {
    if (next === activeTab) return;
    if (dirtyTabs[activeTab]) {
      setPendingSwitch(next);
      return;
    }
    setActiveTab(next);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="h-20 bg-white border-b border-gray-200 px-4 flex items-center justify-between shrink-0">
        <h1 className="text-xl font-bold text-gray-900">Settings</h1>

        <div className="flex items-center gap-3 bg-white px-4 py-2 border border-gray-100 rounded-xl shadow-sm">
          <span className="w-10 h-10 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center text-sm font-bold border-2 border-orange-50">
            {initialsOf(currentName)}
          </span>
          <div className="flex flex-col justify-center">
            <span className="text-sm font-bold text-gray-900 leading-none">
              {currentName}
            </span>
            <span className="text-[10px] text-gray-400 uppercase tracking-wider font-medium mt-0.5">
              {session?.staffRole === "manager" ? "Manager" : "Cashier"}
            </span>
          </div>
        </div>
      </header>

      <div className="bg-white border-b p-3 flex items-center justify-between overflow-x-auto">
        <div className="flex gap-2">
          {SETTINGS_TABS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <Button
                key={id}
                variant="ghost"
                onClick={() => requestTabChange(id)}
                className={`h-auto flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-medium border transition ${
                  active
                    ? "bg-orange-50 text-orange-700 border-orange-200"
                    : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
                }`}
              >
                <Icon className="w-4 h-4" /> {label}
                {dirtyTabs[id] ? (
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                ) : null}
              </Button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-xs text-gray-400 shrink-0">
          <Cloud className="w-4 h-4" />
          <span>
            Last saved:{" "}
            {lastSavedAt
              ? formatDateTime(lastSavedAt, settings.dateFormat)
              : "never"}
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 bg-gray-50">
        <div className="max-w-5xl mx-auto space-y-6">
          {activeTab === "general" ? (
            <GeneralSection onDirtyChange={markDirty("general")} />
          ) : null}
          {activeTab === "tables" ? (
            <TablesSection onDirtyChange={markDirty("tables")} />
          ) : null}
          {activeTab === "menu" ? <CategoriesSection /> : null}
          {activeTab === "payments" ? (
            <PaymentsSection onDirtyChange={markDirty("payments")} />
          ) : null}
          {activeTab === "data" ? <DataSection /> : null}
          {activeTab === "printing" ? (
            <PrintingSection onDirtyChange={markDirty("printing")} />
          ) : null}
          {activeTab === "templates" ? <TemplatesSection /> : null}
          {activeTab === "connector" ? <ConnectorSection /> : null}
        </div>
      </div>

      <ConfirmDialog
        open={pendingSwitch !== null}
        title="Discard unsaved changes?"
        description="The current section has edits that have not been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onOpenChange={(open) => {
          if (!open) setPendingSwitch(null);
        }}
        onConfirm={() => {
          if (pendingSwitch) {
            setDirtyTabs((prev) => ({ ...prev, [activeTab]: false }));
            setActiveTab(pendingSwitch);
          }
          setPendingSwitch(null);
        }}
      />
    </div>
  );
}
