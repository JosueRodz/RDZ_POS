# POS Refunds — Design (decisions locked 2026-12-20)

Status: locked via owner Q&A. Implement in phases (P1 Rust/types+validation, P2 Reversals UI + nav + shortcuts, P3 refund slip print).

## Current state (before)
Refunds exist only as data: `ReversalRecord{type:"refund", saleId?, amountCents, reason}` append-only via Rust `create_reversal` (+ outbox `posReversals`), listed in Reversals screen, deducted in closeout by linked sale's payment type, Z shows combined Refunds/Payouts. No creation UI, no cap, no tax/tip split. Reversals route exists but has **no nav entry** (URL-only access).

## Locked decisions
1. **Scope:** full or partial **amount** refund against a paid sale (no line-level in v1).
2. **Entry:** Reversals screen → *New refund* → find/select sale. Plus sale-row shortcuts (Reports transaction row, Register last-sale) deep-linking with the sale preselected. **Reversals gets a left-rail nav item for all staff.**
3. **Authorization:** **any cashier, no PIN** — cashier (session staff) id logged on the reversal.
4. **Amount:** cash-out total returned to customer (tax+tip included), defaults to remaining refundable. **Tax reversed pro-rata** (subtotal/tax/tip shares stored on the reversal).
5. **Tender:** not tracked separately; refund stays attributed to the original sale's payment type for closeout (card/ATH are record-only).
6. **Cap:** **cumulative** refunds per sale ≤ sale total; lookup shows already-refunded + remaining.
7. **Reason:** fixed codes `wrong_order | quality | duplicate_charge | complaint | other`; **note required for `other`**, optional otherwise. Stored as `reason=code`, `note=text`.
8. **Timing:** allowed **anytime**, even after closeout/daily invoice (invoice untouched, append-only; reversal dated on refund day).
9. **Stock:** no auto-restock (manual Adjust Stock if goods return).
10. **Print:** refund slip offered on success / reprintable from the reversal row, via print queue.

## Data model (V11)
- `reversals` += `subtotal_cents`, `tax_cents`, `tip_cents` (nullable; null for legacy voids/payouts), `note TEXT`.
- Refund breakdown (server-computed in Rust for `type=refund`):
  taxShare = round(amount × saleTaxTotal / saleTotal); tipShare = round(amount × saleTip / saleTotal); subtotalShare = amount − taxShare − tipShare (≥0).
- Server validation in `create_reversal` for refunds: sale exists, amount > 0, cumulative ≤ sale total (in-tx), reason in code set, note required for `other`. Void/payout internal paths unchanged.

## Phases
- **P1:** V11 + models (Rust/TS), validation + breakdown, payload fields, `lib/refunds.ts` helpers (codes, remaining, breakdown preview) + tests.
- **P2:** AppShell Reversals nav (all roles); Reversals *New refund* dialog (sale search/select, remaining, amount default=remaining, code select, note rule); Reports row + Register last-sale Refund shortcuts (state preselect).
- **P3:** `refundSlipText` (tickets.ts) + `enqueueRefundSlip` (kitchen.ts, receipt job kind); Print action on refund rows and after issuing.
