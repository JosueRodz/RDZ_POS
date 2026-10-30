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
  "login.title": "Terminal sign-in",
  "login.email": "Email",
  "login.password": "Password",
  "login.signIn": "Sign in",
  "login.dev": "Continue offline (dev mode)",
  "login.notConfigured": "Firebase is not configured on this terminal.",
  "login.failed": "Sign-in failed: {reason}",
  "login.noCompany": "This account has no companyId. POS requires a company-scoped account.",
  "staff.title": "Who is on the register?",
  "staff.enterPin": "Enter PIN for {name}",
  "staff.setupPin": "Set a PIN for {name} (4+ digits)",
  "staff.confirmPin": "Confirm the PIN again",
  "staff.wrongPin": "Wrong PIN, try again",
  "staff.mismatch": "PINs do not match, start over",
  "staff.tooShort": "PIN must be at least 4 digits",
  "staff.needPin": "PIN setup",
  "staff.unlock": "Unlock",
  "staff.back": "Back",
  "staff.noStaff": "No staff on this terminal yet. Sync the roster or add staff in Settings.",
  "common.signOut": "Sign out",
  "common.loading": "Loading…",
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
  "login.title": "Inicio de sesión de terminal",
  "login.email": "Correo",
  "login.password": "Contraseña",
  "login.signIn": "Iniciar sesión",
  "login.dev": "Continuar sin conexión (modo dev)",
  "login.notConfigured": "Firebase no está configurado en esta terminal.",
  "login.failed": "Error al iniciar: {reason}",
  "login.noCompany": "Esta cuenta no tiene companyId. El POS requiere una cuenta de empresa.",
  "staff.title": "¿Quién está en caja?",
  "staff.enterPin": "PIN para {name}",
  "staff.setupPin": "Crea un PIN para {name} (4+ dígitos)",
  "staff.confirmPin": "Confirma el PIN otra vez",
  "staff.wrongPin": "PIN incorrecto, intenta de nuevo",
  "staff.mismatch": "Los PINs no coinciden, empieza de nuevo",
  "staff.tooShort": "El PIN debe tener al menos 4 dígitos",
  "staff.needPin": "Crear PIN",
  "staff.unlock": "Desbloquear",
  "staff.back": "Atrás",
  "staff.noStaff": "No hay personal en esta terminal. Sincroniza el roster o agrega personal en Ajustes.",
  "common.signOut": "Cerrar sesión",
  "common.loading": "Cargando…",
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
