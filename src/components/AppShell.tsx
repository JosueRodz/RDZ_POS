import { NavLink, Outlet } from "react-router-dom";
import {
  BarChart3,
  BookOpenCheck,
  ClipboardList,
  Printer,
  Settings,
  ShoppingCart,
  Table,
  Undo2,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n, type DictKey } from "@/lib/i18n";
import { startPrintWorker, stopPrintWorker } from "@/lib/print/worker";
import { startSyncWorker, stopSyncWorker } from "@/lib/sync/worker";
import { isManagerSession, useSession } from "@/store/session";
import { pos } from "@/lib/tauri";
import { PrintQueueDrawer } from "@/components/PrintQueueDrawer";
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
    to: "/reversals",
    icon: Undo2,
    title: "Reversals",
    labelKey: "nav.reversals",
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

  const [queueOpen, setQueueOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const jobs = await pos.listPrintJobs(null, 100);
        if (cancelled) return;
        setPendingCount(jobs.filter((j) => j.status === "pending" || j.status === "sending").length);
        setFailedCount(jobs.filter((j) => j.status === "failed").length);
      } catch {
        // ignore
      }
    };
    void refresh();
    const id = window.setInterval(refresh, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [queueOpen]);

  const badgeCount = failedCount + pendingCount;
  const badgeColor = failedCount > 0 ? "bg-red-500" : pendingCount > 0 ? "bg-amber-500" : "";

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-white text-gray-800">
      <aside className="h-full w-20 shrink-0 flex flex-col items-center py-6 space-y-8 shadow-sm bg-white border-e border-gray-200 z-50">
        <div className="mb-4 px-2">
          <img
            src="/rdz-fork-logo.png"
            alt="RDZ POS"
            className="h-16 w-16 object-cover"
          />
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
        <div className="h-10 shrink-0 border-b border-gray-200 bg-white flex items-center justify-end px-4">
          <button
            type="button"
            onClick={() => setQueueOpen(true)}
            className="relative p-2 rounded-lg hover:bg-gray-100 text-gray-600 hover:text-orange-500 transition"
            title="Print queue"
            aria-label="Print queue"
          >
            <Printer className="w-5 h-5" />
            {badgeCount > 0 && (
              <span className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center ${badgeColor}`}>
                {badgeCount}
              </span>
            )}
          </button>
        </div>
        <div className="flex-1 flex flex-col overflow-hidden bg-white">
          <Outlet />
        </div>
        <PrintQueueDrawer open={queueOpen} onOpenChange={setQueueOpen} />
      </main>
    </div>
  );
}
