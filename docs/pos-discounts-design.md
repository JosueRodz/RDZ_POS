# POS Discounts — Design (decisions locked 2026-12-08)

Status: locked via owner Q&A. Implement in phases (P1 data+math, P2 register UI, P3 promos in Settings, P4 receipt/Z/reports).

## Current state (before)
No discount support: `SaleRecord`/`CartLine` have no discount fields; `saleTotals` taxes the gross subtotal; no promo entities.

## Locked decisions
1. **Types:** order-level and line-level; percent **and** fixed-$ at both levels.
2. **Exclusivity:** order and line discounts cannot combine on one sale. Either line discounts or one whole-order discount.
3. **Tax:** both pre-tax (discount amount excludes tax). Order discount is on the full subtotal regardless of taxable status, allocated proportionally across lines; tax on net taxable share. Line discount applies only to its line (tax if that line is taxable).
4. **Cap:** max **50% equivalent everywhere**. % validated ≤50; fixed $ validated ≤50% of line/subtotal — in promo definitions and at the till. Totals never negative.
5. **Recalculation:** % discounts recompute on cart changes; fixed $ kept but re-capped at 50% of the new base.
6. **Tip:** tip % presets apply to the **discounted** subtotal.
7. **Authorization:**
   - Promo (locked preset): **no PIN**, cashier logged.
   - Staff meal (manual order code): **no PIN**, cashier logged.
   - Manual order (Comp / Loyalty / Error / Other): **manager PIN always**.
   - Manual line: **manager PIN always**.
8. **Reasons:**
   - Promo: reason = promo code word (typed at register, case-insensitive lookup).
   - Staff meal: fixed code `staff_meal`.
   - Manual order: fixed codes `comp | loyalty | error | other` (+ optional note on Other).
   - Line: **free text required** every time.
9. **Promos (manager-created):** Settings → Register “Promos” card, **local-only per terminal** (kv, like printer/templates). Fields: code word (name), kind (%/fixed $), value, active toggle. Delete allowed; past sales keep snapshots. Whole-order only. Values validated ≤50% equivalent at definition (% ≤50; $ definition only sanity >0, cap enforced at apply vs the cart).
10. **Line placement:** discount in ItemDialog at add time **and** editable from the cart line later (PIN each change).
11. **Display:** receipt shows line discount under its item and order discount before tax with promo/code name; always shown when present (no template toggle in v1). Z report: gross sales, discounts total, net sales.
12. **Reporting:** discount totals by reason/promo and by staff (cashier for promo/staff-meal; approving manager for manual).

## Data model
- Per line (`CartLine.discount`): `{ kind: "percent"|"fixed", value: number (percent points or cents), amountCents: number, reasonText: string, appliedBy: string (manager id), approvedBy?: string }`
  - percent `value` = percentage points (e.g. 10 = 10%); amountCents computed, capped at 50% of line gross (line gross incl. modifiers × qty).
- Per sale (`SaleRecord.orderDiscount`): `{ kind, value, amountCents, source: "promo"|"staff_meal"|"manual", code: string (promo code word or fixed code), promoId?: string, appliedBy: string (cashier or manager), note?: string }`
  - amountCents computed against subtotal (after no line discounts — mutually exclusive), capped at 50% of subtotal.
- Snapshot semantics: amounts/reasons frozen on the sale; later promo edits/deletes don’t affect history.
- Typed tab persistence: lines carry discount in `lines_json`; order discount must persist on open tabs too (new tab field, same shape).

## Totals math (`saleTotals`)
1. lineGross = (unit + modifiers) × qty (existing)
2. lineDiscount¢ = clamp(computed, 0, 50% × lineGross) — percent: round(lineGross × pct/100); fixed: min(value¢, cap)
3. lineNet = lineGross − lineDiscount¢
4. subtotalGross = Σ lineGross; subtotalNet = Σ lineNet (line mode)
5. Order mode: orderDiscount¢ = clamp(computed vs subtotalGross, 50%); allocate proportionally by lineNet(=lineGross in order mode) for tax: each line taxable net = taxableLineGross × (subtotalGross − orderDiscount¢)/subtotalGross
6. Taxes on net taxable (per existing rates, only taxable lines)
7. Tip % (caller computes tipCents) on **subtotalNet** (after discounts, before tax)
8. total = subtotalNet − orderDiscount¢ + tax + tip (order mode: subtotalNet = subtotalGross, subtract order discount once)

## Phases
- **P1:** types (TS+Rust), V10 migration (sale_items.discount_json, sales.order_discount_json, tabs.order_discount_json), `saleTotals` + tests, Rust create_sale persistence + Firestore payload (discounts, gross/net), snapshot round-trip.
- **P2:** Register UI — Discount sheet (Promo typed code / Staff meal / Manual order), ItemDialog + cart-line discount edit, manager PIN (+ identity capture), mutual exclusion, recalc on cart change.
- **P3:** Settings → Register Promos card (local kv `promos:v1` CRUD + active toggle), promo lookup binding.
- **P4:** Receipt/Z display (tickets.ts + templates field), Reports discount totals by reason/staff, closeout preview discount line.
- **P5:** verify (151+ TS tests, cargo, build), commit locally (no push unless told).
