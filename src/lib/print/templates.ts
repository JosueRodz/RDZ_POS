export type TemplateKind = "kitchen" | "receipt" | "report";

export interface TicketTemplate {
  header: string;
  footer: string;
  fields: Record<string, boolean>;
}

export interface Templates {
  kitchen: TicketTemplate;
  receipt: TicketTemplate;
  report: TicketTemplate;
}

export interface FieldMeta {
  key: string;
  label: string;
}

export const TEMPLATES_KEY = "templates:v1";

export const KITCHEN_FIELDS: FieldMeta[] = [
  { key: "guest", label: "Guest name" },
  { key: "time", label: "Opened time" },
  { key: "tabId", label: "Tab reference" },
  { key: "modifiers", label: "Modifiers" },
  { key: "notes", label: "Item notes" },
  { key: "courseMarker", label: "Added-items marker" },
  { key: "prices", label: "Prices (usually off for kitchen)" },
  { key: "cashier", label: "Cashier name" },
];

export const RECEIPT_FIELDS: FieldMeta[] = [
  { key: "storeName", label: "Store name" },
  { key: "date", label: "Date" },
  { key: "time", label: "Time" },
  { key: "cashier", label: "Cashier name" },
  { key: "payment", label: "Payment method" },
  { key: "unitPrices", label: "Line unit prices" },
  { key: "subtotal", label: "Subtotal" },
  { key: "taxes", label: "Tax breakdown" },
  { key: "tip", label: "Tip" },
  { key: "total", label: "Total" },
  { key: "modifiers", label: "Modifiers" },
  { key: "notes", label: "Item notes" },
];

export const REPORT_FIELDS: FieldMeta[] = [
  { key: "storeName", label: "Store name" },
  { key: "terminal", label: "Terminal id" },
  { key: "counts", label: "Sale / reversal counts" },
  { key: "perPayment", label: "Gross per payment method" },
  { key: "taxes", label: "Tax breakdown" },
  { key: "tips", label: "Tips" },
  { key: "refunds", label: "Refunds / payouts" },
  { key: "variance", label: "Expected vs counted cash" },
  { key: "cashier", label: "Closing cashier name" },
  { key: "invoiceId", label: "Daily invoice id" },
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

export const DEFAULT_TEMPLATES: Templates = {
  kitchen: {
    header: "",
    footer: "",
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
    ]),
  },
  report: {
    header: "",
    footer: "",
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
    ]),
  },
};

function isStringRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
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
