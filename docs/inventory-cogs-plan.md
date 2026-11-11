# Inventory → COGS / Expense Plan

_Status: I1-I5 implemented; automated checks pass; manual inventory-count + real-Easy2Bill posting pending_
_Created: 2026-11-06_
_Purpose: record inventory accurately — purchases as an asset in the POS, and
post only the true P&L cost (Cost of Goods Sold + Waste) to Easy2Bill using the
periodic-count method._
_Companion docs: `implementation-progress.md`, `pos-easy2bill-integration.md`,
`printer-plan.md`, `closeout-plan.md`._

## 1. Accounting model (why not "purchase = expense")

An inventory purchase is an **asset** (stock on hand), not an expense. It hits
the P&L as **Cost of Goods Sold** only when the goods are sold (matched to the
revenue) or **Waste** when spoiled. Restaurant standard:

```
COGS(goods sold) = Opening inventory value
                 + Purchases value (period)
                 - Closing inventory value (physical count)
                 - Waste value (period)      # waste posted separately
```

Total period cost recognized = `Opening + Purchases - Closing` = COGS + Waste.

## 2. Locked Decisions

| Topic | Decision |
|---|---|
| COGS method | Periodic physical count: `Opening + Purchases - Closing` (no recipes) |
| Purchases in Easy2Bill | **No.** Purchase receipts stay in the POS as inventory value; Easy2Bill receives only COGS + Waste expenses |
| Waste | Posted as its own expense (category "Waste / Shrinkage") when it occurs (or rolled into the period posting) |
| COGS posting | One expense per count/period, category "Cost of Goods Sold", posted via the outbox to `companies/{cid}/expenses` |
| Costing | Weighted/last unit cost stored per stock item; movements carry the unit cost at time of receipt |
| Vendor/category source | Vendor + expense-category pickers fed from Easy2Bill (`customVendors`, `expenseCategories`), like the invoice-client picker |
| Currency | Integer cents locally; decimal dollars on the Easy2Bill payload (matches invoice convention) |
| Append-only | Counts and posted expenses are append-only; a re-count posts a corrective expense, never edits a prior one |

## 3. Data model (new migration V4)

- `inventory_items`: add `unit_cost_cents INTEGER NOT NULL DEFAULT 0`.
- `stock_movements`: add `unit_cost_cents INTEGER NOT NULL DEFAULT 0`,
  `vendor TEXT`, `expense_category TEXT`. A "receive" (add) movement records the
  cost paid + supplier; waste records the cost written off.
- `inventory_counts`: `id, period_start TEXT, period_end TEXT,
  opening_value_cents, purchases_value_cents, waste_value_cents,
  closing_value_cents, cogs_cents, counted_json TEXT, staff_id TEXT,
  expense_id TEXT, created_at INTEGER`. One row per count; holds the derived
  COGS and the emitted expense id.

## 4. Architecture

### 4.1 POS (Rust + TS)
- `adjust_stock` / waste commands accept `unitCostCents`, `vendor`,
  `expenseCategory`; update `inventory_items.unit_cost_cents` on receive
  (weighted or last-cost).
- New commands: `inventory_valuation(period)` (opening/purchases/waste value),
  `create_inventory_count(items, period)` → computes `cogs = opening +
  purchases - closing - waste`, stores the count, and enqueues the COGS expense
  (+ optional waste expense) in the same transaction.
- Stock screen: receive dialog gains cost + vendor + category; waste gains cost;
  a new "Inventory Count" flow captures counted quantities → shows computed COGS.

### 4.2 Easy2Bill emission (outbox)
- Add `expenses` to the worker route map → `companies/{cid}/expenses/{id}`
  (rules already allow member writes).
- COGS expense payload (Easy2Bill `Expense` shape): `issueDate`/`date` = period
  end, `category` = "Cost of Goods Sold", `vendor` = "Internal - Inventory",
  `subtotal`/`totalAmount` = cogs, `description` = "COGS {period} (opening +
  purchases - closing - waste)", `status` = "paid", `items[]` optional summary,
  `companyId`, `createdBy` (userId), `notes` with the formula inputs.
- Waste expense similarly, category "Waste / Shrinkage".
- Idempotency: deterministic expense id per count (`EXP-COGS-{periodEnd}`), so a
  re-run overwrites; a corrective re-count uses a new period/seq.

### 4.3 Settings
- Expense-category + vendor pickers reuse the clients-fetch pattern
  (`fetchExpenseCategories`, `fetchCustomVendors`). Default categories seeded to
  "Cost of Goods Sold" and "Waste / Shrinkage" if not chosen.

## 5. Phase Tracker

| Phase | Name | Status | Depends on | Deliverable |
|---|---|---|---|---|
| I1 | Cost + vendor/category on stock | Complete (verify) | - | V4 migration, adjust/waste capture cost+vendor+category, stock UI fields, tests |
| I2 | Valuation + purchases rollup | Complete (verify) | I1 | `inventory_valuation(period)`; inventory value + purchases/waste totals (POS-only) |
| I3 | Inventory count + COGS | Complete (verify) | I2 | Count flow; `create_inventory_count`; COGS = opening + purchases - closing - waste |
| I4 | Easy2Bill expense emission | Complete (verify) | I3; worker `expenses` route | COGS + Waste expenses to `companies/{cid}/expenses`; vendor/category pickers |
| I5 | Hardening + docs | Complete (verify) | I1-I4 | tests, emulator check for `expenses`, docs |

## 6. Acceptance Criteria
- Receiving stock captures a unit cost + vendor; inventory value is computable.
- Purchases are NOT posted to Easy2Bill (POS-only asset).
- A count computes `COGS = opening + purchases - closing - waste` and shows it.
- Posting a count creates a COGS expense (category "Cost of Goods Sold") in
  Easy2Bill via the outbox, idempotent; waste creates/rolls into a Waste expense.
- Re-count posts a corrective expense; prior expenses are never edited.
- Total cost visible in Easy2Bill for a period = opening + purchases - closing.

## 7. Test Matrix
- [ ] Movement cost/vendor/category round-trip; inventory unit-cost update on receive.
- [ ] Valuation: purchases/waste totals from movements over a period; opening from prior count.
- [ ] COGS formula incl. the `- waste` term (no double count).
- [ ] Count creates COGS expense with correct Easy2Bill `Expense` fields; idempotent re-run.
- [ ] `expenses` outbox route delivers to `companies/{cid}/expenses`.
- [ ] `npm test`, `cargo test --quiet`, `npm run build`, `npm run test:emulator`.

## 8. Decision Log

| Date | Decision |
|---|---|
| 2026-11-06 | Periodic-count COGS (not recipe, not cash-basis purchase=expense) |
| 2026-11-06 | Purchases stay POS-only (asset); Easy2Bill gets COGS + Waste expenses |
| 2026-11-06 | COGS = opening + purchases - closing - waste; waste posted separately |
| 2026-11-06 | vendor/category via Easy2Bill pickers (N/A: purchases are POS-only; posted COGS/Waste use fixed categories); append-only corrective expenses |

## 9. Progress Log

| Date | Area | Status | Summary | Verification |
|---|---|---|---|---|
| 2026-11-06 | Plan | Done | Created inventory/COGS plan with locked decisions | Document review |
| 2026-11-06 | I4 expense emission | Done (verify) | Worker route map + paths: `expenses` -> `companies/{cid}/expenses/{id}` (rules already allow member writes). Rust `post_count_expenses(countId, cogs, waste?)` enqueues COGS (+ optional Waste) expenses in one tx and marks the count posted (double-post blocked). TS binding + Inventory Stock tab lists recent counts with a 'Post COGS to Easy2Bill' button (Posted badge once done). New Rust test `post_count_expenses_marks_and_blocks_double_post` | `cargo test` 81; `npm test` 124; `npm run build` passes |
| 2026-11-06 | I5 hardening + docs | Done (verify) | Emulator roundtrip extended with the `expenses` route (17/17 PASS). Reconciled the I4 note: vendor/category pickers are moot (purchases are POS-only; posted COGS/Waste use fixed categories). Master docs updated (status row -> Done, section, history, verification counts) | `cargo test` 81; `npm test` 124; `npm run build`; `npm run test:emulator` 17/17 |
| 2026-11-06 | I3 count + COGS | Done (verify) | V5 migration `inventory_counts` table + `InventoryCount`/`CountLine` models. Rust `create_inventory_count` computes `COGS = opening + purchases - closing - waste` (opening = prior count's closing) and stores the count; `list_inventory_counts` for history/opening. TS types + `pos.createInventoryCount`/`listInventoryCounts` bindings; Inventory > Stock gains a Stock Count dialog (per-item counted qty, live closing + COGS preview, save). New Rust test `inventory_count_computes_cogs_with_opening` | `cargo test` 80; `npm test` 124; `npm run build` passes |
| 2026-11-06 | I2 valuation | Done (verify) | Rust `inventory_valuation(start?, end?)` -> `InventoryValuation` (on-hand value = sum qty x unit cost; purchases/waste valued over an optional `[start,end)` ISO window from stock_movements). TS type + `pos.inventoryValuation` binding; Inventory > Stock tab shows a 3-tile strip: Inventory value, Purchased (month), Waste (month). New Rust test `valuation_totals_on_hand_and_period_flows` | `cargo test` 79; `npm test` 124; `npm run build` passes |
| 2026-11-06 | I1 cost on stock | Done (verify) | V4 migration: `inventory_items.unit_cost_cents` + `stock_movements.unit_cost_cents/vendor/expense_category`. `adjust_stock` now records cost/vendor/category and updates the item's last unit cost on receive; movement/inventory payloads + snapshot import/export carry the fields; TS types + `adjustStock` binding extended; Catalog receive dialog gains Unit cost/Vendor/Cost category (add only) and waste gains unit cost. New Rust test `receive_records_cost_vendor_and_updates_unit_cost` | `cargo test` 78; `npm test` 124; `npm run build` passes |

## 10. Risks & Follow-ups
- Requires unit costs to be captured on receipts; historical stock has none
  (start costing from next receipt or a one-time opening valuation).
- First period "opening" is 0 until a baseline count is taken — recommend an
  opening inventory count as go-live.
- Easy2Bill is single-entry; "Cost of Goods Sold" and "Waste" are expense
  categories, not a true asset ledger. Purchases-as-asset visibility lives in
  the POS only.
- Weighted vs last cost: v1 uses last received unit cost for valuation; FIFO is
  a future refinement.
- COGS timing (monthly vs per close) — default to a period the manager counts.
