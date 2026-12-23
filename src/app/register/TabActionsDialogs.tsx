import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { CartLine, TabRecord } from "@/lib/types";

/** A destination-tab row prepared by the parent (labels/totals precomputed). */
export interface SiblingTabRow {
  tab: TabRecord;
  label: string;
  guestLabel: string;
  totalCents: number;
  hasOrderDiscount: boolean;
  /** Merge preview (only filled for merge dialogs). */
  previewTotalCents?: number;
  droppedCents?: number;
}

interface MoveLineDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  line: CartLine | null;
  siblings: SiblingTabRow[];
  money: (cents: number) => string;
  busy: boolean;
  onConfirm: (destinationTabId: string, quantity: number) => void;
}

/** Pick a sibling tab + quantity to move (part of) one line into. */
export function MoveLineDialog({
  open,
  onOpenChange,
  line,
  siblings,
  money,
  busy,
  onConfirm,
}: MoveLineDialogProps) {
  const t = useI18n((s) => s.t);
  const [destinationTabId, setDestinationTabId] = useState<string>("");
  const [quantity, setQuantity] = useState(1);

  useEffect(() => {
    if (open) {
      setDestinationTabId(siblings[0]?.tab.id ?? "");
      setQuantity(line?.quantity ?? 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, line?.id]);

  const selected = siblings.find((s) => s.tab.id === destinationTabId);
  const stripWarning = Boolean(line?.discount && selected?.hasOrderDiscount);
  const maxQty = line?.quantity ?? 1;
  const clampedQty = Math.min(Math.max(quantity, 1), maxQty);

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("tabs.moveItem")}</DialogTitle>
          <DialogDescription>
            {line ? `${line.quantity}× ${line.name}` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 max-h-72 overflow-y-auto">
          {siblings.map((row) => (
            <button
              key={row.tab.id}
              type="button"
              disabled={busy}
              onClick={() => setDestinationTabId(row.tab.id)}
              className={cn(
                "flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition",
                row.tab.id === destinationTabId
                  ? "border-orange-400 bg-orange-50"
                  : "border-gray-200 bg-white hover:border-orange-200",
              )}
            >
              <span className="min-w-0">
                <span className="block truncate font-bold text-gray-800">{row.label}</span>
                <span className="block truncate text-xs text-gray-500">
                  {row.guestLabel} · {row.tab.lines.length} item{row.tab.lines.length === 1 ? "" : "s"}
                </span>
              </span>
              <span className="shrink-0 font-bold text-gray-900">{money(row.totalCents)}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium text-gray-700">{t("tabs.moveQuantity")}</span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy || clampedQty <= 1}
              onClick={() => setQuantity(clampedQty - 1)}
            >
              −
            </Button>
            <span className="w-10 text-center font-bold">{clampedQty}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || clampedQty >= maxQty}
              onClick={() => setQuantity(clampedQty + 1)}
            >
              +
            </Button>
          </div>
        </div>
        {stripWarning ? (
          <p className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
            {t("tabs.moveStripWarning")}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={busy || !destinationTabId}
            className="bg-orange-500 hover:bg-orange-600 text-white font-bold disabled:opacity-50"
            onClick={() => onConfirm(destinationTabId, clampedQty)}
          >
            {t("tabs.moveItem")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface MergeTabsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceLabel: string;
  siblings: SiblingTabRow[];
  money: (cents: number) => string;
  busy: boolean;
  onConfirm: (destinationTabId: string) => void;
}

/** Pick the destination tab for a pairwise merge, with per-destination preview. */
export function MergeTabsDialog({
  open,
  onOpenChange,
  sourceLabel,
  siblings,
  money,
  busy,
  onConfirm,
}: MergeTabsDialogProps) {
  const t = useI18n((s) => s.t);
  const [destinationTabId, setDestinationTabId] = useState<string>("");

  useEffect(() => {
    if (open) setDestinationTabId(siblings[0]?.tab.id ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const selected = siblings.find((s) => s.tab.id === destinationTabId);

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("tabs.mergeTabs")}</DialogTitle>
          <DialogDescription>{sourceLabel}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 max-h-72 overflow-y-auto">
          {siblings.map((row) => (
            <button
              key={row.tab.id}
              type="button"
              disabled={busy}
              onClick={() => setDestinationTabId(row.tab.id)}
              className={cn(
                "flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition",
                row.tab.id === destinationTabId
                  ? "border-orange-400 bg-orange-50"
                  : "border-gray-200 bg-white hover:border-orange-200",
              )}
            >
              <span className="min-w-0">
                <span className="block truncate font-bold text-gray-800">
                  {t("tabs.mergeInto")}: {row.label}
                </span>
                <span className="block truncate text-xs text-gray-500">{row.guestLabel}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-bold text-gray-900">
                  {money(row.previewTotalCents ?? row.totalCents)}
                </span>
                <span className="block text-[10px] text-gray-400">
                  {t("tabs.mergePreviewTotal")}
                </span>
              </span>
            </button>
          ))}
        </div>
        {selected && (selected.droppedCents ?? 0) > 0 ? (
          <p className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
            {t("tabs.mergeDiscountsDropped")}: −{money(selected.droppedCents ?? 0)}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={busy || !destinationTabId}
            className="bg-orange-500 hover:bg-orange-600 text-white font-bold disabled:opacity-50"
            onClick={() => onConfirm(destinationTabId)}
          >
            {t("tabs.mergeTabs")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
