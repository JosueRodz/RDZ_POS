import { create } from "zustand";
import type { Locale } from "@/lib/types";

const en = {
  "nav.register": "Register",
  "nav.tabs": "Tabs",
  "nav.catalog": "Catalog",
  "nav.closeout": "Closeout",
  "nav.reversals": "Reversals",
  "nav.reports": "Reports",
  "nav.settings": "Settings",
  "register.order": "Current order",
  "register.empty": "Tap catalog items to start an order",
  "register.subtotal": "Subtotal",
  "register.tax": "Tax",
  "register.tip": "Tip",
  "register.total": "Total",
  "register.charge": "Charge",
  "register.catalogPending": "Catalog screen arrives in M4/M6",
  "sync.pending": "{count} pending",
  "sync.synced": "Synced",
  "sync.syncing": "Syncing…",
  "sync.offline": "Offline",
  "settings.language": "Language",
  "stub.title": "{name}",
  "stub.body": "Planned in {milestone}. See scaffold-plan.md.",
} as const;

const es: Record<keyof typeof en, string> = {
  "nav.register": "Caja",
  "nav.tabs": "Cuentas",
  "nav.catalog": "Catálogo",
  "nav.closeout": "Cierre",
  "nav.reversals": "Reversos",
  "nav.reports": "Informes",
  "nav.settings": "Ajustes",
  "register.order": "Orden actual",
  "register.empty": "Toca artículos del catálogo para empezar una orden",
  "register.subtotal": "Subtotal",
  "register.tax": "Impuesto",
  "register.tip": "Propina",
  "register.total": "Total",
  "register.charge": "Cobrar",
  "register.catalogPending": "El catálogo llega en M4/M6",
  "sync.pending": "{count} pendientes",
  "sync.synced": "Sincronizado",
  "sync.syncing": "Sincronizando…",
  "sync.offline": "Sin conexión",
  "settings.language": "Idioma",
  "stub.title": "{name}",
  "stub.body": "Planificado en {milestone}. Ver scaffold-plan.md.",
};

export type DictKey = keyof typeof en;

interface I18nState {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: DictKey, vars?: Record<string, string | number>) => string;
}

const stored = localStorage.getItem("rdz-locale");

export const useI18n = create<I18nState>((set, get) => ({
  locale: stored === "es" ? "es" : "en",
  setLocale: (locale) => {
    localStorage.setItem("rdz-locale", locale);
    set({ locale });
  },
  t: (key, vars) => {
    const dict = get().locale === "es" ? es : en;
    const raw: string = dict[key] ?? key;
    return raw.replace(/\{(\w+)\}/g, (_, k: string) =>
      vars && k in vars ? String(vars[k]) : `{${k}}`,
    );
  },
}));
