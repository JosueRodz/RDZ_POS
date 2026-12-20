import { getAuthInstance } from "@/lib/firebase/auth";
import { configSource, resolveConfig } from "@/lib/firebase/config";
import { getConnectorConfig } from "@/lib/firebase/config";
import { isTauri, pos } from "@/lib/tauri";
import { useI18n } from "@/lib/i18n";
import { AccountSection } from "@/components/connector/AccountSection";
import { BackendFormCard } from "@/components/connector/BackendFormCard";
import { useSync } from "@/store/sync";
import { useCallback, useEffect, useState } from "react";

const SECTION_CARD =
  "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

export function ConnectionSummaryCard() {
  const t = useI18n((s) => s.t);
  const [summary, setSummary] = useState({ pending: 0, failed: 0, synced: 0 });
  const syncStatus = useSync((s) => s.status);
  const lastSyncAt = useSync((s) => s.lastSyncAt);

  const refreshSummary = useCallback(() => {
    pos
      .outboxSummary()
      .then(setSummary)
      .catch(() => {
        /* non-tauri environments */
      });
  }, []);

  useEffect(() => {
    refreshSummary();
  }, [refreshSummary, syncStatus, lastSyncAt]);

  const source = configSource();
  const appliedConfig = resolveConfig();
  const applied = getConnectorConfig();

  return (
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">{t("connector.statusTitle")}</h2>
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">{t("connector.applied")}</span>
            <span className="font-bold text-gray-800">
              {source === "connector"
                ? `${t("connector.savedConnector")} · ${appliedConfig?.projectId}`
                : source === "env" || source === "baked"
                  ? `${t("connector.buildConfig")} · ${appliedConfig?.projectId}`
                  : t("connector.notConfigured")}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">{t("connector.environment")}</span>
            <span className="font-bold text-gray-800 capitalize">
              {applied?.environment ?? (source === "baked" ? "production" : "--")}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">{t("connector.account")}</span>
            <span className="font-bold text-gray-800 truncate">
              {getAuthInstance()?.currentUser?.email ?? t("connector.notSignedIn")}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">{t("connector.sync")}</span>
            <span className="font-bold text-gray-800">
              {syncStatus} · {summary.pending} {t("settings.pending")} ·{" "}
              {summary.failed} {t("settings.failed")} · {summary.synced} {t("settings.synced")}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">{t("connector.lastSync")}</span>
            <span className="font-bold text-gray-800">
              {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : t("settings.never")}
            </span>
          </div>
          {!isTauri() ? (
            <p className="text-xs text-gray-400">
              {t("settings.desktopOnly")}
            </p>
          ) : null}
        </div>
      </div>
  );
}

export function ConnectorSection() {
  return (
    <section className="space-y-6">
      <ConnectionSummaryCard />
      <BackendFormCard />
      <AccountSection />
    </section>
  );
}
