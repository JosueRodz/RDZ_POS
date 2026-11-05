import {
  DEFAULT_EMULATOR_HOST,
  DEFAULT_EMULATOR_PORT,
  type ConnectorConfig,
  type ConnectorEnvironment,
} from "./model";

const DISCOVERY_TIMEOUT_MS = 8_000;

export class DiscoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiscoveryError";
  }
}

interface InitJson {
  apiKey?: unknown;
  authDomain?: unknown;
  projectId?: unknown;
  appId?: unknown;
}

function initUrl(projectId: string): string {
  return `https://${projectId}.firebaseapp.com/__/firebase/init.json`;
}

/** Auto-discover the Firebase web config for a project via the Hosting
 * `__/firebase/init.json` endpoint. Requires Firebase Hosting to be enabled on
 * the project; callers should offer manual config paste as the fallback. */
export async function discoverConfig(
  projectIdInput: string,
  environment: ConnectorEnvironment = "production",
): Promise<ConnectorConfig> {
  const projectId = projectIdInput.trim();
  if (!/^[a-z0-9-]{6,63}$/.test(projectId)) {
    throw new DiscoveryError(
      "That does not look like a Firebase project id (lowercase letters, digits, dashes).",
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(initUrl(projectId), { signal: controller.signal });
  } catch {
    throw new DiscoveryError(
      `Could not reach ${projectId}.firebaseapp.com. Enable Firebase Hosting on the project or paste the full web config manually.`,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new DiscoveryError(
      `Config discovery failed (HTTP ${response.status}). Firebase Hosting may not be enabled for this project - paste the full web config manually.`,
    );
  }

  let data: InitJson;
  try {
    data = (await response.json()) as InitJson;
  } catch {
    throw new DiscoveryError(
      "The discovery response was not valid JSON. Paste the full web config manually.",
    );
  }

  const apiKey = typeof data.apiKey === "string" ? data.apiKey : "";
  const appId = typeof data.appId === "string" ? data.appId : "";
  if (!apiKey || !appId) {
    throw new DiscoveryError(
      "The discovery response is missing apiKey/appId. Paste the full web config manually.",
    );
  }

  return {
    environment,
    apiKey,
    authDomain:
      typeof data.authDomain === "string" && data.authDomain
        ? data.authDomain
        : `${projectId}.firebaseapp.com`,
    projectId,
    appId,
    emulatorHost: DEFAULT_EMULATOR_HOST,
    emulatorPort: DEFAULT_EMULATOR_PORT,
    savedAt: Date.now(),
  };
}
