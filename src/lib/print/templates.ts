import type { DictKey } from "@/lib/i18n";

export type TemplateKind = "kitchen" | "receipt" | "report";

export interface TicketTemplate {
  header: string;
  footer: string;
  fields: Record<string, boolean>;
  /** Receipt logo bitmap. */
  logo: boolean;
  /** Header banner alignment (editable in Settings → Templates). */
  headerAlign: Align;
  /** Totals emphasis (receipt TOTAL, Z gross/variance). Editable. */
  totalsSize: Size;
  totalsBold: boolean;
  /** Kitchen item emphasis + notes style. Editable on the kitchen tab. */
  kitchenItemSize: Size;
  kitchenNotesInverse: boolean;
}

export type Align = "left" | "center" | "right";

/** Printed size. `wide` (double-width) is structural (kitchen banner);
 * the totals/item knobs expose `normal`/`double` and `normal`/`tall`. */
export type Size = "normal" | "wide" | "tall" | "double";

export interface Templates {
  kitchen: TicketTemplate;
  receipt: TicketTemplate;
  report: TicketTemplate;
}

export interface FieldMeta {
  key: string;
  label: DictKey;
}

export const TEMPLATES_KEY = "templates:v1";
export const TEMPLATES_KEY_V2 = "templates:v2";

interface KindStyle {
  headerAlign: Align;
  totalsSize: Size;
  totalsBold: boolean;
  kitchenItemSize: Size;
  kitchenNotesInverse: boolean;
  logo: boolean;
}

/** Per-kind style defaults (§6.4, with the kitchen banner kept centered as
 * shipped — §5.3 wants it large, and centered scans fastest on the rail). */
const KIND_STYLE: Record<TemplateKind, KindStyle> = {
  kitchen: {
    headerAlign: "center",
    totalsSize: "normal",
    totalsBold: true,
    kitchenItemSize: "tall",
    kitchenNotesInverse: true,
    logo: false,
  },
  receipt: {
    headerAlign: "center",
    totalsSize: "double",
    totalsBold: true,
    kitchenItemSize: "normal",
    kitchenNotesInverse: true,
    logo: true,
  },
  report: {
    headerAlign: "center",
    totalsSize: "double",
    totalsBold: true,
    kitchenItemSize: "normal",
    kitchenNotesInverse: true,
    logo: false,
  },
};

export const KITCHEN_FIELDS: FieldMeta[] = [
  { key: "guest", label: "templates.field.guest" },
  { key: "time", label: "templates.field.time" },
  { key: "tabId", label: "templates.field.tabId" },
  { key: "modifiers", label: "templates.field.modifiers" },
  { key: "notes", label: "templates.field.notes" },
  { key: "courseMarker", label: "templates.field.courseMarker" },
  { key: "prices", label: "templates.field.prices" },
  { key: "cashier", label: "templates.field.cashier" },
];

export const RECEIPT_FIELDS: FieldMeta[] = [
  { key: "storeName", label: "templates.field.storeName" },
  { key: "date", label: "templates.field.date" },
  { key: "time", label: "templates.field.time" },
  { key: "cashier", label: "templates.field.cashier" },
  { key: "payment", label: "templates.field.payment" },
  { key: "unitPrices", label: "templates.field.unitPrices" },
  { key: "subtotal", label: "templates.field.subtotal" },
  { key: "taxes", label: "templates.field.taxes" },
  { key: "tip", label: "templates.field.tip" },
  { key: "total", label: "templates.field.total" },
  { key: "modifiers", label: "templates.field.modifiers" },
  { key: "notes", label: "templates.field.notes" },
  { key: "discounts", label: "templates.field.discounts" },
];

export const REPORT_FIELDS: FieldMeta[] = [
  { key: "storeName", label: "templates.field.storeName" },
  { key: "terminal", label: "templates.field.terminal" },
  { key: "counts", label: "templates.field.counts" },
  { key: "perPayment", label: "templates.field.perPayment" },
  { key: "taxes", label: "templates.field.taxes" },
  { key: "tips", label: "templates.field.tips" },
  { key: "refunds", label: "templates.field.refunds" },
  { key: "variance", label: "templates.field.variance" },
  { key: "cashier", label: "templates.field.cashier" },
  { key: "invoiceId", label: "templates.field.invoiceId" },
  { key: "discounts", label: "templates.field.discounts" },
];

export const FIELD_KEYS: Record<TemplateKind, FieldMeta[]> = {
  kitchen: KITCHEN_FIELDS,
  receipt: RECEIPT_FIELDS,
  report: REPORT_FIELDS,
};

function fieldsFrom(list: FieldMeta[], on: string[]): Record<string, boolean> {
  const set = new Set(on);
  const out: Record<string, boolean> = {};
  for (const field of list) out[field.key] = set.has(field.key);
  return out;
}

function styledDefaults(kind: TemplateKind): Omit<TicketTemplate, "header" | "footer" | "fields"> {
  const s = KIND_STYLE[kind];
  return {
    logo: s.logo,
    headerAlign: s.headerAlign,
    totalsSize: s.totalsSize,
    totalsBold: s.totalsBold,
    kitchenItemSize: s.kitchenItemSize,
    kitchenNotesInverse: s.kitchenNotesInverse,
  };
}

export const DEFAULT_TEMPLATES: Templates = {
  kitchen: {
    header: "",
    footer: "",
    ...styledDefaults("kitchen"),
    fields: fieldsFrom(KITCHEN_FIELDS, [
      "guest",
      "time",
      "tabId",
      "modifiers",
      "notes",
      "courseMarker",
    ]),
  },
  receipt: {
    header: "",
    footer: "Thank you for your visit!",
    ...styledDefaults("receipt"),
    fields: fieldsFrom(RECEIPT_FIELDS, [
      "storeName",
      "date",
      "time",
      "cashier",
      "payment",
      "unitPrices",
      "subtotal",
      "taxes",
      "tip",
      "total",
      "modifiers",
      "notes",
      "discounts",
    ]),
  },
  report: {
    header: "",
    footer: "",
    ...styledDefaults("report"),
    fields: fieldsFrom(REPORT_FIELDS, [
      "storeName",
      "terminal",
      "counts",
      "perPayment",
      "taxes",
      "tips",
      "refunds",
      "variance",
      "cashier",
      "invoiceId",
      "discounts",
    ]),
  },
};

function isStringRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asAlign(value: unknown, fallback: Align): Align {
  return value === "left" || value === "center" || value === "right" ? value : fallback;
}

function asSize(value: unknown, allowed: Size[], fallback: Size): Size {
  return typeof value === "string" && (allowed as string[]).includes(value)
    ? (value as Size)
    : fallback;
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function coerceTemplate(
  raw: unknown,
  fallback: TicketTemplate,
  meta: FieldMeta[],
): TicketTemplate {
  if (!isStringRecord(raw)) return { ...fallback, fields: { ...fallback.fields } };
  const fields = { ...fallback.fields };
  if (isStringRecord(raw.fields)) {
    for (const field of meta) {
      if (typeof raw.fields[field.key] === "boolean") {
        fields[field.key] = raw.fields[field.key] as boolean;
      }
    }
  }
  return {
    header: typeof raw.header === "string" ? raw.header : fallback.header,
    footer: typeof raw.footer === "string" ? raw.footer : fallback.footer,
    logo: asBool(raw.logo, fallback.logo),
    headerAlign: asAlign(raw.headerAlign, fallback.headerAlign),
    totalsSize: asSize(raw.totalsSize, ["normal", "double"], fallback.totalsSize),
    totalsBold: asBool(raw.totalsBold, fallback.totalsBold),
    kitchenItemSize: asSize(raw.kitchenItemSize, ["normal", "tall"], fallback.kitchenItemSize),
    kitchenNotesInverse: asBool(raw.kitchenNotesInverse, fallback.kitchenNotesInverse),
    fields,
  };
}

/** Parse persisted templates, merging each kind with defaults so missing or
 * newly-added fields fall back cleanly. Returns defaults for absent input. */
export function parseTemplates(raw: string | null): Templates {
  if (!raw) {
    return {
      kitchen: { ...DEFAULT_TEMPLATES.kitchen, fields: { ...DEFAULT_TEMPLATES.kitchen.fields } },
      receipt: { ...DEFAULT_TEMPLATES.receipt, fields: { ...DEFAULT_TEMPLATES.receipt.fields } },
      report: { ...DEFAULT_TEMPLATES.report, fields: { ...DEFAULT_TEMPLATES.report.fields } },
    };
  }
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    return {
      kitchen: coerceTemplate(data.kitchen, DEFAULT_TEMPLATES.kitchen, KITCHEN_FIELDS),
      receipt: coerceTemplate(data.receipt, DEFAULT_TEMPLATES.receipt, RECEIPT_FIELDS),
      report: coerceTemplate(data.report, DEFAULT_TEMPLATES.report, REPORT_FIELDS),
    };
  } catch {
    return parseTemplates(null);
  }
}

export function serializeTemplates(templates: Templates): string {
  return JSON.stringify(templates);
}

export function cloneTemplates(templates: Templates): Templates {
  return {
    kitchen: { ...templates.kitchen, fields: { ...templates.kitchen.fields } },
    receipt: { ...templates.receipt, fields: { ...templates.receipt.fields } },
    report: { ...templates.report, fields: { ...templates.report.fields } },
  };
}

export function defaultTemplate(kind: TemplateKind): TicketTemplate {
  const source = DEFAULT_TEMPLATES[kind];
  return { ...source, fields: { ...source.fields } };
}
