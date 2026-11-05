import { describe, expect, it } from "vitest";
import {
  EMPTY_FORM,
  buildConnectorConfig,
  formFromConfig,
} from "./form";
import type { ConnectorConfig } from "./model";

const saved: ConnectorConfig = {
  environment: "emulator",
  apiKey: "k",
  authDomain: "p.firebaseapp.com",
  projectId: "p-123456",
  appId: "a",
  emulatorHost: "127.0.0.1",
  emulatorPort: 8080,
  savedAt: 5,
};

describe("buildConnectorConfig", () => {
  it("rejects malformed project ids", () => {
    const result = buildConnectorConfig(
      { ...EMPTY_FORM, projectId: "Bad Id!", apiKey: "k", appId: "a" },
      0,
    );
    expect("error" in result).toBe(true);
  });

  it("requires apiKey and appId", () => {
    const result = buildConnectorConfig(
      { ...EMPTY_FORM, projectId: "good-proj-1", apiKey: "", appId: "" },
      0,
    );
    expect("error" in result).toBe(true);
  });

  it("defaults auth domain and clamps bad ports", () => {
    const result = buildConnectorConfig(
      {
        ...EMPTY_FORM,
        projectId: "good-proj-1",
        apiKey: "k",
        appId: "a",
        authDomain: "",
        emulatorPort: "80",
      },
      42,
    );
    if ("error" in result) throw new Error("unexpected");
    expect(result.config.authDomain).toBe("good-proj-1.firebaseapp.com");
    expect(result.config.emulatorPort).toBe(8080);
    expect(result.config.savedAt).toBe(42);
  });

  it("round-trips a saved config through the form", () => {
    const result = buildConnectorConfig(formFromConfig(saved), 5);
    if ("error" in result) throw new Error("unexpected");
    expect(result.config).toEqual(saved);
  });
});
