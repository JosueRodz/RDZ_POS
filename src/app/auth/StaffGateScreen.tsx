import { useCallback, useEffect, useState } from "react";
import { Delete } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useI18n } from "@/lib/i18n";
import { usePinKeyboard } from "@/lib/hooks/usePinKeyboard";
import { endTerminalSession } from "@/lib/session/bootstrap";
import { pos } from "@/lib/tauri";
import type { StaffRecord } from "@/lib/types";
import { useSession } from "@/store/session";

export const MIN_PIN_LENGTH = 4;

type GatePhase =
  | { step: "select" }
  | { step: "verify"; staff: StaffRecord }
  | { step: "setup"; staff: StaffRecord }
  | { step: "confirm"; staff: StaffRecord; firstPin: string };

export function PinPad({
  onDigit,
  onBackspace,
}: {
  onDigit: (d: string) => void;
  onBackspace: () => void;
}) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"];
  return (
    <div className="grid shrink-0 grid-cols-3 gap-3">
      {keys.map((k, i) =>
        k === "" ? (
          <div key={`spacer-${i}`} />
        ) : k === "back" ? (
            <Button
              key={k}
              variant="outline"
              className="h-16 w-full rounded-xl bg-white border-gray-100 text-gray-700 hover:bg-orange-50 hover:border-orange-300 hover:text-gray-900 focus:border-orange-300"
              onClick={onBackspace}
            >
            <Delete className="h-6 w-6" />
          </Button>
        ) : (
            <Button
              key={k}
              variant="outline"
              className="h-16 w-full text-2xl rounded-xl bg-white border-gray-100 text-gray-900 hover:bg-orange-50 hover:border-orange-300 hover:text-orange-600 focus:border-orange-300"
              onClick={() => onDigit(k)}
            >
            {k}
          </Button>
        ),
      )}
    </div>
  );
}

export function StaffGateScreen() {
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const setStaff = useSession((s) => s.setStaff);
  const [staff, setStaffList] = useState<StaffRecord[]>([]);
  const [phase, setPhase] = useState<GatePhase>({ step: "select" });
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadStaff = useCallback(async () => {
    const all = await pos.listStaff();
    setStaffList(all.filter((s) => s.active));
  }, []);

  useEffect(() => {
    loadStaff().catch(() => setStaffList([]));
  }, [loadStaff]);

  function reset() {
    setPhase({ step: "select" });
    setPin("");
    setError(null);
  }

  async function submitPin() {
    if (phase.step === "verify") {
      const ok = await pos.verifyPin(phase.staff.id, pin);
      if (ok) {
        setStaff(phase.staff.id, phase.staff.name, phase.staff.role);
      } else {
        setError(t("staff.wrongPin"));
        setPin("");
      }
      return;
    }
    if (phase.step === "setup") {
      if (pin.length < MIN_PIN_LENGTH) {
        setError(t("staff.tooShort"));
        return;
      }
      setError(null);
      setPhase({ step: "confirm", staff: phase.staff, firstPin: pin });
      setPin("");
      return;
    }
    if (phase.step === "confirm") {
      if (pin !== phase.firstPin) {
        setError(t("staff.mismatch"));
        setPin("");
        setPhase({ step: "setup", staff: phase.staff });
        return;
      }
      await pos.setStaffPin(phase.staff.id, pin);
      setStaff(phase.staff.id, phase.staff.name, phase.staff.role);
    }
  }

  function onDigit(d: string) {
    setError(null);
    setPin((prev) => (prev.length >= 8 ? prev : prev + d));
  }

  usePinKeyboard({
    enabled: phase.step !== "select",
    onDigit,
    onBackspace: () => setPin((p) => p.slice(0, -1)),
    onSubmit: () => {
      if (pin.length >= MIN_PIN_LENGTH) void submitPin();
    },
  });

  if (!session) return null;

  if (phase.step === "select") {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-6 bg-linear-to-br from-orange-50 to-white p-6">
        <div className="text-center">
          <h1 className="text-3xl font-bold text-gray-900">{t("staff.title")}</h1>
          <p className="text-muted-foreground">
            {session.companyName ?? session.companyId}
          </p>
        </div>
        {staff.length === 0 ? (
          <p className="max-w-md text-center text-muted-foreground">
            {t("staff.noStaff")}
          </p>
        ) : (
          <div className="grid w-full max-w-2xl grid-cols-2 gap-3 sm:grid-cols-3">
            {staff.map((s) => (
              <Button
                key={s.id}
                variant="outline"
                className="h-24 flex-col gap-1 text-lg rounded-2xl bg-white border-gray-100 shadow-sm text-gray-900 hover:bg-orange-50 hover:border-orange-300 hover:shadow-md"
                onClick={() => {
                  setError(null);
                  setPin("");
                  setPhase(
                    s.pinSet
                      ? { step: "verify", staff: s }
                      : { step: "setup", staff: s },
                  );
                }}
              >
                {s.name}
                <Badge variant={s.role === "manager" ? "default" : "secondary"}>
                  {s.role === "manager" ? "Manager" : "Cashier"}
                </Badge>
                {!s.pinSet && (
                  <span className="text-xs text-amber-600">{t("staff.needPin")}</span>
                )}
              </Button>
            ))}
          </div>
        )}
        <Button variant="ghost" onClick={() => void endTerminalSession()}>
          {t("common.signOut")}
        </Button>
      </div>
    );
  }

  const activeStaff = phase.staff;
  const title =
    phase.step === "verify"
      ? t("staff.enterPin", { name: activeStaff.name })
      : phase.step === "setup"
        ? t("staff.setupPin", { name: activeStaff.name })
        : t("staff.confirmPin");

  return (
    <div className="flex h-screen items-center justify-center bg-linear-to-br from-orange-50 to-white p-6">
      <Card className="w-full max-w-sm rounded-2xl bg-white border-gray-100 shadow-xl">
        <CardHeader className="border-b border-gray-100 bg-orange-50/30">
          <CardTitle className="text-center text-xl font-bold text-gray-900">{title}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex justify-center gap-2 text-3xl tracking-widest">
            {Array.from({ length: Math.max(pin.length, MIN_PIN_LENGTH) }).map(
              (_, i) => (
                <span key={i}>{i < pin.length ? "•" : "○"}</span>
              ),
            )}
          </div>
          {error && (
            <p className="text-center text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          <PinPad
            onDigit={onDigit}
            onBackspace={() => setPin((p) => p.slice(0, -1))}
          />
          <div className="flex gap-2">
            <Button variant="ghost" className="h-12 flex-1 rounded-xl text-gray-700 hover:bg-orange-50 hover:text-gray-900 focus:border-orange-300" onClick={reset}>
              {t("staff.back")}
            </Button>
            <Button
              className="h-12 flex-1 text-base rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold shadow-lg active:scale-95 focus:border-orange-300"
              disabled={pin.length < MIN_PIN_LENGTH}
              onClick={() => void submitPin()}
            >
              {t("staff.unlock")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
