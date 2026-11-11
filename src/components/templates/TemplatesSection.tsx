import { useCallback, useEffect, useMemo, useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  cloneTemplates,
  DEFAULT_TEMPLATES,
  defaultTemplate,
  FIELD_KEYS,
  type TemplateKind,
  type Templates,
} from "@/lib/print/templates";
import { loadTemplates, saveTemplates } from "@/lib/print/templates-store";
import {
  kitchenTicketText,
  receiptText,
  zReportText,
  type ReceiptInput,
  type ZReportData,
} from "@/lib/print/tickets";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD = "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

const KINDS: { id: TemplateKind; label: string }[] = [
  { id: "kitchen", label: "Kitchen" },
  { id: "receipt", label: "Receipt" },
  { id: "report", label: "Report (Z)" },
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

export function TemplatesSection() {
  const [saved, setSaved] = useState<Templates>(cloneTemplates(DEFAULT_TEMPLATES));
  const [draft, setDraft] = useState<Templates>(cloneTemplates(DEFAULT_TEMPLATES));
  const [kind, setKind] = useState<TemplateKind>("kitchen");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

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

  async function onSave() {
    setSaving(true);
    try {
      await saveTemplates(draft);
      setSaved(cloneTemplates(draft));
      toast.success("Templates saved");
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSaving(false);
    }
  }

  const preview =
    kind === "kitchen"
      ? sampleKitchen(draft)
      : kind === "receipt"
        ? sampleReceipt(draft)
        : sampleReport(draft);

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
          <h2 className="text-lg font-bold text-gray-900">Ticket Templates</h2>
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
                {entry.label}
              </Button>
            ))}
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-gray-400">Loading templates.</p>
        ) : (
          <div className="grid md:grid-cols-2 gap-5">
            <div className="space-y-4">
              <div>
                <label className={LABEL_CLASS}>Header lines</label>
                <textarea
                  rows={2}
                  value={active.header}
                  onChange={(event) => patch({ header: event.target.value })}
                  className={`${FIELD_CLASS} resize-none`}
                  placeholder="Optional text above the ticket (e.g. branch name)"
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Footer lines</label>
                <textarea
                  rows={2}
                  value={active.footer}
                  onChange={(event) => patch({ footer: event.target.value })}
                  className={`${FIELD_CLASS} resize-none`}
                  placeholder="Optional text below the ticket"
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Fields to show</label>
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
                      {field.label}
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <Button
                  onClick={() => void onSave()}
                  disabled={!dirty || saving}
                  className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50 flex items-center gap-2"
                >
                  <Save className="w-4 h-4" />
                  {saving ? "Saving." : "Save Template"}
                </Button>
                <Button
                  variant="ghost"
                  onClick={resetKind}
                  className="h-auto px-3 py-2 rounded-lg text-gray-500 hover:bg-gray-100 flex items-center gap-2"
                >
                  <RotateCcw className="w-4 h-4" /> Reset to default
                </Button>
                {dirty ? (
                  <span className="text-xs font-medium text-amber-600">Unsaved changes</span>
                ) : null}
              </div>
            </div>

            <div>
              <label className={LABEL_CLASS}>Preview</label>
              <pre className="bg-gray-900 text-gray-100 rounded-xl p-4 text-[11px] leading-relaxed whitespace-pre-wrap font-mono max-h-[26rem] overflow-y-auto">
                {preview}
              </pre>
              <p className="text-xs text-gray-400 mt-2">
                Sample data. The header line prints double-size; "== x ==" adds a
                rule.
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
