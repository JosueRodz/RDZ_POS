import { useEffect } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  BarChart3,
  BookOpen,
  Calculator,
  Settings,
  ShoppingCart,
  Undo2,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Toaster } from "@/components/ui/sonner";
import { useI18n, type DictKey } from "@/lib/i18n";
import { endTerminalSession } from "@/lib/session/bootstrap";
import { startSyncWorker, stopSyncWorker } from "@/lib/sync/worker";
import { useSync } from "@/store/sync";
import { useSession } from "@/store/session";
import { cn } from "@/lib/utils";

const NAV_ITEMS: { to: string; icon: typeof ShoppingCart; labelKey: DictKey }[] = [
  { to: "/register", icon: ShoppingCart, labelKey: "nav.register" },
  { to: "/tabs", icon: Users, labelKey: "nav.tabs" },
  { to: "/catalog", icon: BookOpen, labelKey: "nav.catalog" },
  { to: "/closeout", icon: Calculator, labelKey: "nav.closeout" },
  { to: "/reversals", icon: Undo2, labelKey: "nav.reversals" },
  { to: "/reports", icon: BarChart3, labelKey: "nav.reports" },
  { to: "/settings", icon: Settings, labelKey: "nav.settings" },
];

function SyncBadge() {
  const { status, pendingCount } = useSync();
  const t = useI18n((s) => s.t);
  if (status === "offline") {
    return <Badge variant="destructive">{t("sync.offline")}</Badge>;
  }
  if (pendingCount > 0) {
    return (
      <Badge variant="secondary">{t("sync.pending", { count: pendingCount })}</Badge>
    );
  }
  return <Badge variant="outline">{t("sync.synced")}</Badge>;
}

function LocaleToggle() {
  const locale = useI18n((s) => s.locale);
  const setLocale = useI18n((s) => s.setLocale);
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-10 px-4 text-base"
      onClick={() => setLocale(locale === "en" ? "es" : "en")}
    >
      {locale === "en" ? "ES" : "EN"}
    </Button>
  );
}

export function AppShell() {
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const devMode = session?.devMode ?? true;
  const companyId = session?.companyId ?? null;

  useEffect(() => {
    if (!companyId || devMode) return;
    startSyncWorker(companyId);
    return () => stopSyncWorker();
  }, [companyId, devMode]);

  return (
    <div className="flex h-screen bg-background text-foreground">
      <nav className="flex w-56 shrink-0 flex-col border-r bg-muted/40 p-3">
        <div className="mb-1 px-2 pt-2 text-xl font-bold tracking-tight">
          RDZ POS
        </div>
        <div className="mb-4 truncate px-2 text-xs text-muted-foreground">
          {session?.companyName ?? session?.companyId ?? ""}
          {session?.devMode ? " · dev" : ""}
        </div>
        <div className="flex flex-1 flex-col gap-1">
          {NAV_ITEMS.map(({ to, icon: Icon, labelKey }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  "flex h-12 items-center gap-3 rounded-md px-3 text-base font-medium transition-colors",
                  isActive
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )
              }
            >
              <Icon className="h-5 w-5" />
              {t(labelKey)}
            </NavLink>
          ))}
        </div>
        <Separator className="my-2" />
        <div className="flex items-center justify-between px-2 pb-1">
          <SyncBadge />
          <LocaleToggle />
        </div>
        <div className="flex items-center justify-between gap-1 px-2 pb-1 pt-2">
          <span className="truncate text-sm font-medium">
            {session?.staffName ?? "—"}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 shrink-0 text-xs text-muted-foreground"
            onClick={() => void endTerminalSession()}
          >
            {t("common.signOut")}
          </Button>
        </div>
      </nav>
      <main className="flex-1 overflow-hidden">
        <Outlet />
      </main>
      <Toaster position="top-center" />
    </div>
  );
}
