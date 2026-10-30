import { Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/lib/i18n";
import { DEFAULT_IVU_RATES, formatMoney, saleTotals } from "@/lib/money";
import { useCart } from "@/store/cart";
import { useSession } from "@/store/session";

export function RegisterScreen() {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const rates = session?.taxes?.length ? session.taxes : DEFAULT_IVU_RATES;
  const { lines, tipCents, updateQuantity, removeLine } = useCart();
  const totals = saleTotals(lines, rates, tipCents);
  const money = (cents: number) => formatMoney(cents, locale);

  return (
    <div className="grid h-full grid-cols-[1fr_400px] gap-4 p-4">
      <Card className="flex flex-col">
        <CardHeader>
          <CardTitle className="flex items-center gap-3">
            {t("nav.catalog")}
            <Badge variant="secondary">M4</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-1 items-center justify-center text-muted-foreground">
          {t("register.catalogPending")}
        </CardContent>
      </Card>

      <Card className="flex flex-col">
        <CardHeader>
          <CardTitle>{t("register.order")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-4 overflow-hidden">
          <ScrollArea className="flex-1 pr-3">
            {lines.length === 0 ? (
              <p className="py-8 text-center text-muted-foreground">
                {t("register.empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {lines.map((line) => (
                  <li
                    key={line.id}
                    className="flex items-center gap-2 rounded-md border p-2"
                  >
                    <div className="flex-1">
                      <div className="font-medium">{line.name}</div>
                      <div className="text-sm text-muted-foreground">
                        {money(line.unitPriceCents)}
                        {line.note ? ` · ${line.note}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-10 w-10"
                        onClick={() =>
                          updateQuantity(line.id, line.quantity - 1)
                        }
                      >
                        <Minus className="h-4 w-4" />
                      </Button>
                      <span className="w-8 text-center text-lg font-semibold">
                        {line.quantity}
                      </span>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-10 w-10"
                        onClick={() =>
                          updateQuantity(line.id, line.quantity + 1)
                        }
                      >
                        <Plus className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-10 px-2 text-muted-foreground"
                        onClick={() => removeLine(line.id)}
                      >
                        ✕
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </ScrollArea>

          <Separator />

          <div className="flex flex-col gap-1 text-base">
            <div className="flex justify-between">
              <span className="text-muted-foreground">
                {t("register.subtotal")}
              </span>
              <span>{money(totals.subtotalCents)}</span>
            </div>
            {totals.taxes.map((tax) => (
              <div key={tax.name} className="flex justify-between">
                <span className="text-muted-foreground">
                  {tax.name} ({tax.percentage}%)
                </span>
                <span>{money(tax.amountCents)}</span>
              </div>
            ))}
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t("register.tip")}</span>
              <span>{money(tipCents)}</span>
            </div>
            <div className="flex justify-between pt-1 text-xl font-bold">
              <span>{t("register.total")}</span>
              <span>{money(totals.totalCents)}</span>
            </div>
          </div>

          <Button
            size="lg"
            className="h-16 text-xl"
            disabled={lines.length === 0}
            onClick={() => toast.info("Sale commit + outbox arrive in M4")}
          >
            {t("register.charge")} — {money(totals.totalCents)}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
