import { create } from "zustand";
import type { CartLine, CatalogItem, CartLineModifier, LineDiscount } from "@/lib/types";

interface CartState {
  lines: CartLine[];
  tipCents: number;
  addFromCatalog: (
    item: CatalogItem,
    modifiers?: CartLineModifier[],
    note?: string,
    quantity?: number,
    discount?: LineDiscount | null,
  ) => void;
  updateQuantity: (lineId: string, quantity: number) => void;
  removeLine: (lineId: string) => void;
  setLines: (lines: CartLine[]) => void;
  setNote: (lineId: string, note: string) => void;
  setTipCents: (tipCents: number) => void;
  clear: () => void;
}

function newLineId(): string {
  return crypto.randomUUID();
}

export const useCart = create<CartState>((set) => ({
  lines: [],
  tipCents: 0,
  addFromCatalog: (item, modifiers = [], note, quantity = 1, discount) =>
    set((state) => ({
      lines: [
        ...state.lines,
        {
          id: newLineId(),
          catalogItemId: item.id,
          name: item.name,
          unitPriceCents: item.priceCents,
          quantity,
          taxable: item.taxable,
          modifiers,
          note,
          fired: false,
          discount: discount ?? null,
        },
      ],
    })),
  updateQuantity: (lineId, quantity) =>
    set((state) => ({
      lines:
        quantity <= 0
          ? state.lines.filter((l) => l.id !== lineId)
          : state.lines.map((l) =>
              l.id === lineId ? { ...l, quantity } : l,
            ),
    })),
  removeLine: (lineId) =>
    set((state) => ({ lines: state.lines.filter((l) => l.id !== lineId) })),
  setLines: (lines) => set({ lines }),
  setNote: (lineId, note) =>
    set((state) => ({
      lines: state.lines.map((l) => (l.id === lineId ? { ...l, note } : l)),
    })),
  setTipCents: (tipCents) => set({ tipCents: Math.max(0, tipCents) }),
  clear: () => set({ lines: [], tipCents: 0 }),
}));
