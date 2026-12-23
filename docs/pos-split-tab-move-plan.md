# Split tab — move items between tabs + merge tabs (implementation plan)

Status: implemented P1–P5 (2026-12-23) — Rust `move_tab_line`/`merge_tabs` + V12 `merged_into_tab_id`, Register/Tables UI, EN/ES. Verified: 165 TS tests, 121 Rust tests, build green. Manual in-app verification still pending; uncommitted pending owner go-ahead.
Feature names in UI: **Move item** (correction flow) and **Merge tabs** (consolidate two
checks into one) — neither is a check-splitting sale flow.

## Problem

A table can hold several independent tabs/checks (e.g. two guests at Table 4). If the
cashier rings an item on the wrong tab, today the only fix is delete + re-ring on the
correct tab — losing modifiers/notes and re-firing kitchen logic. Cashiers need to move
the mis-ringed item(s) to the correct tab **before payment**.

## Locked decisions

1. **Purpose**: move item(s) from one open tab to another **existing** open tab on the
   **same table** (takeout tabs move among takeout tabs). No cross-table moves, and the
   move dialog does **not** create a new tab (new tabs are still created from Tables).
2. **Granularity**: one line per move, **partial quantity allowed** (1…line qty).
   No multi-select in v1.
3. **Fired lines may move**, with **no kitchen correction print** — check-level fix only.
   The moved portion keeps its `fired` state on the destination (it was already fired;
   `unfiredLines()` must not re-fire it at destination payment).
4. **Discounts**: the moved portion keeps its line discount normally, **except** when it
   would conflict with the destination tab’s order discount (line discounts and order
   discounts are mutually exclusive everywhere) — then the moved portion is **stripped of
   its discount** (moves at full price). Source tab keeps its own order discount.
5. **Permission**: any logged-in cashier. No manager PIN. (Still requires an active staff
   session like every register action; the acting `staffId`/timestamp should be recorded —
   see audit note below.)
6. **Merge**: if the destination already has a line with the same item + modifiers + note
   + fired state (+ discount state after the strip decision), quantities merge into it;
   otherwise a new line is added.
7. **Empty source**: if the move leaves the source tab with zero lines, the source tab is
   **auto-discarded** (cancelled) in the same operation.
8. **Entry point**: Register screen, per-line **Move** action next to qty/note/discount.

### Merge-tabs decisions (added 2026-12-23)

9. **Semantics**: pairwise merge — cashier picks a source tab and a destination tab on the
   same table; all source lines fold into the destination. Repeatable step by step.
   (“Merge all tabs on the table at once” is **not** in v1.)
10. **Survivor**: the **chosen destination** tab survives (keeps id, guest name/count,
    opened-at). Guest info is **never inherited** — if the destination has none, the
    merged tab simply has none.
11. **Discounts — destination wins**: the merged tab keeps the destination’s discount
    setup. The source’s order discount is always dropped. Source line discounts that
    would conflict with the destination’s surviving order discount are stripped (same
    strip rule as item-move). No blocking errors; the confirm dialog previews the effect.
12. **Duplicate lines**: matching lines (item+modifiers+note+fired+discount state) merge
    quantities, consistent with item-move; others stay separate.
13. **Permission**: any logged-in cashier (no manager PIN), same as item-move.
14. **Entry points**: **Register** (“Merge tab…” on the open tab, pick destination
    sibling) and **Tables** (action on a tab card/tray: merge this tab into another tab
    on the same table). Both call the same command.
15. **Source fate**: source freezes with a new terminal status **`merged`** plus
    `mergedIntoTabId` → destination. Excluded from open-tab lists and day-close blockers;
    preserved locally and in Firestore (`posTabs`) for audit. (Not `cancelled`, not deleted.)

## Current architecture it builds on

- Tabs are `TabRecord`s (`src/lib/types.ts`): `lines: CartLine[]`, `orderDiscount`,
  `tableNumber`, `tabType` (`dine_in` | `takeout`), guest fields, scope tuple
  (`companyId/userId/staffId/terminalId/locationId`), status
  (`open | paid | voided | cancelled`).
- Register keeps the open tab’s lines in the cart store and persists via debounced
  `syncOpenTab()` (500 ms, `src/lib/register/tabs.ts`) → Rust `upsert_tab`
  (`src-tauri/src/commands/tabs.rs`), which freezes terminal tabs and enqueues the
  `posTabs` Firestore payload (`requeue_conn`, last-write-wins).
- Multiple tabs per table already exist (`openTab()` in `tabs.ts`, Tables screen);
  `sameTabScope()` filters loaded tabs by company+user+terminal+location.
- Empty-tab discard already exists: `cancel_tab_conn` (any staff, empty tabs only).

## Design

### New Rust command: `move_tab_line`

One transaction touching both tabs (two independent `upsert_tab` calls would risk a
half-moved state if the second write fails):

```
move_tab_line_conn(conn, input: {
  sourceTabId, destinationTabId, lineId, quantity, staffId
}) -> { source: TabRecord, destination: TabRecord }
```

Steps inside the transaction:

1. Load both tabs fresh by id. Reject unless: both `status == "open"`, both in the same
   scope (company/user/terminal/location — reuse the `sameTabScope` fields), and same
   table (`tableNumber` + `tabType` equal; takeout↔takeout allowed).
2. Find the source line by `lineId`; validate `1 <= quantity <= line.quantity`.
3. Build the moved portion from the source line with `quantity`:
   - `fired` preserved.
   - Discount: if the line has a discount **and** destination has an `orderDiscount`,
     set moved portion `discount = null` (strip). Otherwise keep a copy; recompute its
     `amountCents` for the moved quantity (same helper the sale commit stamps with).
   - Partial move: source line quantity decreases; whole-line move: source line removed.
4. Destination: merge into a matching line (item + modifiers + note + fired + discount
   equality after step 3) or append a new line. Destination order discount unchanged.
5. Source: if no lines remain → set status `cancelled` (reuse `cancel_tab_conn` logic;
   also clear `order_discount_json`). Otherwise persist source lines + its order discount.
6. Persist both tabs and enqueue **both** `posTabs` payloads (`requeue_conn`) in the same
   transaction — sync stays consistent even if the app closes mid-move.
7. Audit (v1, minimal): stamp `updated_at`-style fields already on the tab rows; do **not**
   add a new history table in v1. *(Optional Phase 3: append-only move events.)*

Register the command in `src-tauri/src/lib.rs`, wrap in `src/lib/tauri.ts`
(`pos.moveTabLine(...)`), and add a thin TS helper in `src/lib/register/tabs.ts`
(`moveTabLine(input)`), mirroring `syncOpenTab`/`payTab`.

### Register UI

- Load sibling tabs: extend the Register mount effect (or a small hook) to also load open
  tabs for the session, filtered to the active tab’s table+type, excluding the active tab
  and terminal statuses. Refresh the list after a move and when returning to Register.
- Per-line **Move** button (icon e.g. `ArrowRightLeft`) in the line actions row.
  Disabled/hidden when no sibling tab exists on that table.
- **Move dialog** (existing Dialog primitives):
  - Destination list: radio rows with guest/customer name (if any), line count, tab total.
  - Quantity stepper: 1…line qty, default = full line qty.
  - Warning line when the strip rule applies: “This item has a discount; the destination
    tab has an order discount, so the moved item will be full price.”
  - Confirm → call `moveTabLine` → **replace cart lines + source order discount from the
    returned source tab** (source of truth), cancel any pending debounced sync so it
    doesn’t overwrite with stale lines, toast success. If the source was auto-discarded,
    navigate back to Tables (`/tabs`) like the no-tab fallback.
- The existing idle-lock tab flush (`registerTabFlush`) keeps working: a completed move is
  already persisted transactionally, so the flush is a no-op sync.

### Merge tabs design

New Rust command `merge_tabs` (same transaction style as `move_tab_line`):

```
merge_tabs_conn(conn, input: {
  sourceTabId, destinationTabId, staffId
}) -> { source: TabRecord, destination: TabRecord }
```

Migration **V12**: `ALTER TABLE tabs ADD COLUMN merged_into_tab_id TEXT;`
(`is_terminal` gains `"merged"`; `tab_payload` adds `mergedIntoTabId`.)

Steps inside the transaction:

1. Load both tabs fresh. Reject unless distinct, both `open`, same scope fields, same
   table (`tableNumber` + `tabType`; takeout↔takeout).
2. Discount resolution (**destination wins**): surviving setup = destination’s.
   - Source `orderDiscount` → always dropped.
   - Source line discounts → stripped **iff** destination keeps an order discount;
     otherwise kept (amounts recomputed for their quantities).
   - Destination’s own lines are untouched.
3. Fold source lines into destination with the same matching-line merge as item-move
   (item+modifiers+note+fired+discount equality after step 2); `fired` preserved.
   Destination guest fields unchanged (never inherit).
4. Source: `status = "merged"`, `merged_into_tab_id = destination.id` (lines/order
   discount cleared or retained? — retain the frozen lines for audit readability, but the
   tab is terminal and excluded everywhere; decide in P1 tests and keep payload parity).
5. Persist both; enqueue both `posTabs` payloads in the same transaction.
   Day-close blocker already counts only `status='open'`, so merged sources never block.

An empty source merges trivially (no lines move; source still becomes `merged`) — the
command allows it; the UI only offers merge when a sibling destination exists.

**UI**: Register “Merge tab…” and Tables tab-card action open a confirm dialog: destination
radio list (guest name, lines, total), plus a preview line computed client-side — merged
line count/total and any discount amounts that will be dropped/stripped (decision #11).
On confirm: if the cashier is viewing the **source** tab in Register, navigate to the
destination tab (existing `tabId` location-state flow); if viewing the destination,
adopt the returned tab lines. From Tables, stay put and toast. New i18n keys under
`tabs.merge*` (title, pick destination, discounts-dropped warning, merged-into toast).

### i18n (EN/ES)

New keys under `tabs.move*` / `register.move*` and `tabs.merge*` families, e.g.:
`tabs.moveItem`, `tabs.moveToTab`, `tabs.moveQuantity`, `tabs.moveStripDiscountWarning`,
`tabs.moveSuccess`, `tabs.moveNoSiblingTabs`, `tabs.mergeTabs`, `tabs.mergeInto`,
`tabs.mergeDiscountsDropped`, `tabs.mergedInto`.

## Phases

- **P1 — Rust command + tests** (`tabs.rs`): `move_tab_line_conn` + binding.
  Unit tests: partial move; whole-line move; merge into matching destination line
  (and non-merge when modifiers differ); discount kept without conflict; discount stripped
  on order-discount conflict; fired flag preserved; rejects cross-table, cross-scope,
  terminal-tab, and bad-quantity moves; empty-source auto-cancel; both `posTabs` outbox
  entries enqueued; totals of (source + destination) unchanged except stripped discounts.
- **P2 — TS helper + Register UI (move)**: `moveTabLine` helper, sibling-tab loading,
  per-line Move button + dialog, i18n EN/ES. TS tests for sibling filtering and
  strip-warning logic if factored into helpers.
- **P3 — Merge tabs command + migration**: V12 `merged_into_tab_id`, `is_terminal`
  += `merged`, `merge_tabs_conn` reusing the move validation/merge helpers.
  Rust tests: basic fold; matching-line merge; destination-wins discounts (source order
  discount dropped; source line discounts stripped only when destination keeps an order
  discount; both-order-discounts case); guest info never inherited; source frozen as
  `merged` with pointer and excluded from open lists/day-close; rejects cross-table,
  cross-scope, terminal, and self-merges; both `posTabs` payloads enqueued.
- **P4 — Merge UI (Register + Tables)**: confirm dialogs with discount-effect preview,
  navigation/adoption rules above, i18n EN/ES.
- **P5 — Manual verification + docs**: same-table dine-in move (partial + whole), takeout
  move, fired-line move (no re-fire at destination payment), discounted line into
  order-discount tab (strip warning + full-price move), empty-source auto-discard,
  move unavailable with no sibling tabs, idle-lock flush after a move; merge: pairwise
  fold from Register and from Tables, merged source disappears from tray and doesn’t
  block day-close, discount-drop preview accuracy, packaged build.

## Non-goals (explicitly out of v1)

- Creating a new tab from the move dialog; moving across tables/locations/terminals.
- “Merge all tabs on this table at once” — pairwise merge only in v1 (repeatable).
- Un-merging / undoing a merge (source is frozen `merged`; split back via move-item).
- Even-split-by-amount and split-tender (partial payments) — separate features if wanted.
- Kitchen correction tickets, manager PIN, multi-select moves, undo.
- Changing discounts/tips on the source tab beyond the moved portion (tip is chosen at
  payment time and is not stored on the tab).

## Risks & mitigations

- **Stale destination between dialog open and confirm** → Rust reloads both tabs inside
  the transaction and validates scope/status/table there; UI errors surface as toasts.
- **Debounce race** (500 ms `syncOpenTab` overwriting the move result) → after a move,
  Register adopts the returned source tab and the debounce effect sees unchanged lines
  (`changed == false` short-circuit in `syncOpenTab`).
- **Discount math drift** → recompute moved-portion `amountCents` with the existing
  `lineDiscountCents` helper; totals are always recomputed live at payment anyway.
- **Auto-discard losing guest info** → accepted by decision #7; guest fields exist only
  on the cancelled tab record, which remains queryable locally.
