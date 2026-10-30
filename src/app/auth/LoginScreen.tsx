import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { firebaseConfigured } from "@/lib/firebase/config";
import { signInTerminal } from "@/lib/firebase/auth";
import { useI18n } from "@/lib/i18n";
import {
  NoCompanyError,
  startDevSession,
  startTerminalSession,
} from "@/lib/session/bootstrap";

function describeError(err: unknown, noCompanyMsg: string): string {
  if (err instanceof NoCompanyError) return noCompanyMsg;
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code: unknown }).code)
      : "";
  if (code.includes("invalid-credential") || code.includes("wrong-password")) {
    return code;
  }
  return err instanceof Error ? err.message : String(err);
}

export function LoginScreen() {
  const t = useI18n((s) => s.t);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configured = firebaseConfigured();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = await signInTerminal(email.trim(), password);
      await startTerminalSession(user.uid);
    } catch (err) {
      setError(t("login.failed", { reason: describeError(err, t("login.noCompany")) }));
    } finally {
      setBusy(false);
    }
  }

  async function onDevMode() {
    setBusy(true);
    try {
      await startDevSession();
      toast.success("Dev session started (offline)");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-screen items-center justify-center bg-muted/40 p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl">RDZ POS — {t("login.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("login.email")}
              <Input
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-12 text-base"
                required
                disabled={!configured || busy}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("login.password")}
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-12 text-base"
                required
                disabled={!configured || busy}
              />
            </label>
            {error && (
              <p className="text-sm font-medium text-destructive">{error}</p>
            )}
            <Button
              type="submit"
              size="lg"
              className="h-12 text-base"
              disabled={!configured || busy}
            >
              {t("login.signIn")}
            </Button>
            {!configured && (
              <>
                <p className="text-center text-sm text-muted-foreground">
                  {t("login.notConfigured")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="h-12 text-base"
                  disabled={busy}
                  onClick={onDevMode}
                >
                  {t("login.dev")}
                </Button>
              </>
            )}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
