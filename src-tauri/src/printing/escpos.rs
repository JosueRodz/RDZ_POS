//! Minimal, dependency-free ESC/POS rendering: plain ASCII, basic styling,
//! word wrap at the configured paper width, and a paper cut.
#![allow(dead_code)] // Bold/bold()/test() variants are consumed by P3 ticket builders.

const ESC: u8 = 0x1B;
const GS: u8 = 0x1D;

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
    /// Double width and height, bold - for the ticket header.
    Emphasis,
    Rule,
}

#[derive(Debug, Clone)]
pub struct TicketLine {
    pub text: String,
    pub style: LineStyle,
}

impl TicketLine {
    pub fn text(text: impl Into<String>) -> Self {
        TicketLine { text: text.into(), style: LineStyle::Normal }
    }
    pub fn bold(text: impl Into<String>) -> Self {
        TicketLine { text: text.into(), style: LineStyle::Bold }
    }
    pub fn emphasis(text: impl Into<String>) -> Self {
        TicketLine { text: text.into(), style: LineStyle::Emphasis }
    }
    pub fn rule() -> Self {
        TicketLine { text: String::new(), style: LineStyle::Rule }
    }
}

/// Render lines to an ESC/POS byte stream: init, styled wrapped lines, feed,
/// and a full cut.
pub fn render_ticket(width: usize, lines: &[TicketLine]) -> Vec<u8> {
    let mut out: Vec<u8> = vec![ESC, b'@']; // initialize
    for line in lines {
        match line.style {
            LineStyle::Rule => {
                out.extend_from_slice(b"-");
                for _ in 1..width {
                    out.extend_from_slice(b"-");
                }
                out.push(b'\n');
                continue;
            }
            LineStyle::Emphasis => out.extend_from_slice(&[GS, b'!', 0x11]),
            LineStyle::Normal | LineStyle::Bold => out.extend_from_slice(&[GS, b'!', 0x00]),
        }
        if matches!(line.style, LineStyle::Bold | LineStyle::Emphasis) {
            out.extend_from_slice(&[ESC, b'E', 1]);
        } else {
            out.extend_from_slice(&[ESC, b'E', 0]);
        }
        for wrapped in wrap(&sanitize(&line.text), width) {
            out.extend_from_slice(wrapped.as_bytes());
            out.push(b'\n');
        }
        if matches!(line.style, LineStyle::Emphasis) {
            out.extend_from_slice(&[GS, b'!', 0x00]);
        }
    }
    out.extend_from_slice(&[ESC, b'E', 0]);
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
}
