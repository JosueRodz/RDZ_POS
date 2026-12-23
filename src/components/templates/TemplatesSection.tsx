import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image as ImageIcon, RotateCcw, Save, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import {
  cloneTemplates,
  DEFAULT_TEMPLATES,
  defaultTemplate,
  FIELD_KEYS,
  type TemplateKind,
  type Templates,
} from "@/lib/print/templates";
import { loadTemplates, saveTemplates } from "@/lib/print/templates-store";
import { useSettings } from "@/store/settings";
import {
  kitchenTicketText,
  receiptText,
  zReportText,
  type ReceiptInput,
  type ZReportData,
} from "@/lib/print/tickets";
import { parsePreviewText, type PreviewSegment } from "@/lib/print/preview-segments";
import { pos } from "@/lib/tauri";
import type { ReceiptLogoInfo } from "@/lib/types";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD = "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

const KINDS: { id: TemplateKind; label: "templates.kitchen" | "templates.receipt" | "templates.report" }[] = [
  { id: "kitchen", label: "templates.kitchen" },
  { id: "receipt", label: "templates.receipt" },
  { id: "report", label: "templates.report" },
];

const SAMPLE_LINES = [
  {
    id: "s1",
    catalogItemId: "c1",
    name: "Hamburguesa",
    unitPriceCents: 1295,
    quantity: 2,
    taxable: true,
    modifiers: [{ id: "m1", name: "Queso extra", priceCents: 150 }],
    note: "sin cebolla",
    fired: false,
  },
  {
    id: "s2",
    catalogItemId: "c2",
    name: "Cafe",
    unitPriceCents: 250,
    quantity: 1,
    taxable: false,
    modifiers: [],
    fired: false,
  },
];

function sampleKitchen(t: Templates): string {
  return kitchenTicketText(
    {
      tableLabel: "Table 4",
      guestName: "Marta",
      timeLabel: "6:32 PM",
      tabId: "tab-demo12345678",
      cashierName: "Ana",
      lines: SAMPLE_LINES,
      isRefire: true,
    },
    t.kitchen,
  );
}

function sampleReceipt(t: Templates): string {
  const data: ReceiptInput = {
    storeName: "RDZ Diner",
    dateLabel: "11/06/2026",
    timeLabel: "7:00 PM",
    cashierName: "Ana",
    paymentLabel: "Cash",
    lines: SAMPLE_LINES,
    subtotalCents: 3000,
    taxes: [{ name: "IVU", percentage: 10, amountCents: 300 }],
    tipCents: 200,
    totalCents: 3500,
  };
  return receiptText(data, t.receipt);
}

function sampleReport(t: Templates): string {
  const data: ZReportData = {
    storeName: "RDZ Diner",
    businessDate: "2026-11-06",
    terminalId: "term-1",
    cashierName: "Ana",
    invoiceId: "INV20261106-0001",
    salesCount: 23,
    reversalCount: 2,
    totalsByPayment: { cash: 12000, card: 30000, ath_movil: 5000 },
    paymentCounts: { cash: 15, card: 8 },
    taxes: [{ name: "IVU", percentage: 10, amountCents: 4700 }],
    tipCents: 1500,
    deductionsByPayment: { cash: 2000, card: 0, ath_movil: 0 },
    expectedCashCents: 10000,
    countedCashCents: 9500,
    varianceCents: -500,
  };
  return zReportText(data, t.report);
}

export interface TemplatesSectionProps {
  onDirtyChange?: (dirty: boolean) => void;
  onRegisterSave?: (fn: (() => Promise<boolean>) | null) => void;
  hideSave?: boolean;
}

export function TemplatesSection({ onDirtyChange, onRegisterSave, hideSave }: TemplatesSectionProps = {}) {
  const t = useI18n((s) => s.t);
  const [saved, setSaved] = useState<Templates>(cloneTemplates(DEFAULT_TEMPLATES));
  const [draft, setDraft] = useState<Templates>(cloneTemplates(DEFAULT_TEMPLATES));
  const [kind, setKind] = useState<TemplateKind>("kitchen");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [paperWidth, setPaperWidth] = useState<42 | 32>(42);
  const [logoInfo, setLogoInfo] = useState<ReceiptLogoInfo>({ hasLogo: false, previewDataUrl: null });
  const [logoBusy, setLogoBusy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await loadTemplates();
      setSaved(loaded);
      setDraft(cloneTemplates(loaded));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const info = await pos.getReceiptLogo();
        if (!cancelled) setLogoInfo(info);
      } catch {
        /* non-Tauri preview: no logo */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function onUploadLogo() {
    if (logoBusy) return;
    setLogoBusy(true);
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        multiple: false,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg"] }],
      });
      if (typeof selected !== "string") return;
      const info = await pos.saveReceiptLogo(selected);
      setLogoInfo(info);
      if (!draft.receipt.logo) patch({ logo: true });
      toast.success(t("templates.logoUploaded"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLogoBusy(false);
    }
  }

  async function onRemoveLogo() {
    if (logoBusy) return;
    setLogoBusy(true);
    try {
      await pos.removeReceiptLogo();
      setLogoInfo({ hasLogo: false, previewDataUrl: null });
      toast.success(t("templates.logoRemoved"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLogoBusy(false);
    }
  }

  const dirty = useMemo(
    () => JSON.stringify(saved) !== JSON.stringify(draft),
    [saved, draft],
  );

  const active = draft[kind];

  function patch(next: Partial<typeof active>) {
    setDraft((prev) => ({ ...prev, [kind]: { ...prev[kind], ...next } }));
  }

  function toggleField(key: string) {
    setDraft((prev) => ({
      ...prev,
      [kind]: {
        ...prev[kind],
        fields: { ...prev[kind].fields, [key]: !prev[kind].fields[key] },
      },
    }));
  }

  function resetKind() {
    setDraft((prev) => ({ ...prev, [kind]: defaultTemplate(kind) }));
  }

  async function onSave(): Promise<boolean> {
    setSaving(true);
    try {
      await saveTemplates(draft);
      useSettings.getState().markSaved();
      setSaved(cloneTemplates(draft));
      if (!hideSave) toast.success(t("templates.saved"));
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
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const previewText =
    kind === "kitchen"
      ? sampleKitchen(draft)
      : kind === "receipt"
        ? sampleReceipt(draft)
        : sampleReport(draft);
  const preview = useMemo(() => {
    const parsed = parsePreviewText(previewText);
    // The sentinel is only prepended at enqueue time; the template toggle
    // drives the preview (only the receipt tab exposes it).
    return { logo: parsed.logo || active.logo === true, segments: parsed.segments };
  }, [previewText, active.logo]);

  function segmentClass(segment: PreviewSegment): string {
    const classes = ["whitespace-pre-wrap break-words"];
    if (segment.align === "center") classes.push("text-center");
    else if (segment.align === "right") classes.push("text-right");
    else classes.push("text-left");
    if (segment.size === "double") classes.push("text-[22px] leading-none font-bold");
    else if (segment.size === "tall") classes.push("text-[22px] leading-none");
    else if (segment.size === "wide") classes.push("text-[11px] font-bold tracking-widest");
    else classes.push("text-[11px]");
    if (segment.bold && segment.size !== "double") classes.push("font-bold");
    if (segment.inverse) classes.push("bg-black text-white px-1 inline-block");
    return classes.join(" ");
  }

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
          <h2 className="text-lg font-bold text-gray-900">{t("templates.title")}</h2>
          <div className="flex gap-2">
            {KINDS.map((entry) => (
              <Button
                key={entry.id}
                onClick={() => setKind(entry.id)}
                className={
                  kind === entry.id
                    ? "h-auto px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                    : "h-auto px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                }
              >
                {t(entry.label)}
              </Button>
            ))}
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-gray-400">{t("templates.loading")}</p>
        ) : (
          <div className="grid md:grid-cols-2 gap-5">
            <div className="space-y-4">
              <div>
                <label className={LABEL_CLASS}>{t("templates.header")}</label>
                <textarea
                  rows={2}
                  value={active.header}
                  onChange={(event) => patch({ header: event.target.value })}
                  className={`${FIELD_CLASS} resize-none`}
                  placeholder={t("templates.headerPh")}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>{t("templates.footer")}</label>
                <textarea
                  rows={2}
                  value={active.footer}
                  onChange={(event) => patch({ footer: event.target.value })}
                  className={`${FIELD_CLASS} resize-none`}
                  placeholder={t("templates.footerPh")}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>{t("templates.headerAlign")}</label>
                <div className="flex gap-2">
                  {(
                    [
                      { id: "left", label: "templates.alignLeft" },
                      { id: "center", label: "templates.alignCenter" },
                      { id: "right", label: "templates.alignRight" },
                    ] as const
                  ).map(({ id, label }) => (
                    <Button
                      key={id}
                      onClick={() => patch({ headerAlign: id })}
                      className={
                        active.headerAlign === id
                          ? "h-auto px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                          : "h-auto px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                      }
                    >
                      {t(label)}
                    </Button>
                  ))}
                </div>
              </div>
              {kind === "receipt" ? (
                <div className="space-y-2">
                  <label
                    className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer"
                    title={t("templates.logoHint")}
                  >
                    <input
                      type="checkbox"
                      checked={active.logo ?? false}
                      onChange={() => patch({ logo: !(active.logo ?? false) })}
                      className="h-4 w-4 mt-0.5 rounded accent-orange-500"
                    />
                    <span>
                      {t("templates.logo")}
                      <span className="block text-xs text-gray-400">{t("templates.logoHint")}</span>
                    </span>
                  </label>
                  <div className="flex items-center gap-2 pl-6">
                    <Button
                      variant="outline"
                      disabled={logoBusy}
                      onClick={() => void onUploadLogo()}
                      className="h-auto px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" /> {t("templates.uploadLogo")}
                    </Button>
                    {logoInfo.hasLogo ? (
                      <Button
                        variant="ghost"
                        disabled={logoBusy}
                        onClick={() => void onRemoveLogo()}
                        className="h-auto px-2 py-1.5 rounded-lg text-xs font-bold text-red-600 hover:bg-red-50 flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> {t("templates.removeLogo")}
                      </Button>
                    ) : null}
                  </div>
                  {logoInfo.hasLogo && logoInfo.previewDataUrl ? (
                    <div className="pl-6">
                      <img
                        src={logoInfo.previewDataUrl}
                        alt={t("templates.logo")}
                        className="max-h-20 w-auto rounded border border-gray-200 bg-white object-contain p-1"
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {kind === "receipt" || kind === "report" ? (
                <div className="space-y-2">
                  <div>
                    <label className={LABEL_CLASS}>{t("templates.totalsSize")}</label>
                    <div className="flex gap-2">
                      {(
                        [
                          { id: "normal", label: "templates.sizeNormal" },
                          { id: "double", label: "templates.sizeDouble" },
                        ] as const
                      ).map(({ id, label }) => (
                        <Button
                          key={id}
                          onClick={() => patch({ totalsSize: id })}
                          className={
                            active.totalsSize === id
                              ? "h-auto px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                              : "h-auto px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                          }
                        >
                          {t(label)}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={active.totalsBold}
                      onChange={() => patch({ totalsBold: !active.totalsBold })}
                      className="h-4 w-4 rounded accent-orange-500"
                    />
                    {t("templates.totalsBold")}
                  </label>
                </div>
              ) : null}
              {kind === "kitchen" ? (
                <div className="space-y-2">
                  <div>
                    <label className={LABEL_CLASS}>{t("templates.kitchenItemSize")}</label>
                    <div className="flex gap-2">
                      {(
                        [
                          { id: "normal", label: "templates.sizeNormal" },
                          { id: "tall", label: "templates.sizeTall" },
                        ] as { id: "normal" | "tall"; label: "templates.sizeNormal" | "templates.sizeTall" }[]
                      ).map(({ id, label }) => (
                        <Button
                          key={id}
                          onClick={() => patch({ kitchenItemSize: id })}
                          className={
                            active.kitchenItemSize === id
                              ? "h-auto px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                              : "h-auto px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                          }
                        >
                          {t(label)}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={active.kitchenNotesInverse}
                      onChange={() => patch({ kitchenNotesInverse: !active.kitchenNotesInverse })}
                      className="h-4 w-4 rounded accent-orange-500"
                    />
                    {t("templates.kitchenNotesInverse")}
                  </label>
                </div>
              ) : null}
              <div>
                <label className={LABEL_CLASS}>{t("templates.fields")}</label>
                <div className="grid grid-cols-1 gap-1.5">
                  {FIELD_KEYS[kind].map((field) => (
                    <label
                      key={field.key}
                      className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={active.fields[field.key] ?? false}
                        onChange={() => toggleField(field.key)}
                        className="h-4 w-4 rounded accent-orange-500"
                      />
                      {t(field.label)}
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                {!hideSave ? (
                  <Button
                    onClick={() => void onSave()}
                    disabled={!dirty || saving}
                    className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50 flex items-center gap-2"
                  >
                    <Save className="w-4 h-4" />
                    {saving ? t("settings.saving") : t("templates.saveTemplate")}
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  onClick={resetKind}
                  className="h-auto px-3 py-2 rounded-lg text-gray-500 hover:bg-gray-100 flex items-center gap-2"
                >
                  <RotateCcw className="w-4 h-4" /> {t("templates.resetDefault")}
                </Button>
                {dirty ? (
                  <span className="text-xs font-medium text-amber-600">{t("settings.unsaved")}</span>
                ) : null}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className={LABEL_CLASS}>{t("templates.preview")}</label>
                <div className="flex gap-1">
                  {([80, 58] as const).map((mm) => (
                    <Button
                      key={mm}
                      onClick={() => setPaperWidth(mm === 80 ? 42 : 32)}
                      className={
                        (mm === 80 ? 42 : 32) === paperWidth
                          ? "h-auto px-2 py-0.5 rounded-full bg-orange-500 text-white text-[10px] font-bold shadow-sm"
                          : "h-auto px-2 py-0.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-[10px] font-medium hover:bg-gray-100 transition"
                      }
                    >
                      {t(mm === 80 ? "templates.width80" : "templates.width58")}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="bg-gray-200 rounded-xl p-4 flex justify-center max-h-[26rem] overflow-y-auto">
                <div
                  className="bg-white text-gray-900 shadow-md font-mono p-3 overflow-hidden"
                  style={{ width: `${paperWidth}ch`, fontSize: 11, lineHeight: 1.5 }}
                >
                  {preview.logo ? (
                    logoInfo.previewDataUrl ? (
                      <img
                        src={logoInfo.previewDataUrl}
                        alt={t("templates.logo")}
                        className="mx-auto mb-1"
                        style={{ width: "64%" }}
                      />
                    ) : (
                      <div
                        className="mx-auto mb-1 flex h-16 items-center justify-center rounded border border-dashed border-gray-300 text-gray-300"
                        style={{ width: "64%" }}
                      >
                        <ImageIcon className="h-6 w-6" />
                      </div>
                    )
                  ) : null}
                  {preview.segments.map((segment, i) =>
                    segment.rule ? (
                      <div
                        key={i}
                        className={segment.rule === "double" ? "border-t-4 border-double border-gray-900 my-1" : "border-t border-gray-900 my-1"}
                      />
                    ) : segment.right !== undefined ? (
                      <div key={i} className={`flex items-baseline gap-1 ${segment.align === "center" ? "justify-center" : segment.align === "right" ? "justify-end" : ""}`}>
                        <span className={segmentClass({ ...segment, right: undefined })}>{segment.left}</span>
                        <span aria-hidden className="flex-1 border-b border-dotted border-gray-400 -translate-y-0.5" />
                        <span className={segmentClass({ ...segment, left: segment.right ?? "" })}>{segment.right}</span>
                      </div>
                    ) : (
                      <div key={i} className={segmentClass(segment)}>
                        {segment.left}
                      </div>
                    ),
                  )}
                </div>
              </div>
              <p className="text-xs text-gray-400 mt-2">
                {t("templates.sampleNote")}
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
