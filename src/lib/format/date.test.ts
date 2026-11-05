import { describe, expect, it } from "vitest";
import { DEFAULT_DATE_FORMAT, formatDate, formatDateTime, isDateFormat } from "./date";

const local = new Date(2026, 10, 5, 18, 30); // Nov 5 2026 18:30 local time

describe("formatDate", () => {
  it("honors each supported format", () => {
    expect(formatDate(local, "dd/mm/yyyy")).toBe("05/11/2026");
    expect(formatDate(local, "mm/dd/yyyy")).toBe("11/05/2026");
    expect(formatDate(local, "yyyy-mm-dd")).toBe("2026-11-05");
  });

  it("defaults when format is missing", () => {
    expect(formatDate(local)).toBe(formatDate(local, DEFAULT_DATE_FORMAT));
  });

  it("renders placeholders for invalid input", () => {
    expect(formatDate(null)).toBe("--");
    expect(formatDate("not a date")).toBe("--");
  });
});

describe("formatDateTime", () => {
  it("includes the formatted date and a time", () => {
    const out = formatDateTime(local, "yyyy-mm-dd");
    expect(out.startsWith("2026-11-05")).toBe(true);
    expect(out).toMatch(/\d{1,2}:\d{2}/);
  });
});

describe("isDateFormat", () => {
  it("accepts only supported formats", () => {
    expect(isDateFormat("mm/dd/yyyy")).toBe(true);
    expect(isDateFormat("MM-DD-YYYY")).toBe(false);
    expect(isDateFormat(undefined)).toBe(false);
  });
});
