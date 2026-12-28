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

/**
 * Built-in Easy2Bill production config (public Firebase web config — verified
 * against https://easybill-6cb8a.firebaseapp.com/__/firebase/init.json).
 * Packaged terminals always resolve a project, so first-run only needs the
 * Easy2Bill account email + password. Saved connectors (Settings → System →
 * Advanced) and build-time env still override it for staging/emulator/other.
 */
export const BAKED_PRODUCTION_CONFIG: ResolvedFirebaseConfig = {
  apiKey: "AIzaSyBRzCvMAZUHbOKsiedtmOYP0xKj4pVE5j4",
  authDomain: "easybill-6cb8a.firebaseapp.com",
  projectId: "easybill-6cb8a",
  appId: "1:71362460465:web:3e89d802f8dc0b01480e10",
};

/** Resolution order: saved connector -> build-time env -> baked production. */
export function resolveConfig(): ResolvedFirebaseConfig {
  if (connectorConfig) {
    return {
      apiKey: connectorConfig.apiKey,
      authDomain: connectorConfig.authDomain,
      projectId: connectorConfig.projectId,
      appId: connectorConfig.appId,
    };
  }
  return envConfig() ?? BAKED_PRODUCTION_CONFIG;
}

export function configSource(): "connector" | "env" | "baked" {
  if (connectorConfig) return "connector";
  if (envConfig()) return "env";
  return "baked";
}

export function firebaseConfigured(): boolean {
  return resolveConfig() !== null;
}

/**
 * Base URL for Easy2Bill terminal-pairing endpoints:
 * saved connector override -> VITE_EASY2BILL_API_BASE_URL -> production.
 */
export function getApiBaseUrl(): string {
  const raw =
    connectorConfig?.apiBaseUrl ??
    (import.meta.env.VITE_EASY2BILL_API_BASE_URL as string | undefined) ??
    "https://easy2bill.com";
  return raw.replace(/\/+$/, "");
}

export function getFirebaseApp(): FirebaseApp | null {
  const config = resolveConfig();
  if (!config) return null;
  if (!app) app = initializeApp(config);
  return app;
}
