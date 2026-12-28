import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CalendarClock, Printer, RefreshCw, Table as TableIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  getFloatCents,
  getVarianceThresholdCents,
  setFloatCents,
  setVarianceThresholdCents,
} from "@/lib/closeout/terminal";
import {
  buildDailyInvoiceDraft,
  computePreview,
  dayBounds,
  isWithinDay,
  todayBusinessDate,
} from "@/lib/closeout/preview";
import { formatMoney } from "@/lib/money";
import { enqueueZReport } from "@/lib/print/kitchen";
import { sameTabScope } from "@/lib/register/tabs";
import { pos } from "@/lib/tauri";
import { assertLeaseActive } from "@/lib/pos/lease";
import { useI18n } from "@/lib/i18n";
import { useSession } from "@/store/session";
import type { CloseoutRecord, ReversalRecord, SaleRecord } from "@/lib/types";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD = "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

function parseCounted(input: string): number | null {
  const normalized = input.trim().replace(",", ".");
  if (!normalized) return null;
  const value = Number.parseFloat(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

export function CloseoutScreen() {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const navigate = useNavigate();
  const money = (cents: number) => formatMoney(cents, locale);

  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [reversals, setReversals] = useState<ReversalRecord[]>([]);
  const [openTabs, setOpenTabs] = useState(0);
  const [closeouts, setCloseouts] = useState<CloseoutRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [businessDate, setBusinessDate] = useState(() =>
    todayBusinessDate(new Date(), session?.locationTimezone),
  );
  const [floatCents, setFloatState] = useState(0);
  const [thresholdCents, setThresholdState] = useState(100);
  const [floatInput, setFloatInput] = useState("0");
  const [thresholdInput, setThresholdInput] = useState("1");
  const [countedInput, setCountedInput] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [printingZ, setPrintingZ] = useState<string | null>(null);

  async function onPrintZ(record: CloseoutRecord) {
    setPrintingZ(record.id);
    try {
      const daySaleIds = sales
        .filter((sale) => sale.createdAt.slice(0, 10) === record.businessDate)
        .map((sale) => sale.id);
      let invoiceId: string | null = null;
      for (const saleId of daySaleIds.slice(0, 10)) {
        const link = await pos.getInvoiceLink(saleId).catch(() => null);
        if (link) {
          invoiceId = link.invoiceId;
          break;
        }
      }
      await enqueueZReport({
        record,
        sales,
        reversals,
        floatCents,
        storeName: session?.companyName ?? "",
        invoiceId,
      });
      toast.success(`Z-report ${record.businessDate} queued`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPrintingZ(null);
    }
  }

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    try {
      const [salesList, reversalList, tabs, records, float, threshold] =
        await Promise.all([
          pos.listSales(10000),
          pos.listReversals(10000),
          pos.listTabs("open"),
          pos.listCloseouts(60),
          getFloatCents(),
          getVarianceThresholdCents(),
        ]);
      setSales(salesList);
      setReversals(reversalList);
      setOpenTabs(
        tabs.filter((tab) => sameTabScope(tab, session)).length,
      );
      setCloseouts(records);
      setFloatState(float);
      setThresholdState(threshold);
      setFloatInput((float / 100).toFixed(2));
      setThresholdInput((threshold / 100).toFixed(2));
    } catch {
      setSales([]);
      setReversals([]);
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  const countedCents = parseCounted(countedInput);

  const preview = useMemo(
    () =>
      computePreview({
        businessDate,
        sales,
        reversals,
        floatCents,
        countedCents,
        thresholdCents,
      }),
    [businessDate, sales, reversals, floatCents, countedCents, thresholdCents],
  );

  const daySales = useMemo(() => {
    const bounds = dayBounds(businessDate, session?.locationTimezone);
    return sales.filter((sale) => isWithinDay(sale.createdAt, bounds));
  }, [sales, businessDate]);

  const priorClose = useMemo(
    () =>
      closeouts.some(
        (record) =>
          record.businessDate === businessDate &&
          record.terminalId === session?.terminalId,
      ),
    [closeouts, businessDate, session],
  );

  const variance = preview.varianceCents;
  const varianceClass =
    variance === null || variance === 0
      ? "text-gray-800"
      : Math.abs(variance) <= thresholdCents
        ? "text-amber-600"
        : "text-red-600";

  async function persistFloat() {
    const cents = parseCounted(floatInput);
    if (cents === null) {
      setFloatInput((floatCents / 100).toFixed(2));
      return;
    }
    const saved = await setFloatCents(cents);
    setFloatState(saved);
    setFloatInput((saved / 100).toFixed(2));
  }

  async function persistThreshold() {
    const cents = parseCounted(thresholdInput);
    if (cents === null) {
      setThresholdInput((thresholdCents / 100).toFixed(2));
      return;
    }
    const saved = await setVarianceThresholdCents(cents);
    setThresholdState(saved);
    setThresholdInput((saved / 100).toFixed(2));
  }

  const canClose =
    session !== null &&
    session.staffId !== null &&
    !loading &&
    openTabs === 0 &&
    countedCents !== null &&
    (!preview.needsReason || reason.trim().length > 0) &&
    !submitting;

  async function onConfirm() {
    if (!session?.staffId || countedCents === null) return;
    setSubmitting(true);
    try {
      await assertLeaseActive();
      const createdAt = new Date().toISOString();
      const closeout: CloseoutRecord = {
        id: `clo-${crypto.randomUUID()}`,
        businessDate,
        cashCountCents: countedCents,
        totalsByPayment: preview.totalsByPayment,
        salesCount: preview.salesCount,
        reversalsCount: preview.reversalCount,
        companyId: session.companyId,
        userId: session.userId,
        staffId: session.staffId,
        terminalId: session.terminalId,
        locationId: session.locationId,
        createdAt,
      };
      // Supplemental model: invoice only the day's sales not yet linked. First
      // close = whole day; a later close after new sales = the new delta.
      const invoiced = new Set(await pos.listInvoicedSaleIds());
      const unlinkedDaySales = daySales.filter((sale) => !invoiced.has(sale.id));
      const invoice = unlinkedDaySales.length
        ? (buildDailyInvoiceDraft(unlinkedDaySales, {
            invoiceId: "",
            invoiceNumber: "",
            closeoutId: closeout.id,
            businessDate,
            companyId: session.companyId,
            userId: session.userId,
            terminalId: session.terminalId,
            locationId: session.locationId,
            locationName: session.locationName ?? session.companyName ?? session.locationId,
            staffId: session.staffId,
            createdAt,
            paidAt: createdAt,
          }) as unknown as Record<string, unknown>)
        : null;
      const result = await pos.closeDay({
        closeout,
        invoice,
        saleIds: unlinkedDaySales.map((sale) => sale.id),
      });
      toast.success(
        result.invoiceId
          ? priorClose
            ? `Re-closed · supplemental invoice ${result.invoiceId}`
            : `Day closed · invoice ${result.invoiceId}`
          : "Day closed (no new sales to invoice)",
      );
      setCountedInput("");
      setReason("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  const authoritativeKeys = useMemo(() => {
    const seen = new Set<string>();
    const keys = new Set<string>();
    for (const record of closeouts) {
      const key = `${record.terminalId}|${record.businessDate}`;
      if (!seen.has(key)) {
        seen.add(key);
        keys.add(record.id);
      }
    }
    return keys;
  }, [closeouts]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="h-20 bg-white border-b border-gray-200 px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <TableIcon className="w-6 h-6 text-orange-500" />
          <h1 className="text-xl font-bold text-gray-900">{t("closeout.closeRegister")}</h1>
        </div>
        <Button
          variant="ghost"
          title={t("common.refresh")}
          onClick={() => void load()}
          className="p-2 hover:bg-gray-100 rounded-full"
        >
          <RefreshCw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </header>

      <div className="flex-1 overflow-y-auto p-6 bg-gray-50">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* Prechecks */}
          {openTabs > 0 ? (
            <div className="flex items-center justify-between gap-3 bg-red-50 border border-red-200 rounded-2xl p-4">
              <div className="flex items-center gap-3">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
                <p className="text-sm font-medium text-red-700">
                  {openTabs} open tab(s) must be paid, voided, or discarded
                  before the day can close.
                </p>
              </div>
              <Button
                onClick={() => navigate("/tabs")}
                className="h-auto px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 shrink-0"
              >
                {t("closeout.goToTables")}
              </Button>
            </div>
          ) : null}

          {/* Close card */}
          <div className={SECTION_CARD}>
            <h2 className="text-lg font-bold text-gray-900 mb-4">
              {t("closeout.dailyReconciliation")}
            </h2>

            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className={LABEL_CLASS}>{t("closeout.businessDate")}</label>
                <input
                  type="date"
                  value={businessDate}
                  onChange={(event) => setBusinessDate(event.target.value)}
                  className={FIELD_CLASS}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>{t("closeout.float")}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={floatInput}
                    onChange={(event) => setFloatInput(event.target.value)}
                    onBlur={() => void persistFloat()}
                    className={FIELD_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("closeout.varianceTol")}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={thresholdInput}
                    onChange={(event) => setThresholdInput(event.target.value)}
                    onBlur={() => void persistThreshold()}
                    className={FIELD_CLASS}
                  />
                </div>
              </div>
            </div>

            <div className="bg-gray-50 border border-gray-100 rounded-xl p-4 mb-4 text-sm space-y-2">
              <div className="flex justify-between">
                <span className="text-gray-500">
                  Sales · {preview.salesCount} · Reversals ·{" "}
                  {preview.reversalCount}
                </span>
                <span className="font-bold text-gray-800">
                  {money(preview.grossTotalCents)}
                </span>
              </div>
              <div className="flex justify-between text-xs text-gray-500">
                <span>Cash {money(preview.totalsByPayment.cash)}</span>
                <span>Card {money(preview.totalsByPayment.card)}</span>
                <span>ATH {money(preview.totalsByPayment.ath_movil)}</span>
              </div>
              {preview.discountCents > 0 ? (
                <div className="flex justify-between text-xs text-green-700">
                  <span>{t("discount.orderDiscount")}s</span>
                  <span>−{money(preview.discountCents)}</span>
                </div>
              ) : null}
              {(preview.deductionsByPayment.cash > 0 ||
                preview.deductionsByPayment.card > 0 ||
                preview.deductionsByPayment.ath_movil > 0) ? (
                <div className="flex justify-between text-xs text-red-600">
                  <span>{t("closeout.refundsPayouts")}</span>
                  <span>
                    cash -{money(preview.deductionsByPayment.cash)} · card -
                    {money(preview.deductionsByPayment.card)}
                  </span>
                </div>
              ) : null}
              <div className="flex justify-between border-t border-gray-200 pt-2">
                <span className="font-medium text-gray-600">
                  {t("closeout.expectedCash", { float: money(floatCents) })}
                </span>
                <span className="font-bold text-gray-900">
                  {money(preview.expectedCashCents)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className={LABEL_CLASS}>{t("closeout.countedCash")}</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={countedInput}
                  onChange={(event) => setCountedInput(event.target.value)}
                  className={FIELD_CLASS}
                  placeholder="0.00"
                />
              </div>
              <div className="flex flex-col justify-end pb-1">
                <span className={LABEL_CLASS}>{t("closeout.variance")}</span>
                <span className={`text-xl font-bold leading-none ${varianceClass}`}>
                  {variance === null
                    ? "--"
                    : variance === 0
                      ? "Balanced"
                      : `${variance > 0 ? t("closeout.over") : t("closeout.short")}${money(Math.abs(variance))}`}
                </span>
              </div>
            </div>

            {preview.needsReason ? (
              <div className="mb-4">
                <label className={LABEL_CLASS}>{t("closeout.varianceReason")}</label>
                <textarea
                  rows={2}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  className={`${FIELD_CLASS} resize-none`}
                  placeholder={t("closeout.reasonPlaceholder")}
                />
              </div>
            ) : null}

            {priorClose ? (
              <p className="text-xs text-amber-600 mb-3">
                This date was already closed from this terminal. Closing again
                appends a new audit record and will not post another invoice.
              </p>
            ) : null}

            <Button
              onClick={() => void onConfirm()}
              disabled={!canClose}
              className="h-auto w-full bg-orange-500 text-white px-4 py-3 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <CalendarClock className="w-4 h-4" />
              {submitting ? "Closing." : `Close ${businessDate}`}
            </Button>
          </div>

          {/* History */}
          <div className={SECTION_CARD}>
            <h2 className="text-lg font-bold text-gray-900 mb-4">
              {t("nav.closeout")} {t("closeout.history")}
            </h2>
            {closeouts.length === 0 ? (
              <p className="text-sm text-gray-400 py-4 text-center">
                {t("closeout.empty")}
              </p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {closeouts.map((record) => {
                  const totalCents = Object.values(record.totalsByPayment).reduce(
                    (sum, cents) => sum + cents,
                    0,
                  );
                  const authoritative = authoritativeKeys.has(record.id);
                  return (
                    <li
                      key={record.id}
                      className="py-3 flex items-center justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-gray-800">
                            {record.businessDate}
                          </span>
                          {authoritative ? (
                            <span className="bg-green-50 border border-green-200 text-green-700 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase">
                              {t("closeout.latest")}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-xs text-gray-400 mt-0.5">
                          {record.salesCount} sales · {record.reversalsCount}{" "}
                          reversals · {record.staffId}
                        </div>
                      </div>
                      <div className="text-right shrink-0 flex flex-col items-end gap-1.5">
                        <div>
                          <div className="font-bold text-gray-800">
                            {money(record.cashCountCents)}
                          </div>
                          <div className="text-xs text-gray-400">
                            counted of {money(totalCents)} total
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          disabled={printingZ === record.id}
                          onClick={() => void onPrintZ(record)}
                          className="h-auto px-2.5 py-1 rounded-lg text-xs font-bold text-gray-600 border-gray-200 hover:bg-gray-50 flex items-center gap-1.5"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          {printingZ === record.id ? t("closeout.queuing") : t("closeout.printZ")}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
