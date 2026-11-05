export const DATE_FORMATS = ["dd/mm/yyyy", "mm/dd/yyyy", "yyyy-mm-dd"] as const;

export type DateFormat = (typeof DATE_FORMATS)[number];

export const DEFAULT_DATE_FORMAT: DateFormat = "dd/mm/yyyy";

export function isDateFormat(value: unknown): value is DateFormat {
  return (
    typeof value === "string" &&
    (DATE_FORMATS as readonly string[]).includes(value)
  );
}

function toDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatDate(
  value: Date | string | number | null | undefined,
  format: DateFormat = DEFAULT_DATE_FORMAT,
): string {
  const date = toDate(value);
  if (!date) return "--";
  const day = pad(date.getDate());
  const month = pad(date.getMonth() + 1);
  const year = String(date.getFullYear());
  switch (format) {
    case "mm/dd/yyyy":
      return `${month}/${day}/${year}`;
    case "yyyy-mm-dd":
      return `${year}-${month}-${day}`;
    case "dd/mm/yyyy":
    default:
      return `${day}/${month}/${year}`;
  }
}

export function formatDateTime(
  value: Date | string | number | null | undefined,
  format: DateFormat = DEFAULT_DATE_FORMAT,
  locale: "en" | "es" = "en",
): string {
  const date = toDate(value);
  if (!date) return "--";
  const time = new Intl.DateTimeFormat(locale === "es" ? "es-PR" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
  return `${formatDate(date, format)} ${time}`;
}
