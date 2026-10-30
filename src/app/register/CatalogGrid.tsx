import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useI18n } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import type { CatalogItem, Locale } from "@/lib/types";
import { cn } from "@/lib/utils";

export function localizedItemName(item: CatalogItem, locale: Locale): string {
  return locale === "es" && item.nameEs ? item.nameEs : item.name;
}

interface CatalogGridProps {
  items: CatalogItem[];
  onSelect: (item: CatalogItem) => void;
}

export function CatalogGrid({ items, onSelect }: CatalogGridProps) {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const [category, setCategory] = useState<string>("all");

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.categoryId) set.add(item.categoryId);
    }
    return [...set].sort();
  }, [items]);

  const visible =
    category === "all" ? items : items.filter((i) => i.categoryId === category);

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Badge
          variant={category === "all" ? "default" : "outline"}
          className="h-9 cursor-pointer items-center px-3 text-sm"
          onClick={() => setCategory("all")}
        >
          {t("register.all")}
        </Badge>
        {categories.map((c) => (
          <Badge
            key={c}
            variant={category === c ? "default" : "outline"}
            className="h-9 cursor-pointer items-center px-3 text-sm capitalize"
            onClick={() => setCategory(c)}
          >
            {c}
          </Badge>
        ))}
      </div>
      <ScrollArea className="flex-1 pr-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {visible.map((item) => (
            <Button
              key={item.id}
              variant="outline"
              className={cn(
                "h-24 flex-col items-start gap-1 p-3 text-left",
                "hover:border-primary hover:bg-accent",
              )}
              onClick={() => onSelect(item)}
            >
              <span className="line-clamp-2 text-base font-semibold">
                {localizedItemName(item, locale)}
              </span>
              <span className="text-sm text-muted-foreground">
                {formatMoney(item.priceCents, locale)}
              </span>
              {item.modifiers.length > 0 && (
                <span className="text-xs text-muted-foreground">
                  +{t("register.modifiers").toLowerCase()}
                </span>
              )}
            </Button>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
