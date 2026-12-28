/**
 * Location-timezone date helpers (POS spec §4: the paired location's timezone
 * governs report ranges, closeout businessDate, and trend buckets; displayed
 * clock times stay device-local). Falls back to device-local behavior when no
 * timezone is configured.
 */

const pad = (n: number) => String(n).padStart(2, "0");

function partsInZone(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function resolveZone(timeZone?: string | null): string | null {
  return timeZone && isValidTimeZone(timeZone) ? timeZone : null;
}

/** Offset (wall-clock-as-UTC minus true UTC) of `timeZone` at `instant`, ms. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const p = partsInZone(instant, timeZone);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** YYYY-MM-DD calendar key of `instant` in the zone (device-local if none). */
export function dateKeyInTimezone(instant: Date, timeZone?: string | null): string {
  const zone = resolveZone(timeZone);
  if (!zone) {
    return `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}`;
  }
  const p = partsInZone(instant, zone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Instant of local midnight for a YYYY-MM-DD key in the zone. */
export function zonedMidnightForKey(key: string, timeZone?: string | null): Date {
  const [year, month, day] = key.split("-").map(Number);
  const zone = resolveZone(timeZone);
  if (!zone) return new Date(year, month - 1, day);
  const guess = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return new Date(Date.UTC(year, month - 1, day) - zoneOffsetMs(guess, zone));
}

/** Start of the calendar day containing `instant`, in the zone. */
export function startOfDayInTimezone(instant: Date, timeZone?: string | null): Date {
  return zonedMidnightForKey(dateKeyInTimezone(instant, timeZone), timeZone);
}

/** Shift a YYYY-MM-DD key by whole days (UTC noon arithmetic, DST-safe). */
export function addDaysToDateKey(key: string, days: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * 86_400_000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}
