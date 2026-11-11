# Ticket Templates Plan

_Status: T1-T3 implemented; automated checks pass; manual printer sign-off pending_
_Created: 2026-11-06_
_Purpose: make kitchen tickets, customer receipts, and the daily (Z) report
render from user-editable templates, and show the cashier's name instead of the
long staff id._
_Companion docs: `printer-plan.md`, `closeout-plan.md`,
`implementation-progress.md`._

## 1. Locked Decisions

| Topic | Decision |
|---|---|
| Template kinds | Kitchen ticket, customer receipt, daily report (Z) |
| Receipt printing | Yes - a manual "Print receipt" button per sale in Reports |
| Configuration | Header lines, footer lines, and per-field toggles; fixed sane layout |
| Cashier identity | Name only (resolved from the roster); unknown -> "Staff", never the id |
| Receipt trigger | Manual button on each sale in Reports/Transactions (no auto-print) |
| Report content | Full daily summary: store name, date + terminal, per-payment gross + counts, tax breakdown, tips, refunds/payouts, expected vs counted cash + variance, closing cashier name, invoice id |
| Storage | Per-terminal kv `templates:v1`, built-in defaults, editable in Settings > Templates with live preview + per-template "Reset to default"; not synced to the cloud |

## 2. Field Toggles (defaults)

- **Kitchen**: guest, time, tab id, modifiers, notes, course marker, prices (off), cashier (off).
- **Receipt**: store name, date, time, cashier, payment, unit prices, subtotal, taxes, tip, total, modifiers, notes.
- **Report**: store name, terminal, counts, per-payment, taxes, tips, refunds, variance, cashier, invoice id.

## 3. Architecture

### 3.1 Model + persistence (`src/lib/print/`)
- `templates.ts`: `TicketTemplate { header, footer, fields: Record<string, boolean> }`,
  `Templates { kitchen, receipt, report }`, `DEFAULT_TEMPLATES`, field metadata
  (key + label) per kind, `parseTemplates()`, `serializeTemplates()`.
- `templates-store.ts`: `loadTemplates()` / `saveTemplates()` /
  `resetTemplate(kind)` over kv `templates:v1`; load merges missing keys with
  defaults so older payloads gain new fields.
- `staff.ts`: `resolveStaffName(id)` via `pos.listStaff()` -> name; unknown ->
  "Staff".

### 3.2 Renderers (`src/lib/print/tickets.ts`, pure + tested)
- `kitchenTicketText(input, template)` - header lines first, structural
  `== Table N ==`, then toggled meta/items, footer last. Prices shown only if
  `fields.prices`.
- `receiptText(input, template)` - new; needs sale + resolved cashier name.
- `zReportText(data, template)` - expanded; renders from a `ZReportData`
  assembled by the caller.
- `kitchen.ts` loads templates + resolves the cashier name before enqueueing.

### 3.3 Z-report data
- `lib/closeout/preview.ts` gains `aggregateDay(sales, reversals, businessDate)`
  -> payment counts, aggregated taxes, tip cents. CloseoutScreen composes
  `ZReportData` (closeout record + aggregate + current float + store name +
  cashier name + invoice id via link lookup) and passes it to `enqueueZReport`.

### 3.4 UI
- Settings > **Templates** tab (manager-only): sub-tabs Kitchen / Receipt /
  Report; header + footer textareas; field toggle checkboxes; live preview
  (sample render); Save + Reset-to-default.
- Reports/Transactions: **Print receipt** button per sale -> `enqueueReceipt`.

## 4. Phase Tracker

| Phase | Name | Status | Depends on | Deliverable |
|---|---|---|---|---|
| T1 | Template model + store + staff name + renderers | Complete (verify) | - | templates.ts, templates-store.ts, staff.ts, template-driven kitchen/receipt/report builders, kitchen.ts rewire, tests |
| T2 | Settings > Templates UI + receipt print button | Complete (verify) | T1 | Templates tab (preview, toggles, save/reset), Reports Print receipt |
| T3 | Hardening + docs | Complete (verify) | T1-T2 | tests, build, docs closeout |

## 5. Acceptance Criteria
- Kitchen tickets, receipts, and Z-reports render from the stored templates.
- Cashier name (not id) appears wherever the cashier is shown; unknown -> "Staff".
- Editing a template changes the next printed ticket; live preview matches.
- Reset-to-default restores built-in layout per template.
- Receipts print manually from the Register (pre-payment "Print Bill" + post-payment "Print receipt") and from the Reports per-sale button; never automatically.
- No template configured (fresh terminal) uses defaults and still prints.

## 6. Progress Log

| Date | Area | Status | Summary | Verification |
|---|---|---|---|---|
| 2026-11-06 | Plan | Done | Created templates plan with locked decisions | Document review |
| 2026-11-06 | Register receipt triggers | Done (verify) | Cashier can print a pre-payment bill (`enqueueCartReceipt` -> `paid:false` renders "** BILL - NOT PAID **" + Balance due) and a post-payment receipt (`enqueueReceipt` on the just-paid sale) from the Register; a 'Paid' panel appears after payment with Print receipt / Dismiss; no auto prints. Reports keeps its per-sale reprint. | `cargo test` 73; `npm test` 122; `npm run build` passes |
| 2026-11-06 | T3 hardening + docs | Done (verify) | `templates.test.ts` (parse/merge/unknown-key/round-trip/clone/default-reset, 6 tests); Register cart-line layout fix (valid `shrink-0`/`min-w-0`, block-level `truncate`); full battery green | `cargo test` 73; `npm test` 121; `npm run build` passes |
| 2026-11-06 | T2 UI | Done (verify) | Settings > Templates tab (manager-only): Kitchen/Receipt/Report sub-tabs, header/footer textareas, per-field toggle checkboxes, live sample preview, Save + Reset-to-default; Reports Transactions: Print receipt button per real sale (enqueueReceipt). | `npm test` 115; `npm run build` passes |
| 2026-11-06 | T1 core | Done (verify) | `templates.ts` (model, defaults, field metadata, parse/merge/clone/reset), `templates-store.ts` (kv `templates:v1`), `staff.ts` (id->name, unknown->'Staff'), template-driven `kitchenTicketText`/`receiptText`/`zReportText` + `aggregateDay`; `kitchen.ts` rewired to load templates + resolve cashier name, added `enqueueReceipt` + full `enqueueZReport`; 'receipt' job kind (Rust+TS); CloseoutScreen assembles full report incl. invoice-id lookup | `cargo test` 73; `npm test` 115; `npm run build` passes |

## 7. Risks / Follow-ups
- Templates are per-terminal; a chain wanting identical tickets edits each
  terminal (company-sync is a possible later toggle).
- Receipt needs a client name for named tabs later; v1 receipt is per-sale.
- Historical Z variance uses the current float setting; acceptable for v1.
- Live preview uses a synthetic sample order; it won't reflect real data.
