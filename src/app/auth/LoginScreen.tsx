import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { MIN_PIN_LENGTH, PinPad } from "./StaffGateScreen";
import loginWelcomeUrl from "@/assets/rdz-pos-login-welcome-v2.jpg";
import { PairingWipeDialog } from "./PairingWipeDialog";
import { useI18n } from "@/lib/i18n";
import { usePinKeyboard } from "@/lib/hooks/usePinKeyboard";
import { pos } from "@/lib/tauri";
import { type StaffRecord } from "@/lib/types";
import { useSession } from "@/store/session";

type LoginPhase =
  | { step: "select" }
  | { step: "verify"; staff: StaffRecord }
  | { step: "setup"; staff: StaffRecord }
  | { step: "confirm"; staff: StaffRecord; firstPin: string };

export function LoginScreen() {
  const t = useI18n((s) => s.t);
  const navigate = useNavigate();
  const session = useSession((s) => s.session);
  const setStaff = useSession((s) => s.setStaff);
  const [staff, setStaffList] = useState<StaffRecord[]>([]);
  const [staffLoaded, setStaffLoaded] = useState(false);
  const [fmName, setFmName] = useState("");
  const [fmCreating, setFmCreating] = useState(false);
  const [phase, setPhase] = useState<LoginPhase>({ step: "select" });
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Pairing is the only authentication: no session yet → pairing form;
  // paired session → staff profile/PIN flow below.
  const wizardStep = session ? "staff" : "pairing";
  const [pairCompanyId, setPairCompanyId] = useState("");
  const [pairCode, setPairCode] = useState("");
  const [pairingBusy, setPairingBusy] = useState(false);
  const [wipeOpen, setWipeOpen] = useState(false);

  async function finishPairing(wipe: boolean) {
    setPairingBusy(true);
    setError(null);
    try {
      const bootstrap = await import("@/lib/session/bootstrap");
      await bootstrap.completePairing(wipe);
      setWipeOpen(false);
      // Session is set by startPairedSession → staff flow renders next.
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairingBusy(false);
    }
  }

  async function onPair() {
    if (pairingBusy) return;
    setPairingBusy(true);
    setError(null);
    try {
      const bootstrap = await import("@/lib/session/bootstrap");
      const { needsWipePrompt } = await bootstrap.beginPairing(pairCompanyId, pairCode);
      if (needsWipePrompt) {
        setWipeOpen(true);
        return;
      }
      await bootstrap.completePairing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairingBusy(false);
    }
  }

  const loadStaff = useCallback(async () => {
    try {
      const all = await pos.listStaff();
      setStaffList(all.filter((s) => s.active));
    } finally {
      setStaffLoaded(true);
    }
  }, []);

  async function createFirstManager() {
    const name = fmName.trim();
    if (!name || fmCreating) return;
    setFmCreating(true);
    try {
      const created = await pos.upsertStaff({
        id: null,
        name,
        role: "manager",
        active: true,
        pin: null,
      });
      setStaffList((prev) => [...prev, created]);
      setError(null);
      setPin("");
      setPhase({ step: "setup", staff: created });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFmCreating(false);
    }
  }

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
      <div className="flex min-h-dvh w-full items-center justify-center overflow-y-auto bg-linear-to-br from-orange-50 to-white p-4 sm:p-6">
        <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-xl md:flex-row">
          <div className="relative h-56 shrink-0 overflow-hidden bg-[#f8ebdc] sm:h-64 md:h-auto md:w-2/5">
            <img
              src={loginWelcomeUrl}
              alt="RDZ POS"
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
          </div>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="shrink-0 px-6 pt-6 text-center">
              <span className="block text-2xl font-bold text-gray-900">
                RDZ POS — {t("login.welcome")}
              </span>
              <p className="mt-1 w-full text-sm text-gray-400">{t("login.subtitle")}</p>
            </div>
            {content}
            <div className="shrink-0 border-t border-gray-100 bg-gray-50 px-6 py-3">
              <p className="text-center text-[11px] text-gray-400">
                {t("login.footer", { year: new Date().getFullYear() })}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function loginForm(children: ReactNode, compact = false) {
    return (
      <div
        className={`flex min-h-0 flex-1 flex-col justify-start ${
          compact ? "gap-4 overflow-y-auto p-6" : "gap-4 overflow-y-auto p-6"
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

  if (wizardStep === "pairing") {
    return loginShell(
      loginForm(
        <>
          <div className="text-center">
            <span className="mb-1 block text-lg font-bold text-gray-900">
              {t("pairing.title")}
            </span>
            <p className="text-sm text-gray-400">{t("pairing.desc")}</p>
          </div>
          <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
            {t("pairing.companyId")}
            <input
              autoFocus
              type="text"
              value={pairCompanyId}
              onChange={(e) => setPairCompanyId(e.target.value)}
              className="h-11 w-full px-3 rounded-lg border border-gray-200 bg-gray-50 font-mono focus:bg-white focus:border-orange-300 outline-none"
              autoComplete="off"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
            {t("pairing.code")}
            <input
              type="text"
              inputMode="numeric"
              value={pairCode}
              onChange={(e) => setPairCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="h-11 w-full px-3 rounded-lg border border-gray-200 bg-gray-50 font-mono text-center text-lg tracking-[0.3em] focus:bg-white focus:border-orange-300 outline-none"
              maxLength={6}
              autoComplete="one-time-code"
            />
          </label>
          {error ? <p className="text-center text-sm font-medium text-destructive">{error}</p> : null}
          <Button
            className="h-auto w-full bg-orange-500 hover:bg-orange-600 text-white py-3 rounded-xl font-bold shadow-lg shadow-orange-200/40 disabled:opacity-50"
            disabled={pairingBusy || !pairCompanyId.trim() || pairCode.length !== 6}
            onClick={() => void onPair()}
          >
            {pairingBusy ? t("pairing.pairing") : t("pairing.pairButton")}
          </Button>
          <p className="text-center text-xs text-gray-400">{t("pairing.hint")}</p>
          <PairingWipeDialog
            open={wipeOpen}
            busy={pairingBusy}
            onWipe={() => void finishPairing(true)}
            onKeep={() => void finishPairing(false)}
          />
        </>,
        true,
      ),
    );
  }

  if (phase.step === "select" && staffLoaded && staff.length === 0 && session && !session.devMode) {
    return loginShell(
      loginForm(
        <>
          <div className="text-center">
            <span className="mb-1 block text-lg font-bold text-gray-900">{t("login.firstManagerTitle")}</span>
            <p className="text-sm text-gray-400">{t("login.firstManagerDesc")}</p>
          </div>
          <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
            {t("login.managerName")}
            <input
              autoFocus
              type="text"
              value={fmName}
              onChange={(e) => setFmName(e.target.value)}
              className="h-11 w-full px-3 rounded-lg border border-gray-200 bg-gray-50 focus:bg-white focus:border-orange-300 outline-none"
              maxLength={60}
            />
          </label>
          {error ? <p className="text-center text-sm font-medium text-destructive">{error}</p> : null}
          <Button
            className="h-auto w-full bg-orange-500 hover:bg-orange-600 text-white py-3 rounded-xl font-bold shadow-lg shadow-orange-200/40 disabled:opacity-50"
            disabled={!fmName.trim() || fmCreating}
            onClick={() => void createFirstManager()}
          >
            {t("login.createManager")}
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
