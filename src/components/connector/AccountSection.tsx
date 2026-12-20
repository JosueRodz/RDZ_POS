import { useState } from "react";
import { LogIn, LogOut, Unplug } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { configSource, firebaseConfigured } from "@/lib/firebase/config";
import { getAuthInstance, signInTerminal } from "@/lib/firebase/auth";
import { endTerminalSession, startTerminalSession } from "@/lib/session/bootstrap";
import { clearConnector } from "@/lib/connector/persist";
import { describeSignInError } from "@/lib/connector/errors";
import { useSession } from "@/store/session";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD =
  "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

export function AccountSection() {
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);

  const configured = firebaseConfigured();
  const signedInOnline = Boolean(session && !session.devMode);
  const accountEmail =
    getAuthInstance()?.currentUser?.email ??
    (signedInOnline ? session?.userId ?? null : null);

  async function onSignIn() {
    if (!configured) {
      toast.error(t("connector.needBackend"));
      return;
    }
    const trimmed = email.trim();
    if (!trimmed || !password) {
      toast.error(t("connector.needCredentials"));
      return;
    }
    setBusy(true);
    try {
      const user = await signInTerminal(trimmed, password);
      const newSession = await startTerminalSession(user.uid);
      setPassword("");
      toast.success(
        t("connector.connectedTo", { name: newSession.companyName || newSession.companyId }),
      );
    } catch (err) {
      toast.error(describeSignInError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onSignOut() {
    try {
      await endTerminalSession();
      setSignOutOpen(false);
      toast.success(t("connector.signedOut"));
    } catch (err) {
      toast.error(describeSignInError(err));
    }
  }

  async function onDisconnect() {
    try {
      await endTerminalSession();
      await clearConnector();
      setDisconnectOpen(false);
      toast.success(t("connector.removedRestart"));
    } catch (err) {
      toast.error(describeSignInError(err));
    }
  }

  return (
    <div className={SECTION_CARD}>
      <h2 className="text-lg font-bold text-gray-900 mb-4">{t("connector.terminalTitle")}</h2>

      <div className="space-y-3 text-sm mb-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500">{t("connector.backend")}</span>
          <span className="font-bold text-gray-800">
            {configSource() === "connector"
              ? t("connector.savedConnector")
              : configSource() === "env" || configSource() === "baked"
                ? t("connector.buildConfig")
                : t("connector.notConfigured")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500">{t("connector.session")}</span>
          <span className="font-bold text-gray-800">
            {signedInOnline
              ? t("connector.online", { name: session?.companyName || session?.companyId || "" })
              : session
                ? t("connector.offlineSession")
                : t("connector.noSession")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500">{t("connector.account")}</span>
          <span className="font-bold text-gray-800 truncate">{accountEmail ?? t("connector.notSignedIn")}</span>
        </div>
      </div>

      {signedInOnline ? (
        <div className="flex items-center gap-3 flex-wrap">
          <Button
            variant="outline"
            onClick={() => setSignOutOpen(true)}
            className="h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2"
          >
            <LogOut className="w-4 h-4" /> {t("connector.signOut")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => setDisconnectOpen(true)}
            className="h-auto px-3 py-2 rounded-lg text-red-600 hover:bg-red-50 flex items-center gap-2"
          >
            <Unplug className="w-4 h-4" /> {t("connector.disconnect")}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLASS}>{t("connector.email")}</label>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={!configured}
                className={FIELD_CLASS}
                placeholder={t("connector.emailPh")}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>{t("connector.password")}</label>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={!configured}
                className={FIELD_CLASS}
                placeholder={t("connector.passwordPh")}
              />
            </div>
          </div>
          {!configured ? (
            <p className="text-xs text-amber-600">
              {t("connector.noBackend")}
            </p>
          ) : null}
          <div className="flex items-center gap-3 flex-wrap">
            <Button
              onClick={() => void onSignIn()}
              disabled={busy || !configured || !email.trim() || !password}
              className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50 flex items-center gap-2"
            >
              <LogIn className="w-4 h-4" />
              {busy ? t("connector.connecting") : t("connector.connect")}
            </Button>
            <Button
              variant="ghost"
              onClick={() => setDisconnectOpen(true)}
              className="h-auto px-3 py-2 rounded-lg text-red-600 hover:bg-red-50 flex items-center gap-2"
            >
              <Unplug className="w-4 h-4" /> {t("connector.disconnect")}
            </Button>
          </div>
          <p className="text-xs text-gray-400">
            {t("connector.passwordOnce")}
          </p>
        </div>
      )}

      <ConfirmDialog
        open={signOutOpen}
        title={t("settings.signOutConfirmTitle")}
        description={t("settings.signOutConfirmDesc")}
        confirmLabel={t("connector.signOut")}
        destructive
        onOpenChange={setSignOutOpen}
        onConfirm={() => void onSignOut()}
      />

      <ConfirmDialog
        open={disconnectOpen}
        title={t("connector.disconnectTitle")}
        description={t("connector.disconnectDesc")}
        confirmLabel={t("connector.disconnect")}
        destructive
        onOpenChange={setDisconnectOpen}
        onConfirm={() => void onDisconnect()}
      />
    </div>
  );
}
