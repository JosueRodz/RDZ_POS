import { initializeApp, type FirebaseApp } from "firebase/app";
import type { ConnectorConfig } from "@/lib/connector/model";

export interface ResolvedFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

let app: FirebaseApp | null = null;
let connectorConfig: ConnectorConfig | null = null;

/** Applied once at startup (restart-to-apply): a saved connector overrides
 * build-time env config. */
export function applyConnectorConfig(config: ConnectorConfig | null): void {
  connectorConfig = config;
}

export function getConnectorConfig(): ConnectorConfig | null {
  return connectorConfig;
}

function envConfig(): ResolvedFirebaseConfig | null {
  const env = import.meta.env;
  const apiKey = env.VITE_FIREBASE_API_KEY as string | undefined;
  const projectId = env.VITE_FIREBASE_PROJECT_ID as string | undefined;
  if (!apiKey || !projectId) return null;
  return {
    apiKey,
    authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined) ?? "",
    projectId,
    appId: (env.VITE_FIREBASE_APP_ID as string | undefined) ?? "",
  };
}

/** Resolution order: saved connector -> build-time env -> unconfigured. */
export function resolveConfig(): ResolvedFirebaseConfig | null {
  if (connectorConfig) {
    return {
      apiKey: connectorConfig.apiKey,
      authDomain: connectorConfig.authDomain,
      projectId: connectorConfig.projectId,
      appId: connectorConfig.appId,
    };
  }
  return envConfig();
}

export function configSource(): "connector" | "env" | null {
  if (connectorConfig) return "connector";
  if (envConfig()) return "env";
  return null;
}

export function firebaseConfigured(): boolean {
  return resolveConfig() !== null;
}

export function getFirebaseApp(): FirebaseApp | null {
  const config = resolveConfig();
  if (!config) return null;
  if (!app) app = initializeApp(config);
  return app;
}
