import { MAX_DISCOUNT_PERCENT } from "@/lib/money";
import { pos } from "@/lib/tauri";
import type { DiscountKind } from "@/lib/types";

export const PROMOS_KEY = "promos:v1";

export interface Promo {
  id: string;
  /** Code word typed at the register (case-insensitive). */
  code: string;
  kind: DiscountKind;
  /** Percentage points when kind is "percent" (1..50). */
  percent?: number | null;
  /** Cents when kind is "fixed" (>0; 50% cap enforced at apply time). */
  fixedCents?: number | null;
  active: boolean;
}

export function normalizePromoCode(input: string): string {
  return input.trim().toUpperCase();
}

export function parsePromos(raw: string | null): Promo[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as unknown;
    if (!Array.isArray(data)) return [];
    return data.filter(
      (p): p is Promo =>
        typeof p === "object" && p !== null &&
        typeof (p as Promo).id === "string" &&
        typeof (p as Promo).code === "string" &&
        ((p as Promo).kind === "percent" || (p as Promo).kind === "fixed"),
    );
  } catch {
    return [];
  }
}

export async function loadPromos(): Promise<Promo[]> {
  return parsePromos(await pos.kvGet(PROMOS_KEY).catch(() => null));
}

export async function savePromos(promos: Promo[]): Promise<void> {
  await pos.kvSet(PROMOS_KEY, JSON.stringify(promos));
}

export function findActivePromo(promos: Promo[], typedCode: string): Promo | null {
  const code = normalizePromoCode(typedCode);
  if (!code) return null;
  return promos.find((p) => p.active && normalizePromoCode(p.code) === code) ?? null;
}

export function validatePromoInput(code: string, kind: DiscountKind, percent: number, fixedCents: number): string | null {
  if (!code.trim()) return "code-required";
  if (kind === "percent") {
    if (!Number.isFinite(percent) || percent <= 0 || percent > MAX_DISCOUNT_PERCENT) return "percent-range";
  } else {
    if (!Number.isFinite(fixedCents) || fixedCents <= 0) return "amount-positive";
  }
  return null;
}
