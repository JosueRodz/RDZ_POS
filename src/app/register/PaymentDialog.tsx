import { useEffect, useState } from "react";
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
}: PaymentDialogProps) {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const [paymentType, setPaymentType] = useState<PaymentType>("cash");
  const [tendered, setTendered] = useState("");

  useEffect(() => {
    if (open) {
      setPaymentType("cash");
      setTendered("");
    }
  }, [open]);

  const tenderedCents = parseCents(tendered);
  const changeCents =
    paymentType === "cash" && tenderedCents !== null
      ? tenderedCents - totalCents
      : null;
  const cashShort = paymentType === "cash" && changeCents !== null && changeCents < 0;
  const canConfirm = !busy && !(paymentType === "cash" && (tenderedCents === null || cashShort));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="text-xl">
            {t("register.payment")} — {formatMoney(totalCents, locale)}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-2">
            {TYPES.map(({ type, icon: Icon, labelKey }) => (
              <Button
                key={type}
                variant={paymentType === type ? "default" : "outline"}
                className={cn("h-20 flex-col gap-1")}
                disabled={busy}
                onClick={() => setPaymentType(type)}
              >
                <Icon className="h-6 w-6" />
                {t(labelKey)}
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
            variant="ghost"
            className="h-12"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            className="h-12 flex-1 text-base sm:max-w-[220px]"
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
