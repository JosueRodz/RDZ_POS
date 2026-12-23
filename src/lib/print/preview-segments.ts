import type { Align, Size } from "./templates";

/** One renderable row for the Settings preview. Mirrors the Rust
 * `parse_marker` + rule inference so the preview shows what prints. */
export interface PreviewSegment {
  align: Align;
  size: Size;
  bold: boolean;
  inverse: boolean;
  rule?: "single" | "double";
  left: string;
  right?: string;
}

const LOGO_SENTINEL = "\u0001POS-LOGO\u0001";
const LEGACY_LOGO_SENTINEL = "\u0001RDZ-LOGO\u0001";

function base(over: Partial<PreviewSegment>, left: string, right?: string): PreviewSegment {
  return {
    align: "left",
    size: "normal",
    bold: false,
    inverse: false,
    left,
    right,
    ...over,
  };
}

/** Parse one queue-text line into a preview segment. */
export function parsePreviewLine(line: string): PreviewSegment {
  const trimmed = line.trimEnd();
  if (trimmed.length >= 2 && /^[=]+$/.test(trimmed)) {
    return { ...base({}, ""), rule: "double" };
  }
  if (trimmed.length >= 2 && /^[-]+$/.test(trimmed)) {
    return { ...base({}, ""), rule: "single" };
  }
  if (trimmed.startsWith("@@")) {
    const rest = trimmed.slice(2);
    const space = rest.indexOf(" ");
    if (space >= 0) {
      const flags = rest.slice(0, space);
      const body = rest.slice(space + 1);
      if (/^[CRWDTBI]*$/.test(flags)) {
        let align: Align = "left";
        let size: Size = "normal";
        let bold = false;
        let inverse = false;
        for (const c of flags) {
          if (c === "C") align = "center";
          else if (c === "R") align = "right";
          else if (c === "W") size = "wide";
          else if (c === "T") size = "tall";
          else if (c === "D") size = "double";
          else if (c === "B") bold = true;
          else if (c === "I") inverse = true;
        }
        const tab = body.indexOf("\t");
        if (tab >= 0) {
          return base({ align, size, bold, inverse }, body.slice(0, tab), body.slice(tab + 1));
        }
        return base({ align, size, bold, inverse }, body);
      }
    }
    // Not a marker (e.g. unknown flags): fall through to plain text below,
    // matching the Rust legacy path (marker text kept as-is).
    return plainLine(trimmed);
  }
  return plainLine(trimmed);
}

function plainLine(trimmed: string): PreviewSegment {
  const tab = trimmed.indexOf("\t");
  if (tab >= 0) {
    return base({}, trimmed.slice(0, tab), trimmed.slice(tab + 1));
  }
  return base({}, trimmed);
}

/** Parse a full ticket text into preview segments. Returns whether the
 * receipt-logo sentinel was present (preview shows the logo image). */
export function parsePreviewText(text: string): { logo: boolean; segments: PreviewSegment[] } {
  const lines = text.split("\n");
  let logo = false;
  if (lines.length > 0 && (lines[0].trim() === LOGO_SENTINEL || lines[0].trim() === LEGACY_LOGO_SENTINEL)) {
    logo = true;
    lines.shift();
  }
  return { logo, segments: lines.map(parsePreviewLine) };
}
