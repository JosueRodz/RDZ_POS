import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useI18n, type DictKey } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { REFUND_REASON_CODES, isRefundReasonCode, refundBreakdown, remainingRefundableCents } from "@/lib/refunds";
import { enqueueRefundSlip } from "@/lib/print/kitchen";
import { pos } from "@/lib/tauri";
import { assertLeaseActive } from "@/lib/pos/lease";
import { useSession } from "@/store/session";
import type { RefundReasonCode, ReversalRecord, SaleRecord } from "@/lib/types";

export const REFUND_REASON_LABELS: Record<RefundReasonCode, DictKey> = {
  wrong_order: "refunds.reasonWrongOrder",
  quality: "refunds.reasonQuality",
  duplicate_charge: "refunds.reasonDuplicate",
  complaint: "refunds.reasonComplaint",
  other: "refunds.reasonOther",
};

interface RefundDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reversals: ReversalRecord[];
  preselectedSaleId?: string | null;
  onIssued: (record: ReversalRecord, sale: SaleRecord) => void;
}

export function RefundDialog({ open, onOpenChange, reversals, preselectedSaleId, onIssued }: RefundDialogProps) {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const money = (cents: number) => formatMoney(cents, locale);

  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [staffNames, setStaffNames] = useState<Map<string, string>>(new Map());
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SaleRecord | null>(null);
  const [amountStr, setAmountStr] = useState("");
  const [reasonCode, setReasonCode] = useState<RefundReasonCode>("wrong_order");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<ReversalRecord | null>(null);

  useEffect(() => {
    if (!open) return;
    setIssued(null);
    setQuery("");
    setSelected(null);
    setReasonCode("wrong_order");
    setNote("");
    void (async () => {
      try {
        const [saleList, staff] = await Promise.all([
          pos.listSales(500).catch(() => [] as SaleRecord[]),
          pos.listStaff().catch(() => []),
        ]);
        setSales(saleList);
        setStaffNames(new Map(staff.map((m) => [m.id, m.name])));
        if (preselectedSaleId) {
          const found = saleList.find((s) => s.id === preselectedSaleId) ?? null;
          setSelected(found);
          if (found) setAmountStr((remainingRefundableCents(found, reversals) / 100).toFixed(2));
        }
      } catch {
        setSales([]);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preselectedSaleId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sales;
    return sales.filter((s) => {
      const cashier = (staffNames.get(s.staffId) ?? s.staffId).toLowerCase();
      return (
        s.id.toLowerCase().includes(q) ||
        cashier.includes(q) ||
        s.createdAt.toLowerCase().includes(q) ||
        (s.totalCents / 100).toFixed(2).includes(q)
      );
    });
  }, [sales, query, staffNames]);

  const remaining = selected ? remainingRefundableCents(selected, reversals) : 0;
  const amountCents = Math.round(Number(amountStr.replace(",", ".")) * 100);
  const breakdown = selected && amountCents > 0 ? refundBreakdown(selected, amountCents) : null;

  function selectSale(sale: SaleRecord) {
    setSelected(sale);
    setAmountStr((remainingRefundableCents(sale, reversals) / 100).toFixed(2));
  }

  async function submit() {
    if (!session?.staffId) {
      toast.error(t("refunds.selectSaleFirst"));
      return;
    }
    if (!selected) {
      toast.error(t("refunds.selectSaleFirst"));
      return;
    }
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      toast.error(t("refunds.invalidAmount"));
      return;
    }
    if (amountCents > remaining) {
      toast.error(t("refunds.exceedsRemaining"));
      return;
    }
    if (reasonCode === "other" && !note.trim()) {
      toast.error(t("refunds.noteRequired"));
      return;
    }
    const record: ReversalRecord = {
      id: crypto.randomUUID(),
      saleId: selected.id,
      type: "refund",
      reason: reasonCode,
      amountCents,
      companyId: session.companyId,
      userId: session.userId,
      staffId: session.staffId,
      terminalId: session.terminalId,
      locationId: session.locationId,
      createdAt: new Date().toISOString(),
      subtotalCents: breakdown?.subtotalCents ?? null,
      taxCents: breakdown?.taxCents ?? null,
      tipCents: breakdown?.tipCents ?? null,
      note: note.trim() ? note.trim() : null,
    };
    setBusy(true);
    try {
      await assertLeaseActive();
      await pos.createReversal(record);
      setIssued(record);
      onIssued(record, selected);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto p-4">
        <DialogHeader>
          <DialogTitle>{t("refunds.newRefund")}</DialogTitle>
        </DialogHeader>
        {issued ? (
          <div className="space-y-3">
            <p className="text-sm font-bold text-green-700">✓ {t("refunds.issued")} · −{money(issued.amountCents)}</p>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  const label = isRefundReasonCode(issued.reason) ? t(REFUND_REASON_LABELS[issued.reason]) : (issued.reason ?? "");
                  void enqueueRefundSlip(issued, session?.companyName ?? "", label)
                    .then(() => toast.success(t("settings.jobRequeued")))
                    .catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
                }}
              >
                {t("refunds.printSlip")}
              </Button>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                {t("common.close")}
              </Button>
              <Button
                className="bg-orange-500 hover:bg-orange-600 text-white font-bold"
                onClick={() => onOpenChange(false)}
              >
                {t("common.confirm")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("refunds.searchPlaceholder")}
              className="h-11"
              autoFocus
            />
            <div className="max-h-48 overflow-y-auto rounded-xl border border-gray-200 divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <p className="py-4 text-center text-xs text-gray-400">{t("refunds.noSales")}</p>
              ) : (
                filtered.slice(0, 50).map((sale) => {
                  const rem = remainingRefundableCents(sale, reversals);
                  const isSel = selected?.id === sale.id;
                  return (
                    <button
                      key={sale.id}
                      type="button"
                      onClick={() => selectSale(sale)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm ${isSel ? "bg-orange-50" : "hover:bg-gray-50"}`}
                    >
                      <span className="min-w-0 truncate">
                        <b>{sale.id.slice(0, 8)}</b> · {new Date(sale.createdAt).toLocaleDateString(locale === "es" ? "es-PR" : "en-US")}
                        {" · "}
                        {staffNames.get(sale.staffId) ?? sale.staffId.slice(0, 6)}
                      </span>
                      <span className="shrink-0 font-bold">{money(sale.totalCents)}</span>
                      {rem < sale.totalCents ? (
                        <span className="shrink-0 text-xs text-gray-400">−{money(sale.totalCents - rem)}</span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>

            {selected ? (
              <div className="space-y-2 text-sm">
                <div className="flex justify-between text-xs text-gray-500">
                  <span>{t("refunds.saleTotal")}: {money(selected.totalCents)}</span>
                  <span>{t("refunds.alreadyRefunded")}: {money(selected.totalCents - remaining)}</span>
                  <span className="font-bold text-gray-800">{t("refunds.remaining")}: {money(remaining)}</span>
                </div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-400">{t("refunds.amount")}</label>
                <Input
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  inputMode="decimal"
                  className="h-11"
                  placeholder="0.00"
                />
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-400">{t("refunds.reason")}</label>
                <select
                  value={reasonCode}
                  onChange={(e) => setReasonCode(e.target.value as RefundReasonCode)}
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm"
                >
                  {REFUND_REASON_CODES.map((code) => (
                    <option key={code} value={code}>
                      {t(REFUND_REASON_LABELS[code])}
                    </option>
                  ))}
                </select>
                <Input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t("refunds.noteLabel")}
                  className="h-10"
                  maxLength={140}
                />
                {breakdown && amountCents > 0 ? (
                  <p className="text-xs text-gray-500">
                    {money(breakdown.subtotalCents)} + {money(breakdown.taxCents)} {t("register.tax")} + {money(breakdown.tipCents)} {t("register.tip")}
                  </p>
                ) : null}
              </div>
            ) : null}

            <DialogFooter className="gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                className="bg-orange-500 hover:bg-orange-600 text-white font-bold disabled:opacity-50"
                disabled={busy || !selected}
                onClick={() => void submit()}
              >
                {busy ? t("settings.saving") : t("refunds.issue")}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
