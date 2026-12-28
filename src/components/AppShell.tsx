import { NavLink, Outlet } from "react-router-dom";
import {
  BarChart3,
  BookOpenCheck,
  ClipboardList,
  LogOut,
  Printer,
  Settings,
  ShoppingCart,
  Table,
  Undo2,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n, type DictKey } from "@/lib/i18n";
import { startPrintWorker, stopPrintWorker } from "@/lib/print/worker";
import { startSyncWorker, stopSyncWorker } from "@/lib/sync/worker";
import { isManagerSession, useSession } from "@/store/session";
import { pos } from "@/lib/tauri";
import { flushRegisteredTabSync, hasOpenDialog, shouldLock } from "@/lib/idle";
import { PrintQueueDrawer } from "@/components/PrintQueueDrawer";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { initialsOf } from "@/lib/initials";
import sidebarLogoUrl from "@/assets/rdz-fork-logo.png";
import { checkForUpdate, currentVersion, relaunchApp } from "@/lib/updater";
import { getLeaseState, type LeaseState } from "@/lib/pos/lease";

const REAL_SIGNIN_DONE_KEY = "realSignInDone:v1";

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
    managerOnly: true,
  },
  {
    to: "/reports",
    icon: BarChart3,
    title: "Reports",
    labelKey: "nav.reports",
    managerOnly: true,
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

const ACTIVITY_EVENTS = ["pointermove", "pointerdown", "keydown", "touchstart", "wheel"] as const;

/**
 * 60s inactivity lock (fixed, per design doc). Any pointer/key/touch/wheel
 * activity resets the clock. While a dialog/select/drawer is open the lock
 * defers (active flows finish in the background); before locking, the open
 * tab sync is flushed so the in-progress order survives on its tab.
 */
function useIdleLock(hasStaff: boolean) {
  const lockStaff = useSession((s) => s.lockStaff);
  const lastActivityRef = useRef(Date.now());
  const lockingRef = useRef(false);

  useEffect(() => {
    if (!hasStaff) return;
    lastActivityRef.current = Date.now();
    lockingRef.current = false;
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, bump, { passive: true });
    }
    const check = () => {
      if (lockingRef.current) return;
      if (
        !shouldLock({
          now: Date.now(),
          lastActivityAt: lastActivityRef.current,
          hasOpenDialog: hasOpenDialog(),
          hasStaff: true,
        })
      ) {
        return;
      }
      lockingRef.current = true;
      void (async () => {
        try {
          await flushRegisteredTabSync();
          // Re-check: activity or a dialog may have intervened during flush.
          if (
            shouldLock({
              now: Date.now(),
              lastActivityAt: lastActivityRef.current,
              hasOpenDialog: hasOpenDialog(),
              hasStaff: true,
            })
          ) {
            lockStaff();
          }
        } finally {
          lockingRef.current = false;
        }
      })();
    };
    const id = window.setInterval(check, 1000);
    return () => {
      window.clearInterval(id);
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, bump);
      }
    };
  }, [hasStaff, lockStaff]);
}

export function AppShell() {
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const devMode = session?.devMode ?? true;
  const companyId = session?.companyId ?? null;
  const manager = isManagerSession(session);
  const navItems = NAV_ITEMS.filter((item) => !item.managerOnly || manager);

  useIdleLock(Boolean(session?.staffId));

  const lockStaff = useSession((s) => s.lockStaff);
  const [logOffOpen, setLogOffOpen] = useState(false);
  const [loggingOff, setLoggingOff] = useState(false);
  const staffDisplayName = session?.staffName?.trim() ?? "";
  const staffRoleLabel = session?.staffRole
    ? t(session.staffRole === "manager" ? "staff.manager" : "staff.cashier")
    : null;

  async function onLogOff() {
    if (loggingOff) return;
    setLoggingOff(true);
    try {
      // Save the in-progress check to its tab first (same flush as idle lock).
      await flushRegisteredTabSync();
      setLogOffOpen(false);
      lockStaff();
    } finally {
      setLoggingOff(false);
    }
  }

  const locationId = session?.locationId ?? null;

  useEffect(() => {
    if (!companyId || devMode) return;
    startSyncWorker(companyId, locationId);
    return () => stopSyncWorker();
  }, [companyId, locationId, devMode]);

  useEffect(() => {
    // No-op until a printer is configured in Settings > Printing.
    void startPrintWorker();
    return () => stopPrintWorker();
  }, []);

  const [appVersion, setAppVersion] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const v = await currentVersion().catch(() => null);
      if (!cancelled) setAppVersion(v);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const [leaseState, setLeaseState] = useState<LeaseState | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<Awaited<ReturnType<typeof checkForUpdate>>>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const locale = useI18n((s) => s.locale);

  // Silent update check at launch + daily while running; a dismissed version
  // stays dismissed until a newer one appears.
  useEffect(() => {
    let cancelled = false;
    const checkNow = () => {
      void checkForUpdate()
        .then((found) => {
          if (cancelled || !found) return;
          let dismissed: string | null = null;
          try {
            dismissed = window.localStorage.getItem("updateDismissedVersion");
          } catch {
            dismissed = null;
          }
          if (dismissed !== found.latest) setAvailableUpdate(found);
        })
        .catch(() => undefined);
    };
    checkNow();
    const id = window.setInterval(checkNow, 24 * 60 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  async function onInstallUpdate() {
    if (!availableUpdate || updateBusy) return;
    setUpdateBusy(true);
    try {
      await availableUpdate.downloadAndInstall(() => undefined);
      await new Promise((r) => setTimeout(r, 800));
      await relaunchApp();
    } catch (err) {
      setUpdateBusy(false);
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  function dismissUpdate() {
    if (!availableUpdate) return;
    try {
      window.localStorage.setItem("updateDismissedVersion", availableUpdate.latest);
    } catch {
      /* storage unavailable — banner returns next launch */
    }
    setAvailableUpdate(null);
  }

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void getLeaseState()
        .then((s) => {
          if (!cancelled) setLeaseState(s);
        })
        .catch(() => undefined);
    };
    refresh();
    const id = window.setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [session?.companyId]);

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

  const [wipePromptOpen, setWipePromptOpen] = useState(false);
  const [wiping, setWiping] = useState(false);

  // First real sign-in on a terminal that previously ran dev mode: offer to
  // wipe demo data exactly once. No dev data -> mark done silently.
  useEffect(() => {
    if (!session?.staffId || session.devMode) return;
    let cancelled = false;
    void (async () => {
      try {
        const done = await pos.kvGet(REAL_SIGNIN_DONE_KEY).catch(() => null);
        if (done || cancelled) return;
        const hasDev = await pos.hasDevData().catch(() => false);
        if (cancelled) return;
        if (hasDev) {
          setWipePromptOpen(true);
        } else {
          await pos.kvSet(REAL_SIGNIN_DONE_KEY, String(Date.now())).catch(() => undefined);
        }
      } catch {
        /* non-tauri / offline: prompt next launch */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.staffId, session?.devMode]);

  async function finishWipePrompt(wipe: boolean) {
    setWiping(true);
    try {
      if (wipe) {
        await pos.wipeDevData();
        toast.success(t("devdata.wiped"));
      }
      await pos.kvSet(REAL_SIGNIN_DONE_KEY, String(Date.now()));
      setWipePromptOpen(false);
      if (wipe) window.location.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setWiping(false);
    }
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-white text-gray-800">
      <aside className="h-full w-20 shrink-0 flex flex-col items-center py-6 space-y-8 shadow-sm bg-white border-e border-gray-200 z-50">
        <div className="mb-4 px-2 flex flex-col items-center">
          <img
            src={sidebarLogoUrl}
            alt="RDZ POS"
            className="h-16 w-16 object-cover"
          />
          {appVersion ? (
            <div className="mt-1 text-[10px] font-medium text-gray-400">v{appVersion}</div>
          ) : null}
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
        <div className="h-10 shrink-0 border-b border-gray-200 bg-white flex items-center justify-end gap-2 px-4">
          {session?.staffId ? (
            <button
              type="button"
              onClick={() => setLogOffOpen(true)}
              title={t("common.currentUser", { name: staffDisplayName || t("common.logOff") })}
              aria-label={t("common.currentUser", { name: staffDisplayName || t("common.logOff") })}
              className="flex items-center gap-2 h-8 pl-1 pr-2.5 rounded-full bg-gray-100 hover:bg-orange-50 text-gray-700 hover:text-orange-600 transition"
            >
              <span className="w-6 h-6 rounded-full bg-orange-500 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                {initialsOf(staffDisplayName, "?")}
              </span>
              {staffDisplayName ? (
                <span className="text-xs font-semibold max-w-[140px] truncate">{staffDisplayName}</span>
              ) : null}
              {staffRoleLabel ? (
                <span className="text-[10px] font-bold uppercase tracking-wide text-gray-400">{staffRoleLabel}</span>
              ) : null}
              <LogOut className="w-3.5 h-3.5 text-gray-400 shrink-0" />
            </button>
          ) : null}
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
        {leaseState && (leaseState.status === "expired" || leaseState.status === "invalid") ? (
          <div className="shrink-0 bg-red-600 px-4 py-2 text-center text-sm font-bold text-white">
            {t("lease.expiredBanner")}
          </div>
        ) : leaseState?.status === "expiring" && manager ? (
          <div className="shrink-0 bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-800">
            {t("lease.expiringBanner", {
              days: leaseState.daysLeft ?? 0,
              date: leaseState.validUntil
                ? new Date(leaseState.validUntil).toLocaleDateString(locale === "es" ? "es" : "en")
                : "",
            })}
          </div>
        ) : null}
        {availableUpdate ? (
          <div className="shrink-0 bg-orange-500 px-4 py-2 flex items-center justify-center gap-3 text-white">
            <span className="text-sm font-bold">
              {t("updates.availableBanner", { version: availableUpdate.latest })}
            </span>
            <Button
              size="sm"
              disabled={updateBusy}
              onClick={() => void onInstallUpdate()}
              className="h-auto bg-white px-3 py-1 rounded-lg text-xs font-bold text-orange-600 hover:bg-orange-50 disabled:opacity-60"
            >
              {updateBusy ? t("settings.installingRestart") : t("updates.downloadNow")}
            </Button>
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={dismissUpdate}
              className="p-1 rounded hover:bg-white/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}
        <div className="flex-1 flex flex-col overflow-hidden bg-white">
          <Outlet />
        </div>
        <PrintQueueDrawer open={queueOpen} onOpenChange={setQueueOpen} />
        <ConfirmDialog
          open={logOffOpen}
          title={t("common.logOffTitle", { name: staffDisplayName || t("common.logOff") })}
          description={t("common.logOffDesc")}
          confirmLabel={t("common.logOff")}
          pending={loggingOff}
          onOpenChange={setLogOffOpen}
          onConfirm={() => void onLogOff()}
        />
        <Dialog open={wipePromptOpen} onOpenChange={(o) => { if (!o && !wiping) void finishWipePrompt(false); }}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("devdata.title")}</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-gray-500">{t("devdata.desc")}</p>
            <DialogFooter className="gap-2">
              <Button variant="outline" disabled={wiping} onClick={() => void finishWipePrompt(false)}>
                {t("devdata.keep")}
              </Button>
              <Button
                disabled={wiping}
                onClick={() => void finishWipePrompt(true)}
                className="bg-red-600 hover:bg-red-700 text-white font-bold disabled:opacity-50"
              >
                {wiping ? t("settings.saving") : t("devdata.wipe")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
    </div>
  );
}
