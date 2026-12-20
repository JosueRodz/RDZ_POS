import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EMULATOR_HOST, DEFAULT_EMULATOR_PORT, type ConnectorConfig } from "@/lib/connector/model";
import {
  applyConnectorConfig,
  configSource,
  firebaseConfigured,
  resolveConfig,
} from "./config";

const connector: ConnectorConfig = {
  environment: "production",
  apiKey: "connector-key",
  authDomain: "connector-proj.firebaseapp.com",
  projectId: "connector-proj",
  appId: "connector-app",
  emulatorHost: DEFAULT_EMULATOR_HOST,
  emulatorPort: DEFAULT_EMULATOR_PORT,
  savedAt: 0,
};

afterEach(() => {
  applyConnectorConfig(null);
  vi.unstubAllEnvs();
});

describe("config resolution order", () => {
  it("falls back to baked Easy2Bill production with neither connector nor env", () => {
    expect(configSource()).toBe("baked");
    expect(resolveConfig().projectId).toBe("easybill-6cb8a");
    expect(firebaseConfigured()).toBe(true);
  });

  it("uses build-time env config when no connector is applied", () => {
    vi.stubEnv("VITE_FIREBASE_API_KEY", "env-key");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "env-proj");
    expect(configSource()).toBe("env");
    expect(resolveConfig()?.apiKey).toBe("env-key");
  });

  it("saved connector overrides env config", () => {
    vi.stubEnv("VITE_FIREBASE_API_KEY", "env-key");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "env-proj");
    applyConnectorConfig(connector);
    expect(configSource()).toBe("connector");
    expect(resolveConfig()).toEqual({
      apiKey: "connector-key",
      authDomain: "connector-proj.firebaseapp.com",
      projectId: "connector-proj",
      appId: "connector-app",
    });
    expect(firebaseConfigured()).toBe(true);
  });

  it("clearing the connector falls back to env", () => {
    vi.stubEnv("VITE_FIREBASE_API_KEY", "env-key");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "env-proj");
    applyConnectorConfig(connector);
    applyConnectorConfig(null);
    expect(configSource()).toBe("env");
  });
});
