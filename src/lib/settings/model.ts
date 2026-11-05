import type { TaxRate } from "@/lib/money";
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

export interface OperationalSettings {
  tableCount: number;
  currency: Currency;
  dateFormat: DateFormat;
  receiptFooter: string;
  paymentMethods: Record<PaymentType, boolean>;
}

export interface CompanyProfileCache {
  name: string;
  address: string;
  phone: string;
  email: string;
  taxes: TaxRate[];
  updatedAt: number;
  updatedBy?: string | null;
}

export const DEFAULT_PAYMENT_METHODS: Record<PaymentType, boolean> = {
  cash: true,
  card: true,
  ath_movil: true,
};

export const DEFAULT_OPERATIONAL_SETTINGS: OperationalSettings = {
  tableCount: DEFAULT_TABLE_COUNT,
  currency: LOCKED_CURRENCY,
  dateFormat: DEFAULT_DATE_FORMAT,
  receiptFooter: "",
  paymentMethods: { ...DEFAULT_PAYMENT_METHODS },
};

export const DEFAULT_COMPANY_PROFILE: CompanyProfileCache = {
  name: "",
  address: "",
  phone: "",
  email: "",
  taxes: [],
  updatedAt: 0,
  updatedBy: null,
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
    return {
      tableCount: clampTableCount(data.tableCount),
      currency: LOCKED_CURRENCY,
      dateFormat: isDateFormat(data.dateFormat)
        ? data.dateFormat
        : DEFAULT_DATE_FORMAT,
      receiptFooter:
        typeof data.receiptFooter === "string" ? data.receiptFooter : "",
      paymentMethods: enabledPaymentMethods(data.paymentMethods),
    };
  } catch {
    return { ...DEFAULT_OPERATIONAL_SETTINGS };
  }
}

export function parseCompanyProfile(raw: string | null): CompanyProfileCache {
  if (!raw) return { ...DEFAULT_COMPANY_PROFILE };
  try {
    const data = JSON.parse(raw) as Partial<CompanyProfileCache>;
    return {
      name: typeof data.name === "string" ? data.name : "",
      address: typeof data.address === "string" ? data.address : "",
      phone: typeof data.phone === "string" ? data.phone : "",
      email: typeof data.email === "string" ? data.email : "",
      taxes: parseTaxes(data.taxes),
      updatedAt:
        typeof data.updatedAt === "number" && Number.isFinite(data.updatedAt)
          ? data.updatedAt
          : 0,
      updatedBy: typeof data.updatedBy === "string" ? data.updatedBy : null,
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
