import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  Cloud,
  Database,
  Download,
  Plus,
  Printer,
  RefreshCw,
  RotateCw,
  Settings,
  Table as TableIcon,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { useI18n, type DictKey } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ConnectionSummaryCard } from "@/components/connector/ConnectorSection";
import { BackendFormCard } from "@/components/connector/BackendFormCard";
import { AccountSection } from "@/components/connector/AccountSection";
import { TemplatesSection } from "@/components/templates/TemplatesSection";
import { PromosCard } from "@/components/PromosCard";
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
import { tableNumberFromLabel } from "@/lib/register/tabs";
import { loadSettings, saveOperationalSettings } from "@/lib/settings/persist";
import { fetchClients, type ClientOption } from "@/lib/firebase/profile";
import { LOCKED_CURRENCY } from "@/lib/settings/model";
import { isTauri, pos } from "@/lib/tauri";
import { UpdaterSection } from "@/components/UpdaterSection";
import { relaunchApp } from "@/lib/updater";
import { nudgePrintWorker } from "@/lib/print/worker";
import { persistTableCount } from "@/lib/session/bootstrap";
import { useSync } from "@/store/sync";
import { nudgeSync } from "@/lib/sync/worker";
import { useSettings } from "@/store/settings";
import { MAX_TABLE_COUNT, MIN_TABLE_COUNT, useSession } from "@/store/session";
import type { Locale, PaymentType } from "@/lib/types";

const SETTINGS_TABS: { id: SettingsTabId; label: DictKey; icon: typeof Settings }[] = [
  { id: "general", label: "settings.tabGeneral", icon: Settings },
  { id: "register", label: "settings.tabRegister", icon: TableIcon },
  { id: "printing", label: "settings.tabPrinting", icon: Printer },
  { id: "system", label: "settings.tabSystem", icon: Database },
];

type SettingsTabId = "general" | "register" | "printing" | "system";

type SettingsTab = SettingsTabId;

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD =
  "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

const PAYMENT_LABELS: Record<PaymentType, DictKey> = {
  cash: "settings.payCash",
  card: "settings.payCard",
  ath_movil: "settings.payAth",
};

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const source = parts.length > 0 ? parts : ["R", "P"];
  return source
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

type RegisterSaveFn = () => Promise<boolean>;

interface SectionProps {
  onDirtyChange: (dirty: boolean) => void;
  onRegisterSave?: (fn: RegisterSaveFn | null) => void;
  hideSave?: boolean;
}

function GeneralSection({ onDirtyChange, onRegisterSave }: SectionProps) {
  const settings = useSettings((s) => s.settings);
  const profile = useSettings((s) => s.profile);
  const session = useSession((s) => s.session);
  const locale = useI18n((s) => s.locale);
  const setLocale = useI18n((s) => s.setLocale);
  const t = useI18n((s) => s.t);
  const [saving, setSaving] = useState(false);
  const [clients, setClients] = useState<ClientOption[]>([]);

  const saved = useMemo(
    () => ({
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

  function pickClient(clientId: string) {
    const found = clients.find((c) => c.id === clientId);
    setDraft({
      ...draft,
      invoiceClient: { clientId, clientName: found?.name ?? "" },
    });
  }

  async function save(): Promise<boolean> {
    setSaving(true);
    try {
      await saveOperationalSettings(
        {
          ...settings,
          dateFormat: draft.dateFormat,
          receiptFooter: draft.receiptFooter,
          invoiceClient: draft.invoiceClient,
        },
        session?.staffId ?? null,
      );
      toast.success(t("settings.saved"));
      return true;
    } catch (err) {
      toast.error(String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const businessAddress = [
    profile.address,
    [profile.city, profile.state].filter(Boolean).join(", "),
    profile.zipcode,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="space-y-6">
      {/* Terminal-local UI preference */}
      <div className={`${SECTION_CARD} space-y-4`}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">{t("settings.language")}</h2>
          <span className="text-xs text-gray-400">{t("settings.languageApplies")}</span>
        </div>
        <div className="flex gap-2">
          {(["en", "es"] as Locale[]).map((code) => (
            <Button
              key={code}
              type="button"
              variant="outline"
              className={
                locale === code
                  ? "h-auto border-orange-500 bg-orange-500 px-4 py-2 font-bold text-white hover:bg-orange-600"
                  : "h-auto border-gray-200 px-4 py-2 font-medium text-gray-600 hover:bg-gray-50"
              }
              onClick={() => setLocale(code)}
            >
              {code === "en" ? "English" : "Español"}
            </Button>
          ))}
        </div>
      </div>
      {/* Read-only business identity mirrored from Easy2Bill */}
      <div className={`${SECTION_CARD} space-y-4`}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">{t("settings.businessProfile")}</h2>
          <span className="text-xs text-gray-400">{t("settings.syncedReadOnly")}</span>
        </div>
        <div className="grid md:grid-cols-2 gap-4 text-sm">
          <div>
            <span className={LABEL_CLASS}>{t("settings.name")}</span>
            <p className="font-bold text-gray-800">{profile.name || "—"}</p>
          </div>
          <div>
            <span className={LABEL_CLASS}>{t("settings.currency")}</span>
            <p className="font-bold text-gray-800">{LOCKED_CURRENCY} - {t("settings.usDollar")}</p>
          </div>
          <div>
            <span className={LABEL_CLASS}>{t("settings.email")}</span>
            <p className="text-gray-700">{profile.email || "—"}</p>
          </div>
          <div>
            <span className={LABEL_CLASS}>{t("settings.phone")}</span>
            <p className="text-gray-700">{profile.phone || "—"}</p>
          </div>
          <div className="md:col-span-2">
            <span className={LABEL_CLASS}>{t("settings.address")}</span>
            <p className="text-gray-700">{businessAddress || "—"}</p>
          </div>
          {profile.website ? (
            <div className="md:col-span-2">
              <span className={LABEL_CLASS}>{t("settings.website")}</span>
              <p className="text-gray-700">{profile.website}</p>
            </div>
          ) : null}
        </div>
        <p className="text-xs text-gray-400">
          {t("settings.editInEasy2Bill")}
        </p>
      </div>

      {/* POS-owned operational settings */}
      <div className={`${SECTION_CARD} space-y-4`}>
        <h2 className="text-lg font-bold text-gray-900">{t("settings.registerDefaults")}</h2>

        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <label className={LABEL_CLASS}>{t("settings.dateFormat")}</label>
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
            <label className={LABEL_CLASS}>{t("settings.dailyInvoiceClient")}</label>
            {session && !session.devMode && clients.length > 0 ? (
              <select
                value={draft.invoiceClient.clientId}
                onChange={(event) => pickClient(event.target.value)}
                className={FIELD_CLASS}
              >
                <option value="">{t("settings.none")}</option>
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
                    ? t("settings.availableWhenConnected")
                    : t("settings.noClientsFound")
                }
              />
            )}
          </div>
        </div>

        <div>
          <label className={LABEL_CLASS}>{t("settings.receiptFooter")}</label>
          <textarea
            rows={2}
            placeholder={t("settings.receiptFooterPlaceholder")}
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
            {saving ? t("settings.saving") : t("settings.save")}
          </Button>
          {dirty ? (
            <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span>
          ) : null}
        </div>
      </div>

    </section>
  );
}

function TablesSection({ onDirtyChange, onRegisterSave, hideSave }: SectionProps) {
  const settings = useSettings((s) => s.settings);
  const session = useSession((s) => s.session);
  const t = useI18n((s) => s.t);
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

  async function save(): Promise<boolean> {
    setError(null);
    const parsed = Math.trunc(Number(draft.tableCount));
    if (!Number.isFinite(parsed) || parsed < MIN_TABLE_COUNT || parsed > MAX_TABLE_COUNT) {
      setError(t("settings.tableCountRange", { min: MIN_TABLE_COUNT, max: MAX_TABLE_COUNT }));
      return false;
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
            t("settings.tableReduceBlocked", {
              count: parsed,
              tabs: blockingTabs.length,
              reservations: blockingReservations.length,
            }),
          );
          return false;
        }
      }
      await persistTableCount(parsed);
      await saveOperationalSettings(
        { ...settings, tableCount: parsed },
        session?.staffId ?? null,
      );
      if (!hideSave) toast.success(t("settings.saved"));
      return true;
    } catch (err) {
      setError(String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const previewCount = Math.min(Math.max(Math.trunc(Number(draft.tableCount)) || 0, 0), MAX_TABLE_COUNT);

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">{t("settings.tablesTitle")}</h2>

        <div className="grid md:grid-cols-2 gap-4 mb-4">
          <div>
            <label className={LABEL_CLASS}>{t("settings.totalTables")}</label>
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

        {!hideSave ? (
          <div className="flex items-center gap-3 mb-4">
            <Button
              type="button"
              disabled={!dirty || saving}
              onClick={() => void save()}
              className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
            >
              {saving ? t("settings.saving") : t("settings.save")}
            </Button>
            {dirty ? (
              <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span>
            ) : null}
          </div>
        ) : null}

        <h3 className="text-xs uppercase tracking-wider text-gray-400 font-bold mb-2">
          {t("settings.tablePreview")}
        </h3>
        <div className="flex flex-wrap gap-2">
          {previewCount > 0 ? (
            Array.from({ length: previewCount }, (_, index) => (
              <span
                key={index}
                className="px-3 py-1 rounded-full bg-white border border-gray-200 text-xs font-medium text-gray-700"
              >
                {t("settings.tableNumber", { number: String(index + 1).padStart(2, "0") })}
              </span>
            ))
          ) : (
            <span className="text-xs text-gray-400">{t("settings.noTables")}</span>
          )}
        </div>
      </div>
    </section>
  );
}

function PaymentsSection({ onDirtyChange, onRegisterSave, hideSave }: SectionProps) {
  const settings = useSettings((s) => s.settings);
  const session = useSession((s) => s.session);
  const t = useI18n((s) => s.t);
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

  async function save(): Promise<boolean> {
    if (Object.values(draft.paymentMethods).filter(Boolean).length < 1) {
      toast.error(t("settings.payAtLeastOne"));
      return false;
    }
    setSaving(true);
    try {
      await saveOperationalSettings(
        { ...settings, paymentMethods: draft.paymentMethods },
        session?.staffId ?? null,
      );
      if (!hideSave) toast.success(t("settings.saved"));
      return true;
    } catch (err) {
      toast.error(String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">{t("settings.paymentsTitle")}</h2>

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
                  {t(PAYMENT_LABELS[method])}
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
            {t("settings.payAtLeastOne")}
          </p>
        ) : null}

        {!hideSave ? (
          <div className="flex items-center gap-3">
            <Button
              type="button"
              disabled={!dirty || saving}
              onClick={() => void save()}
              className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
            >
              {saving ? t("settings.saving") : t("settings.save")}
            </Button>
            {dirty ? (
              <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function TaxSection({ onDirtyChange, onRegisterSave, hideSave }: SectionProps) {
  const settings = useSettings((s) => s.settings);
  const session = useSession((s) => s.session);
  const t = useI18n((s) => s.t);
  const [saving, setSaving] = useState(false);

  const saved = useMemo(() => ({ taxes: settings.taxes }), [settings.taxes]);
  const { draft, setDraft, dirty } = useDirtyState(saved);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  function setTax(index: number, patch: Partial<TaxRate>) {
    setDraft({
      ...draft,
      taxes: draft.taxes.map((tax, i) => (i === index ? { ...tax, ...patch } : tax)),
    });
  }

  async function save(): Promise<boolean> {
    for (const tax of draft.taxes) {
      if (!Number.isFinite(tax.percentage) || tax.percentage < 0 || tax.percentage > 30) {
        toast.error(t("settings.taxRange"));
        return false;
      }
    }
    setSaving(true);
    try {
      await saveOperationalSettings(
        { ...settings, taxes: draft.taxes.filter((tax) => tax.name.trim().length > 0) },
        session?.staffId ?? null,
      );
      if (!hideSave) toast.success(t("settings.saved"));
      return true;
    } catch (err) {
      toast.error(String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="space-y-6">
      <div className={`${SECTION_CARD} space-y-4`}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">{t("settings.taxComponents")}</h2>
          <Button
            type="button"
            variant="ghost"
            className="h-auto px-2 py-1 text-xs text-orange-600 hover:bg-orange-50"
            onClick={() => setDraft({ ...draft, taxes: [...draft.taxes, { name: "", percentage: 0 }] })}
          >
            <Plus className="w-3.5 h-3.5 mr-1" /> {t("settings.addTax")}
          </Button>
        </div>
        <div className="space-y-2">
          {draft.taxes.length === 0 ? (
            <p className="text-xs text-gray-400">{t("settings.noTaxes")}</p>
          ) : null}
          {draft.taxes.map((tax, index) => (
            <div key={index} className="grid grid-cols-[minmax(0,1fr)_8rem_2.75rem] gap-2 items-center">
              <input
                type="text"
                placeholder={t("settings.taxNamePlaceholder")}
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
                  onChange={(event) => setTax(index, { percentage: Number(event.target.value) })}
                  className={`${FIELD_CLASS} w-full pr-7`}
                />
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400">%</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                className="h-auto w-full p-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-600"
                onClick={() => setDraft({ ...draft, taxes: draft.taxes.filter((_, i) => i !== index) })}
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            </div>
          ))}
        </div>
        {!hideSave ? (
          <div className="flex items-center gap-3">
            <Button
              type="button"
              disabled={!dirty || saving}
              onClick={() => void save()}
              className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
            >
              {saving ? t("settings.saving") : t("settings.save")}
            </Button>
            {dirty ? <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function RegisterSection({ onDirtyChange, onRegisterSave }: SectionProps) {
  const t = useI18n((s) => s.t);
  const [dirtyMap, setDirtyMap] = useState({ tables: false, payments: false, taxes: false });
  const [saving, setSaving] = useState(false);
  const saveFns = useRef(new Map<string, RegisterSaveFn>());

  const registerChild = useCallback(
    (key: string) => (fn: RegisterSaveFn | null) => {
      if (fn) saveFns.current.set(key, fn);
      else saveFns.current.delete(key);
    },
    [],
  );
  const registerTables = useMemo(() => registerChild("tables"), [registerChild]);
  const registerPayments = useMemo(() => registerChild("payments"), [registerChild]);
  const registerTaxes = useMemo(() => registerChild("taxes"), [registerChild]);

  const anyDirty = dirtyMap.tables || dirtyMap.payments || dirtyMap.taxes;
  useEffect(() => {
    onDirtyChange(anyDirty);
  }, [anyDirty, onDirtyChange]);

  async function saveAll(): Promise<boolean> {
    setSaving(true);
    try {
      for (const key of ["tables", "payments", "taxes"] as const) {
        const dirty = dirtyMap[key];
        if (!dirty) continue;
        const fn = saveFns.current.get(key);
        if (fn) {
          const ok = await fn();
          if (!ok) return false;
        }
      }
      toast.success(t("settings.saved"));
      return true;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(saveAll);
  saveRef.current = saveAll;
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setTablesDirty = useCallback((d: boolean) => {
    setDirtyMap((p) => (p.tables === d ? p : { ...p, tables: d }));
  }, []);
  const setPaymentsDirty = useCallback((d: boolean) => {
    setDirtyMap((p) => (p.payments === d ? p : { ...p, payments: d }));
  }, []);
  const setTaxesDirty = useCallback((d: boolean) => {
    setDirtyMap((p) => (p.taxes === d ? p : { ...p, taxes: d }));
  }, []);

  return (
    <div className="space-y-6">
      <TablesSection hideSave onRegisterSave={registerTables} onDirtyChange={setTablesDirty} />
      <PaymentsSection hideSave onRegisterSave={registerPayments} onDirtyChange={setPaymentsDirty} />
      <TaxSection hideSave onRegisterSave={registerTaxes} onDirtyChange={setTaxesDirty} />
      <PromosCard />
      <div className="flex items-center gap-3">
        <Button
          type="button"
          disabled={!anyDirty || saving}
          onClick={() => void saveAll()}
          className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
        >
          {saving ? t("settings.saving") : t("settings.save")}
        </Button>
        {anyDirty ? <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span> : null}
      </div>
    </div>
  );
}

function PrintingSection({ onDirtyChange, onRegisterSave, hideSave }: SectionProps) {
  const t = useI18n((s) => s.t);
  const [saved, setSaved] = useState({ host: "", port: "9100", width: "42", logoBitmap: false, latin1: false, inverse: true });
  const [form, setForm] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const refresh = useCallback(async () => {
    const config = await pos.getPrinterConfig().catch(() => null);
    const next = {
      host: config?.host ?? "",
      port: String(config?.port ?? 9100),
      width: String(config?.width ?? 42),
      logoBitmap: config?.logoBitmap ?? false,
      latin1: config?.latin1 ?? false,
      inverse: config?.inverse ?? true,
    };
    setSaved(next);
    setForm(next);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const dirty =
    form.host.trim() !== saved.host.trim() ||
    form.port !== saved.port ||
    form.width !== saved.width ||
    form.logoBitmap !== saved.logoBitmap ||
    form.latin1 !== saved.latin1 ||
    form.inverse !== saved.inverse;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  async function onSave(): Promise<boolean> {
    const host = form.host.trim();
    const port = Math.trunc(Number(form.port));
    const width = Number(form.width);
    if (host && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      toast.error(t("settings.portRange"));
      return false;
    }
    setSaving(true);
    try {
      await pos.savePrinterConfig({ host, port, width, logoBitmap: form.logoBitmap, latin1: form.latin1, inverse: form.inverse });
      nudgePrintWorker();
      useSettings.getState().markSaved();
      if (!hideSave) toast.success(host ? t("settings.printerSaved") : t("settings.printerCleared"));
      await refresh();
      return true;
    } catch (err) {
      toast.error(String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
          toast.success(t("settings.testPrinted"));
          break;
        }
        if (current && (current.status === "pending" || current.status === "failed")) {
          toast.error(current.lastError ?? t("settings.printerRejected"));
          break;
        }
        if (Date.now() > deadline) {
          toast.info(t("settings.testQueued"));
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

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">{t("settings.printerTitle")}</h2>
        <p className="text-xs text-gray-400 mb-4">
          {t("settings.printerDesc")}
        </p>
        <div className="grid grid-cols-3 gap-3 mb-4">
          <div>
            <label className={LABEL_CLASS}>{t("settings.hostIp")}</label>
            <input
              type="text"
              value={form.host}
              onChange={(event) => setForm({ ...form, host: event.target.value })}
              className={FIELD_CLASS}
              placeholder="192.168.1.50"
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>{t("settings.port")}</label>
            <input
              type="number"
              value={form.port}
              onChange={(event) => setForm({ ...form, port: event.target.value })}
              className={FIELD_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>{t("settings.paperWidth")}</label>
            <select
              value={form.width}
              onChange={(event) => setForm({ ...form, width: event.target.value })}
              className={FIELD_CLASS}
            >
              <option value="42">{t("settings.width80")}</option>
              <option value="32">{t("settings.width58")}</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-1.5 mb-4">
          <span className={LABEL_CLASS}>{t("settings.printerCaps")}</span>
          {(
            [
              { key: "logoBitmap", label: "settings.capLogo", hint: "settings.capLogoHint" },
              { key: "latin1", label: "settings.capLatin1", hint: "settings.capLatin1Hint" },
              { key: "inverse", label: "settings.capInverse", hint: "settings.capInverseHint" },
            ] as const
          ).map(({ key, label, hint }) => (
            <label
              key={key}
              className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer"
              title={t(hint)}
            >
              <input
                type="checkbox"
                checked={form[key]}
                onChange={() => setForm({ ...form, [key]: !form[key] })}
                className="h-4 w-4 mt-0.5 rounded accent-orange-500"
              />
              <span>
                {t(label)}
                <span className="block text-xs text-gray-400">{t(hint)}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {!hideSave ? (
            <Button
              onClick={() => void onSave()}
              disabled={!dirty || saving}
              className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
            >
              {saving ? t("settings.saving") : t("settings.save")}
            </Button>
          ) : null}
          <Button
            variant="outline"
            onClick={() => void onTest()}
            disabled={testing || !form.host.trim()}
            className="h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            {testing ? t("settings.sending") : t("settings.testPrint")}
          </Button>
          {dirty ? (
            <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span>
          ) : null}
        </div>
      </div>

    </section>
  );
}

function PrintingSectionWrapper({ onDirtyChange, onRegisterSave }: SectionProps) {
  const t = useI18n((s) => s.t);
  const [dirtyMap, setDirtyMap] = useState({ printer: false, templates: false });
  const [saving, setSaving] = useState(false);
  const saveFns = useRef(new Map<string, RegisterSaveFn>());

  const registerChild = useCallback(
    (key: string) => (fn: RegisterSaveFn | null) => {
      if (fn) saveFns.current.set(key, fn);
      else saveFns.current.delete(key);
    },
    [],
  );
  const registerPrinter = useMemo(() => registerChild("printer"), [registerChild]);
  const registerTemplates = useMemo(() => registerChild("templates"), [registerChild]);

  const anyDirty = dirtyMap.printer || dirtyMap.templates;
  useEffect(() => {
    onDirtyChange(anyDirty);
  }, [anyDirty, onDirtyChange]);

  async function saveAll(): Promise<boolean> {
    setSaving(true);
    try {
      for (const key of ["printer", "templates"] as const) {
        if (!dirtyMap[key]) continue;
        const fn = saveFns.current.get(key);
        if (fn) {
          const ok = await fn();
          if (!ok) return false;
        }
      }
      toast.success(t("settings.saved"));
      return true;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(saveAll);
  saveRef.current = saveAll;
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setPrinterDirty = useCallback((d: boolean) => {
    setDirtyMap((p) => (p.printer === d ? p : { ...p, printer: d }));
  }, []);
  const setTemplatesDirty = useCallback((d: boolean) => {
    setDirtyMap((p) => (p.templates === d ? p : { ...p, templates: d }));
  }, []);

  return (
    <div className="space-y-6">
      <PrintingSection hideSave onDirtyChange={setPrinterDirty} onRegisterSave={registerPrinter} />
      <TemplatesSection hideSave onDirtyChange={setTemplatesDirty} onRegisterSave={registerTemplates} />
      <div className="flex items-center gap-3">
        <Button
          type="button"
          disabled={!anyDirty || saving}
          onClick={() => void saveAll()}
          className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
        >
          {saving ? t("settings.saving") : t("settings.save")}
        </Button>
        {anyDirty ? <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span> : null}
      </div>
    </div>
  );
}

function SystemSection({ onDirtyChange, onRegisterSave }: SectionProps) {
  const t = useI18n((s) => s.t);
  const [backendDirty, setBackendDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restartOpen, setRestartOpen] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const backendSaveRef = useRef<RegisterSaveFn | null>(null);

  const registerBackend = useCallback((fn: RegisterSaveFn | null) => {
    backendSaveRef.current = fn;
  }, []);

  useEffect(() => {
    onDirtyChange(backendDirty);
  }, [backendDirty, onDirtyChange]);

  async function saveAll(): Promise<boolean> {
    if (!backendDirty) return true;
    setSaving(true);
    try {
      const fn = backendSaveRef.current;
      return fn ? await fn() : true;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(saveAll);
  saveRef.current = saveAll;
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onRestartApp() {
    if (restarting) return;
    if (!isTauri()) {
      toast.error(t("settings.desktopOnly"));
      return;
    }
    setRestarting(true);
    try {
      // Full process relaunch (same mechanism as updater install).
      await relaunchApp();
    } catch (err) {
      setRestarting(false);
      setRestartOpen(false);
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="space-y-6">
      <ConnectionSummaryCard />
      <DataSection />
      <UpdaterSection />
      <details className={`${SECTION_CARD} group`}>
        <summary className="cursor-pointer font-bold text-gray-900 list-none flex items-center justify-between">
          {t("settings.advancedConnection")}
          <span className="text-gray-400 group-open:rotate-180 transition-transform">▾</span>
        </summary>
        <div className="mt-4">
          <BackendFormCard hideSave onDirtyChange={setBackendDirty} onRegisterSave={registerBackend} />
        </div>
      </details>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          disabled={!backendDirty || saving}
          onClick={() => void saveAll()}
          className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
        >
          {saving ? t("settings.saving") : t("settings.save")}
        </Button>
        {backendDirty ? <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span> : null}
      </div>
      <div className="pt-2">
        <h2 className="text-sm font-bold uppercase tracking-wider text-gray-400 mb-3">{t("settings.sessionActions")}</h2>
        <AccountSection />
        <div className="mt-4 flex items-center gap-3 flex-wrap">
          <Button
            type="button"
            variant="outline"
            disabled={restarting}
            onClick={() => setRestartOpen(true)}
            className="h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2"
          >
            <RotateCw className="w-4 h-4" /> {t("settings.restartApp")}
          </Button>
          {backendDirty ? <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span> : null}
        </div>
      </div>
      <ConfirmDialog
        open={restartOpen}
        title={t("settings.restartConfirmTitle")}
        description={t(backendDirty ? "settings.restartConfirmDescDirty" : "settings.restartConfirmDesc")}
        confirmLabel={t("settings.restartApp")}
        pending={restarting}
        onOpenChange={setRestartOpen}
        onConfirm={() => void onRestartApp()}
      />
    </div>
  );
}

function DataSection() {
  const t = useI18n((s) => s.t);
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
      const stamp = new Date().toISOString().slice(0, 10);
      const path = await save({
        defaultPath: `rdzpos-snapshot-${stamp}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      const finalPath = path.toLowerCase().endsWith(".json") ? path : `${path}.json`;
      // Backend write: the webview fs scope denies user-chosen folders.
      await pos.saveTextFile(finalPath, await pos.exportSnapshot());
      toast.success(t("settings.snapshotExported"));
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
      const selected = await open({
        multiple: false,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (typeof selected !== "string") return;
      // Backend read: the webview fs scope denies user-chosen folders.
      const text = await pos.readTextFile(selected);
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
      toast.success(t("settings.snapshotImported"));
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
          ? t("settings.requeued", { count: moved })
          : t("settings.noFailed"),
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
        <h2 className="text-lg font-bold text-gray-900 mb-4">{t("settings.dataTitle")}</h2>

        <div className="flex items-center gap-3 bg-gray-50 border border-gray-100 rounded-xl p-4 mb-4">
          <Cloud className="w-5 h-5 text-orange-500" />
          <div>
            <p className="text-sm font-bold text-gray-800">{t("settings.localFirst")}</p>
            <p className="text-xs text-gray-400">
              {t("settings.localFirstDesc")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 mb-4 text-center">
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <div className="text-xl font-bold text-gray-800">{summary.pending}</div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">
              {t("settings.pending")}
            </div>
          </div>
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <div className="text-xl font-bold text-red-600">{summary.failed}</div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">
              {t("settings.failed")}
            </div>
          </div>
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <div className="text-xl font-bold text-green-600">{summary.synced}</div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 font-bold">
              {t("settings.synced")}
            </div>
          </div>
        </div>

        <p className="text-xs text-gray-400 mb-3">
          {t("settings.lastSync", { when: lastSyncAt ? new Date(lastSyncAt).toLocaleString() : t("settings.never") })}
        </p>

        <Button
          variant="outline"
          disabled={!desktop || busy !== null || summary.failed === 0}
          title={
            summary.failed > 0
              ? t("settings.requeueHelp")
              : t("settings.noFailedHelp")
          }
          onClick={() => void requeueFailed()}
          className="mb-4 h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2 text-gray-700 border-gray-200 hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw className="w-4 h-4" />
          {busy === "requeue"
            ? t("settings.retrying")
            : t("settings.retryFailed", { count: summary.failed })}
        </Button>

        <div className="grid md:grid-cols-2 gap-3">
          <Button
            disabled={!desktop || busy !== null}
            title={desktop ? t("settings.exportSnapshot") : t("settings.desktopOnly")}
            onClick={() => void exportSnapshot()}
            className="h-auto bg-white border border-gray-200 text-gray-700 px-4 py-3 rounded-xl font-bold hover:bg-gray-50 transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {busy === "export" ? t("settings.exporting") : t("settings.exportJson")}
          </Button>
          <Button
            disabled={!desktop || busy !== null}
            title={desktop ? t("settings.importSnapshot") : t("settings.desktopOnly")}
            onClick={() => void chooseImport()}
            className="h-auto bg-white border border-gray-200 text-gray-700 px-4 py-3 rounded-xl font-bold hover:bg-gray-50 transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            {busy === "import" ? t("settings.reading") : t("settings.importJson")}
          </Button>
        </div>

        <p className="text-xs text-gray-400 mt-4">
          {t("settings.exportHelp")}
        </p>
      </div>

      <ConfirmDialog
        open={pendingImport !== null}
        title={t("settings.replaceTitle")}
        description={
          pendingImport
            ? t("settings.replaceDesc", { file: pendingImport.fileName, summary: pendingImport.summary })
            : undefined
        }
        confirmLabel={t("settings.replaceData")}
        cancelLabel={t("settings.cancel")}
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
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const settings = useSettings((s) => s.settings);
  const lastSavedAt = useSettings((s) => s.lastSavedAt);
  const location = useLocation();
  const deepLinkTab = (location.state as { tab?: string } | null)?.tab;
  const LEGACY_TAB_MAP: Record<string, SettingsTab> = {
    tables: "register",
    payments: "register",
    menu: "register",
    data: "system",
    connector: "system",
    templates: "printing",
  };
  const normalizedDeepLink: SettingsTab | undefined =
    deepLinkTab && SETTINGS_TABS.some((item) => item.id === deepLinkTab)
      ? (deepLinkTab as SettingsTab)
      : deepLinkTab
        ? LEGACY_TAB_MAP[deepLinkTab]
        : undefined;
  const [activeTab, setActiveTab] = useState<SettingsTab>(normalizedDeepLink ?? "general");
  const [dirtyTabs, setDirtyTabs] = useState<Partial<Record<SettingsTab, boolean>>>({});
  const [pendingSwitch, setPendingSwitch] = useState<SettingsTab | null>(null);
  const [switchSaving, setSwitchSaving] = useState(false);
  const saveHandlerRef = useRef<RegisterSaveFn | null>(null);
  const registerSave = useCallback((fn: RegisterSaveFn | null) => {
    saveHandlerRef.current = fn;
  }, []);
  const anyDirty = Object.values(dirtyTabs).some(Boolean);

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
        <h1 className="text-xl font-bold text-gray-900">{t("settings.title")}</h1>

        <div className="flex items-center gap-3 bg-white px-4 py-2 border border-gray-100 rounded-xl shadow-sm">
          <span className="w-10 h-10 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center text-sm font-bold border-2 border-orange-50">
            {initialsOf(currentName)}
          </span>
          <div className="flex flex-col justify-center">
            <span className="text-sm font-bold text-gray-900 leading-none">
              {currentName}
            </span>
            <span className="text-[10px] text-gray-400 uppercase tracking-wider font-medium mt-0.5">
              {session?.staffRole === "manager" ? t("staff.manager") : t("staff.cashier")}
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
                <Icon className="w-4 h-4" /> {t(label)}
                {dirtyTabs[id] ? (
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                ) : null}
              </Button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-xs shrink-0">
          <Cloud className={`w-4 h-4 ${anyDirty ? "text-amber-500" : "text-gray-400"}`} />
          {anyDirty ? (
            <span className="font-medium text-amber-600">{t("settings.unsaved")}</span>
          ) : (
            <span className="text-gray-400">
              {t("settings.lastSaved", {
                when: lastSavedAt
                  ? formatDateTime(lastSavedAt, settings.dateFormat)
                  : t("settings.notSavedYet"),
              })}
            </span>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 bg-gray-50">
        <div className="max-w-5xl mx-auto space-y-6">
          {activeTab === "general" ? (
            <GeneralSection onDirtyChange={markDirty("general")} onRegisterSave={registerSave} />
          ) : null}
          {activeTab === "register" ? (
            <RegisterSection onDirtyChange={markDirty("register")} onRegisterSave={registerSave} />
          ) : null}
          {activeTab === "printing" ? (
            <PrintingSectionWrapper onDirtyChange={markDirty("printing")} onRegisterSave={registerSave} />
          ) : null}
          {activeTab === "system" ? (
            <SystemSection onDirtyChange={markDirty("system")} onRegisterSave={registerSave} />
          ) : null}
        </div>
      </div>

      <Dialog
        open={pendingSwitch !== null}
        onOpenChange={(open) => {
          if (!open && !switchSaving) setPendingSwitch(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("settings.discardTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-gray-500">{t("settings.discardDesc")}</p>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="ghost"
              disabled={switchSaving}
              onClick={() => setPendingSwitch(null)}
              className="h-auto px-4 py-2 rounded-lg font-bold text-gray-600 hover:bg-gray-100"
            >
              {t("settings.stay")}
            </Button>
            <Button
              variant="outline"
              disabled={switchSaving}
              onClick={() => {
                if (pendingSwitch) {
                  setDirtyTabs((prev) => ({ ...prev, [activeTab]: false }));
                  setActiveTab(pendingSwitch);
                }
                setPendingSwitch(null);
              }}
              className="h-auto px-4 py-2 rounded-lg font-bold text-red-600 border-red-200 hover:bg-red-50"
            >
              {t("settings.discard")}
            </Button>
            <Button
              disabled={switchSaving}
              onClick={async () => {
                if (!pendingSwitch) return;
                setSwitchSaving(true);
                const fn = saveHandlerRef.current;
                const ok = fn ? await fn() : true;
                setSwitchSaving(false);
                if (!ok) return;
                setDirtyTabs((prev) => ({ ...prev, [activeTab]: false }));
                setActiveTab(pendingSwitch);
                setPendingSwitch(null);
              }}
              className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
            >
              {switchSaving ? t("settings.saving") : t("settings.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
