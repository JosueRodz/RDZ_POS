import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Plus } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import type { CatalogItem, Locale } from "@/lib/types";

export function localizedItemName(item: CatalogItem, locale: Locale): string {
  return locale === "es" && item.nameEs ? item.nameEs : item.name;
}

interface CatalogGridProps {
  items: CatalogItem[];
  onSelect: (item: CatalogItem) => void;
}

export function CatalogGrid({ items, onSelect }: CatalogGridProps) {
  const locale = useI18n((s) => s.locale);

  return (
    <ScrollArea className="min-h-0 flex-1 w-full rounded-lg pb-1 pr-3">
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3">
        {items.map((item) => (
        <div
        key={item.id}
        onClick={() => onSelect(item)}
        className="flex-col flex min-w-0 shrink-1 relative bg-white border border-gray-100 rounded-2xl overflow-hidden shadow-sm transition transition-all hover:shadow-md p-4 gap-2"
      >
      <span className="block truncate font-bold text-gray-800">
      {localizedItemName(item, locale)}
      </span>
      <span className="block truncate text-xs leading-none text-gray-500 mt-2">
      {item.modifiers.length > 0 ? item.modifiers.map((modifier) => modifier.name).join(" · ") : "—"}
      </span>
      <div className="flex justify-between items-center pt-3 border-t border-gray-200">
      <span className="font-bold text-lg leading-none text-gray-800">
      {formatMoney(item.priceCents, locale)}
      </span>
      <Button className="inline-flex items-center gap-1 rounded-md bg-orange-500 px-3 py-1.5 text-sm font-bold text-white shadow-md active:scale-95 hover:bg-orange-600 transition">
      <Plus className="w-3.5 h-3.5" />
      Add
      </Button>
      </div>
      </div>
      ))}
      </div>
    </ScrollArea>
  );
}
