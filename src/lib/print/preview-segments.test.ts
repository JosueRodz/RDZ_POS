import { describe, expect, it } from "vitest";
import { parsePreviewLine, parsePreviewText } from "./preview-segments";

describe("parsePreviewLine", () => {
  it("parses marker flags", () => {
    const s = parsePreviewLine("@@CDBI Hello");
    expect(s.align).toBe("center");
    expect(s.size).toBe("double");
    expect(s.bold).toBe(true);
    expect(s.inverse).toBe(true);
    expect(s.left).toBe("Hello");
  });

  it("parses explicit plain and two-column rows", () => {
    expect(parsePreviewLine("@@ Hi").size).toBe("normal");
    const two = parsePreviewLine("Subtotal\t5.00");
    expect(two.left).toBe("Subtotal");
    expect(two.right).toBe("5.00");
  });

  it("maps rule literals", () => {
    expect(parsePreviewLine("--------").rule).toBe("single");
    expect(parsePreviewLine("========").rule).toBe("double");
    expect(parsePreviewLine("-- x --").rule).toBeUndefined();
  });

  it("keeps unknown-flag lines as plain text (legacy path)", () => {
    const s = parsePreviewLine("@@X TOTAL 10.00");
    expect(s.size).toBe("normal");
    expect(s.left).toContain("@@X");
  });
});

describe("parsePreviewText", () => {
  it("strips the logo sentinel and reports it", () => {
    const { logo, segments } = parsePreviewText("\u0001RDZ-LOGO\u0001\n@@CD Hi");
    expect(logo).toBe(true);
    expect(segments).toHaveLength(1);
    expect(segments[0].left).toBe("Hi");
  });

  it("reports no logo for kitchen tickets", () => {
    expect(parsePreviewText("@@CW == T1 ==").logo).toBe(false);
  });
});
