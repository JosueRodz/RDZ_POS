# Closeout (Close the Day) Plan

_Status: K1-K4 implemented; automated checks pass; manual close-flow sign-off pending_
_Created: 2026-11-05_
_Last updated: 2026-11-05_
_Companion docs: `pos-easy2bill-integration.md`, `ui-wiring-plan.md`,
`implementation-progress.md`._

## 1. Purpose

Give the register a real end-of-day flow: compute what the drawer should
contain from local sales and reversals, capture the counted cash, show the
variance, require a reason past a threshold, and record an append-only closeout
that syncs to Easy2Bill. Today the data layer exists but nothing performs the
reconciliation.

## 2. Current State

- Rust: `create_closeout` (append-only, idempotent by id, syncs `posCloseouts`)
  and `list_closeouts` exist; `CloseoutRecord` carries business date, counted
  cash, per-payment totals, sales/reversal counts, scope stamps.
- `/closeout` route renders a read-only history list; no nav entry; **no UI
  ever creates a closeout**.
- Reports computes daily totals client-side from `listSales`.
- Tab voids (no `saleId`) already appear in Reversals and are excluded from
  sales.

## 3. Locked Decisions

| Topic | Decision |
|---|---|
| Who closes | Any signed-in staff member; the record attributes `staffId` |
| Open tabs | Close is blocked until every open tab is paid, voided, or discarded; the screen lists them with a jump to Tables |
| Re-close same day | Allowed; append-only, the newest record for the date is authoritative |
| Opening float | Per-terminal value stored in kv (`floatCents`), editable from the closeout flow |
| Variance rule | Non-zero variance within a threshold (kv `varianceThresholdCents`, default 100 = $1.00) passes silently; beyond it a reason is required |
| Money math | Expected cash = float + cash sale totals - cash refunds/payouts; card/ATH totals are reference only; tab voids with no sale do not affect the drawer |
| Record shape | Reuse `CloseoutRecord` unchanged; id `clo-{uuid}`; `totalsByPayment` in cents keyed by payment type; snapshot of sales/reversals counts |
| Invoice model | **No per-sale invoices.** The first close of a terminal/day generates one Daily Summary Invoice representing the day's sales; hundreds of sales produce one invoice |
| Per-sale action | Removed entirely from the Register UI and client lib; Rust invoice primitives stay for the close flow |
| Invoice scope | One invoice per terminal close (v1 is one terminal per location) |
| Re-close policy | Supplemental invoice: each close posts a NEW invoice covering only the day's still-unlinked sales (first close = whole day; a later close after new sales = the delta). A close with no new unlinked sales posts no invoice (audit closeout only). Immutable trail; no transaction is stranded |
| Tips | Excluded from invoice totals (recorded as metadata on invoice and closeout); tips are not restaurant income |
| Invoice lines | One line per payment method ("Cash sales - 123 transactions") + exact tax breakdown summed from per-sale tax lines |
| Traceability | Invoice carries `saleIds[]` + `closeoutId`; `posInvoiceLinks/{saleId}` maps each sale to the daily invoice (many-to-one) and prevents re-invoicing across day boundaries |
| Client | Posted to the walk-in / daily-summary client; anonymous sales never become per-customer invoices |
| Sync | `posCloseouts`, `invoices`, and `posInvoiceLinks` rows all go through the outbox in one local transaction; `posDailySummaries` is a follow-up |
| Printing | Z-report print is deferred with ESC/POS work |

## 4. Architecture Changes

### 4.1 Shared math (TypeScript, pure)

- `src/lib/closeout/preview.ts`:
  - `dayBounds(businessDate)` -> local midnight range.
  - `computePreview({ sales, reversals, floatCents, countedCents, thresholdCents })`
    -> `{ totalsByPayment, expectedCashCents, varianceCents, needsReason,
    saleCount, reversalCount }`.
  - Reversal attribution: refund/payout subtracts from the payment type of the
    linked sale (lookup by `saleId`); voids without `saleId` are counted for
    audit but never move cash.
  - `buildDailyInvoiceDraft(preview, sales, invoiceId, stamps)` -> the daily
    invoice payload: per-payment lines, exact tax component sums, subtotal,
    tax, total (tips excluded, `tipAmount` metadata), `saleIds`,
    `closeoutId`.
- Unit-tested with fixture data; no Tauri dependency.

### 4.2 Terminal settings (kv)

- `floatCents` (default 0) and `varianceThresholdCents` (default 100) stored
  via existing kv commands; edited inline in the closeout flow; not synced to
  the cloud (per-terminal, like `tableCount`).

### 4.3 UI

- Rebuild `CloseoutScreen` into two zones:
  - **Close Register card**: business date (default today), precheck banner
    for open tabs (count + "Go to Tables"), computed summary (sales count,
    gross by payment, expected cash), counted-cash input, live variance
    (over/short, colored), reason textarea when required, float/threshold
    inline edit, confirm button -> `pos.createCloseout`.
  - **History list** (existing view) refreshed after each close; newest per
    date marked authoritative.
- Add a **Close** nav item (visible to all staff; ordering: Tables, Orders,
  Inventory, Reports, Close, Staff, Settings).
- After a successful close: toast + record appears in history; offline-safe
  (append-only, outbox syncs when connected).

### 4.4 Daily Summary Invoice (Rust, single transaction)

- New command `close_day(conn, input)` in `commands/closeout_day.rs`:
  1. Verify no open tabs in scope (`tabs` status open) -> block.
  2. Insert the `CloseoutRecord` (append-only, idempotent by id) + enqueue
     `posCloseouts`.
  3. If no invoice exists yet for this terminal+businessDate (check
     `invoice_links`-style guard: `closeouts` carry the id; invoice doc id is
     deterministic `INV{YYYYMMDD}-{term4}-{seq}` and links are keyed per
     saleId), generate the Daily Summary Invoice:
     - lines: one per payment method with transaction count and net amount
       (decimal dollars, Easy2Bill convention);
     - taxes: per-component sums from each sale's stored tax lines;
     - `total` = subtotal + tax (tips excluded from total; `tipAmount` is
       metadata);
     - `saleIds`: all day's sale ids not already linked to an invoice;
     - `status: paid`, `paidAt` = close time, `type: "daily-summary"`,
       `closeoutId`, scope stamps;
     - enqueue `invoices` at `companies/{cid}/invoices/{invoiceId}`.
     - enqueue `posInvoiceLinks/{saleId}` for every included sale.
  4. Commit. Client-generated ids make a retried `close_day` idempotent; a
     second close of the same date appends a closeout and skips the invoice.
- Reuses `next_invoice_seq` counter semantics with a terminal-scoped date key
  so multi-register futures do not collide.

### 4.5 Per-sale invoice removal

- `RegisterScreen`: delete the post-payment invoice panel, `invoiceableSale`
  state, and `onInvoiceSale`.
- `src/lib/register/invoiceSale.ts` and its test: removed; the daily flow
  replaces it.
- Rust `invoice_sale` / `put_invoice_link` commands stay (used by the close
  flow's link writes and kept for Easy2Bill compatibility), but no UI path
  creates per-sale invoices.

## 5. Phase Tracker

| Phase | Name | Status | Depends on | Deliverable |
|---|---|---|---|---|
| K1 | Preview math + terminal kv | Complete (verify) | - | `lib/closeout/preview.ts` with tests; kv float/threshold helpers |
| K2 | Close flow UI + close_day command | Complete (verify) | K1 | Rebuilt CloseoutScreen; Rust `close_day` (closeout + daily invoice + links, one transaction); Close nav item |
| K3 | Remove per-sale invoices | Complete (verify) | K2 | Register invoice panel gone; `invoiceSale.ts` removed; docs updated |
| K4 | Hardening + docs | Complete (verify) | K1-K3 | Full test/build pass, emulator check for `invoices` + links, docs closeout |

## 6. Phase Details

### K1 - Preview math + terminal kv

Status: Complete (pending user verification)

Tasks:

- [x] `src/lib/closeout/preview.ts`: day bounds, payment-type totals,
      reversal attribution, expected cash, variance, threshold logic.
- [x] Vitest fixtures: cash sales with tips, card sale, cash refund on a card
      sale day (no cash effect), cash payout, tab void with no sale, multiple
      closes.
- [x] `src/lib/closeout/terminal.ts`: get/set `floatCents` and
      `varianceThresholdCents` via kv with defaults and clamping.

### K2 - Close flow UI + close_day command

Status: Complete (pending user verification)

Tasks:

- [x] Rust `close_day` command: open-tab guard, closeout insert + enqueue,
      first-close daily-summary invoice + per-sale `posInvoiceLinks`
      enqueue, one transaction; deterministic invoice id; idempotent retry.
- [x] Rust tests: blocked by open tabs; invoice posted once per
      terminal+date; re-close appends without second invoice; links created
      for every included sale.
- [x] Close Register card with prechecks, summary, counted input, variance,
      reason, float/threshold editing.
- [x] Open-tab block banner with jump to Tables.
- [x] Confirm -> `pos.closeDay` with `clo-{uuid}`, business date, totals
      snapshot, counts, stamps from session.
- [x] History list refresh + "latest is authoritative" marker per date;
      invoice id shown when the close posted one.
- [x] Add Close to sidebar nav for all roles.
- [x] Success/error toasts; disabled state while submitting.

### K3 - Remove per-sale invoices

Status: Complete (pending user verification)

Tasks:

- [x] Delete the Register post-payment invoice panel and state.
- [x] Remove `src/lib/register/invoiceSale.ts` and its test.
- [x] Update `pos-easy2bill-integration.md` section 4 to the daily-summary
      invoice model.

### K4 - Hardening + docs

Status: Complete (manual close-flow sign-off pending)

Tasks:

- [x] `npm test`, `cargo test --quiet`, `npm run build`.
- [x] Emulator: verify `invoices` + `posInvoiceLinks` routes for a daily
      invoice payload.
- [ ] Manual: full close flow on dev data incl. blocked-by-open-tabs and
      variance-requires-reason paths. (user sign-off pending)
- [x] Update `implementation-progress.md` and this doc.

## 7. Acceptance Criteria

- A close computes expected cash from local data and matches manual math on
  fixtures.
- Open tabs block the close and are listed with a path to resolve them.
- Variance beyond the threshold requires a reason; within it, close proceeds.
- Re-closing a date appends a new record; history shows both; newest wins.
- Exactly one Daily Summary Invoice exists per terminal per business date,
  created by the first close; it totals sales + tax with tips excluded and
  references every included `saleId`.
- No UI path can create a per-sale invoice.
- Closeout records, the daily invoice, and its sale links sync through the
  outbox in one local transaction; nothing bypasses the outbox.
- Any staff member can close; the acting staffId is stamped.

## 8. Test Matrix

- [x] Expected cash with float, cash sales, tips, payouts, refunds.
- [x] Card/ATH sales do not affect expected cash.
- [x] Tab voids (no saleId) excluded from cash math, counted in reversals.
- [x] Variance threshold boundary behavior.
- [x] Open-tab precheck blocks confirm.
- [x] Multiple same-day closeouts append; newest authoritative.
- [x] Daily invoice posts once per terminal+date; re-close posts none.
- [x] Daily invoice total = sales + tax, tips excluded; saleIds complete.
- [x] `posInvoiceLinks/{saleId}` created for every included sale; already
      linked sales excluded from a later invoice.
- [x] `invoices` + `posInvoiceLinks` emulator roundtrip for daily payload.
- [x] `npm test`, `cargo test --quiet`, `npm run build`.

## 9. Decision Log

| Date | Decision |
|---|---|
| 2026-11-05 | Any staff with PIN can close; manager-only deferred unless abuse appears |
| 2026-11-05 | Close blocked while tabs are open (no carry-over in v1) |
| 2026-11-05 | Re-close allowed; append-only, newest per date authoritative |
| 2026-11-05 | Float and variance threshold are per-terminal kv settings |
| 2026-11-05 | Variance threshold default $1.00; reason required beyond it |
| 2026-11-05 | v1 syncs `posCloseouts` only; `posDailySummaries` and Z-print follow up |
| 2026-11-05 | Per-sale invoices removed; one Daily Summary Invoice per terminal close replaces them (hundreds of sales -> one invoice) |
| 2026-11-05 | Invoice posts on first close only; re-closes never touch invoices |
| 2026-11-06 | Superseded the first-close-only rule: re-closes now post a SUPPLEMENTAL invoice covering only the day's still-unlinked sales, so late same-day sales are never stranded. A close with no new unlinked sales posts no invoice |
| 2026-11-05 | Tips excluded from invoice total (metadata only) |
| 2026-11-05 | Invoice lines aggregate per payment method with exact per-sale tax sums |
| 2026-11-05 | `posInvoiceLinks/{saleId}` kept as many-to-one guard against re-invoicing |

## 10. Progress Log

| Date | Area | Status | Summary | Verification |
|---|---|---|---|---|
| 2026-11-05 | Plan | Done | Created closeout plan with locked decisions | Document review |
| 2026-11-05 | Plan revision | Done | Switched to Daily Summary Invoice per terminal close (no per-sale invoices); added K3 removal phase; synced `pos-easy2bill-integration.md` section 4 | Document review |
| 2026-11-06 | Supplemental invoices | Done (verify) | Re-close now posts a supplemental invoice for the day's still-unlinked sales (was first-close-only), so late same-day sales are never stranded. Rust `close_day` filters already-linked sale ids and invoices the delta with a new seq; added `list_invoiced_sale_ids` command + binding; CloseoutScreen invoices only the unlinked subset. New Rust test `close_day_reposts_supplemental_invoice_for_new_sales` | `cargo test` 77; `npm test` 124; `npm run build` passes |

## 11. Risks and Follow-ups

- Timezone/business-date drift: sales are stored as UTC ISO; day bounds use
  terminal-local midnight. Revisit if multi-timezone locations arrive.
- Cash tips sit in the drawer but are excluded from the invoice total;
  "cash out to cashier" payouts are recorded as payout reversals and subtract
  from expected cash. A dedicated quick action is a follow-up.
- Named-tab customers no longer receive per-customer invoices from the POS;
  if that becomes a requirement, it is an Easy2Bill-side feature over
  `posSales`, not a POS invoice path.
- If `listSales` history grows large, move day filtering into a Rust
  `sales_and_reversals_for_day` command (indexes exist on created_at).
- Z-report printing lands with the ESC/POS milestone.
