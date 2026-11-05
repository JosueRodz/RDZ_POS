import { getAuthInstance } from "@/lib/firebase/auth";
import { configSource, resolveConfig } from "@/lib/firebase/config";
import { getConnectorConfig } from "@/lib/firebase/config";
import { isTauri, pos } from "@/lib/tauri";
import { AccountSection } from "@/components/connector/AccountSection";
import { BackendFormCard } from "@/components/connector/BackendFormCard";
import { useSync } from "@/store/sync";
import { useCallback, useEffect, useState } from "react";

const SECTION_CARD =
  "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

export function ConnectorSection() {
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
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">Connection Status</h2>
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">Applied config</span>
            <span className="font-bold text-gray-800">
              {source === "connector"
                ? `Saved connector · ${appliedConfig?.projectId}`
                : source === "env"
                  ? `Build config (.env) · ${appliedConfig?.projectId}`
                  : "Not configured (offline / dev mode)"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">Environment</span>
            <span className="font-bold text-gray-800 capitalize">
              {applied?.environment ?? "--"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">Account</span>
            <span className="font-bold text-gray-800 truncate">
              {getAuthInstance()?.currentUser?.email ?? "Not signed in"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">Sync</span>
            <span className="font-bold text-gray-800">
              {syncStatus === "idle" ? "Idle" : syncStatus} · {summary.pending} pending ·{" "}
              {summary.failed} failed · {summary.synced} synced
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-gray-500">Last cloud sync</span>
            <span className="font-bold text-gray-800">
              {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : "never"}
            </span>
          </div>
          {!isTauri() ? (
            <p className="text-xs text-gray-400">
              Connector settings apply in the desktop app.
            </p>
          ) : null}
        </div>
      </div>

      <BackendFormCard />
      <AccountSection />
    </section>
  );
}
