import {
  DEFAULT_EMULATOR_HOST,
  DEFAULT_EMULATOR_PORT,
  isConnectorEnvironment,
  type ConnectorConfig,
  type ConnectorEnvironment,
} from "./model";

export interface ConnectorForm {
  environment: ConnectorEnvironment;
  mode: "discover" | "manual";
  projectId: string;
  apiKey: string;
  authDomain: string;
  appId: string;
  emulatorHost: string;
  emulatorPort: string;
}

export const EMPTY_FORM: ConnectorForm = {
  environment: "production",
  mode: "discover",
  projectId: "",
  apiKey: "",
  authDomain: "",
  appId: "",
  emulatorHost: DEFAULT_EMULATOR_HOST,
  emulatorPort: String(DEFAULT_EMULATOR_PORT),
};

export function formFromConfig(config: ConnectorConfig): ConnectorForm {
  return {
    environment: config.environment,
    mode: "manual",
    projectId: config.projectId,
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    appId: config.appId,
    emulatorHost: config.emulatorHost,
    emulatorPort: String(config.emulatorPort),
  };
}

export const PROJECT_ID_PATTERN = /^[a-z0-9-]{6,63}$/;

/** Validate the manual fields (also used after discovery filled them). */
export function buildConnectorConfig(
  form: ConnectorForm,
  savedAt: number,
): { config: ConnectorConfig } | { error: string } {
  if (!isConnectorEnvironment(form.environment)) {
    return { error: "Choose a valid environment" };
  }
  const projectId = form.projectId.trim();
  if (!PROJECT_ID_PATTERN.test(projectId)) {
    return {
      error: "Project id must be lowercase letters, digits, or dashes (6-63 chars)",
    };
  }
  const apiKey = form.apiKey.trim();
  const appId = form.appId.trim();
  if (!apiKey || !appId) {
    return { error: "apiKey and appId are required - fetch the config or fill them manually" };
  }
  const parsedPort = Number(form.emulatorPort.trim());
  const emulatorPort =
    Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535
      ? parsedPort
      : DEFAULT_EMULATOR_PORT;
  return {
    config: {
      environment: form.environment,
      apiKey,
      authDomain: form.authDomain.trim() || `${projectId}.firebaseapp.com`,
      projectId,
      appId,
      emulatorHost: form.emulatorHost.trim() || DEFAULT_EMULATOR_HOST,
      emulatorPort,
      savedAt,
    },
  };
}
