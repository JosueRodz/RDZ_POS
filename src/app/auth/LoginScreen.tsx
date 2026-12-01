import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { MIN_PIN_LENGTH, PinPad } from "./StaffGateScreen";
import { AccountSection } from "@/components/connector/AccountSection";
import { BackendFormCard } from "@/components/connector/BackendFormCard";
import { useI18n } from "@/lib/i18n";
import { usePinKeyboard } from "@/lib/hooks/usePinKeyboard";
import { firebaseConfigured } from "@/lib/firebase/config";
import { pos } from "@/lib/tauri";
import { startDevSession } from "@/lib/session/bootstrap";
import { type StaffRecord } from "@/lib/types";
import { useSession } from "@/store/session";

type LoginPhase =
  | { step: "select" }
  | { step: "verify"; staff: StaffRecord }
  | { step: "setup"; staff: StaffRecord }
  | { step: "confirm"; staff: StaffRecord; firstPin: string };

type WizardStep = "backend" | "account" | "staff";

export function LoginScreen() {
  const t = useI18n((s) => s.t);
  const navigate = useNavigate();
  const session = useSession((s) => s.session);
  const setStaff = useSession((s) => s.setStaff);
  const [staff, setStaffList] = useState<StaffRecord[]>([]);
  const [phase, setPhase] = useState<LoginPhase>({ step: "select" });
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  const configured = firebaseConfigured();
  const [wizardStep, setWizardStep] = useState<WizardStep>(
    session ? "staff" : configured ? "account" : "backend",
  );

  useEffect(() => {
    if (session) {
      setWizardStep("staff");
      return;
    }
    setWizardStep(configured ? "account" : "backend");
  }, [session, configured]);

  async function ensureSession(): Promise<void> {
    if (!useSession.getState().session) await startDevSession();
  }

  const loadStaff = useCallback(async () => {
    const all = await pos.listStaff();
    let active = all.filter((s) => s.active);
    if (active.length === 0 && !useSession.getState().session) {
      await startDevSession();
      const seeded = await pos.listStaff();
      active = seeded.filter((s) => s.active);
    }
    setStaffList(active);
  }, []);

  useEffect(() => {
    if (wizardStep !== "staff") return;
    loadStaff().catch(() => setStaffList([]));
  }, [loadStaff, wizardStep]);

  function reset() {
    setPhase({ step: "select" });
    setPin("");
    setError(null);
  }

  async function submitPin() {
    if (phase.step === "verify") {
      const ok = await pos.verifyPin(phase.staff.id, pin);
      if (ok) {
        await ensureSession();
        setStaff(phase.staff.id, phase.staff.name, phase.staff.role);
        navigate("/tabs", { replace: true });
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
      await ensureSession();
      setStaff(phase.staff.id, phase.staff.name, phase.staff.role);
      navigate("/tabs", { replace: true });
    }
  }

  function onDigit(d: string) {
    setError(null);
    setPin((prev) => (prev.length >= 8 ? prev : prev + d));
  }

  usePinKeyboard({
    enabled: wizardStep === "staff" && phase.step !== "select",
    onDigit,
    onBackspace: () => setPin((p) => p.slice(0, -1)),
    onSubmit: () => {
      if (pin.length >= MIN_PIN_LENGTH) void submitPin();
    },
  });

  function roleLabel(role: StaffRecord["role"]): "Manager" | "Cashier" {
    return role === "manager" ? "Manager" : "Cashier";
  }

  function signButton(disabled = false, onClick?: () => void) {
    return (
      <Button
        variant="ghost"
        className="h-auto min-h-12 w-full bg-orange-500 hover:bg-orange-600 text-white py-3 rounded-xl font-bold shadow-lg shadow-orange-200/40 flex items-center justify-center gap-2 transition-all active:scale-[0.98] focus:border-orange-300"
        disabled={disabled}
        onClick={onClick}
      >
        {t("login.signIn")}
      </Button>
    );
  }

  function profileOption(s: StaffRecord) {
    return (
      <Button
        key={s.id}
        variant="ghost"
        className="h-auto min-h-16 w-full items-center justify-between gap-3 whitespace-normal rounded-xl border border-gray-100 bg-white px-4 py-3 text-left text-gray-900 shadow-sm transition-all hover:border-orange-300 hover:bg-orange-50/30 hover:text-gray-900 hover:shadow-md focus:border-orange-300 active:scale-[0.98]"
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
        <span className="flex min-w-0 flex-col items-start gap-0.5">
          <span className="w-full truncate text-base font-medium text-gray-900">
            {s.name}
          </span>
          <span className="text-[10px] uppercase tracking-wider text-gray-500">
            {roleLabel(s.role)}
          </span>
        </span>
        {!s.pinSet && (
          <span className="shrink-0 rounded-full bg-amber-50 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-600">
            {t("staff.needPin")}
          </span>
        )}
      </Button>
    );
  }

  function loginShell(content: ReactNode) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center overflow-y-auto bg-linear-to-br from-orange-50 to-white p-6">
        <div className="flex max-h-[calc(100dvh-3rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-xl">
          <div className="shrink-0 bg-[#f8ebdc] px-8 py-6 text-center">
            <img
              src="/rdz-pos-mascot-concept.webp"
              alt="RDZ POS"
              className="mx-auto mb-3 h-44 w-auto [mask-image:linear-gradient(to_bottom,black_85%,transparent)]"
            />
            <span className="mb-2 block w-full text-2xl font-bold text-gray-900">
              RDZ POS — {t("login.welcome")}
            </span>
            <p className="w-full text-sm text-gray-400">{t("login.subtitle")}</p>
          </div>

          {content}

          <div className="flex shrink-0 items-center justify-center border-t border-gray-100 bg-gray-50 px-8 py-4">
            <p className="w-full text-center text-[11px] text-gray-400">
              {t("login.footer")}
            </p>
          </div>
        </div>
      </div>
    );
  }

  function loginForm(children: ReactNode, compact = false) {
    return (
      <div
        className={`flex min-h-0 flex-1 flex-col justify-start ${
          compact ? "gap-4 overflow-y-auto p-6" : "gap-5 overflow-hidden p-8"
        }`}
      >
        {children}
      </div>
    );
  }

  function pinStatus() {
    const pinSlots = Math.max(pin.length, MIN_PIN_LENGTH);

    return (
      <div className="flex flex-col items-center gap-2.5">
        <div className="flex justify-center gap-2 text-2xl tracking-widest text-gray-500">
          {Array.from({ length: pinSlots }).map((_, index) => (
            <span key={index}>{index < pin.length ? "•" : "○"}</span>
          ))}
        </div>

        {error !== null ? (
          <p className="text-center text-sm font-medium text-destructive">{error}</p>
        ) : (
          <p className="text-center text-[10px] text-gray-400">
            {t("login.pinHint")}
          </p>
        )}
      </div>
    );
  }

  function profileGroup() {
    return (
      <div className="flex min-h-0 flex-col">
        <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-gray-500">
          {t("login.selectProfile")}
        </span>

        {staff.length === 0 ? (
          <Button
            variant="outline"
            className="h-auto min-h-16 w-full whitespace-normal rounded-xl border border-gray-200 bg-white py-3 text-gray-500"
          >
            {t("staff.noStaff")}
          </Button>
        ) : (
          <div className="flex max-h-[min(24rem,calc(100dvh-20rem))] flex-col gap-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
            {staff.map(profileOption)}
          </div>
        )}
      </div>
    );
  }

  function selectedProfile(s: StaffRecord) {
    return (
      <Button
        variant="ghost"
        className="h-auto min-h-16 w-full items-center justify-between gap-3 whitespace-normal rounded-xl border border-gray-200 bg-white px-4 py-3 text-left text-gray-900 shadow-md transition-all hover:border-orange-300 hover:bg-orange-50/30 hover:shadow-md"
        onClick={reset}
      >
        <span className="min-w-0 truncate text-base font-medium">{s.name}</span>
        <span className="shrink-0 rounded-full bg-gray-50 px-2.5 py-1 text-[10px] uppercase tracking-wider text-gray-500">
          {roleLabel(s.role)}
        </span>
      </Button>
    );
  }

  if (wizardStep === "backend") {
    return loginShell(
      loginForm(
        <>
          <div className="text-center">
            <span className="mb-1 block text-lg font-bold text-gray-900">
              Connect to Easy2Bill
            </span>
            <p className="text-sm text-gray-400">
              Enter the backend project id to link this terminal, or continue
              offline and connect later from Settings.
            </p>
          </div>
          <BackendFormCard />
          <Button
            variant="outline"
            className="h-auto w-full py-3 rounded-xl text-gray-600"
            onClick={() => void startDevSession()}
          >
            Continue offline (dev mode)
          </Button>
        </>,
        true,
      ),
    );
  }

  if (wizardStep === "account") {
    return loginShell(
      loginForm(
        <>
          <div className="text-center">
            <span className="mb-1 block text-lg font-bold text-gray-900">
              Terminal sign-in
            </span>
            <p className="text-sm text-gray-400">
              Sign in with your company-scoped Easy2Bill account to load the
              roster and start syncing.
            </p>
          </div>
          <AccountSection />
          <Button
            variant="outline"
            className="h-auto w-full py-3 rounded-xl text-gray-600"
            onClick={() => void startDevSession()}
          >
            Continue offline (dev mode)
          </Button>
        </>,
        true,
      ),
    );
  }

  if (phase.step === "select") {
    return loginShell(loginForm(profileGroup()));
  }

  return loginShell(
    loginForm(
      <>
        {selectedProfile(phase.staff)}
        {pinStatus()}
        <PinPad
          onDigit={onDigit}
          onBackspace={() => setPin((p) => p.slice(0, -1))}
        />
        {signButton(pin.length < MIN_PIN_LENGTH, () => void submitPin())}
      </>,
      true,
    ),
  );
}
