import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEMPLATES,
  cloneTemplates,
  defaultTemplate,
  parseTemplates,
  serializeTemplates,
} from "./templates";

describe("parseTemplates", () => {
  it("returns defaults for missing or malformed input", () => {
    expect(parseTemplates(null).kitchen.fields).toEqual(
      DEFAULT_TEMPLATES.kitchen.fields,
    );
    expect(parseTemplates("{oops").report.fields).toEqual(
      DEFAULT_TEMPLATES.report.fields,
    );
  });

  it("keeps stored header/footer/fields and defaults the rest", () => {
    const stored = {
      kitchen: { header: "Downtown", footer: "", fields: { prices: true } },
    };
    const parsed = parseTemplates(JSON.stringify(stored));
    expect(parsed.kitchen.header).toBe("Downtown");
    expect(parsed.kitchen.fields.prices).toBe(true);
    // untouched toggles fall back to the default (guest on, tabId on)
    expect(parsed.kitchen.fields.guest).toBe(
      DEFAULT_TEMPLATES.kitchen.fields.guest,
    );
    // receipt/report absent -> full defaults
    expect(parsed.receipt.fields).toEqual(DEFAULT_TEMPLATES.receipt.fields);
  });

  it("ignores unknown field keys and non-boolean values", () => {
    const parsed = parseTemplates(
      JSON.stringify({
        kitchen: { fields: { bogus: true, guest: "no", time: false } },
      }),
    );
    expect(parsed.kitchen.fields.bogus).toBeUndefined();
    expect(parsed.kitchen.fields.guest).toBe(
      DEFAULT_TEMPLATES.kitchen.fields.guest,
    );
    expect(parsed.kitchen.fields.time).toBe(false);
  });
});

describe("defaults and cloning", () => {
  it("round-trips through serialize/parse", () => {
    expect(parseTemplates(serializeTemplates(DEFAULT_TEMPLATES))).toEqual(
      DEFAULT_TEMPLATES,
    );
  });

  it("receipt defaults the logo on; kitchen and report default it off", () => {
    expect(DEFAULT_TEMPLATES.receipt.logo).toBe(true);
    expect(DEFAULT_TEMPLATES.kitchen.logo).toBe(false);
    expect(DEFAULT_TEMPLATES.report.logo).toBe(false);
  });

  it("v1 payloads without new keys fall back to kind defaults", () => {
    const parsed = parseTemplates(
      JSON.stringify({
        receipt: { header: "H", fields: {} },
        kitchen: { header: "", fields: {}, logo: true },
      }),
    );
    expect(parsed.receipt.logo).toBe(true);
    expect(parsed.receipt.totalsSize).toBe("double");
    expect(parsed.receipt.headerAlign).toBe("center");
    expect(parsed.kitchen.logo).toBe(true);
    expect(parsed.kitchen.kitchenItemSize).toBe("tall");
    expect(parsed.report.logo).toBe(false);
  });

  it("invalid style values fall back to kind defaults", () => {
    const parsed = parseTemplates(
      JSON.stringify({
        receipt: { headerAlign: "diagonal", totalsSize: "huge", kitchenItemSize: 3 },
      }),
    );
    expect(parsed.receipt.headerAlign).toBe("center");
    expect(parsed.receipt.totalsSize).toBe("double");
    expect(parsed.receipt.kitchenItemSize).toBe("normal");
  });

  it("cloneTemplates deep-copies fields", () => {
    const clone = cloneTemplates(DEFAULT_TEMPLATES);
    clone.kitchen.fields.guest = false;
    expect(DEFAULT_TEMPLATES.kitchen.fields.guest).toBe(true);
  });

  it("defaultTemplate resets one kind", () => {
    const custom = cloneTemplates(DEFAULT_TEMPLATES);
    custom.receipt.header = "x";
    custom.receipt.fields.tip = false;
    const reset = defaultTemplate("receipt");
    expect(reset.header).toBe(DEFAULT_TEMPLATES.receipt.header);
    expect(reset.fields.tip).toBe(DEFAULT_TEMPLATES.receipt.fields.tip);
  });
});
