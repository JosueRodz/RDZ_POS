//! Minimal, dependency-free ESC/POS rendering: plain ASCII, basic styling,
//! word wrap at the configured paper width, and a paper cut.
//! Phase 1 (ticket-templates v2 design, §4): per-section alignment
//! (`ESC a`), sizes (`GS !`), bold (`ESC E`), inverse (`GS B`), Latin-1
//! code page (`ESC t`, CP850) with ASCII-sanitize fallback, and raster
//! bitmaps (`GS v 0`) for the receipt logo.
#![allow(dead_code)] // Bold/bold()/test() variants are consumed by P3 ticket builders.

const ESC: u8 = 0x1B;
const GS: u8 = 0x1D;

/// `ESC t n` page number for PC850 (Epson-compatible; verify per model).
const CODE_PAGE_CP850: u8 = 2;

/// Sentinel first line: TS prepends it when the receipt template has the
/// logo enabled. Stripped before rendering; never printed as text.
pub const LOGO_SENTINEL: &str = "\u{1}RDZ-LOGO\u{1}";

/// Replace Spanish accents with ASCII equivalents and drop control characters
/// so any generic ESC/POS printer renders the ticket without code-page games.
pub fn sanitize(input: &str) -> String {
    input
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .map(replace_char)
        .collect()
}

fn replace_char(c: char) -> char {
    match c {
        'À' | 'Á' | 'Â' | 'Ä' | 'Ã' | 'Å' => 'A',
        'à' | 'á' | 'â' | 'ä' | 'ã' | 'å' => 'a',
        'È' | 'É' | 'Ê' | 'Ë' | 'è' | 'é' | 'ê' | 'ë' => {
            if c.is_uppercase() { 'E' } else { 'e' }
        }
        'Ì' | 'Í' | 'Î' | 'Ï' => 'I',
        'ì' | 'í' | 'î' | 'ï' => 'i',
        'Ò' | 'Ó' | 'Ô' | 'Ö' | 'Õ' => 'O',
        'ò' | 'ó' | 'ô' | 'ö' | 'õ' => 'o',
        'Ù' | 'Ú' | 'Û' | 'Ü' => 'U',
        'ù' | 'ú' | 'û' | 'ü' => 'u',
        'Ñ' => 'N',
        'ñ' => 'n',
        'Ç' => 'C',
        'ç' => 'c',
        'Ÿ' | 'Ý' | 'ý' => 'Y',
        'ÿ' => 'y',
        '€' => 'E',
        other if !other.is_ascii() => '?',
        other => other,
    }
}

/// Word-wrap sanitized text to the printer width, preserving explicit newlines.
pub fn wrap(text: &str, width: usize) -> Vec<String> {
    let width = width.max(8);
    let mut out: Vec<String> = Vec::new();
    for paragraph in text.split('\n') {
        let mut line = String::new();
        for word in paragraph.split_whitespace() {
            let candidate = if line.is_empty() {
                word.to_string()
            } else {
                format!("{line} {word}")
            };
            if candidate.chars().count() > width {
                if !line.is_empty() {
                    out.push(std::mem::take(&mut line));
                }
                // Hard-break words longer than the line.
                let mut chunk = String::new();
                for ch in word.chars() {
                    if chunk.chars().count() == width {
                        out.push(std::mem::take(&mut chunk));
                    }
                    chunk.push(ch);
                }
                line = chunk;
            } else {
                line = candidate;
            }
        }
        out.push(line);
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LineStyle {
    Normal,
    Bold,
    /// Double width, bold - receipt/grand totals.
    Wide,
    /// Double height, normal weight - kitchen item names (arm's length).
    Tall,
    /// Double width and height, bold - for the ticket header.
    Emphasis,
    /// Single `-` rule, full paper width.
    Rule,
    /// Double `=` rule, full paper width - around the totals block.
    DoubleRule,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone)]
pub struct TicketLine {
    pub text: String,
    pub style: LineStyle,
    pub align: Align,
    /// Inverse (white on black, `GS B`) - kitchen notes/allergy flags.
    /// Text keeps its `!!` prefix so printers without inverse stay correct.
    pub inverse: bool,
}

impl TicketLine {
    pub fn text(text: impl Into<String>) -> Self {
        TicketLine { text: text.into(), style: LineStyle::Normal, align: Align::Left, inverse: false }
    }
    pub fn bold(text: impl Into<String>) -> Self {
        TicketLine { text: text.into(), style: LineStyle::Bold, align: Align::Left, inverse: false }
    }
    pub fn wide(text: impl Into<String>) -> Self {
        TicketLine { text: text.into(), style: LineStyle::Wide, align: Align::Left, inverse: false }
    }
    pub fn tall(text: impl Into<String>) -> Self {
        TicketLine { text: text.into(), style: LineStyle::Tall, align: Align::Left, inverse: false }
    }
    pub fn emphasis(text: impl Into<String>) -> Self {
        TicketLine { text: text.into(), style: LineStyle::Emphasis, align: Align::Left, inverse: false }
    }
    pub fn rule() -> Self {
        TicketLine { text: String::new(), style: LineStyle::Rule, align: Align::Left, inverse: false }
    }
    pub fn double_rule() -> Self {
        TicketLine { text: String::new(), style: LineStyle::DoubleRule, align: Align::Left, inverse: false }
    }
    pub fn centered(mut self) -> Self {
        self.align = Align::Center;
        self
    }
    pub fn right(mut self) -> Self {
        self.align = Align::Right;
        self
    }
    pub fn inverse(mut self) -> Self {
        self.inverse = true;
        self
    }
}

/// Rendering options: paper width in characters plus printer capabilities.
/// `latin1` selects the CP850 code page (`ESC t`) so accents print as
/// written; when false the ASCII sanitize path is used (safe default).
#[derive(Debug, Clone, Copy)]
pub struct RenderOptions {
    pub width: usize,
    pub latin1: bool,
    pub inverse: bool,
}

impl RenderOptions {
    pub fn new(width: usize) -> Self {
        RenderOptions { width, latin1: false, inverse: true }
    }
}

/// Map a char to its CP850 byte. Returns None for characters outside the
/// covered Latin-1 set; callers fall back to `?` (same as sanitize).
fn cp850_byte(c: char) -> Option<u8> {
    match c {
        // ASCII passes through.
        c if c.is_ascii() => Some(c as u8),
        // Lowercase Spanish core.
        'á' => Some(0xA0),
        'é' => Some(0x82),
        'í' => Some(0xA1),
        'ó' => Some(0xA2),
        'ú' => Some(0xA3),
        'ñ' => Some(0xA4),
        'ü' => Some(0x81),
        'à' => Some(0x85),
        'è' => Some(0x8A),
        'ì' => Some(0x8D),
        'ò' => Some(0x95),
        'ù' => Some(0x97),
        'ä' => Some(0x84),
        'ë' => Some(0x89),
        'ï' => Some(0x8B),
        'ö' => Some(0x94),
        'â' => Some(0x83),
        'ê' => Some(0x88),
        'î' => Some(0x8C),
        'ô' => Some(0x93),
        'û' => Some(0x96),
        'ç' => Some(0x87),
        'ÿ' => Some(0x98),
        // Uppercase Spanish core.
        'Á' => Some(0xB5),
        'É' => Some(0x90),
        'Í' => Some(0xD6),
        'Ó' => Some(0xE0),
        'Ú' => Some(0xE9),
        'Ñ' => Some(0xA5),
        'Ü' => Some(0x9A),
        'À' => Some(0xB7),
        'È' => Some(0xD4),
        'Ò' => Some(0xE3),
        'Ù' => Some(0xEB),
        'Ä' => Some(0x8E),
        'Ë' => Some(0xD3),
        'Ï' => Some(0xD8),
        'Ö' => Some(0x99),
        'Â' => Some(0xB6),
        'Ê' => Some(0xD2),
        'Î' => Some(0xD7),
        'Ô' => Some(0xE2),
        'Û' => Some(0xEA),
        'Ç' => Some(0x80),
        'Å' => Some(0x8F),
        // Punctuation.
        '¡' => Some(0xAD),
        '¿' => Some(0xA8),
        '«' => Some(0xAE),
        '»' => Some(0xAF),
        'ª' => Some(0xA6),
        'º' => Some(0xA7),
        _ => None,
    }
}

/// Encode a line for a Latin-1 capable printer: CP850 bytes for covered
/// chars, `?` otherwise (never emits raw UTF-8, which prints as garbage).
pub fn encode_latin1(input: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len());
    for c in input.chars() {
        if c.is_control() && c != '\n' {
            continue;
        }
        out.push(cp850_byte(c).unwrap_or(b'?'));
    }
    out
}

/// Pack 1-bit pixels (row-major, `true` = black) into `GS v 0` raster data:
/// each byte is 8 horizontal dots, MSB first, rows padded to whole bytes.
pub fn pack_1bit(pixels: &[bool], width_dots: usize) -> Vec<u8> {
    if width_dots == 0 || pixels.is_empty() {
        return Vec::new();
    }
    let stride = width_dots.div_ceil(8);
    let height = pixels.len().div_ceil(width_dots);
    let mut out = vec![0u8; stride * height];
    for (i, black) in pixels.iter().enumerate() {
        if *black {
            let x = i % width_dots;
            let y = i / width_dots;
            out[y * stride + x / 8] |= 0x80 >> (x % 8);
        }
    }
    out
}

/// `GS v 0 m` raster bit image, normal size (`m = 0`).
pub fn raster_image(width_dots: u16, height_dots: u16, data: &[u8]) -> Vec<u8> {
    let mut out = vec![GS, b'v', b'0', 0];
    out.push((width_dots / 8) as u8);
    out.push((width_dots / 8 / 256) as u8);
    out.push((height_dots & 0xFF) as u8);
    out.push((height_dots / 256) as u8);
    out.extend_from_slice(data);
    out
}

// Receipt logo bitmaps (1-bit, 1l monogram at ~64% paper width,
// Floyd-Steinberg dithered per the v2 design §4.1).
// Regenerate with scripts/rasterize-logo.py if the source art changes.
const LOGO_80: &[u8] = include_bytes!("../../assets/logo-80.bin");
const LOGO_80_W: u16 = 368;
const LOGO_80_H: u16 = 368;
const LOGO_58: &[u8] = include_bytes!("../../assets/logo-58.bin");
const LOGO_58_W: u16 = 246;
const LOGO_58_H: u16 = 246;

pub fn receipt_logo_80() -> Option<(&'static [u8], u16, u16)> {
    Some((LOGO_80, LOGO_80_W, LOGO_80_H))
}

pub fn receipt_logo_58() -> Option<(&'static [u8], u16, u16)> {
    Some((LOGO_58, LOGO_58_W, LOGO_58_H))
}

/// Render one logical line. A `\t` splits it into a two-column row
/// (Phase 2, §5.1): name left, price right-aligned with dot leaders.
/// Truncates the name with an ellipsis when it cannot fit.
fn render_text_row(out: &mut Vec<u8>, text: &str, width: usize, latin1: bool) {
    let Some((left, right)) = text.split_once('\t') else {
        for wrapped in wrap_text(text, width, latin1) {
            out.extend_from_slice(&wrapped);
            out.push(b'\n');
        }
        return;
    };
    let right_trimmed = right.trim();
    let rightw2 = right_trimmed.chars().count();
    let available = width.saturating_sub(rightw2);
    if available < 3 {
        // Price alone barely fits: print it right-aligned on its own line.
        for wrapped in wrap_text(right_trimmed, width, latin1) {
            let pad = width.saturating_sub(wrapped.len());
            out.extend(std::iter::repeat(b' ').take(pad));
            out.extend_from_slice(&wrapped);
            out.push(b'\n');
        }
        return;
    }
    let name_trimmed = left.trim_end();
    let row = if name_trimmed.chars().count() + 1 <= available {
        let dots = available - name_trimmed.chars().count();
        format!("{}{}{}", name_trimmed, ".".repeat(dots), right_trimmed)
    } else {
        // Truncate with an ellipsis, keeping at least one dot leader.
        let keep = available - 2;
        let mut name: String = name_trimmed.chars().take(keep.saturating_sub(1)).collect();
        name.push('…');
        let dots = available - keep;
        format!("{}{}{}", name, ".".repeat(dots), right_trimmed)
    };
    out.extend_from_slice(&encode_row(&row, latin1));
    out.push(b'\n');
}

/// Wrap + encode one logical line without two-column handling.
/// Both paths are 1 byte/char, so wrapped widths are exact.
fn wrap_text(text: &str, width: usize, latin1: bool) -> Vec<Vec<u8>> {
    if latin1 {
        let clean: String = text
            .chars()
            .filter(|c| !c.is_control() || *c == '\n')
            .collect();
        wrap(&clean, width)
            .iter()
            .map(|w| encode_latin1(w))
            .collect()
    } else {
        wrap(&sanitize(text), width)
            .iter()
            .map(|w| w.as_bytes().to_vec())
            .collect()
    }
}

/// Encode one already-laid-out row.
fn encode_row(row: &str, latin1: bool) -> Vec<u8> {
    if latin1 {
        encode_latin1(row)
    } else {
        sanitize(row).into_bytes()
    }
}

/// Explicit style marker: `@@FLAGS text` (Phase 3). FLAGS is any combination of
/// C (center), R (right), W (double-width), T (double-height), D (double both),
/// B (bold), I (inverse). `@@ text` (empty flags) forces plain text and defeats
/// legacy inference. Lines without a marker use inference so jobs queued
/// before Phase 3 print exactly as before.
pub fn parse_marker(line: &str) -> Option<(Align, LineStyle, bool, &str)> {
    let rest = line.strip_prefix("@@")?;
    let (flags, text) = rest.split_once(' ')?;
    let mut align = Align::Left;
    let mut wide = false;
    let mut tall = false;
    let mut dbl = false;
    let mut bold = false;
    let mut inv = false;
    for c in flags.chars() {
        match c {
            'C' => align = Align::Center,
            'R' => align = Align::Right,
            'W' => wide = true,
            'T' => tall = true,
            'D' => dbl = true,
            'B' => bold = true,
            'I' => inv = true,
            _ => return None,
        }
    }
    let style = if dbl {
        LineStyle::Emphasis
    } else if wide {
        LineStyle::Wide
    } else if tall {
        LineStyle::Tall
    } else if bold {
        LineStyle::Bold
    } else {
        LineStyle::Normal
    };
    Some((align, style, inv, text))
}

/// Render lines to an ESC/POS byte stream: init, styled wrapped lines, feed,
/// and a full cut.
pub fn render_ticket(width: usize, lines: &[TicketLine]) -> Vec<u8> {
    render_ticket_with(&RenderOptions::new(width), lines, false)
}

/// Full render: code-page select, optional logo bitmap, styled lines, cut.
/// `with_logo` is honored only when a baked bitmap exists; otherwise the
/// ticket prints text-only (no error, no blank gap).
pub fn render_ticket_with(options: &RenderOptions, lines: &[TicketLine], with_logo: bool) -> Vec<u8> {
    let width = options.width;
    let mut out: Vec<u8> = vec![ESC, b'@']; // initialize
    if options.latin1 {
        out.extend_from_slice(&[ESC, b't', CODE_PAGE_CP850]);
    }
    if with_logo {
        let wide = width >= 40;
        let asset = if wide { receipt_logo_80() } else { receipt_logo_58() };
        if let Some((data, w, h)) = asset {
            // Center the bitmap, print it, restore left alignment.
            out.extend_from_slice(&[ESC, b'a', 1]);
            out.extend_from_slice(&raster_image(w, h, data));
            out.push(b'\n');
            out.extend_from_slice(&[ESC, b'a', 0]);
        }
    }
    for line in lines {
        // Per-line alignment (header centered, prices right, body left).
        let align_byte = match line.align {
            Align::Left => 0,
            Align::Center => 1,
            Align::Right => 2,
        };
        out.extend_from_slice(&[ESC, b'a', align_byte]);
        match line.style {
            LineStyle::Rule => {
                out.extend(std::iter::repeat(b'-').take(width));
                out.push(b'\n');
                continue;
            }
            LineStyle::DoubleRule => {
                out.extend(std::iter::repeat(b'=').take(width));
                out.push(b'\n');
                continue;
            }
            LineStyle::Emphasis => out.extend_from_slice(&[GS, b'!', 0x11]),
            LineStyle::Wide => out.extend_from_slice(&[GS, b'!', 0x01]),
            LineStyle::Tall => out.extend_from_slice(&[GS, b'!', 0x10]),
            LineStyle::Normal | LineStyle::Bold => out.extend_from_slice(&[GS, b'!', 0x00]),
        }
        if matches!(line.style, LineStyle::Bold | LineStyle::Emphasis | LineStyle::Wide) {
            out.extend_from_slice(&[ESC, b'E', 1]);
        } else {
            out.extend_from_slice(&[ESC, b'E', 0]);
        }
        let inverse = line.inverse && options.inverse;
        if inverse {
            out.extend_from_slice(&[GS, b'B', 1]);
        }
        render_text_row(&mut out, &line.text, width, options.latin1);
        if inverse {
            out.extend_from_slice(&[GS, b'B', 0]);
        }
        if matches!(line.style, LineStyle::Emphasis | LineStyle::Wide | LineStyle::Tall) {
            out.extend_from_slice(&[GS, b'!', 0x00]);
        }
    }
    out.extend_from_slice(&[ESC, b'a', 0]);
    out.extend_from_slice(&[ESC, b'E', 0]);
    out.extend_from_slice(&[GS, b'B', 0]);
    out.extend_from_slice(&[ESC, b'd', 3]); // feed 3 lines before the cut
    out.extend_from_slice(&[GS, b'V', 0x42, 0x00]); // full cut
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_strips_accents_and_controls() {
        assert_eq!(sanitize("Café con Leche\u{7}"), "Cafe con Leche");
        assert_eq!(sanitize("Niños y Ustedes"), "Ninos y Ustedes");
        assert_eq!(sanitize("多"), "?");
        assert_eq!(sanitize("line1\nline2"), "line1\nline2");
    }

    #[test]
    fn wrap_breaks_long_words_and_keeps_lines_short() {
        let lines = wrap("supercalifragilistic expi", 10);
        assert!(lines.iter().all(|l| l.chars().count() <= 10));
        assert_eq!(lines[0], "supercalif");
        assert_eq!(wrap("a\nb", 42), vec!["a", "b"]);
    }

    #[test]
    fn render_has_init_header_bold_and_cut() {
        let bytes = render_ticket(
            42,
            &[TicketLine::emphasis("== Table 4 =="), TicketLine::rule(), TicketLine::text("1x Cafe")],
        );
        assert_eq!(&bytes[0..2], &[ESC, b'@']);
        assert!(bytes.windows(3).any(|w| w == [GS, b'!', 0x11])); // double-size header
        assert!(bytes.windows(3).any(|w| w == [ESC, b'E', 1])); // bold on
        assert!(bytes.windows(4).any(|w| w == [GS, b'V', 0x42, 0x00])); // cut
        assert!(bytes.windows(43).any(|w| {
            w[0] == b'-' && w[41] == b'-' && w[42] == b'\n'
        })); // 42-char rule
        assert!(String::from_utf8_lossy(&bytes).contains("1x Cafe"));
    }

    #[test]
    fn render_output_is_pure_ascii() {
        let bytes = render_ticket(42, &[TicketLine::text("Café Niño 多")]);
        assert!(bytes.iter().all(|b| b.is_ascii()));
    }

    #[test]
    fn centered_line_emits_alignment_and_restores_left() {
        let bytes = render_ticket(42, &[TicketLine::text("Hello").centered()]);
        assert!(bytes.windows(3).any(|w| w == [ESC, b'a', 1]));
        // The last alignment command in the stream restores left.
        let mut last: Option<u8> = None;
        for w in bytes.windows(3) {
            if w[0] == ESC && w[1] == b'a' {
                last = Some(w[2]);
            }
        }
        assert_eq!(last, Some(0));
    }

    #[test]
    fn wide_and_tall_emit_size_commands() {
        let bytes = render_ticket(
            42,
            &[TicketLine::wide("TOTAL 10.00"), TicketLine::tall("2x Mofongo")],
        );
        assert!(bytes.windows(3).any(|w| w == [GS, b'!', 0x01]));
        assert!(bytes.windows(3).any(|w| w == [GS, b'!', 0x10]));
    }

    #[test]
    fn inverse_line_wraps_with_gs_b() {
        let options = RenderOptions { width: 42, latin1: false, inverse: true };
        let bytes = render_ticket_with(&options, &[TicketLine::text("!! SIN CEBOLLA").inverse()], false);
        assert!(bytes.windows(3).any(|w| w == [GS, b'B', 1]));
        assert!(bytes.windows(3).any(|w| w == [GS, b'B', 0]));
    }

    #[test]
    fn inverse_disabled_by_option_keeps_text() {
        let options = RenderOptions { width: 42, latin1: false, inverse: false };
        let bytes = render_ticket_with(&options, &[TicketLine::text("!! SIN CEBOLLA").inverse()], false);
        assert!(!bytes.windows(3).any(|w| w == [GS, b'B', 1]));
        assert!(String::from_utf8_lossy(&bytes).contains("!! SIN CEBOLLA"));
    }

    #[test]
    fn latin1_selects_code_page_and_keeps_accents() {
        let options = RenderOptions { width: 42, latin1: true, inverse: true };
        let bytes = render_ticket_with(&options, &[TicketLine::text("Café Niño")], false);
        assert!(bytes.windows(3).any(|w| w == [ESC, b't', CODE_PAGE_CP850]));
        // é -> 0x82, ñ -> 0xA4 in CP850.
        assert!(bytes.contains(&0x82));
        assert!(bytes.contains(&0xA4));
    }

    #[test]
    fn ascii_path_still_sanitizes() {
        let bytes = render_ticket(42, &[TicketLine::text("Café")]);
        assert!(!bytes.windows(3).any(|w| w == [ESC, b't', CODE_PAGE_CP850]));
        assert!(String::from_utf8_lossy(&bytes).contains("Cafe"));
    }

    #[test]
    fn pack_1bit_msb_first_row_padded() {
        // 10 dots wide -> 2 bytes per row; first row all black, second all white.
        let mut pixels = vec![true; 10];
        pixels.extend(std::iter::repeat(false).take(10));
        let packed = pack_1bit(&pixels, 10);
        assert_eq!(packed, vec![0xFF, 0xC0, 0x00, 0x00]);
    }

    #[test]
    fn raster_image_header_encodes_dimensions() {
        let data = vec![0xFF; 48 * 24];
        let bytes = raster_image(384, 24, &data);
        // GS v 0 m=0, xL=48 (384/8), xH=0, yL=24, yH=0.
        assert_eq!(&bytes[0..8], &[GS, b'v', b'0', 0, 48, 0, 24, 0]);
        assert_eq!(bytes.len(), 8 + 48 * 24);
    }

    #[test]
    fn logo_assets_match_expected_dimensions() {
        let (data80, w80, h80) = receipt_logo_80().expect("80mm logo asset");
        assert_eq!((w80, h80), (368, 368));
        assert_eq!(data80.len(), 368usize.div_ceil(8) * 368);
        let (data58, w58, h58) = receipt_logo_58().expect("58mm logo asset");
        assert_eq!((w58, h58), (246, 246));
        assert_eq!(data58.len(), 246usize.div_ceil(8) * 246);
        // Not blank, not solid.
        assert!(data80.iter().any(|&b| b != 0));
        assert!(data80.iter().any(|&b| b != 0xFF));
    }

    #[test]
    fn marker_parses_flags_and_plain_override() {
        let (align, style, inverse, body) = parse_marker("@@CDBI Hello").expect("marker");
        assert_eq!(align, Align::Center);
        assert_eq!(style, LineStyle::Emphasis);
        assert!(inverse);
        assert_eq!(body, "Hello");
        let (align, style, inverse, body) = parse_marker("@@ text").expect("plain");
        assert_eq!(align, Align::Left);
        assert_eq!(style, LineStyle::Normal);
        assert!(!inverse);
        assert_eq!(body, "text");
        assert!(parse_marker("@@X nope").is_none());
        assert!(parse_marker("plain line").is_none());
        assert!(parse_marker("@@no-space").is_none());
    }
    fn logo_disabled_skips_raster_silently() {
        // with_logo = false (kitchen/Z, or logo toggled off): no raster bytes.
        let options = RenderOptions::new(42);
        let bytes = render_ticket_with(&options, &[TicketLine::text("Hi")], false);
        assert!(!bytes.windows(4).any(|w| w == [GS, b'v', b'0', 0]));
        assert!(String::from_utf8_lossy(&bytes).contains("Hi"));
    }

    #[test]
    fn logo_enabled_emits_centered_raster() {
        let options = RenderOptions::new(42);
        let bytes = render_ticket_with(&options, &[TicketLine::text("Hi")], true);
        // Centered GS v 0 m=0 block before the text.
        let pos = bytes.windows(4).position(|w| w == [GS, b'v', b'0', 0]).expect("raster header");
        assert!(bytes[..pos].windows(3).any(|w| w == [ESC, b'a', 1]));
    }

    #[test]
    fn double_rule_renders_equals_row() {
        let bytes = render_ticket(10, &[TicketLine::double_rule()]);
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("=========="));
    }

    fn printable(line: &str) -> String {
        // Strip ESC/GS command sequences (ESC @ is 2 bytes, the rest 3).
        let b = line.as_bytes();
        let mut out = String::new();
        let mut i = 0;
        while i < b.len() {
            if b[i] == ESC && i + 1 < b.len() && b[i + 1] == b'@' {
                i += 2;
                continue;
            }
            if (b[i] == ESC || b[i] == GS) && i + 2 < b.len() {
                i += 3;
                continue;
            }
            out.push(b[i] as char);
            i += 1;
        }
        out
    }

    #[test]
    fn two_column_row_right_aligns_price_with_leaders() {
        let options = RenderOptions::new(20);
        let bytes = render_ticket_with(&options, &[TicketLine::text("Mofongo\t12.00")], false);
        let text = String::from_utf8_lossy(&bytes);
        let row = printable(text.lines().find(|l| l.contains("12.00")).expect("price row"));
        assert_eq!(row.len(), 20);
        assert!(row.starts_with("Mofongo"));
        assert!(row.ends_with("12.00"));
        assert!(row.contains('.'));
    }

    #[test]
    fn two_column_truncates_long_names() {
        let options = RenderOptions::new(16);
        let bytes = render_ticket_with(
            &options,
            &[TicketLine::text("Hamburguesa Especial\t9.99")],
            false,
        );
        let text = String::from_utf8_lossy(&bytes);
        let row = printable(text.lines().find(|l| l.contains("9.99")).expect("price row"));
        assert_eq!(row.chars().count(), 16);
    }
}
