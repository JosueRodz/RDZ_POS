import { useEffect } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  BarChart3,
  BookOpenCheck,
  ClipboardList,
  Cloud,
  Settings,
  ShoppingCart,
  Table,
  Users,
} from "lucide-react";
import { useI18n, type DictKey } from "@/lib/i18n";
import { startPrintWorker, stopPrintWorker } from "@/lib/print/worker";
import { startSyncWorker, stopSyncWorker } from "@/lib/sync/worker";
import { isManagerSession, useSession } from "@/store/session";
import { cn } from "@/lib/utils";

const NAV_ITEMS: {
  to: string | null;
  icon: typeof Table;
  title: string;
  labelKey?: DictKey;
  managerOnly?: boolean;
}[] = [
  {
    to: "/tabs",
    icon: Table,
    title: "Tables",
    labelKey: "nav.tabs",
  },
  {
    to: "/register",
    icon: ShoppingCart,
    title: "Orders",
    labelKey: "nav.register",
  },
  {
    to: "/catalog",
    icon: ClipboardList,
    title: "Inventory",
    labelKey: "nav.catalog",
  },
  {
    to: "/reports",
    icon: BarChart3,
    title: "Reports",
    labelKey: "nav.reports",
  },
  {
    to: "/closeout",
    icon: BookOpenCheck,
    title: "Close Register",
    labelKey: "nav.closeout",
  },
  {
    to: "/staff",
    icon: Users,
    title: "Staff",
    managerOnly: true,
  },
  {
    to: "/settings",
    icon: Settings,
    title: "Settings",
    labelKey: "nav.settings",
    managerOnly: true,
  },
];

export function AppShell() {
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const devMode = session?.devMode ?? true;
  const companyId = session?.companyId ?? null;
  const manager = isManagerSession(session);
  const navItems = NAV_ITEMS.filter((item) => !item.managerOnly || manager);

  useEffect(() => {
    if (!companyId || devMode) return;
    startSyncWorker(companyId);
    return () => stopSyncWorker();
  }, [companyId, devMode]);

  useEffect(() => {
    // No-op until a printer is configured in Settings > Printing.
    void startPrintWorker();
    return () => stopPrintWorker();
  }, []);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-white text-gray-800">
      <aside className="h-full w-20 shrink-0 flex flex-col items-center py-6 space-y-8 shadow-sm bg-white border-e border-gray-200 z-50">
        <div className="mb-4 px-2">
          <div className="w-10 h-10 flex items-center justify-center bg-orange-500 rounded-lg text-white text-sm font-bold shadow-md">
            <Cloud className="w-6 h-6" />
            <span>RDZ</span>
          </div>
        </div>

        <nav className="flex flex-col space-y-8 items-center justify-center w-full">
          {navItems.map(({ to, icon: Icon, title, labelKey }) => {
            const accessibleLabel = labelKey ? String(t(labelKey)) : title;

            if (to) {
              return (
                <NavLink
                  key={to}
                  to={to}
                  title={title}
                  className={({ isActive }) =>
                    cn(
                      "h-11 flex items-center justify-center w-full border-e border-2 pr-1 transition-colors",
                      isActive
                        ? "border-orange-500 text-orange-500"
                        : "border-transparent text-gray-400 hover:text-orange-500",
                    )
                  }
                >
                  <Icon className="w-6 h-6" />
                  <span className="sr-only">{accessibleLabel}</span>
                </NavLink>
              );
            }

            return (
              <button
                key={title}
                type="button"
                disabled
                aria-disabled="true"
                title={title}
                className="h-11 flex items-center justify-center w-full text-gray-400"
              >
                <Icon className="w-6 h-6" />
                <span className="sr-only">{accessibleLabel}</span>
              </button>
            );
          })}
        </nav>
      </aside>
      <main className="flex-1 flex flex-col overflow-hidden bg-white">
        <Outlet />
      </main>
    </div>
  );
}
