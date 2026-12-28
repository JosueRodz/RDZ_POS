import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";

/**
 * Shown after a successful code exchange when the new location differs from
 * the location this terminal's local data belongs to (spec §8 step 3).
 */
export function PairingWipeDialog({
  open,
  busy,
  onWipe,
  onKeep,
}: {
  open: boolean;
  busy: boolean;
  onWipe: () => void;
  onKeep: () => void;
}) {
  const t = useI18n((s) => s.t);
  return (
    <Dialog open={open} onOpenChange={() => undefined}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("pairing.wipeTitle")}</DialogTitle>
          <DialogDescription>{t("pairing.wipeDesc")}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" disabled={busy} onClick={onKeep}>
            {t("pairing.keepData")}
          </Button>
          <Button
            disabled={busy}
            onClick={onWipe}
            className="bg-red-600 hover:bg-red-700 text-white font-bold disabled:opacity-50"
          >
            {t("pairing.wipeData")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
