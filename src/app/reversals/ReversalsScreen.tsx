import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/money";
import { pos } from "@/lib/tauri";
import { useI18n, type DictKey } from "@/lib/i18n";
import { useSettings } from "@/store/settings";
import type { ReversalRecord, ReversalType } from "@/lib/types";

type ReversalFilter = "all" | ReversalType;

const TYPE_CHIP: Record<ReversalType, string> = {
  void: "bg-red-50 border-red-200 text-red-700",
  refund: "bg-orange-50 border-orange-200 text-orange-700",
  payout: "bg-blue-50 border-blue-200 text-blue-700",
};

const TYPE_LABEL: Record<ReversalType, DictKey> = {
  void: "reversals.void",
  refund: "reversals.refund",
  payout: "reversals.payout",
};

const FILTERS: { id: ReversalFilter; label: DictKey }[] = [
  { id: "all", label: "reversals.all" },
  { id: "void", label: "reversals.voids" },
  { id: "refund", label: "reversals.refunds" },
  { id: "payout", label: "reversals.payouts" },
];

const SECTION_CARD = "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

export function ReversalsScreen() {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const settings = useSettings((s) => s.settings);
  const money = (cents: number) => formatMoney(cents, locale);
  const [records, setRecords] = useState<ReversalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ReversalFilter>("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRecords(await pos.listReversals(100));
    } catch {
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const result: Record<ReversalFilter, number> = {
      all: records.length,
      void: 0,
      refund: 0,
      payout: 0,
    };
    for (const record of records) result[record.type] += 1;
    return result;
  }, [records]);

  const visible = useMemo(
    () =>
      filter === "all" ? records : records.filter((r) => r.type === filter),
    [records, filter],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="h-20 bg-white border-b border-gray-200 px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <Undo2 className="w-6 h-6 text-orange-500" />
          <h1 className="text-xl font-bold text-gray-900">
            {t("nav.reversals")}
            <span className="ml-3 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
              {records.length}
            </span>
          </h1>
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
        <div className="max-w-3xl mx-auto space-y-4">
          <div className="flex gap-2 flex-wrap">
            {FILTERS.map(({ id, label }) => (
              <Button
                key={id}
                onClick={() => setFilter(id)}
                className={
                  filter === id
                    ? "h-auto px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                    : "h-auto px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                }
              >
                {t(label)} ({counts[id]})
              </Button>
            ))}
          </div>

          <div className={SECTION_CARD}>
            {visible.length === 0 ? (
              <p className="py-10 text-center text-sm text-gray-400">
                {loading ? t("reversals.loading") : t("reversals.empty")}
              </p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {visible.map((record) => (
                  <li
                    key={record.id}
                    className="py-3 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`inline-flex shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${TYPE_CHIP[record.type]}`}
                      >
                        {t(TYPE_LABEL[record.type])}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-gray-800 truncate">
                          {record.reason || (record.saleId ? t("reversals.saleReversal") : t("reversals.tabVoid"))}
                        </div>
                        <div className="text-xs text-gray-400 mt-0.5">
                          {formatDateTime(record.createdAt, settings.dateFormat, locale)}
                          {" · "}
                          {record.saleId
                            ? t("reversals.saleRef", { id: record.saleId.slice(0, 8) })
                            : t("reversals.noSaleTabVoid")}
                          {record.staffId ? ` · ${record.staffId.slice(0, 6)}` : ""}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 text-sm font-bold text-red-600">
                      -{money(record.amountCents)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-xs text-gray-400">
            {t("reversals.appendOnlyNote")}
          </p>
        </div>
      </div>
    </div>
  );
}
