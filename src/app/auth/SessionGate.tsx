import { useEffect, useState, type ReactNode } from "react";
import { applyConnectorConfig, firebaseConfigured } from "@/lib/firebase/config";
import { getAuthInstance, watchTerminalAuth } from "@/lib/firebase/auth";
import { loadConnector } from "@/lib/connector/persist";
import { restoreSession, startTerminalSession } from "@/lib/session/bootstrap";
import { useSession } from "@/store/session";
import { LoginScreen } from "./LoginScreen";
import { useI18n } from "@/lib/i18n";

/**
 * Boot sequence:
 * 1. restore session from kv (staffId always cleared — PIN required per launch);
 *    stored dev sessions are invalidated and forced to account sign-in
 * 2. restored sessions must still match a live Firebase auth user
 * 3. no session + Firebase configured (always, via baked production) → silent
 *    sign-in if a persisted Easy2Bill user exists, else account screen.
 *    The app never falls back to a seeded dev session.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const clearSession = useSession((s) => s.clearSession);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;

    (async () => {
      // Restart-to-apply: a saved connector overrides build-time env config
      // and must be in place before the first Firebase call.
      applyConnectorConfig(await loadConnector());

      const restored = await restoreSession();
      if (cancelled) return;

      if (restored) {
        const auth = getAuthInstance();
        if (auth?.currentUser && auth.currentUser.uid === restored.userId) {
          setReady(true);
          return;
        }
        if (!auth) {
          clearSession();
          setReady(true);
          return;
        }
        unsubscribe = watchTerminalAuth((user) => {
          if (cancelled) return;
          if (!user || user.uid !== restored.userId) clearSession();
          setReady(true);
          unsubscribe?.();
          unsubscribe = null;
        });
        return;
      }

      if (firebaseConfigured()) {
        unsubscribe = watchTerminalAuth((user) => {
          if (cancelled) {
            return;
          }
          unsubscribe?.();
          unsubscribe = null;
          if (user) {
            startTerminalSession(user.uid)
              .catch(() => clearSession())
              .finally(() => !cancelled && setReady(true));
          } else {
            setReady(true);
          }
        });
        return;
      }

      // No fallback session: LoginScreen shows the Easy2Bill account step.
      if (!cancelled) setReady(true);
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [clearSession]);

  if (!ready) {
    return (
      <div className="flex h-screen items-center justify-center bg-linear-to-br from-orange-50 to-white text-lg text-gray-500">
        RDZ POS — {t("common.loading")}
      </div>
    );
  }
  if (!session?.staffId) return <LoginScreen />;
  return <>{children}</>;
}
