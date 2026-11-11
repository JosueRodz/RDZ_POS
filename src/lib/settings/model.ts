import { DEFAULT_IVU_RATES, type TaxRate } from "@/lib/money";
import type { PaymentType } from "@/lib/types";
import {
  DEFAULT_TABLE_COUNT,
  MAX_TABLE_COUNT,
  MIN_TABLE_COUNT,
} from "@/store/session";
import { DEFAULT_DATE_FORMAT, isDateFormat, type DateFormat } from "@/lib/format/date";

export const SETTINGS_KEY = "settings:v1";
export const COMPANY_PROFILE_KEY = "companyProfile:v1";
export const SETTINGS_DOC_ID = "settings";

export type Currency = "USD";
export const LOCKED_CURRENCY: Currency = "USD";

export interface InvoiceClient {
  clientId: string;
  clientName: string;
}

export interface OperationalSettings {
  tableCount: number;
  currency: Currency;
  dateFormat: DateFormat;
  receiptFooter: string;
  paymentMethods: Record<PaymentType, boolean>;
  taxes: TaxRate[];
  invoiceClient: InvoiceClient;
}

/** Read-only mirror of Easy2Bill's companies/{companyId} business identity. */
export interface CompanyProfileCache {
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  zipcode: string;
  website: string;
  updatedAt: number;
}

export const DEFAULT_PAYMENT_METHODS: Record<PaymentType, boolean> = {
  cash: true,
  card: true,
  ath_movil: true,
};

export const DEFAULT_INVOICE_CLIENT: InvoiceClient = { clientId: "", clientName: "" };

export const DEFAULT_OPERATIONAL_SETTINGS: OperationalSettings = {
  tableCount: DEFAULT_TABLE_COUNT,
  currency: LOCKED_CURRENCY,
  dateFormat: DEFAULT_DATE_FORMAT,
  receiptFooter: "",
  paymentMethods: { ...DEFAULT_PAYMENT_METHODS },
  taxes: DEFAULT_IVU_RATES.map((t) => ({ ...t })),
  invoiceClient: { ...DEFAULT_INVOICE_CLIENT },
};

export const DEFAULT_COMPANY_PROFILE: CompanyProfileCache = {
  name: "",
  email: "",
  phone: "",
  address: "",
  city: "",
  state: "",
  zipcode: "",
  website: "",
  updatedAt: 0,
};

export function clampTableCount(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isFinite(parsed)) return DEFAULT_TABLE_COUNT;
  const integer = Math.trunc(parsed);
  if (integer < MIN_TABLE_COUNT) return MIN_TABLE_COUNT;
  if (integer > MAX_TABLE_COUNT) return MAX_TABLE_COUNT;
  return integer;
}

function enabledPaymentMethods(value: unknown): Record<PaymentType, boolean> {
  const source =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};
  const methods: Record<PaymentType, boolean> = {
    cash: source.cash !== false,
    card: source.card !== false,
    ath_movil: source.ath_movil !== false,
  };
  if (!methods.cash && !methods.card && !methods.ath_movil) {
    return { ...DEFAULT_PAYMENT_METHODS };
  }
  return methods;
}

function parseTaxes(value: unknown): TaxRate[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (tax): tax is TaxRate =>
        typeof tax === "object" &&
        tax !== null &&
        typeof (tax as TaxRate).name === "string" &&
        typeof (tax as TaxRate).percentage === "number" &&
        Number.isFinite((tax as TaxRate).percentage),
    )
    .map((tax) => ({
      name: tax.name,
      percentage: Math.max(0, tax.percentage),
    }));
}

export function parseOperationalSettings(
  raw: string | null,
): OperationalSettings {
  if (!raw) return { ...DEFAULT_OPERATIONAL_SETTINGS };
  try {
    const data = JSON.parse(raw) as Partial<OperationalSettings>;
    const client =
      typeof data.invoiceClient === "object" && data.invoiceClient !== null
        ? (data.invoiceClient as Partial<InvoiceClient>)
        : {};
    return {
      tableCount: clampTableCount(data.tableCount),
      currency: LOCKED_CURRENCY,
      dateFormat: isDateFormat(data.dateFormat)
        ? data.dateFormat
        : DEFAULT_DATE_FORMAT,
      receiptFooter:
        typeof data.receiptFooter === "string" ? data.receiptFooter : "",
      paymentMethods: enabledPaymentMethods(data.paymentMethods),
      taxes: Array.isArray(data.taxes) ? parseTaxes(data.taxes) : DEFAULT_IVU_RATES.map((t) => ({ ...t })),
      invoiceClient: {
        clientId: typeof client.clientId === "string" ? client.clientId : "",
        clientName: typeof client.clientName === "string" ? client.clientName : "",
      },
    };
  } catch {
    return { ...DEFAULT_OPERATIONAL_SETTINGS };
  }
}

export function parseCompanyProfile(raw: string | null): CompanyProfileCache {
  if (!raw) return { ...DEFAULT_COMPANY_PROFILE };
  try {
    const data = JSON.parse(raw) as Partial<CompanyProfileCache>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    return {
      name: str(data.name),
      email: str(data.email),
      phone: str(data.phone),
      address: str(data.address),
      city: str(data.city),
      state: str(data.state),
      zipcode: str(data.zipcode),
      website: str(data.website),
      updatedAt:
        typeof data.updatedAt === "number" && Number.isFinite(data.updatedAt)
          ? data.updatedAt
          : 0,
    };
  } catch {
    return { ...DEFAULT_COMPANY_PROFILE };
  }
}

export function enabledPaymentMethodList(
  settings: OperationalSettings,
): PaymentType[] {
  return (Object.keys(settings.paymentMethods) as PaymentType[]).filter(
    (method) => settings.paymentMethods[method],
  );
}
