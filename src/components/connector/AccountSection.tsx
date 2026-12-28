import { useEffect, useState } from "react";
import { Link2, Unplug } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { configSource } from "@/lib/firebase/config";
import { decodeLeasePayload, loadStoredPairing, type StoredPairing } from "@/lib/pos/pairing";
import { PairingWipeDialog } from "@/app/auth/PairingWipeDialog";
import { useSession } from "@/store/session";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm font-mono";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD =
  "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

/**
 * Terminal pairing status + re-pair/unpair (Settings → System session actions).
 * Pairing is the only authentication — there is no email/password here.
 */
export function AccountSection() {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const [pairing, setPairing] = useState<StoredPairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [unpairOpen, setUnpairOpen] = useState(false);
  const [repairOpen, setRepairOpen] = useState(false);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [companyId, setCompanyId] = useState("");
  const [code, setCode] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await loadStoredPairing();
      if (!cancelled) setPairing(stored);
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.companyId]);

  const lease = decodeLeasePayload(pairing?.lease ?? null);
  const leaseValidUntil = lease?.validUntil
    ? new Date(lease.validUntil).toLocaleString(locale === "es" ? "es" : "en")
    : null;

  async function finishRepair(wipe: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const bootstrap = await import("@/lib/session/bootstrap");
      const paired = await bootstrap.completePairing(wipe);
      setPairing(await loadStoredPairing());
      setRepairOpen(false);
      setWipeOpen(false);
      setCode("");
      toast.success(
        t("pairing.pairedSuccess", { name: paired.companyName || paired.companyId }),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onRepair() {
    if (busy || !companyId.trim() || code.length !== 6) return;
    setBusy(true);
    try {
      const bootstrap = await import("@/lib/session/bootstrap");
      const { needsWipePrompt } = await bootstrap.beginPairing(companyId, code);
      if (needsWipePrompt) {
        setWipeOpen(true);
        return;
      }
      await finishRepair(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onUnpair() {
    if (busy) return;
    setBusy(true);
    try {
      const bootstrap = await import("@/lib/session/bootstrap");
      await bootstrap.clearPairedSession();
      setUnpairOpen(false);
      setPairing(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <div className={SECTION_CARD}>
      <h2 className="text-lg font-bold text-gray-900 mb-4">{t("pairing.panelTitle")}</h2>

      <div className="space-y-3 text-sm mb-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500">{t("connector.backend")}</span>
          <span className="font-bold text-gray-800">
            {configSource() === "connector"
              ? t("connector.savedConnector")
              : t("connector.buildConfig")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-gray-500">{t("pairing.status")}</span>
          <span className="font-bold text-gray-800">
            {pairing?.token
              ? t("pairing.pairedTo", { name: session?.companyName || pairing.companyId })
              : t("pairing.notPaired")}
          </span>
        </div>
        {pairing?.token ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-gray-500">{t("pairing.companyId")}</span>
              <span className="font-mono font-bold text-gray-800 truncate">{pairing.companyId}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-gray-500">{t("pairing.locationId")}</span>
              <span className="font-mono font-bold text-gray-800 truncate">{pairing.locationId}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-gray-500">{t("pairing.terminalId")}</span>
              <span className="font-mono font-bold text-gray-800 truncate">{pairing.terminalId}</span>
            </div>
            {leaseValidUntil ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-gray-500">{t("pairing.leaseValidUntil")}</span>
                <span className="font-bold text-gray-800">{leaseValidUntil}</span>
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => setRepairOpen((v) => !v)}
          className="h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2"
        >
          <Link2 className="w-4 h-4" /> {t("pairing.repair")}
        </Button>
        {pairing?.token ? (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => setUnpairOpen(true)}
            className="h-auto px-3 py-2 rounded-lg text-red-600 hover:bg-red-50 flex items-center gap-2"
          >
            <Unplug className="w-4 h-4" /> {t("pairing.unpair")}
          </Button>
        ) : null}
      </div>

      {repairOpen ? (
        <div className="space-y-3 mt-4">
          <div>
            <label className={LABEL_CLASS}>{t("pairing.companyId")}</label>
            <input
              type="text"
              value={companyId}
              onChange={(event) => setCompanyId(event.target.value)}
              className={FIELD_CLASS}
              autoComplete="off"
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>{t("pairing.code")}</label>
            <input
              type="text"
              inputMode="numeric"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              className={`${FIELD_CLASS} text-center text-lg tracking-[0.3em]`}
              maxLength={6}
              autoComplete="one-time-code"
            />
          </div>
          <Button
            onClick={() => void onRepair()}
            disabled={busy || !companyId.trim() || code.length !== 6}
            className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50"
          >
            {busy ? t("pairing.pairing") : t("pairing.pairButton")}
          </Button>
        </div>
      ) : null}

      <PairingWipeDialog
        open={wipeOpen}
        busy={busy}
        onWipe={() => void finishRepair(true)}
        onKeep={() => void finishRepair(false)}
      />

      <ConfirmDialog
        open={unpairOpen}
        title={t("pairing.unpairTitle")}
        description={t("pairing.unpairDesc")}
        confirmLabel={t("pairing.unpair")}
        destructive
        pending={busy}
        onOpenChange={setUnpairOpen}
        onConfirm={() => void onUnpair()}
      />
    </div>
  );
}
