import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PinPad, MIN_PIN_LENGTH } from "@/app/auth/StaffGateScreen";
import { verifyManagerIdentity } from "@/lib/auth/manager";
import { usePinKeyboard } from "@/lib/hooks/usePinKeyboard";

export interface ManagerPinPromptProps {
  open: boolean;
  title?: string;
  description?: string;
  onOpenChange: (open: boolean) => void;
  onVerified: (pin: string, managerId: string) => void;
}

export function ManagerPinPrompt({
  open,
  title,
  description,
  onOpenChange,
  onVerified,
}: ManagerPinPromptProps) {
  const t = useI18n((s) => s.t);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function reset() {
    setPin("");
    setError(null);
    setPending(false);
  }

  async function submit() {
    setPending(true);
    setError(null);
    try {
      const manager = await verifyManagerIdentity(pin);
      if (!manager) {
        setError(t("manager.wrongPin"));
        setPin("");
        return;
      }
      const verifiedPin = pin;
      reset();
      onVerified(verifiedPin, manager.id);
    } catch {
      setError(t("manager.couldNotVerify"));
    } finally {
      setPending(false);
    }
  }

  function onDigit(digit: string) {
    setError(null);
    setPin((prev) => (prev.length >= 8 ? prev : prev + digit));
  }

  usePinKeyboard({
    enabled: open,
    onDigit,
    onBackspace: () => setPin((prev) => prev.slice(0, -1)),
    onSubmit: () => {
      if (!pending && pin.length >= MIN_PIN_LENGTH) void submit();
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title ?? t("manager.title")}</DialogTitle>
          <DialogDescription>{description ?? t("manager.description")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex justify-center gap-2 text-2xl tracking-widest text-gray-500">
            {Array.from({ length: Math.max(pin.length, MIN_PIN_LENGTH) }).map(
              (_, index) => (
                <span key={index}>{index < pin.length ? "*" : "_"}</span>
              ),
            )}
          </div>
          {error ? (
            <p className="text-center text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <PinPad
            onDigit={onDigit}
            onBackspace={() => setPin((prev) => prev.slice(0, -1))}
          />
          <Button
            className="h-11"
            disabled={pending || pin.length < MIN_PIN_LENGTH}
            onClick={() => void submit()}
          >
            {pending ? t("common.verifying") : t("common.authorize")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
