import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { applyConnectorConfig } from "@/lib/firebase/config";
import { getAuthInstance } from "@/lib/firebase/auth";
import { loadConnector } from "@/lib/connector/persist";
import { useSession } from "@/store/session";
import { useI18n } from "@/lib/i18n";

// Lazy: LoginScreen pulls StaffGateScreen/AccountSection, which pull the
// session bootstrap (and with it Firestore) — keep them off the boot graph.
const LoginScreen = lazy(() =>
  import("./LoginScreen").then((m) => ({ default: m.LoginScreen })),
);

interface LockedInfo {
  companyId: string;
  locationId: string;
  terminalId: string;
}

/**
 * Boot sequence (pairing is the only authentication):
 * 1. Apply saved connector config (restart-to-apply), then load bootstrap.
 * 2. Paired terminal: exchange token → custom-token sign-in → paired session.
 *    Revoked token → terminal-locked screen. Network failure with a cached
 *    Firebase session for this terminal → proceed offline (sync queues).
 * 3. No token (fresh install or legacy password session invalidated by
 *    restoreSession) → pairing wizard in LoginScreen.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const [ready, setReady] = useState(false);
  const [lockedInfo, setLockedInfo] = useState<LockedInfo | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Restart-to-apply: a saved connector overrides build-time env config
      // and must be in place before the first Firebase call.
      applyConnectorConfig(await loadConnector());
      const pairing = await import("@/lib/pos/pairing");
      const bootstrap = await import("@/lib/session/bootstrap");
      if (cancelled) return;

      const stored = await pairing.loadStoredPairing();
      if (stored?.token) {
        try {
          await bootstrap.startPairedSession();
          if (!cancelled) setReady(true);
          return;
        } catch (err) {
          if (cancelled) return;
          if (!pairing.isRevokedError(err)) {
            // Offline-tolerant boot: exchange unreachable, but a cached
            // Firebase session for this terminal lets the register proceed.
            const restored = await bootstrap.restoreSession();
            const authUser = getAuthInstance()?.currentUser;
            if (restored && authUser?.uid === stored.terminalId) {
              setReady(true);
              return;
            }
          }
          setLockedInfo({
            companyId: stored.companyId,
            locationId: stored.locationId,
            terminalId: stored.terminalId,
          });
          setReady(true);
          return;
        }
      }

      await bootstrap.restoreSession();
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const splash = (
    <div className="flex h-screen items-center justify-center bg-linear-to-br from-orange-50 to-white text-lg text-gray-500">
      RDZ POS — {t("common.loading")}
    </div>
  );
  if (!ready) return splash;

  if (lockedInfo && !session?.staffId) {
    return (
      <TerminalLockedScreen
        info={lockedInfo}
        onRetry={() => setAttempt((a) => a + 1)}
        onRepair={async () => {
          const pairing = await import("@/lib/pos/pairing");
          const bootstrap = await import("@/lib/session/bootstrap");
          await bootstrap.clearPairedSession();
          await pairing.clearStoredPairing();
          setLockedInfo(null);
        }}
      />
    );
  }

  if (!session?.staffId) {
    return (
      <Suspense fallback={splash}>
        <LoginScreen />
      </Suspense>
    );
  }
  return <>{children}</>;
}

function TerminalLockedScreen({
  info,
  onRetry,
  onRepair,
}: {
  info: LockedInfo;
  onRetry: () => void;
  onRepair: () => Promise<void>;
}) {
  const t = useI18n((s) => s.t);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-linear-to-br from-orange-50 to-white p-6">
      <div className="w-full max-w-md rounded-2xl border border-gray-100 bg-white p-8 shadow-xl">
        <h1 className="text-center text-xl font-bold text-gray-900">
          {t("pairing.lockedTitle")}
        </h1>
        <p className="mt-2 text-center text-sm text-gray-500">{t("pairing.lockedDesc")}</p>
        <div className="mt-5 space-y-2 rounded-xl bg-gray-50 p-4 font-mono text-xs text-gray-600">
          <p>
            {t("pairing.companyId")}: {info.companyId || "—"}
          </p>
          <p>
            {t("pairing.locationId")}: {info.locationId || "—"}
          </p>
          <p>
            {t("pairing.terminalId")}: {info.terminalId || "—"}
          </p>
        </div>
        <div className="mt-6 flex flex-col gap-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={onRetry}
            className="h-auto w-full rounded-xl py-3 font-bold"
          >
            {t("pairing.retry")}
          </Button>
          <Button
            disabled={busy}
            className="h-auto w-full rounded-xl bg-orange-500 py-3 font-bold text-white hover:bg-orange-600 disabled:opacity-50"
            onClick={() => {
              setBusy(true);
              void onRepair().finally(() => setBusy(false));
            }}
          >
            {t("pairing.repair")}
          </Button>
        </div>
      </div>
    </div>
  );
}
