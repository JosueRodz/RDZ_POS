import { describe, expect, it } from "vitest";
import { describeSignInError } from "./errors";

describe("describeSignInError", () => {
  it("maps invalid credentials", () => {
    expect(
      describeSignInError({ code: "auth/invalid-credential" }),
    ).toBe("Incorrect email or password");
    expect(describeSignInError({ code: "auth/wrong-password" })).toBe(
      "Incorrect email or password",
    );
  });

  it("maps network and rate-limit failures", () => {
    expect(describeSignInError({ code: "auth/network-request-failed" })).toMatch(
      /Cannot reach the backend/,
    );
    expect(describeSignInError({ code: "auth/too-many-requests" })).toMatch(
      /Too many sign-in attempts/,
    );
  });

  it("maps the missing-company session error", () => {
    const err = new Error("Account has no companyId");
    err.name = "NoCompanyError";
    expect(describeSignInError(err)).toMatch(/company-scoped/);
  });

  it("falls back to the raw message", () => {
    expect(describeSignInError(new Error("boom"))).toBe("boom");
    expect(describeSignInError("plain")).toBe("plain");
  });
});
