import { useState } from "react";
import { LogIn, LogOut, Unplug } from "lucide-react";
import { toast } from "sonner";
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
  const session = useSession((s) => s.session);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);

  const configured = firebaseConfigured();
  const signedInOnline = Boolean(session && !session.devMode);
  const accountEmail =
    getAuthInstance()?.currentUser?.email ??
    (signedInOnline ? session?.userId ?? null : null);

  async function onSignIn() {
    if (!configured) {
      toast.error("Configure the Easy2Bill backend first, then restart if you just saved it.");
      return;
    }
    const trimmed = email.trim();
    if (!trimmed || !password) {
      toast.error("Enter the account email and password");
      return;
    }
    setBusy(true);
    try {
      const user = await signInTerminal(trimmed, password);
      const newSession = await startTerminalSession(user.uid);
      setPassword("");
      toast.success(
        `Connected to ${newSession.companyName || newSession.companyId} - select staff to continue`,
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
      toast.success("Signed out of the terminal account");
    } catch (err) {
      toast.error(describeSignInError(err));
    }
  }

  async function onDisconnect() {
    try {
      await endTerminalSession();
      await clearConnector();
      setDisconnectOpen(false);
      toast.success("Connector removed. Restart to drop back to build config.");
    } catch (err) {
      toast.error(describeSignInError(err));
    }
  }

  return (
    <div className={SECTION_CARD}>
      <h2 className="text-lg font-bold text-gray-900 mb-4">Terminal Account</h2>

      <div className="space-y-3 text-sm mb-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500">Backend</span>
          <span className="font-bold text-gray-800">
            {configSource() === "connector"
              ? "Saved connector"
              : configSource() === "env"
                ? "Build config (.env)"
                : "Not configured"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500">Session</span>
          <span className="font-bold text-gray-800">
            {signedInOnline
              ? `Online · ${session?.companyName || session?.companyId}`
              : session
                ? "Offline dev session"
                : "No session"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500">Account</span>
          <span className="font-bold text-gray-800 truncate">{accountEmail ?? "Not signed in"}</span>
        </div>
      </div>

      {signedInOnline ? (
        <div className="flex items-center gap-3 flex-wrap">
          <Button
            variant="outline"
            onClick={() => void onSignOut()}
            className="h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2"
          >
            <LogOut className="w-4 h-4" /> Sign out
          </Button>
          <Button
            variant="ghost"
            onClick={() => setDisconnectOpen(true)}
            className="h-auto px-3 py-2 rounded-lg text-red-600 hover:bg-red-50 flex items-center gap-2"
          >
            <Unplug className="w-4 h-4" /> Disconnect
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLASS}>Email</label>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={!configured}
                className={FIELD_CLASS}
                placeholder="manager@restaurant.pr"
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Password</label>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={!configured}
                className={FIELD_CLASS}
                placeholder="Account password"
              />
            </div>
          </div>
          {!configured ? (
            <p className="text-xs text-amber-600">
              No backend applied. Configure the Easy2Bill backend above and
              restart the POS to apply it.
            </p>
          ) : null}
          <div className="flex items-center gap-3 flex-wrap">
            <Button
              onClick={() => void onSignIn()}
              disabled={busy || !configured || !email.trim() || !password}
              className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50 flex items-center gap-2"
            >
              <LogIn className="w-4 h-4" />
              {busy ? "Connecting." : "Connect"}
            </Button>
            <Button
              variant="ghost"
              onClick={() => setDisconnectOpen(true)}
              className="h-auto px-3 py-2 rounded-lg text-red-600 hover:bg-red-50 flex items-center gap-2"
            >
              <Unplug className="w-4 h-4" /> Disconnect
            </Button>
          </div>
          <p className="text-xs text-gray-400">
            The password is used once to sign in; only the Firebase session
            token persists on this terminal. Staff PINs remain the operator
            identity layer.
          </p>
        </div>
      )}

      <ConfirmDialog
        open={disconnectOpen}
        title="Disconnect terminal?"
        description="Signs out the terminal account and removes the saved connector. All local sales, tabs, and settings stay on this terminal."
        confirmLabel="Disconnect"
        destructive
        onOpenChange={setDisconnectOpen}
        onConfirm={() => void onDisconnect()}
      />
    </div>
  );
}
