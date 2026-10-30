import { useCallback, useEffect, useState } from "react";
import { Minus, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/lib/i18n";
import { DEFAULT_IVU_RATES, formatMoney, saleTotals } from "@/lib/money";
import { commitSale, refreshSyncStatus } from "@/lib/register/commitSale";
import { seedDemoCatalogIfEmpty } from "@/lib/register/demoCatalog";
import { pos } from "@/lib/tauri";
import type { CatalogItem, PaymentType } from "@/lib/types";
import { useCart } from "@/store/cart";
import { useSession } from "@/store/session";
import { CatalogGrid, localizedItemName } from "./CatalogGrid";
import { ItemDialog, type ItemDialogResult } from "./ItemDialog";
import { PaymentDialog } from "./PaymentDialog";

const TIP_PERCENTS = [0, 10, 15, 20];

export function RegisterScreen() {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const rates = session?.taxes?.length ? session.taxes : DEFAULT_IVU_RATES;
  const { lines, tipCents, addFromCatalog, updateQuantity, setNote, setTipCents, clear } =
    useCart();
  const totals = saleTotals(lines, rates, tipCents);
  const money = (cents: number) => formatMoney(cents, locale);

  const [items, setItems] = useState<CatalogItem[]>([]);
  const [selectedItem, setSelectedItem] = useState<CatalogItem | null>(null);
  const [itemDialogOpen, setItemDialogOpen] = useState(false);
  const [noteLineId, setNoteLineId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [committing, setCommitting] = useState(false);

  const devMode = session?.devMode ?? false;
  const loadCatalog = useCallback(async () => {
    if (devMode) await seedDemoCatalogIfEmpty();
    setItems(await pos.listCatalog(true));
  }, [devMode]);

  useEffect(() => {
    loadCatalog().catch(() => setItems([]));
    refreshSyncStatus().catch(() => {});
  }, [loadCatalog]);

  function onSelectItem(item: CatalogItem) {
    setSelectedItem(item);
    setItemDialogOpen(true);
  }

  function onAddItem(result: ItemDialogResult) {
    if (!selectedItem) return;
    addFromCatalog(
      { ...selectedItem, name: localizedItemName(selectedItem, locale) },
      result.modifiers,
      result.note,
      result.quantity,
    );
    setItemDialogOpen(false);
  }

  async function onConfirmPayment(paymentType: PaymentType) {
    if (!session) return;
    setCommitting(true);
    try {
      const sale = await commitSale({
        lines,
        tipCents,
        paymentType,
        session,
        rates,
      });
      clear();
      setPaymentOpen(false);
      toast.success(t("register.saleRecorded", { id: sale.id.slice(0, 8) }));
    } catch (err) {
      toast.error(
        t("register.saleFailed", {
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setCommitting(false);
    }
  }

  const noteLine = lines.find((l) => l.id === noteLineId) ?? null;

  return (
    <div className="grid h-full grid-cols-[1fr_400px] gap-4 p-4">
      <Card className="flex min-h-0 flex-col">
        <CardHeader className="pb-2">
          <CardTitle>{t("nav.catalog")}</CardTitle>
        </CardHeader>
        <CardContent className="min-h-0 flex-1">
          {items.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-muted-foreground">
              {t("register.catalogEmpty")}
            </div>
          ) : (
            <CatalogGrid items={items} onSelect={onSelectItem} />
          )}
        </CardContent>
      </Card>

      <Card className="flex min-h-0 flex-col">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-3">
            {t("register.order")}
            <Badge variant="secondary">{lines.length}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col gap-3">
          <ScrollArea className="min-h-0 flex-1 pr-3">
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
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{line.name}</div>
                      <div className="truncate text-sm text-muted-foreground">
                        {money(line.unitPriceCents)}
                        {line.modifiers.map((m) => ` + ${m.name}`).join("")}
                        {line.note ? ` · ${line.note}` : ""}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 text-muted-foreground"
                        onClick={() => {
                          setNoteLineId(line.id);
                          setNoteDraft(line.note ?? "");
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-9 w-9"
                        onClick={() => updateQuantity(line.id, line.quantity - 1)}
                      >
                        <Minus className="h-4 w-4" />
                      </Button>
                      <span className="w-7 text-center text-lg font-semibold">
                        {line.quantity}
                      </span>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-9 w-9"
                        onClick={() => updateQuantity(line.id, line.quantity + 1)}
                      >
                        <Plus className="h-4 w-4" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </ScrollArea>

          <Separator />

          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">
              {t("register.tip")}
            </span>
            <div className="flex gap-1">
              {TIP_PERCENTS.map((p) => (
                <Button
                  key={p}
                  variant="outline"
                  size="sm"
                  className="h-9 min-w-12"
                  onClick={() =>
                    setTipCents(Math.round((totals.subtotalCents * p) / 100))
                  }
                >
                  {p === 0 ? t("register.tipNone") : `${p}%`}
                </Button>
              ))}
            </div>
          </div>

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
            {tipCents > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  {t("register.tip")}
                </span>
                <span>{money(tipCents)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1 text-xl font-bold">
              <span>{t("register.total")}</span>
              <span>{money(totals.totalCents)}</span>
            </div>
          </div>

          <Button
            size="lg"
            className="h-16 text-xl"
            disabled={lines.length === 0 || committing}
            onClick={() => setPaymentOpen(true)}
          >
            {t("register.payment")} — {money(totals.totalCents)}
          </Button>
        </CardContent>
      </Card>

      <ItemDialog
        item={selectedItem}
        open={itemDialogOpen}
        onOpenChange={setItemDialogOpen}
        onAdd={onAddItem}
      />

      <PaymentDialog
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        totalCents={totals.totalCents}
        busy={committing}
        onConfirm={onConfirmPayment}
      />

      <Dialog
        open={noteLine !== null}
        onOpenChange={(open) => !open && setNoteLineId(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("register.addNote")}</DialogTitle>
          </DialogHeader>
          <Input
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder={t("register.notePlaceholder")}
            className="h-11"
            maxLength={140}
            autoFocus
          />
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" onClick={() => setNoteLineId(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => {
                if (noteLine) setNote(noteLine.id, noteDraft.trim());
                setNoteLineId(null);
              }}
            >
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
