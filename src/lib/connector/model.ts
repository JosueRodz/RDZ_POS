export const CONNECTOR_ENVIRONMENTS = ["production", "staging", "emulator"] as const;

export type ConnectorEnvironment = (typeof CONNECTOR_ENVIRONMENTS)[number];

export const CONNECTOR_KEY = "connector:v1";
export const DEFAULT_EMULATOR_HOST = "127.0.0.1";
export const DEFAULT_EMULATOR_PORT = 8080;

export interface ConnectorConfig {
  environment: ConnectorEnvironment;
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  emulatorHost: string;
  emulatorPort: number;
  /** Easy2Bill web origin for pairing/token endpoints (optional override). */
  apiBaseUrl?: string;
  savedAt: number;
}

export function isConnectorEnvironment(value: unknown): value is ConnectorEnvironment {
  return (
    typeof value === "string" &&
    (CONNECTOR_ENVIRONMENTS as readonly string[]).includes(value)
  );
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function clampPort(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
    return DEFAULT_EMULATOR_PORT;
  }
  return parsed;
}

/** Parse a persisted connector payload. Returns null for missing, malformed,
 * or incomplete configs so callers fall back to env config. */
export function parseConnectorConfig(raw: string | null): ConnectorConfig | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    const apiKey = nonEmptyString(data.apiKey);
    const projectId = nonEmptyString(data.projectId);
    const appId = nonEmptyString(data.appId);
    if (!apiKey || !projectId || !appId) return null;
    const authDomain =
      nonEmptyString(data.authDomain) ?? `${projectId}.firebaseapp.com`;
    return {
      environment: isConnectorEnvironment(data.environment)
        ? data.environment
        : "production",
      apiKey,
      authDomain,
      projectId,
      appId,
      emulatorHost: nonEmptyString(data.emulatorHost) ?? DEFAULT_EMULATOR_HOST,
      emulatorPort: clampPort(data.emulatorPort),
      apiBaseUrl: nonEmptyString(data.apiBaseUrl) ?? undefined,
      savedAt: typeof data.savedAt === "number" ? data.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function serializeConnectorConfig(config: ConnectorConfig): string {
  return JSON.stringify(config);
}

export function connectorConfigFingerprint(config: ConnectorConfig): string {
  return [
    config.environment,
    config.projectId,
    config.apiKey,
    config.appId,
    config.authDomain,
  ].join("|");
}
