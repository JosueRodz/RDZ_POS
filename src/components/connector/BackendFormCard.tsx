import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloudOff, Eye, EyeOff, Loader2, PlugZap, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { getConnectorConfig, resolveConfig } from "@/lib/firebase/config";
import {
  connectorConfigFingerprint,
  type ConnectorConfig,
} from "@/lib/connector/model";
import {
  EMPTY_FORM,
  buildConnectorConfig,
  formFromConfig,
  type ConnectorForm,
} from "@/lib/connector/form";
import { discoverConfig, DiscoveryError } from "@/lib/connector/discover";
import { clearConnector, loadConnector, saveConnector } from "@/lib/connector/persist";
import { useSettings } from "@/store/settings";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD =
  "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

const ENVIRONMENTS: { id: ConnectorForm["environment"]; labelKey: "connector.production" | "connector.staging" | "connector.emulator" }[] = [
  { id: "production", labelKey: "connector.production" },
  { id: "staging", labelKey: "connector.staging" },
  { id: "emulator", labelKey: "connector.emulator" },
];

export interface BackendFormCardProps {
  onDirtyChange?: (dirty: boolean) => void;
  onRegisterSave?: (fn: (() => Promise<boolean>) | null) => void;
  hideSave?: boolean;
}

export function BackendFormCard({ onDirtyChange, onRegisterSave, hideSave }: BackendFormCardProps = {}) {
  const t = useI18n((s) => s.t);
  const [saved, setSaved] = useState<ConnectorConfig | null>(null);
  const [baseline, setBaseline] = useState<ConnectorForm>(EMPTY_FORM);
  const [form, setForm] = useState<ConnectorForm>(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const stored = await loadConnector();
      setSaved(stored);
      if (stored) {
        const next = formFromConfig(stored);
        setForm(next);
        setBaseline(next);
      } else {
        const env = resolveConfig();
        const next = env
          ? {
              ...EMPTY_FORM,
              projectId: env.projectId,
              apiKey: env.apiKey,
              appId: env.appId,
              authDomain: env.authDomain,
            }
          : EMPTY_FORM;
        setForm(next);
        setBaseline(next);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const applied = getConnectorConfig();
  const restartPending =
    saved !== null &&
    (applied === null ||
      connectorConfigFingerprint(saved) !== connectorConfigFingerprint(applied));

  async function onDiscover() {
    setDiscovering(true);
    try {
      const discovered = await discoverConfig(form.projectId, form.environment);
      setForm({ ...formFromConfig(discovered), mode: "discover" });
      toast.success(t("connector.configDiscovered"));
    } catch (err) {
      toast.error(err instanceof DiscoveryError ? err.message : String(err));
    } finally {
      setDiscovering(false);
    }
  }

  const dirty = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(baseline),
    [form, baseline],
  );

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  async function onSave(): Promise<boolean> {
    const result = buildConnectorConfig(form, Date.now());
    if ("error" in result) {
      toast.error(result.error);
      return false;
    }
    setSaving(true);
    try {
      await saveConnector(result.config);
      useSettings.getState().markSaved();
      toast.success(t("connector.savedRestart"));
      await refresh();
      return true;
    } catch (err) {
      toast.error(String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  useEffect(() => {
    onRegisterSave?.(() => saveRef.current());
    return () => onRegisterSave?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onRemove() {
    try {
      await clearConnector();
      toast.success(t("connector.removedFallback"));
      await refresh();
    } catch (err) {
      toast.error(String(err));
    }
  }

  return (
    <div className={SECTION_CARD}>
      <h2 className="text-lg font-bold text-gray-900 mb-4">{t("connector.backendTitle")}</h2>

      {loading ? (
        <p className="text-sm text-gray-400">{t("connector.loading")}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 mb-4">
            <div>
              <label className={LABEL_CLASS}>{t("connector.environment")}</label>
              <select
                value={form.environment}
                onChange={(event) =>
                  setForm({
                    ...form,
                    environment: event.target.value as ConnectorForm["environment"],
                  })
                }
                className={FIELD_CLASS}
              >
                {ENVIRONMENTS.map(({ id, labelKey }) => (
                  <option key={id} value={id}>
                    {t(labelKey)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>{t("connector.setupMode")}</label>
              <select
                value={form.mode}
                onChange={(event) =>
                  setForm({ ...form, mode: event.target.value as ConnectorForm["mode"] })
                }
                className={FIELD_CLASS}
              >
                <option value="discover">{t("connector.discoverMode")}</option>
                <option value="manual">{t("connector.manualMode")}</option>
              </select>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-3 mb-4">
            <div className={form.mode === "discover" ? "" : "md:col-span-2"}>
              <label className={LABEL_CLASS}>{t("connector.projectId")}</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={form.projectId}
                  onChange={(event) =>
                    setForm({ ...form, projectId: event.target.value })
                  }
                  className={FIELD_CLASS}
                  placeholder="easy2bill-production"
                />
                {form.mode === "discover" ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="shrink-0 h-auto px-3 rounded-lg border-gray-200"
                    disabled={discovering || !form.projectId.trim()}
                    onClick={() => void onDiscover()}
                  >
                    {discovering ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Search className="w-4 h-4" />
                    )}
                  </Button>
                ) : null}
              </div>
              {form.mode === "discover" ? (
                <p className="text-xs text-gray-400 mt-1.5">
                  {t("connector.discoverHelp", { host: `${form.projectId || "project"}.firebaseapp.com/__/firebase/init.json` })}
                </p>
              ) : null}
            </div>

            {form.mode === "manual" ? (
              <>
                <div>
                  <label className={LABEL_CLASS}>{t("connector.apiKey")}</label>
                  <div className="relative">
                    <input
                      type={showApiKey ? "text" : "password"}
                      value={form.apiKey}
                      onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
                      className={`${FIELD_CLASS} pr-10`}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((v) => !v)}
                      aria-label={showApiKey ? t("connector.hideKey") : t("connector.showKey")}
                      title={showApiKey ? t("connector.hideKey") : t("connector.showKey")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("connector.appId")}</label>
                  <input
                    type="text"
                    value={form.appId}
                    onChange={(event) => setForm({ ...form, appId: event.target.value })}
                    className={FIELD_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("connector.authDomain")}</label>
                  <input
                    type="text"
                    value={form.authDomain}
                    onChange={(event) =>
                      setForm({ ...form, authDomain: event.target.value })
                    }
                    className={FIELD_CLASS}
                    placeholder="<projectId>.firebaseapp.com"
                  />
                </div>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-3 content-start">
                <div>
                  <label className={LABEL_CLASS}>{t("connector.apiKey")}</label>
                  <div className="relative">
                    <input
                      type={showApiKey ? "text" : "password"}
                      value={form.apiKey}
                      readOnly
                      className={`${FIELD_CLASS} pr-10 ${form.apiKey ? "" : "text-gray-400 italic"}`}
                      placeholder={form.apiKey ? "" : t("connector.fillViaDiscover")}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {form.apiKey ? (
                      <button
                        type="button"
                        onClick={() => setShowApiKey((v) => !v)}
                        aria-label={showApiKey ? t("connector.hideKey") : t("connector.showKey")}
                        title={showApiKey ? t("connector.hideKey") : t("connector.showKey")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                      >
                        {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    ) : null}
                  </div>
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("connector.appId")}</label>
                  <input
                    type="text"
                    value={form.appId}
                    readOnly
                    className={`${FIELD_CLASS} ${form.appId ? "" : "text-gray-400 italic"}`}
                    placeholder={form.appId ? "" : t("connector.fillViaDiscover")}
                  />
                </div>
              </div>
            )}
          </div>

          {form.environment === "emulator" ? (
            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className={LABEL_CLASS}>{t("connector.emulatorHost")}</label>
                <input
                  type="text"
                  value={form.emulatorHost}
                  onChange={(event) =>
                    setForm({ ...form, emulatorHost: event.target.value })
                  }
                  className={FIELD_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>{t("connector.emulatorPort")}</label>
                <input
                  type="number"
                  value={form.emulatorPort}
                  onChange={(event) =>
                    setForm({ ...form, emulatorPort: event.target.value })
                  }
                  className={FIELD_CLASS}
                />
              </div>
            </div>
          ) : null}

          <div className="flex items-center gap-3 flex-wrap">
            {!hideSave ? (
              <Button
                onClick={() => void onSave()}
                disabled={saving}
                className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition shadow-md disabled:opacity-50 flex items-center gap-2"
              >
                <PlugZap className="w-4 h-4" />
                {saving ? t("settings.saving") : t("connector.saveConnector")}
              </Button>
            ) : null}
            {saved ? (
              <Button
                variant="ghost"
                onClick={() => void onRemove()}
                className="h-auto px-3 py-2 rounded-lg text-red-600 hover:bg-red-50 flex items-center gap-2"
              >
                <Trash2 className="w-4 h-4" /> {t("connector.removeSaved")}
              </Button>
            ) : null}
          </div>

          {restartPending ? (
            <div className="mt-4 flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-xl p-3">
              <CloudOff className="w-4 h-4 text-amber-600 shrink-0" />
              <p className="text-sm text-amber-800">
                {t("connector.restartToApply")}
              </p>
            </div>
          ) : null}

          <p className="text-xs text-gray-400 mt-4">
            {t("connector.savedValuesNote")}
          </p>
        </>
      )}
    </div>
  );
}
