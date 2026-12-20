import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ManagerPinPrompt } from "@/components/ManagerPinPrompt";
import { useI18n } from "@/lib/i18n";
import { discountAmountCents, formatMoney } from "@/lib/money";
import { findActivePromo, loadPromos, type Promo } from "@/lib/promotions";
import type { DiscountKind, LineDiscount, ManualOrderCode, OrderDiscount } from "@/lib/types";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";

function parsePercent(v: string): number {
  return Number(v.replace(",", "."));
}
function parseDollarsToCents(v: string): number {
  const n = Number(v.replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function KindValueFields({
  kind,
  setKind,
  value,
  setValue,
}: {
  kind: DiscountKind;
  setKind: (k: DiscountKind) => void;
  value: string;
  setValue: (v: string) => void;
}) {
  const t = useI18n((s) => s.t);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex shrink-0 gap-1">
        <Button
          type="button"
          size="sm"
          variant={kind === "percent" ? "default" : "outline"}
          onClick={() => setKind("percent")}
          className={kind === "percent" ? "bg-orange-500 hover:bg-orange-600 text-white" : ""}
        >
          {t("discount.percent")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={kind === "fixed" ? "default" : "outline"}
          onClick={() => setKind("fixed")}
          className={kind === "fixed" ? "bg-orange-500 hover:bg-orange-600 text-white" : ""}
        >
          {t("discount.fixed")}
        </Button>
      </div>
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        inputMode="decimal"
        placeholder={kind === "percent" ? "10" : "5.00"}
        className="h-10 min-w-0 flex-1 sm:flex-none sm:w-28"
        aria-label={t("discount.value")}
      />
    </div>
  );
}

export function buildDiscountParts(kind: DiscountKind, value: string) {
  return kind === "percent"
    ? { percent: parsePercent(value), fixedCents: null }
    : { percent: null, fixedCents: parseDollarsToCents(value) };
}

export function validateDiscountValue(kind: DiscountKind, value: string, baseCents: number, t: (k: never) => string): string | null {
  const parts = buildDiscountParts(kind, value);
  const amount = discountAmountCents(baseCents, { kind, percent: parts.percent, fixedCents: parts.fixedCents });
  const raw = kind === "percent" ? (parts.percent ?? 0) : (parts.fixedCents ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) return t("discount.invalidValue" as never);
  if (kind === "percent" && (parts.percent ?? 0) > 50) return t("discount.capExceeded" as never);
  if (kind === "fixed" && (parts.fixedCents ?? 0) > Math.floor(baseCents / 2)) return t("discount.capExceeded" as never);
  if (amount <= 0) return t("discount.invalidValue" as never);
  return null;
}

interface OrderDiscountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subtotalGrossCents: number;
  hasLineDiscounts: boolean;
  current: OrderDiscount | null;
  cashierStaffId: string;
  onApply: (d: OrderDiscount) => void;
  onRemove: () => void;
}

export function OrderDiscountDialog({
  open,
  onOpenChange,
  subtotalGrossCents,
  hasLineDiscounts,
  current,
  cashierStaffId,
  onApply,
  onRemove,
}: OrderDiscountDialogProps) {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const [mode, setMode] = useState<"promo" | "staff" | "manual">("promo");
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<DiscountKind>("percent");
  const [value, setValue] = useState("");
  const [manualCode, setManualCode] = useState<ManualOrderCode>("comp");
  const [note, setNote] = useState("");
  const [pinOpen, setPinOpen] = useState(false);
  const [pendingManual, setPendingManual] = useState<{ percent: number | null; fixedCents: number | null } | null>(null);
  const [pendingRemove, setPendingRemove] = useState(false);

  useEffect(() => {
    if (open) {
      setCode("");
      setValue("");
      setNote("");
      setManualCode("comp");
      setKind("percent");
      setMode("promo");
      setPendingManual(null);
      setPendingRemove(false);
    }
  }, [open]);

  function finish(d: OrderDiscount) {
    onApply(d);
    onOpenChange(false);
  }

  async function applyPromo() {
    if (hasLineDiscounts) {
      toast.error(t("discount.mutuallyExclusive"));
      return;
    }
    const promos = await loadPromos().catch(() => [] as Promo[]);
    const promo = findActivePromo(promos, code);
    if (!promo) {
      toast.error(t("discount.promoNotFound"));
      return;
    }
    const amount = discountAmountCents(subtotalGrossCents, {
      kind: promo.kind,
      percent: promo.percent ?? null,
      fixedCents: promo.fixedCents ?? null,
    });
    if (amount <= 0) {
      toast.error(t("discount.capExceeded"));
      return;
    }
    finish({
      kind: promo.kind,
      percent: promo.percent ?? null,
      fixedCents: promo.fixedCents ?? null,
      amountCents: amount,
      source: "promo",
      code: promo.code,
      promoId: promo.id,
      appliedBy: cashierStaffId,
      note: null,
    });
  }

  function applyStaffMeal() {
    if (hasLineDiscounts) {
      toast.error(t("discount.mutuallyExclusive"));
      return;
    }
    const err = validateDiscountValue(kind, value, subtotalGrossCents, t as never);
    if (err) {
      toast.error(err);
      return;
    }
    const parts = buildDiscountParts(kind, value);
    finish({
      kind,
      percent: parts.percent,
      fixedCents: parts.fixedCents,
      amountCents: discountAmountCents(subtotalGrossCents, { kind, percent: parts.percent, fixedCents: parts.fixedCents }),
      source: "staff_meal",
      code: "staff_meal",
      promoId: null,
      appliedBy: cashierStaffId,
      note: null,
    });
  }

  function requestManual() {
    if (hasLineDiscounts) {
      toast.error(t("discount.mutuallyExclusive"));
      return;
    }
    const err = validateDiscountValue(kind, value, subtotalGrossCents, t as never);
    if (err) {
      toast.error(err);
      return;
    }
    setPendingManual(buildDiscountParts(kind, value));
    setPinOpen(true);
  }

  function onManualVerified(_pin: string, managerId: string) {
    setPinOpen(false);
    if (!pendingManual) return;
    finish({
      kind,
      percent: pendingManual.percent,
      fixedCents: pendingManual.fixedCents,
      amountCents: discountAmountCents(subtotalGrossCents, { kind, percent: pendingManual.percent, fixedCents: pendingManual.fixedCents }),
      source: "manual",
      code: manualCode,
      promoId: null,
      appliedBy: managerId,
      note: note.trim() ? note.trim() : null,
    });
    setPendingManual(null);
  }

  function requestRemove() {
    if (current?.source === "manual") {
      setPendingRemove(true);
      setPinOpen(true);
    } else {
      onRemove();
      onOpenChange(false);
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto p-4">
          <DialogHeader>
            <DialogTitle>{t("discount.title")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            {current ? (
              <div className="flex items-center justify-between gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm">
                <span className="min-w-0 truncate">
                  {t("discount.current")}: <b>{current.code}</b> −{formatMoney(current.amountCents, locale)}
                </span>
                <Button size="sm" variant="ghost" className="text-red-600 h-7" onClick={requestRemove}>
                  {t("discount.remove")}
                </Button>
              </div>
            ) : null}
            {hasLineDiscounts ? (
              <p className="text-xs font-medium text-amber-600">{t("discount.mutuallyExclusive")}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["promo", "discount.promoTab"],
                  ["staff", "discount.staffTab"],
                  ["manual", "discount.manualTab"],
                ] as const
              ).map(([m, key]) => (
                <Button
                  key={m}
                  size="sm"
                  variant={mode === m ? "default" : "outline"}
                  onClick={() => setMode(m)}
                  className={mode === m ? "bg-orange-500 hover:bg-orange-600 text-white" : ""}
                >
                  {t(key)}
                </Button>
              ))}
            </div>

            {mode === "promo" ? (
              <div className="space-y-2">
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder={t("discount.codePlaceholder")}
                  className="h-11 uppercase"
                  autoFocus
                />
                <Button
                  className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold"
                  disabled={!code.trim() || hasLineDiscounts}
                  onClick={() => void applyPromo()}
                >
                  {t("discount.apply")}
                </Button>
              </div>
            ) : null}

            {mode === "staff" ? (
              <div className="space-y-2">
                <KindValueFields kind={kind} setKind={setKind} value={value} setValue={setValue} />
                <Button className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold" disabled={hasLineDiscounts} onClick={applyStaffMeal}>
                  {t("discount.apply")}
                </Button>
              </div>
            ) : null}

            {mode === "manual" ? (
              <div className="space-y-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-400">{t("discount.manualCode")}</label>
                <select
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value as ManualOrderCode)}
                  className={FIELD_CLASS}
                >
                  <option value="comp">{t("discount.codeComp")}</option>
                  <option value="loyalty">{t("discount.codeLoyalty")}</option>
                  <option value="error">{t("discount.codeError")}</option>
                  <option value="other">{t("discount.codeOther")}</option>
                </select>
                <KindValueFields kind={kind} setKind={setKind} value={value} setValue={setValue} />
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("discount.noteOptional")} className="h-10" />
                <Button className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold" disabled={hasLineDiscounts} onClick={requestManual}>
                  {t("discount.apply")}
                </Button>
              </div>
            ) : null}
            <div className="flex justify-end pt-1">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                {t("common.close")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <ManagerPinPrompt
        open={pinOpen}
        onOpenChange={(o) => {
          setPinOpen(o);
          if (!o) {
            setPendingManual(null);
            setPendingRemove(false);
          }
        }}
        onVerified={(pin, managerId) => {
          if (pendingRemove) {
            setPendingRemove(false);
            setPinOpen(false);
            onRemove();
            onOpenChange(false);
            return;
          }
          onManualVerified(pin, managerId);
        }}
      />
    </>
  );
}

interface LineDiscountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  grossCents: number;
  existing: LineDiscount | null;
  blockedByOrder: boolean;
  onApply: (d: LineDiscount | null) => void;
}

export function LineDiscountDialog({ open, onOpenChange, grossCents, existing, blockedByOrder, onApply }: LineDiscountDialogProps) {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const [kind, setKind] = useState<DiscountKind>("percent");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [pinOpen, setPinOpen] = useState(false);
  const [pendingRemove, setPendingRemove] = useState(false);

  useEffect(() => {
    if (open) {
      if (existing) {
        setKind(existing.kind);
        setValue(existing.kind === "percent" ? String(existing.percent ?? "") : ((existing.fixedCents ?? 0) / 100).toFixed(2));
        setReason(existing.reasonText ?? "");
      } else {
        setKind("percent");
        setValue("");
        setReason("");
      }
      setPendingRemove(false);
    }
  }, [open, existing]);

  const parts = buildDiscountParts(kind, value);
  const previewAmt = discountAmountCents(grossCents, { kind, percent: parts.percent, fixedCents: parts.fixedCents });

  function requestApply() {
    if (blockedByOrder) {
      toast.error(t("discount.mutuallyExclusive"));
      return;
    }
    if (!reason.trim()) {
      toast.error(t("discount.reasonRequired"));
      return;
    }
    const err = validateDiscountValue(kind, value, grossCents, t as never);
    if (err) {
      toast.error(err);
      return;
    }
    setPendingRemove(false);
    setPinOpen(true);
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto p-4">
          <DialogHeader>
            <DialogTitle>{t("discount.lineTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            {blockedByOrder ? <p className="text-xs font-medium text-amber-600">{t("discount.mutuallyExclusive")}</p> : null}
            <div className="flex items-center gap-2">
              <KindValueFields kind={kind} setKind={setKind} value={value} setValue={setValue} />
              {previewAmt > 0 ? (
                <span className="shrink-0 text-sm font-semibold text-green-700">
                  −{formatMoney(previewAmt, locale)}
                </span>
              ) : null}
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1">{t("discount.reason")}</label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("discount.reasonPlaceholder")} className="h-10" maxLength={140} />
            </div>
            <div className="flex gap-2 pt-1">
              <Button className="flex-1 bg-orange-500 hover:bg-orange-600 text-white font-bold" disabled={blockedByOrder} onClick={requestApply}>
                {t("discount.apply")}
              </Button>
              {existing ? (
                <Button variant="outline" className="text-red-600 border-red-200" disabled={blockedByOrder} onClick={() => { setPendingRemove(true); setPinOpen(true); }}>
                  {t("discount.remove")}
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                {t("common.close")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <ManagerPinPrompt
        open={pinOpen}
        onOpenChange={(o) => {
          setPinOpen(o);
          if (!o) setPendingRemove(false);
        }}
        onVerified={(_pin, managerId) => {
          setPinOpen(false);
          if (pendingRemove) {
            onApply(null);
          } else {
            onApply({
              kind,
              percent: parts.percent,
              fixedCents: parts.fixedCents,
              amountCents: previewAmt,
              reasonText: reason.trim(),
              appliedBy: managerId,
            });
          }
          setPendingRemove(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}
