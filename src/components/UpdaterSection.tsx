import { useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { isTauri } from "@/lib/tauri";
import {
  checkForUpdate,
  currentVersion,
  relaunchApp,
  type UpdaterState,
} from "@/lib/updater";

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  const mb = n / 1024 / 1024;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

export function UpdaterSection() {
  const t = useI18n((s) => s.t);
  const desktop = isTauri();
  const [state, setState] = useState<UpdaterState>({ status: "idle", currentVersion: null });
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [pendingUpdate, setPendingUpdate] = useState<{
    latest: string;
    current: string;
    notes?: string | null;
    downloadAndInstall: (
      onProgress: (downloaded: number, total: number | null) => void,
    ) => Promise<void>;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!desktop) return;
      const v = await currentVersion().catch(() => null);
      if (!cancelled) setState({ status: "idle", currentVersion: v });
    })();
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  async function onCheck() {
    if (!desktop || checking || installing) return;
    setChecking(true);
    setState({ status: "checking" });
    try {
      const found = await checkForUpdate();
      if (!found) {
        const v = await currentVersion().catch(() => null);
        setPendingUpdate(null);
        setState({ status: "uptodate", currentVersion: v ?? "?" });
      } else {
        setPendingUpdate(found);
        setState({
          status: "available",
          currentVersion: found.current,
          latest: found.latest,
          notes: found.notes,
        });
      }
    } catch (err) {
      setPendingUpdate(null);
      const message = err instanceof Error ? err.message : String(err);
      setState({ status: "error", message });
      toast.error(message);
    } finally {
      setChecking(false);
    }
  }

  async function onInstall() {
    if (!pendingUpdate || installing) return;
    setInstalling(true);
    setState({ status: "downloading", latest: pendingUpdate.latest, downloaded: 0, total: null });
    try {
      await pendingUpdate.downloadAndInstall((downloaded, total) => {
        setState({ status: "downloading", latest: pendingUpdate.latest, downloaded, total });
      });
      setState({ status: "installing", latest: pendingUpdate.latest });
      // Give the installer a beat to flush, then relaunch.
      await new Promise((r) => setTimeout(r, 800));
      setState({ status: "ready", latest: pendingUpdate.latest });
      toast.success(t("settings.updateInstalled"));
      await relaunchApp();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setState({ status: "error", message });
      toast.error(message);
    } finally {
      setInstalling(false);
    }
  }

  const versionLine =
    state.status === "idle"
      ? state.currentVersion
        ? t("settings.appVersion", { version: state.currentVersion })
        : t("settings.appVersionUnknown")
      : state.status === "uptodate"
        ? t("settings.appVersion", { version: state.currentVersion })
        : state.status === "available"
          ? `${t("settings.appVersion", { version: state.currentVersion })} → ${state.latest}`
          : state.status === "ready"
            ? t("settings.appVersion", { version: state.latest })
            : null;

  const progress =
    state.status === "downloading"
      ? state.total && state.total > 0
        ? Math.min(100, Math.round((state.downloaded / state.total) * 100))
        : null
      : null;

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="text-sm font-bold text-gray-800">{t("settings.updatesTitle")}</p>
          <p className="text-xs text-gray-400">
            {versionLine ?? t("settings.updatesDesc")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            disabled={!desktop || checking || installing}
            title={desktop ? t("settings.checkUpdatesHelp") : t("settings.desktopOnly")}
            onClick={() => void onCheck()}
            className="h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2 text-gray-700 border-gray-200 hover:bg-gray-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? "animate-spin" : ""}`} />
            {checking ? t("settings.checking") : t("settings.checkUpdates")}
          </Button>
          {(state.status === "available" || state.status === "error") && pendingUpdate ? (
            <Button
              disabled={!desktop || installing}
              onClick={() => void onInstall()}
              className="h-auto px-4 py-2 rounded-lg font-bold flex items-center gap-2 bg-orange-500 text-white hover:bg-orange-600 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              {installing ? t("settings.downloading") : t("settings.installUpdate", { version: pendingUpdate.latest })}
            </Button>
          ) : null}
        </div>
      </div>

      {state.status === "uptodate" ? (
        <p className="text-xs text-green-700 mt-3">✓ {t("settings.upToDate")}</p>
      ) : null}
      {state.status === "available" && state.notes ? (
        <p className="text-xs text-gray-500 mt-3 whitespace-pre-wrap line-clamp-6">{state.notes}</p>
      ) : null}
      {state.status === "downloading" ? (
        <div className="mt-3">
          <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
            {progress !== null ? (
              <div className="h-full bg-orange-500 transition-all" style={{ width: `${progress}%` }} />
            ) : (
              <div className="h-full w-1/3 bg-orange-500 rounded-full animate-pulse" />
            )}
          </div>
          <p className="text-xs text-gray-400 mt-1">
            {t("settings.downloading")} — {formatBytes(state.downloaded)}
            {state.total ? ` / ${formatBytes(state.total)}` : ""}
            {progress !== null ? ` (${progress}%)` : ""}
          </p>
        </div>
      ) : null}
      {state.status === "installing" || state.status === "ready" ? (
        <p className="text-xs text-gray-500 mt-3">{t("settings.installingRestart")}</p>
      ) : null}
      {state.status === "error" ? (
        <p className="text-xs text-red-600 mt-3">{state.message}</p>
      ) : null}
      {!desktop ? <p className="text-xs text-gray-400 mt-3">{t("settings.desktopOnly")}</p> : null}
    </div>
  );
}
