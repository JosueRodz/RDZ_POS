# RDZ POS — Ticket Templates Design (v2)

**Status:** Design doc, ready to implement in phases. Written 2026-11-27.
**Scope:** Kitchen ticket, customer receipt, Z report — how they look when printed, not just which lines appear.
**Companion docs:** `tauri-pos-prd.md`, `pos-easy2bill-integration.md`, `rdz-pos-character-brief.md` (same folder).
**Locked decision (2026-11-27): QR codes are explicitly OUT.** No QR on any ticket kind. Do not add one later without revisiting this decision.

## 1. Goal

Tickets today are plain ASCII lines: same size, same weight, left-aligned, accents stripped, no logo. They read as primitive next to the app itself. The goal is tickets that look like they belong to RDZ POS — branded at the top, scannable at a glance in the kitchen, and with a totals block a customer can actually read — without changing the template storage model more than necessary and without breaking any printer that works today.

## 2. Design principles

1. **Kitchen is for speed, receipt is for the customer, Z is for the books.** Each kind gets its own visual defaults. Nothing is styled the same everywhere.
2. **Hierarchy beats decoration.** One logo, two sizes, bold in three places. No clip-art rules or gimmicks.
3. **Everything degrades gracefully.** A printer that can't do bitmaps still prints a correct ticket. A printer that can't do Latin-1 still prints readable Spanish (ASCII fallback, as today).
4. **Templates stay local and migratable.** Storage remains per-terminal JSON in local kv. v1 templates migrate to v2 on load; reset-to-default keeps working.
5. **Preview shows the real result.** If the Settings preview doesn't look like the printed ticket, managers can't design with confidence.

## 3. Current state (as built)

- **Model** (`src/lib/print/templates.ts`): three kinds — `kitchen`, `receipt`, `report` (Z). Each is `{ header: string, footer: string, fields: Record<string, boolean> }`. `DEFAULT_TEMPLATES` hardcodes the built-ins. `FIELD_KEYS` lists ~30 toggleable fields per kind (now i18n keys). No fonts, sizes, alignment, or logos — only on/off per field.
- **Storage** (`templates-store.ts`): JSON in local kv `templates:v1`, per terminal, never synced. `loadTemplates()` merges stored JSON over defaults, so new fields appear automatically. `resetTemplate(kind)` restores that kind's built-in.
- **Editing** (Settings → Templates, manager-only): Kitchen / Receipt / Report sub-tabs. Header textarea, footer textarea, checkbox per field, live preview with synthetic sample data (Hamburguesa / Café order), Save + Reset-to-default, dirty-tracked.
- **Rendering** (`tickets.ts`, pure text): `kitchenTicketText` / `receiptText` / `zReportText` produce plain-text lines — header lines, `== Table N ==`, guest · time, `by cashier`, `#tabid`, `** ADDED ITEMS **` on refire, `2x Name`, `+ modifier`, `!! NOTE`, footer. The template controls *which* lines appear, not how they look.
- **Printing** (Rust): text enters the `print_jobs` queue; `printing/escpos.rs` converts to bytes — ASCII sanitize (accents stripped, `Café` → `Cafe`), wrap at 42 chars (80mm) or 32 (58mm), `ESC @` init, double-size header, bold, `GS V` cut. Delivered over TCP 9100 by `tcp.rs`.

## 4. Phase 1 — Visual fundamentals (biggest jump, smallest risk)

### 4.1 Logo bitmap on the receipt

- **Asset:** the 1l monogram (black RDZ on white) — already designed to translate to B&W receipts. Source file: `media-generation-rdz-pos-monogram-1l-0-ce14f363-758c-4061-9f8d-31f6179db28e.webp` (same folder). Do not use the color mascot or the orange-square 1j here; a thermal printer is 1-bit black.
- **Pipeline:** pre-rasterize once, at build time or first run, to 1-bit bitmaps at 384 dots wide (58mm) and 576 dots wide (80mm), Floyd–Steinberg dithered. Ship the bitmaps as app assets, not in the templates JSON — the logo is brand, not per-terminal config.
- **Printing:** `GS v 0` raster bit image, centered, at the very top of the receipt, above the header text. One template toggle: `logo: boolean`, default on for receipt, off for kitchen and Z.
- **Size:** render at ~60–70% of paper width, not full-bleed. A full-width bitmap prints slowly and dominates the ticket.
- **Fallback:** if the printer doesn't support raster images, skip the logo silently and print the text header as today. Never fail the ticket because the logo failed.

### 4.2 Alignment and hierarchy

Extend the ESC/POS commands already in use (double-size header, bold) per section instead of globally:

| Command | Effect | Where |
|---|---|---|
| `ESC a n` | Alignment: 0 left, 1 center, 2 right | Header block centered; prices right; body left |
| `GS ! n` | Size: bit 0 double width, bit 4 double height (`0x11` = both) | Store name double; total double; kitchen items tall |
| `ESC E n` | Bold on/off | Item names, section markers, total |
| `ESC - n` | Underline | Section titles where a rule is too heavy |
| `GS B n` | Inverse (black bar, white text) | Kitchen notes / allergy flags only |

Rules of thumb: the store name is the only double-size text on a receipt; the total is the only double-width line; bold is used in at most three places per ticket. Everything else stays normal weight so the emphasized parts actually stand out.

### 4.3 Accents (stop stripping Spanish)

- **Change:** set the printer code page with `ESC t` to CP850 (or PC858 where supported) instead of ASCII-sanitizing everything. `Café`, `José`, `Ñ` print as written.
- **Verify against the real printer model** before shipping: send a test line with `á é í ó ú ñ Ñ ¡ ¿` and confirm it prints correctly. Printer code-page support varies by manufacturer; do not assume.
- **Fallback:** keep the current ASCII sanitize behind a capability flag (e.g. `latin1: false` for a printer that fails the test). The sanitize path stays as the safe default for unknown printers.

## 5. Phase 2 — Layout

### 5.1 Two-column price lines (receipt + Z)

Name on the left, price right-aligned, dot leaders between — instead of everything stacked left:

```
Mofongo ................. $12.00
Café ..................... $3.50
```

- Build on the existing width-aware wrapping (42 / 32 chars). The formatter knows the printable width and the price string width; truncate the name with an ellipsis when it doesn't fit.
- Kitchen tickets have prices off by default — two-column layout does not apply there.

### 5.2 Separators with intent

One convention, used consistently:

- `=` double rule — around the totals block, and under the receipt header.
- `-` single rule — between items, and between sections.
- Blank line — before the footer.

No other separator characters. The totals block gets a double rule above and a single rule below so it reads as a unit.

### 5.3 Kitchen readability (read at arm's length, in a hurry)

- Item names in **double-height** (`GS ! 0x10`), one per line, no wrapping mid-word where avoidable.
- Modifiers indented 2 spaces with `+ ` prefix, normal size.
- Notes / allergy flags in **inverse print** (`GS B 1`) with the `!!` prefix kept as a text fallback for printers without inverse support.
- Table number and elapsed time large at the top (`== Table N ==` in double-width); `** ADDED ITEMS **` on refire stays, in bold + double-height so a refire can't be missed.
- No logo, no prices, no footer clutter on kitchen tickets. Header stays minimal: store short name, table, time, cashier.

### 5.4 Structured receipt footer

Order, top to bottom:

1. Double rule.
2. Totals block (two-column): Subtotal, IVU 11.5%, TOTAL in double-width + bold.
3. Single rule.
4. Payment method and change due (two-column).
5. Free-text footer (existing textarea, default `Thank you for your visit!`).
6. Invoice number line (ties the receipt to the Daily Summary Invoice, `INV{YYYYMMDD}-{seq}`) — small, last.

## 6. Phase 3 — Template model v2, faithful preview, per-kind defaults

### 6.1 Template model v2 (sketch)

The v1 model (`{ header, footer, fields }`) cannot express any of the above. Extend it; do not replace the parts that work:

```ts
type Align = 'left' | 'center' | 'right';
type Size = 'normal' | 'wide' | 'tall' | 'double'; // maps to GS ! values

interface SectionStyle { align: Align; size: Size; bold: boolean; }

interface TicketTemplateV2 {
  logo: boolean;                                    // receipt only; default true
  header: { text: string; style: SectionStyle };
  footer: { text: string; style: SectionStyle };
  fields: Record<string, boolean>;                  // unchanged from v1
  separators: { section: 'single' | 'double' | 'none';
                total: 'single' | 'double' | 'none' };
  totals: { size: Size; bold: boolean };            // receipt + Z
  kitchen: { itemSize: Size; notesInverse: boolean }; // kitchen only
}
```

- `tickets.ts` stays pure: it takes a v2 template and emits **styled segments** (text + style) instead of plain lines; `escpos.rs` turns segments into bytes. Keep a plain-text rendering path for fallback.
- The Settings editor gains one control per style property that matters (logo toggle, header alignment, total size) — not a control for every field of the schema. If a style has no UI control, it takes the kind default.

### 6.2 Migration

- New kv key: `templates:v2`. On load, if only v1 exists, map it: `header`/`footer`/`fields` carry over, everything else takes the kind defaults below. Old terminals migrate without data loss and without user action.
- `resetTemplate(kind)` restores that kind's v2 built-in.
- `loadTemplates()` merge-over-defaults behavior is preserved, so future fields still appear automatically.

### 6.3 Faithful preview (Settings → Templates)

- Render the preview as the ticket will actually print: a white paper card on gray, monospace, 42 columns wide (toggle 80mm / 58mm), logo image at top when enabled, centered header, bold via font-weight, double-size via font-size.
- Keep the synthetic sample data (Hamburguesa / Café order) — it exercises modifiers, notes, and the totals block.
- The preview is a simulation of the styled model, not a render of the ESC/POS byte stream. That is acceptable; a byte-stream canvas renderer is a nice-to-have, not a requirement.

### 6.4 Per-kind defaults

| | Kitchen | Receipt | Z report |
|---|---|---|---|
| Logo | off | **on** (1l) | off |
| Header | left, normal | **center, double** | left, normal |
| Item names | **tall** | normal | normal |
| Notes | **inverse** | normal | normal |
| Prices | off | two-column | two-column |
| Total | — | **double + bold** | **double + bold** |
| Footer | minimal | structured (§5.4) | totals + counts |

## 7. Printer compatibility and fallback matrix

| Capability | If supported | If not |
|---|---|---|
| Raster bitmap (`GS v 0`) | Print 1l logo, centered | Skip logo, text header only |
| Latin-1 code page (`ESC t`, CP850/858) | Print accents as written | ASCII sanitize (current behavior) |
| Inverse (`GS B`) | Black-bar kitchen notes | `!! NOTE` text prefix (current) |
| Double width/height (`GS !`) | Per §4.2 / §5.3 | Normal size (ticket still correct) |
| 58mm vs 80mm | 32 / 42 char wrap, 384 / 576-dot logo | Same logic, width parameter only |

Every fallback must be tested, not assumed: a ticket that fails to print because of a styling command is worse than a plain one.

## 8. Acceptance criteria

Print-test checklist — run on both 80mm and 58mm paper, on the actual printer model(s) in use:

- [ ] Receipt: logo prints crisp and centered; store name double-size; total double-width + bold; accents correct (`Café`, `Ñ`).
- [ ] Receipt: two-column prices align right; no line wraps mid-price; totals block reads as a unit.
- [ ] Kitchen: item names readable at arm's length; refire marker unmissable; notes stand out (inverse or `!!`).
- [ ] Z: dense but legible; grand totals double-width; counts match the closeout.
- [ ] Settings preview matches the printed ticket (logo, alignment, sizes) for the synthetic order.
- [ ] Old terminal with v1 templates migrates on load with no data loss; Reset restores v2 built-ins.
- [ ] A printer without bitmap support still prints a correct ticket (logo skipped, no error, no blank gap).
- [ ] A printer without Latin-1 falls back to ASCII sanitize without garbled output.
- [ ] No change to the `print_jobs` queue, TCP 9100 delivery, or Easy2Bill sync behavior.

## 9. Open decisions for Josue

1. **Logo on kitchen tickets?** Recommendation: no — kitchen is speed, logo adds print time and noise. Confirm.
2. **Printer model(s) in use** — needed to verify the code page (`ESC t`) and bitmap support before Phase 1 ships. Which model?
3. **Logo size** — ~60–70% of paper width is the starting point. Larger or smaller?
4. **Z report styling** — beyond double-width grand totals, keep it dense and plain? Recommendation: yes, minimal.

## Appendix A — Paste-ready OpenCode prompt (Phase 1)

> Implement Phase 1 of the RDZ POS ticket-templates design (`rdz-pos-ticket-templates-design.md`, §4) in the Tauri POS app.
>
> 1. Logo: pre-rasterize the 1l monogram (`media-generation-rdz-pos-monogram-1l-0-ce14f363-758c-4061-9f8d-31f6179db28e.webp`, same folder as the design doc) to 1-bit bitmaps at 384 dots (58mm) and 576 dots (80mm) with Floyd–Steinberg dithering. Ship them as app assets. Add a `logo: boolean` toggle to the receipt template (default on; off for kitchen and Z). Print with `GS v 0`, centered, at the top of the receipt, above the header text. If the printer doesn't support raster images, skip the logo silently — never fail the ticket.
> 2. Alignment and hierarchy: apply `ESC a` (header block centered), `GS !` (store name double, total double-width), and `ESC E` (bold item names, section markers, total) per section in `tickets.ts` / `escpos.rs`. Keep bold to at most three places per ticket.
> 3. Accents: set the printer code page with `ESC t` to CP850/858 so `Café`, `José`, `Ñ` print as written. Keep the existing ASCII sanitize behind a capability flag as fallback for printers without Latin-1 support.
>
> Do not change the template storage model, the `print_jobs` queue, TCP 9100 delivery, or the Settings editor layout in this phase. Do not add a QR code. Verify with the print-test checklist in §8 on the real printer model.

## Appendix B — Asset references

- 1l monogram (receipts / B&W): `media-generation-rdz-pos-monogram-1l-0-ce14f363-758c-4061-9f8d-31f6179db28e.webp`
- 1j monogram (locked, orange square — app icon / color use, not receipts): `media-generation-rdz-pos-monogram-1j-0-919bccad-8e0e-4fac-8508-3de08f6430e7.webp`
- 1k monogram (light backgrounds): `media-generation-rdz-pos-monogram-1k-0-05591068-b02d-438e-89d5-4c6a38d080b1.webp`
- Mascot concept 6 (approved character — marketing / app, not receipts): `media-generation-rdz-pos-mascot-concept-6-0-db39a4f5-932e-4bb9-91a3-9f18c9f67c42.webp`
- Receipt mockup with 1l: `media-generation-rdz-pos-receipt-mockup-0-012a8f7b-1973-4f30-952b-75a8f3c69784.webp`
- Character brief: `rdz-pos-character-brief.md`
