import { useEffect, useMemo, useState } from "react";
import { Banknote, CreditCard, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import type { PaymentType } from "@/lib/types";
import { cn } from "@/lib/utils";

interface PaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  totalCents: number;
  busy: boolean;
  onConfirm: (paymentType: PaymentType) => Promise<void>;
  initialPaymentType?: PaymentType;
  enabledTypes?: PaymentType[];
}

function parseCents(input: string): number | null {
  const normalized = input.trim().replace(",", ".");
  if (!normalized) return null;
  const value = Number.parseFloat(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

const TYPES: { type: PaymentType; icon: typeof Banknote; labelKey: "register.cash" | "register.card" | "register.ath" }[] = [
  { type: "cash", icon: Banknote, labelKey: "register.cash" },
  { type: "card", icon: CreditCard, labelKey: "register.card" },
  { type: "ath_movil", icon: Smartphone, labelKey: "register.ath" },
];

export function PaymentDialog({
  open,
  onOpenChange,
  totalCents,
  busy,
  onConfirm,
  initialPaymentType,
  enabledTypes,
}: PaymentDialogProps) {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const options = useMemo(
    () =>
      enabledTypes
        ? TYPES.filter(({ type }) => enabledTypes.includes(type))
        : TYPES,
    [enabledTypes],
  );
  const defaultType =
    initialPaymentType && options.some((o) => o.type === initialPaymentType)
      ? initialPaymentType
      : options[0]?.type ?? "cash";
  const [paymentType, setPaymentType] = useState<PaymentType>(defaultType);
  const [tendered, setTendered] = useState("");

  useEffect(() => {
    if (open) {
      setPaymentType(defaultType);
      setTendered("");
    }
  }, [open, defaultType]);

  const tenderedCents = parseCents(tendered);
  const changeCents =
    paymentType === "cash" && tenderedCents !== null
      ? tenderedCents - totalCents
      : null;
  const cashShort = paymentType === "cash" && changeCents !== null && changeCents < 0;
  const canConfirm = !busy && !(paymentType === "cash" && (tenderedCents === null || cashShort));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-5 py-3 rounded-lg bg-white">
        <DialogHeader className="pb-2">
          <DialogTitle className="text-lg font-bold text-gray-800">
            {t("register.payment")} — {formatMoney(totalCents, locale)}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-2">
            {options.map(({ type, icon: Icon, labelKey }) => (
              <Button
                key={type}
                className={cn(
                  "flex min-h-0 items-center rounded-lg px-3 py-3 gap-2 border shadow-sm transition transition-colors",
                  paymentType === type
                    ? "bg-orange-50 border border-orange-200 text-orange-700"
                    : "bg-white border border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-700",
                )}
                disabled={busy}
                onClick={() => setPaymentType(type)}
              >
                <Icon className="h-5 w-5 text-current" />
                <span className="text-sm font-semibold">{t(labelKey)}</span>
              </Button>
            ))}
          </div>

          {paymentType !== "cash" && (
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              {t("register.recordOnly")}
            </p>
          )}

          {paymentType === "cash" && (
            <>
              <Separator />
              <label className="flex flex-col gap-1 text-sm font-medium">
                {t("register.tendered")}
                <Input
                  type="text"
                  inputMode="decimal"
                  value={tendered}
                  onChange={(e) => setTendered(e.target.value)}
                  placeholder={(totalCents / 100).toFixed(2)}
                  className="h-12 text-lg"
                  autoFocus
                />
              </label>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="h-10 flex-1"
                  onClick={() => setTendered((totalCents / 100).toFixed(2))}
                >
                  {formatMoney(totalCents, locale)}
                </Button>
                {[2000, 5000, 10000]
                  .filter((c) => c >= totalCents)
                  .slice(0, 3)
                  .map((c) => (
                    <Button
                      key={c}
                      variant="outline"
                      className="h-10 flex-1"
                      onClick={() => setTendered((c / 100).toFixed(2))}
                    >
                      {formatMoney(c, locale)}
                    </Button>
                  ))}
              </div>
              {changeCents !== null && (
                <div
                  className={cn(
                    "flex justify-between text-lg font-semibold",
                    cashShort && "text-destructive",
                  )}
                >
                  <span>{cashShort ? t("register.insufficientCash") : t("register.change")}</span>
                  <span>{formatMoney(Math.abs(changeCents), locale)}</span>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            className={cn(
              "py-4 rounded-xl bg-white border border-red-100 text-red-600 text-sm font-semibold whitespace-nowrap shadow-sm transition active:scale-95",
              busy && "opacity-50",
            )}
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            className={cn(
              "flex-1 py-4 rounded-xl bg-orange-500 text-white text-sm font-semibold hover:bg-orange-600 shadow-lg transition active:scale-95 whitespace-nowrap",
              !canConfirm && "opacity-60",
            )}
            disabled={!canConfirm}
            onClick={() => void onConfirm(paymentType)}
          >
            {busy ? t("common.loading") : `${t("register.confirmSale")} · ${formatMoney(totalCents, locale)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
