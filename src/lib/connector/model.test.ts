import { describe, expect, it } from "vitest";
import {
  DEFAULT_EMULATOR_HOST,
  DEFAULT_EMULATOR_PORT,
  connectorConfigFingerprint,
  parseConnectorConfig,
  serializeConnectorConfig,
  type ConnectorConfig,
} from "./model";

const valid: ConnectorConfig = {
  environment: "production",
  apiKey: "AIza-demo-key",
  authDomain: "demo-proj.firebaseapp.com",
  projectId: "demo-proj",
  appId: "1:123:web:abc",
  emulatorHost: DEFAULT_EMULATOR_HOST,
  emulatorPort: DEFAULT_EMULATOR_PORT,
  savedAt: 1,
};

describe("parseConnectorConfig", () => {
  it("returns null for missing or malformed payloads", () => {
    expect(parseConnectorConfig(null)).toBeNull();
    expect(parseConnectorConfig("{oops")).toBeNull();
    expect(parseConnectorConfig(JSON.stringify({ projectId: "x" }))).toBeNull();
  });

  it("accepts a complete config", () => {
    expect(parseConnectorConfig(JSON.stringify(valid))).toEqual(valid);
  });

  it("defaults environment, host, and port on partial payloads", () => {
    const parsed = parseConnectorConfig(
      JSON.stringify({ apiKey: "k", projectId: "p", appId: "a" }),
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.environment).toBe("production");
    expect(parsed?.authDomain).toBe("p.firebaseapp.com");
    expect(parsed?.emulatorHost).toBe(DEFAULT_EMULATOR_HOST);
    expect(parsed?.emulatorPort).toBe(DEFAULT_EMULATOR_PORT);
  });

  it("clamps out-of-range emulator ports to the default", () => {
    const parsed = parseConnectorConfig(
      JSON.stringify({ ...valid, emulatorPort: 80 }),
    );
    expect(parsed?.emulatorPort).toBe(DEFAULT_EMULATOR_PORT);
  });

  it("round-trips through serialize", () => {
    expect(parseConnectorConfig(serializeConnectorConfig(valid))).toEqual(valid);
  });
});

describe("connectorConfigFingerprint", () => {
  it("is equal for identical connection settings regardless of savedAt", () => {
    expect(connectorConfigFingerprint(valid)).toBe(
      connectorConfigFingerprint({ ...valid, savedAt: 999 }),
    );
  });

  it("differs when environment or project fields change", () => {
    expect(connectorConfigFingerprint(valid)).not.toBe(
      connectorConfigFingerprint({ ...valid, environment: "staging" }),
    );
    expect(connectorConfigFingerprint(valid)).not.toBe(
      connectorConfigFingerprint({ ...valid, projectId: "other-proj" }),
    );
  });
});
