# RDZ POS — Inventory Design

Prepared 2026-11-28. Sits next to the POS PRD (`tauri-pos-prd.md`) and the
ticket design doc (`rdz-pos-ticket-templates-design.md`). Nothing here is
built yet; this is the build spec for OpenCode, in phases, with a paste-ready
Phase 1 prompt in Appendix A.

## 1. Goal

Give a small restaurant or food truck control of its stock without forcing it
to do full recipe costing. The customer decides how deep to go, per dish, and
can change their mind later. The system must be usable from day one with zero
recipes — counts and par levels alone — and grow into recipe costing only
where it pays.

## 2. Design principles

- **Recipes are opt-in per dish, never a global switch.** A customer who
  finds full recipes too much work gets a complete inventory system anyway.
  Recipes add per-dish detail; they are not the system.
- **The count is the source of truth.** Without recipes, usage is measured by
  counting, not by depleting on sale: usage = opening stock + purchases −
  closing stock. The system never needs to know what each dish used; it knows
  what left the shelf.
- **Start simple, upgrade per dish.** Default is no recipes. A customer can
  add a recipe to one dish at any time. Never lock the choice.
- **The daily driver is par, not costing.** What the customer uses every day
  is: what is low, what to order. Costing reports are the payoff, not the
  workflow.
- **Offline-first, like the rest of the POS.** Counts, receiving, waste logs,
  and adjustments work offline and sync later through the existing outbox
  pattern with idempotency keys. `locationId` on every record, from day one.
- **Every movement is recorded, never silently edited.** Stock changes only
  through a movement (sale, receive, waste, transfer, correction) with who,
  when, and why. No silent quantity edits.
- **POS stays standalone.** Inventory is a POS module. The Easy2Bill tie-in
  (Phase 3) is optional, never a dependency.

## 3. Background: the three inventory methods

- **Periodic counts + par levels — the most common method for small
  restaurants.** Set a par (the amount you want on hand before the next
  delivery), count stock on a fixed schedule, order up to par. Often run on a
  clipboard or spreadsheet. No recipe setup at all.
- **Perpetual inventory with recipes.** Every dish has a recipe (bill of
  materials); every sale deducts its ingredients automatically. Powerful —
  it gives theoretical vs. actual usage, where waste, over-portioning, and
  theft show up — but it only works with standardized recipes and consistent
  portioning, and setup plus maintenance is the heavy part.
- **Hybrid — what this design builds.** Counts + par for everything, recipes
  only where they pay. Most venues only need to count 20–40 lines to cover
  the bulk of their food cost: proteins, dairy, coffee, alcohol, top sellers.

Reference numbers (industry ranges, not promises): full-service food cost
typically lands around 28–35% of food sales, and 4–10% of food purchased is
thrown away before it ever reaches a guest.

Par level formula: **par = average daily use × days until next delivery +
safety buffer (usually 10–20%)**. Example: 6 kg of chicken a day, deliveries
every 3 days → 6 × 3 = 18 kg, plus ~15% buffer ≈ 21 kg. The order is then
simply **par minus what you counted**.

## 4. Current state (as built)

- There is **no inventory module**. The PRD lists inventory tracking as
  future work.
- The **catalog exists** (items edited in the POS) and is the sellable side
  of the system. Inventory adds the stock side.
- **Reports live in the POS** (PRD §4.7: sales, by payment type, by item,
  open tabs, closeout). The analysis screen (Informes y Análisis) already
  has the period picker (Hoy / 7 días / 30 días / Este mes) and CSV export
  that the inventory reports reuse — see §8.
- Ticket templates, closeout, and staff PINs already exist; inventory reuses
  the same manager-only gating pattern as Settings → Templates.

## 5. Phase 1 — Stock, par, counts (no recipes needed)

The complete system for a customer who never touches a recipe. Everything
in this phase works with zero recipes configured.

### 5.1 Stock items vs. catalog items

Two record types:

- **Catalog item** — what is sold (dish, drink). Already exists.
- **Stock item** — what is held (ingredient, bottle, box). New. Fields:
  name, unit (§5.2), current quantity, latest cost, par level, supplier,
  category (proteins / dairy / produce / dry goods / beverages / packaging /
  cleaning), `locationId`, active flag.

**Sellable stock (no recipe needed):** a catalog item can link 1:1 to a
stock item — bottled drinks, canned beer, packaged desserts. Selling one
deducts one automatically. A bar-heavy place gets most of its inventory
tracking this way without ever touching a recipe.

### 5.2 Units — three levels

Every stock item needs three units, set once:

- **Purchase unit** — how it is bought (case of 24, 50 lb bag).
- **Stock unit** — how it is counted (each, lb, kg, L).
- **Usage unit** — how it is consumed (oz, g, ml), used by recipes in
  Phase 2.

Conversions are stored on the stock item (e.g., 1 case = 24 each). Counts
are always recorded in the stock unit, in a consistent unit that never
changes.

### 5.3 Par levels, alerts, order-up-to-par

- Par level per stock item, editable, with the formula from §3 as the
  suggested default. Review monthly and before busy seasons.
- **Low-stock alert** when quantity falls below par (back-of-house list;
  never block a sale).
- **Order list:** par minus counted quantity, grouped by supplier, is the
  suggested order. The customer confirms or edits quantities before sending.

### 5.4 Receiving / purchase orders

- Record a delivery: supplier, items, quantities received (in purchase
  units, converted to stock units), cost from the invoice — **enter the price
  from the bill, not from memory**, so recipe costs and stock value stay
  true.
- Receiving updates stock and sets the latest cost for each item.
- Phase 1 scope: receiving against a simple order list (§5.3). A full
  purchase-order workflow (sent / confirmed / partially received) is Phase 3
  unless the customer asks sooner — see open decision 2.

### 5.5 Waste and spoilage log

- Log waste the moment it happens: item, quantity, reason (spoilage,
  over-prep, breakage, spill, other), who logged it, optional note.
- Waste is a stock movement (§5.7), so it shows up in cost and in the
  analysis section (§8).

### 5.6 Count sheets — the source of truth

- A count is a **count sheet**: fixed day and time (count when stock is
  lowest, usually before the first delivery of the week, never during
  service), items listed in shelf order, counted in stock units with full
  cases first, then open units.
- **Frequency by value (ABC):** A items — high value, roughly the fifth of
  items that carries most of the spend (steaks, seafood, cheese, premium
  spirits, coffee) — count daily or weekly; B items (chicken, produce,
  dairy, house wine, bread) — weekly; C items (flour, oil, spices, dry
  goods, disposables) — weekly or monthly. Count prepped items too
  (portioned steaks, sauces, par-cooked items hold real money).
- **Value at the latest invoice price:** quantity × latest cost gives the
  dollar value of stock on hand.
- **Actual usage and actual food cost come from counts, no recipes needed:**
  usage = opening stock + purchases − closing stock. Over a period, that is
  the cost of goods sold (COGS).

### 5.7 Stock movements + audit trail

Every quantity change is a movement record: type (sale, receive, waste,
transfer, correction, count-adjustment), stock item, quantity delta, unit,
cost at the time, user, timestamp, `locationId`, optional reason/note.
Counts do not overwrite quantities — a count creates an adjustment movement
for the difference, so the trail is complete. Corrections are movements too,
never silent edits.

Offline: movements are local-first writes through the outbox, synced later
with idempotency keys, same as sales.

## 6. Phase 2 — Opt-in recipes (the gradient)

Recipes are per dish, in three levels. The customer picks per item, and a
dish can move between levels at any time.

1. **No recipe.** Prepared dishes with no tracking. Counts and par handle
   the ingredients.
2. **Light recipe — one or two key ingredients.** Mofongo links just to
   plátano; the burger links just to the patty. Partial depletion and a
   partial 86 list for the ingredient that actually runs out, without
   costing the lettuce and the salt. This is the sweet spot for most small
   places.
3. **Full recipe.** Every ingredient with quantities. Only for dishes where
   margin matters or theft is a concern.

### 6.1 Recipe model

A recipe belongs to a catalog item: a list of { stock item, quantity,
usage unit } lines. A recipe can have a single line (light) or many (full).
Recipe cost = sum of line quantities × each stock item's latest cost,
recomputed when supplier prices move — re-cost proteins and oil first when
prices change.

### 6.2 Depletion on sale

When a dish with a recipe sells, each line deducts from its stock item
automatically (a sale movement per line). Dishes without recipes deduct
nothing; their ingredients move only through counts, receiving, and waste.

### 6.3 Theoretical vs. actual variance

For stock items covered by recipes: theoretical usage = sum over dishes
sold of recipe quantities. Variance = (opening + received − theoretical
usage) − counted closing, in units and dollars. A gap of a few percent is
normal; a gap that grows week after week is waste, over-portioning, or
theft, and is worth chasing. Variance is only computed where recipes exist —
no recipe, no variance claim.

### 6.4 The 86 list

- **With a recipe:** when a key ingredient hits zero, its dishes show as
  unavailable automatically. That is the moment recipes earn their keep.
- **Without a recipe:** manual 86 — staff taps a dish to mark it 86'd.
  A simple toggle on the menu screen, which is how most small places do it
  anyway.

### 6.5 Per-dish margin

For dishes with a recipe: margin = sale price − recipe cost. This feeds the
Artículos más vendidos panel (§8.3). The best seller is often not the most
profitable dish.

## 7. Phase 3 — Costing, suppliers, Easy2Bill tie-in

- **Food cost % dashboards and variance reports** (§8) once Phases 1–2
  data exists.
- **Supplier price tracking:** latest cost history per stock item per
  supplier, so price moves are visible and recipes re-cost from real data.
- **Full purchase-order workflow** (sent / confirmed / partially received)
  if Phase 1 receiving proves too thin.
- **Easy2Bill tie-in (optional, never a dependency):** a received delivery
  can create an expense in Easy2Bill (vendor + category + amount from the
  invoice). POS-only customers never see it.
- **Multi-location transfers** if a customer opens a second location
  (stock moves between locations as a transfer movement).

## 8. Analysis section tie-in (Informes y Análisis)

The screen today shows only the revenue half — what came in. Inventory
adds the cost half — what it cost to make it. Together they give margin.
Structure: add a second tab inside Informes — **Ventas** (what exists now)
and **Costos e inventario** — sharing the same period picker (Hoy / 7 días /
30 días / Este mes) and CSV export. Everything computes from local data, so
it works offline.

### 8.1 New KPI cards (top row, next to Ventas Brutas)

Powered by Phase 1 alone — no recipes needed:

- **Costo de ventas (COGS):** opening stock + purchases − closing stock,
  for the selected period.
- **Costo de alimentos %:** COGS ÷ ventas brutas.
- **Valor del inventario:** stock on hand valued at latest cost, right now.
- **Margen bruto:** ventas brutas − COGS.

### 8.2 Tendencia de ventas — second line

Same chart, add daily cost (or a Ventas / Costo / Margen toggle). One
glance shows whether a busy week was actually a profitable week, which
sales alone cannot tell.

### 8.3 Artículos más vendidos — margin columns

Add recipe cost and gross margin per item next to revenue. Needs Phase 2
recipes. Ranking by margin is often a different list than ranking by
revenue.

### 8.4 New panels

From Phase 1 data:

- **Merma y desperdicio** — dollars of logged waste and spoilage in the
  period, top wasted items.
- **Stock bajo par** — items below par or at zero, with days of stock left.
  An actionable list, not just a number.
- **Compras del período** — total received by supplier, top suppliers.

From Phase 2 data:

- **Varianza teórica vs real** — per key item, in units, dollars, and
  percent. The single most valuable inventory report.

## 9. Data model (sketch)

Local-first (SQLite) with the same sync pattern as sales. `locationId` on
every record. Key tables:

- **stockItems:** id, name, category, purchaseUnit, stockUnit, usageUnit,
  conversions, latestCost, parLevel, supplier, locationId, active.
- **catalogStockLinks:** catalogItemId ↔ stockItemId, quantity (1:1
  sellable stock, §5.1).
- **recipes:** id, catalogItemId, lines [{ stockItemId, quantity,
  usageUnit }], updatedAt.
- **stockMovements:** id, stockItemId, type (sale | receive | waste |
  transfer | correction | count-adjustment), quantityDelta, unit, costAtTime,
  userId, locationId, reason, note, createdAt, syncStatus.
- **purchaseOrders / receipts:** id, supplier, lines [{ stockItemId,
  quantityPurchased, purchaseUnit, cost }], status, receivedAt, locationId.
- **countSheets:** id, startedAt, completedAt, countedBy, locationId,
  lines [{ stockItemId, countedQty, stockUnit }], status (draft | posted).
  Posting a sheet creates count-adjustment movements for the differences.
- **wasteLogs:** folded into stockMovements with type waste + reason; a
  separate view, not a separate table, unless the UI wants it.

## 10. Acceptance criteria

Phase 1 is done when:

- A restaurant can set up stock items, pars, and suppliers, receive a
  delivery, log waste, and complete a weekly count — all offline, all
  synced later.
- The order list (par minus counted) matches what the owner would order by
  hand.
- COGS, food cost %, and inventory value in the analysis section match a
  hand calculation from the same counts and invoices.
- A bottled drink sells and deducts one from stock with no recipe
  configured anywhere.
- A count never silently overwrites a quantity — every difference is an
  adjustment movement with a user and a timestamp.
- Nothing in Phase 1 requires a recipe to exist.

Phase 2 is done when:

- A dish with a light (one-line) recipe depletes that ingredient on sale
  and 86s automatically at zero.
- Variance per key item matches a hand calculation from sales × recipes vs.
  counts.
- Per-dish margin in Artículos más vendidos matches price minus recipe cost
  at latest supplier prices.

## 11. Open decisions for Josue

1. **Count frequency defaults** — weekly full count + daily A-items, or
   weekly only to start? (Recommendation: weekly full count; A-items
   optional daily, off by default.)
2. **Purchase orders in Phase 1?** — receiving against a simple order list,
   or the full sent/confirmed/partially-received workflow from the start?
   (Recommendation: receiving only in Phase 1.)
3. **Waste reasons** — free text, or fixed reason codes (spoilage,
   over-prep, breakage, spill, other)? (Recommendation: fixed codes +
   optional note; codes make the Merma panel work.)
4. **Who can count and adjust stock?** — manager-only like templates, or
   any staff role? (Recommendation: manager-only for counts and
   corrections; any staff can log waste.)
5. **Suppliers** — a plain name typed on receiving, or a suppliers list
   with prices per item? (Recommendation: plain name in Phase 1; suppliers
   list in Phase 3 with price tracking.)

## Appendix A — Paste-ready OpenCode prompt (Phase 1)

> Build Phase 1 of the RDZ POS inventory module as specified in
> `rdz-pos-inventory-design.md` §5 and §9. Scope is Phase 1 ONLY: stock
> items, sellable-stock 1:1 catalog links, three-level units with
> conversions, par levels with low-stock alerts and an order-up-to-par list,
> receiving with invoice prices, waste logging, count sheets, and the
> stock-movements audit trail. No recipes — nothing in Phase 1 may require
> a recipe to exist. All writes are local-first through the existing outbox
> sync with idempotency keys; `locationId` on every record. Counts post as
> count-adjustment movements for the differences, never silent overwrites.
> Manager-only for counts and corrections; any staff role can log waste.
> Also wire the Phase 1 analysis additions from §8.1, §8.2, and §8.4
> (COGS, food cost %, inventory value, gross margin cards; cost line on the
> sales trend; Merma, Stock bajo par, and Compras panels) under a new
> Costos e inventario tab in Informes, reusing the existing period picker
> and CSV export. Investigate first, then implement; report back files
> changed and any place where the existing code conflicts with the spec.
> Do not build Phase 2 recipes or Phase 3 items.

## Appendix B — References

- POS PRD: `tauri-pos-prd.md` (§4.7 reporting; inventory listed as future
  work).
- Ticket design doc: `rdz-pos-ticket-templates-design.md` (same doc
  conventions: phases, acceptance criteria, open decisions, paste-ready
  prompt).
- Analysis screen: Informes y Análisis (Ventas Brutas, Órdenes, Ticket
  Promedio, Artículos Vendidos, Tendencia de ventas, Métodos de pago,
  Artículos más vendidos, Rendimiento del personal) — §8 maps inventory onto
  these panels.
- Method background: periodic counts + par is the most common method for
  small restaurants; hybrid (counts + recipes where they pay) is the
  recommended approach; par = average daily use × days until delivery +
  10–20% safety buffer; food cost typically 28–35% of food sales; 4–10% of
  food purchased is wasted before reaching a guest.
