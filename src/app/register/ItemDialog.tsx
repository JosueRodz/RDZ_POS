import { useEffect, useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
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
import { formatMoney, sumCents } from "@/lib/money";
import type { CatalogItem, CatalogModifier } from "@/lib/types";
import { cn } from "@/lib/utils";
import { localizedItemName } from "./CatalogGrid";

export interface ItemDialogResult {
  quantity: number;
  modifiers: CatalogModifier[];
  note?: string;
}

interface ItemDialogProps {
  item: CatalogItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (result: ItemDialogResult) => void;
}

export function ItemDialog({ item, open, onOpenChange, onAdd }: ItemDialogProps) {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const [quantity, setQuantity] = useState(1);
  const [selectedModifiers, setSelectedModifiers] = useState<string[]>([]);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (open) {
      setQuantity(1);
      setSelectedModifiers([]);
      setNote("");
    }
  }, [open, item]);

  const lineCents = useMemo(() => {
    if (!item) return 0;
    const mods = item.modifiers.filter((m) => selectedModifiers.includes(m.id));
    return (item.priceCents + sumCents(mods.map((m) => m.priceCents))) * quantity;
  }, [item, selectedModifiers, quantity]);

  if (!item) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-5 py-3 rounded-lg bg-white">
        <DialogHeader className="pb-2">
          <DialogTitle className="text-lg font-bold text-gray-800">
            {localizedItemName(item, locale)}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">
              {t("register.quantity")}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                className="h-11 w-11 rounded-md bg-white border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-700"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              >
                <Minus className="h-4 w-4" />
              </Button>
              <span className="w-8 text-center text-lg font-semibold text-gray-800">
                {quantity}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="h-11 w-11 rounded-md bg-white border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-700"
                onClick={() => setQuantity((q) => Math.min(99, q + 1))}
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {item.modifiers.length > 0 && (
            <>
              <Separator />
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">
                  {t("register.modifiers")}
                </span>
                {item.modifiers.map((m) => {
                  const checked = selectedModifiers.includes(m.id);
                  const label = locale === "es" && m.nameEs ? m.nameEs : m.name;
                  return (
                    <Button
                      key={m.id}
                      type="button"
                      className={cn(
                        "h-11 justify-between px-3 rounded-lg border transition-colors",
                        checked
                          ? "bg-orange-50 border border-orange-200 text-orange-700"
                          : "bg-white border border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-700",
                      )}
                      onClick={() =>
                        setSelectedModifiers((prev) =>
                          checked
                            ? prev.filter((id) => id !== m.id)
                            : [...prev, m.id],
                        )
                      }
                    >
                      <span>{label}</span>
                      <span className="text-sm opacity-80">
                        {m.priceCents > 0
                          ? `+${formatMoney(m.priceCents, locale)}`
                          : "—"}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </>
          )}

          <Separator />
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("register.addNote")}
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("register.notePlaceholder")}
              className="h-11"
              maxLength={140}
            />
          </label>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button className="py-4 rounded-xl bg-white border border-red-100 text-red-600 text-sm font-semibold whitespace-nowrap hover:bg-red-50 shadow-sm transition active:scale-95" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            className="flex-1 py-4 rounded-xl bg-orange-500 text-white text-sm font-semibold hover:bg-orange-600 shadow-lg transition active:scale-95"
            onClick={() =>
              onAdd({
                quantity,
                modifiers: item.modifiers.filter((m) =>
                  selectedModifiers.includes(m.id),
                ),
                note: note.trim() ? note.trim() : undefined,
              })
            }
          >
            {t("register.addToOrder")} · {formatMoney(lineCents, locale)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
