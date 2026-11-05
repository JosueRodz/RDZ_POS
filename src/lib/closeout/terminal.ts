import { pos } from "@/lib/tauri";

export const FLOAT_KEY = "floatCents";
export const VARIANCE_THRESHOLD_KEY = "varianceThresholdCents";

export const DEFAULT_FLOAT_CENTS = 0;
export const DEFAULT_VARIANCE_THRESHOLD_CENTS = 100;
const MAX_CENTS = 100_000_000;

function parseCents(value: string | null, fallback: number): number {
  if (value === null) return fallback;
  const parsed = Number(value.trim());
  if (!Number.isFinite(parsed)) return fallback;
  const integer = Math.round(parsed);
  if (integer < 0) return 0;
  if (integer > MAX_CENTS) return fallback;
  return integer;
}

async function getCents(key: string, fallback: number): Promise<number> {
  try {
    return parseCents(await pos.kvGet(key), fallback);
  } catch {
    return fallback;
  }
}

async function setCents(key: string, value: number, fallback: number): Promise<number> {
  const safe = parseCents(String(Math.round(value)), fallback);
  await pos.kvSet(key, String(safe));
  return safe;
}

export function getFloatCents(): Promise<number> {
  return getCents(FLOAT_KEY, DEFAULT_FLOAT_CENTS);
}

export function setFloatCents(value: number): Promise<number> {
  return setCents(FLOAT_KEY, value, DEFAULT_FLOAT_CENTS);
}

export function getVarianceThresholdCents(): Promise<number> {
  return getCents(VARIANCE_THRESHOLD_KEY, DEFAULT_VARIANCE_THRESHOLD_CENTS);
}

export function setVarianceThresholdCents(value: number): Promise<number> {
  return setCents(VARIANCE_THRESHOLD_KEY, value, DEFAULT_VARIANCE_THRESHOLD_CENTS);
}
