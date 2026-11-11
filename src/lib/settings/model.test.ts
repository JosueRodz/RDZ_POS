import { describe, expect, it } from "vitest";
import {
  DEFAULT_OPERATIONAL_SETTINGS,
  clampTableCount,
  enabledPaymentMethodList,
  parseCompanyProfile,
  parseOperationalSettings,
} from "./model";

describe("parseOperationalSettings", () => {
  it("returns defaults for missing or malformed input", () => {
    expect(parseOperationalSettings(null)).toEqual(DEFAULT_OPERATIONAL_SETTINGS);
    expect(parseOperationalSettings("{oops")).toEqual(DEFAULT_OPERATIONAL_SETTINGS);
  });

  it("clamps table count to the 1-50 range", () => {
    expect(parseOperationalSettings(JSON.stringify({ tableCount: 200 })).tableCount).toBe(50);
    expect(parseOperationalSettings(JSON.stringify({ tableCount: 0 })).tableCount).toBe(1);
    expect(parseOperationalSettings(JSON.stringify({ tableCount: 12 })).tableCount).toBe(12);
  });

  it("locks currency to USD regardless of input", () => {
    expect(parseOperationalSettings(JSON.stringify({ currency: "EUR" })).currency).toBe("USD");
  });

  it("validates date format", () => {
    expect(parseOperationalSettings(JSON.stringify({ dateFormat: "yyyy-mm-dd" })).dateFormat).toBe(
      "yyyy-mm-dd",
    );
    expect(parseOperationalSettings(JSON.stringify({ dateFormat: "nope" })).dateFormat).toBe(
      "dd/mm/yyyy",
    );
  });

  it("never allows zero payment methods", () => {
    const parsed = parseOperationalSettings(
      JSON.stringify({ paymentMethods: { cash: false, card: false, ath_movil: false } }),
    );
    expect(enabledPaymentMethodList(parsed)).toEqual(["cash", "card", "ath_movil"]);
  });

  it("keeps a single enabled method", () => {
    const parsed = parseOperationalSettings(
      JSON.stringify({ paymentMethods: { cash: true, card: false, ath_movil: false } }),
    );
    expect(enabledPaymentMethodList(parsed)).toEqual(["cash"]);
  });
});

describe("clampTableCount", () => {
  it("handles non-numeric input", () => {
    expect(clampTableCount("abc")).toBe(12);
    expect(clampTableCount(undefined)).toBe(12);
    expect(clampTableCount("24.9")).toBe(24);
  });
});

describe("parseCompanyProfile (read-only business identity)", () => {
  it("returns defaults for missing or malformed input", () => {
    expect(parseCompanyProfile(null).name).toBe("");
    expect(parseCompanyProfile("oops").email).toBe("");
  });

  it("reads identity fields from the company doc", () => {
    const parsed = parseCompanyProfile(
      JSON.stringify({
        name: "RDZ Diner",
        email: "hola@rdz.pr",
        phone: "787-555-0101",
        address: "PR4444 Km 1.1",
        city: "Moca",
        state: "PR",
        zipcode: "00676",
        website: "rdz.pr",
      }),
    );
    expect(parsed).toMatchObject({
      name: "RDZ Diner",
      city: "Moca",
      zipcode: "00676",
      website: "rdz.pr",
    });
  });
});

describe("parseOperationalSettings taxes + invoice client", () => {
  it("defaults taxes to the IVU rates and client to empty", () => {
    const parsed = parseOperationalSettings(null);
    expect(parsed.taxes.length).toBeGreaterThan(0);
    expect(parsed.invoiceClient).toEqual({ clientId: "", clientName: "" });
  });

  it("keeps only well-formed tax components and the chosen client", () => {
    const parsed = parseOperationalSettings(
      JSON.stringify({
        taxes: [
          { name: "IVU Estatal", percentage: 10.5 },
          { name: "Broken", percentage: "ten" },
        ],
        invoiceClient: { clientId: "cli-1", clientName: "RDZ POS" },
      }),
    );
    expect(parsed.taxes).toEqual([{ name: "IVU Estatal", percentage: 10.5 }]);
    expect(parsed.invoiceClient).toEqual({ clientId: "cli-1", clientName: "RDZ POS" });
  });
});
