# POS agent access — receipt-to-inventory implementation plan

Status: design complete 2026-12-08 (8 decisions settled). Ready to build.
Josue builds in OpenCode; Muse handles design, probing, and verification.

## Goal

The owner sends a supplier receipt/invoice photo to their AI agent. The agent
drafts a pending inventory receiving plus the matching expense. The owner
confirms in the POS, and stock and books update together. This is the
"just send it" pitch applied to POS inventory, and it is the driver for giving
agents write access to POS data.

## Starting point (verified 2026-12-08)

- Agent tokens cannot read any POS collection today. Probe with a working key:
  posSales, posCloseouts, posTabs, posCatalog, posCatalogLinks, posRecipes,
  posInventory, posStockMovements, posReservations, posStaff, and
  posInvoiceLinks all return `permission_denied` ("not accessible with an
  agent token. Agent tokens cover: clients, projects, invoices, timeEntries,
  expenses").
- `describe_schema` advertises only the 13 Easy2Bill collections. No POS
  collections are registered in the MCP schema.
- Today the agent sees POS activity only through the daily summary invoices in
  the `invoices` collection.
- Locked architecture holds: one backend, one Firestore DB, one company
  record; POS is the only writer of operational data; offline-first; POS,
  Easy2Bill invoicing, and MCP independently entitled. MCP agent tokens stay
  out of the POS app itself.
- Approach: extend the existing MCP server (same agent keys, new POS scopes
  and tools). No separate POS server. POS data already syncs to the same
  Firestore DB, so reads need no POS change; writes use the pending inbox
  (Decision 1).

## Decisions

### 1. Sync: pending inbox (decided 2026-12-08)
The agent writes the receiving as **pending**. It appears in the POS for the
owner to confirm before anything touches stock. On confirmation the POS
applies the stock movements locally (POS remains the writer of record) and
syncs up as today.
- Rejected: down-sync with auto-apply (fully hands-off, no review step).
- Rejected: Firestore as stock truth (breaks offline-first).
- Benefit: the confirmation step doubles as review for photo-reading and
  item-matching errors before they poison inventory or COGS.

### 2. Scope: inventory + matching expense (decided 2026-12-08)
One receipt photo drafts both the pending receiving and the supplier invoice
as an Easy2Bill expense. The expense lands when the owner confirms in the
POS, so stock and books change together, after the owner's check.
- Rejected: inventory only. Rejected: inventory first, expense as phase 2.
- Consequence: the COGS double-count conflict below must be resolved as part
  of this build, not after it.

### 3. Item matching: propose and flag, with alias learning (decided 2026-12-08)
The agent proposes its best stock-item match for each receipt line in the
pending receiving; lines it cannot match confidently are flagged unmatched.
The owner fixes assignments at confirmation in the POS.
- Rejected: strict matching only. Rejected: agent-drafted new stock items —
  unmatched lines are the owner's to assign or create in the POS.
- Alias learning: a confirmed mapping (supplier product name/SKU -> stock
  item) is remembered, so repeat receipts from that supplier match
  automatically. Aliases live with the stock item (supplier name/SKU aliases)
  and are written by the POS at confirmation, keeping the POS the writer of
  record.
- Supplier matching follows the existing vendor-first rule: the receipt
  vendor resolves to the POS supplier string and the Easy2Bill customVendor
  (created first if missing) so the receiving and the expense agree.

### 4. Units and cost: propose conversion, last cost (decided 2026-12-08)
- Conversion: the agent proposes the converted stock quantity from the stock
  item's defined purchase-to-stock conversion. The pending receiving shows
  receipt quantity and converted quantity side by side. Owner corrections at
  confirmation are saved back to the stock item (same learning pattern as
  aliases).
- Cost: confirmation updates the stock item's last unit cost from the receipt
  line, as built today. Weighted-average cost deferred; COGS uses actual
  purchases, so valuation method mainly affects inventory-value and margin
  reports.

### 5. Scopes: per-collection reads, single write scope (decided 2026-12-08)
- New POS read scopes: read:posSales, read:posCloseouts, read:posInventory,
  read:posCatalog, read:posReservations — consistent with invoicing scopes.
- Single POS write scope: write:posReceiving (pending receiving is the only
  agent write to POS data).
- Permanently blocked for agents: posStaff (PIN hashes) and posInvoiceLinks
  (exactly-once plumbing), regardless of scopes.
- Entitlement gates granting: POS scopes only for POS+MCP companies,
  invoicing scopes only for invoicing+MCP companies. Agent Access UI groups
  scopes by module (Facturación / POS); create defaults stay all Lectura
  checked, Escritura unchecked.
- Server must enforce per-key scopes on every read and write, closing the
  known query_collection enforcement gap. Non-optional once POS-only and
  invoicing-only customers share the server.
- Unpaid-company read-only rule covers write:posReceiving, same as invoicing
  writes.

### 6. Audit/reversal: full trail, POS-side reversal (decided 2026-12-08)
- Each pending receiving is stamped with the agent key and submission time.
  Confirmation stamps who and when; confirmation requires manager PIN
  (consistent with voids and discounts).
- Movements and the linked expense point back to the pending record:
  photo -> pending -> confirmation -> stock + books is one traceable chain.
- Duplicate guard: the inbox warns on likely duplicates by fingerprint
  (supplier + invoice number/date + total) before confirmation.
- Correcting a confirmed receiving happens in the POS: append-only reversing
  movement plus a corrected receiving. The expense side is corrected by the
  owner in Easy2Bill. The agent cannot reverse or delete anything (delete
  stays blocked by design; nothing is deactivated into invisibility).
- Rejected/dismissed pendings stay visible in inbox history for audit.

### 7. Tool shape: purpose-built only, with status check (decided 2026-12-08)
- Write: a dedicated `submit_pending_receiving` tool. Server-side validation
  enforces the invariants before anything reaches the inbox: line totals,
  tax, and grand total reconcile to the receipt; supplier/vendor resolution;
  duplicate fingerprint computed and checked.
- Reads: purpose-built summary tools only — sales summary by date range,
  closeout/variance report, stock and low-stock check, reservations. No raw
  query_collection access to POS collections, even with read scopes.
- Scope reconciliation with Decision 5: the per-collection read scopes gate
  the corresponding summary tools (read:posSales gates the sales summary,
  read:posInventory gates the stock check, and so on) rather than raw
  collection reads. Tighter posture: the agent can only ever receive
  computed answers about POS data, never bulk raw records.
- Status confirmation: the agent can check the status of its own submissions
  (pending / confirmed / rejected) so it can close the loop with the owner.
  Status reads cover only submissions made with that key.

### 8. Multi-location: stamp locationId now, UX later (decided 2026-12-08)
- The pending receiving and the movements it creates carry locationId from
  day one, defaulting to the company's main location.
- No multi-location interface until the POS grows it. When it does, the agent
  specifies the location (or a key binds to one) and each terminal's inbox
  filters to its location.
- Alias and conversion learning stay company-wide; supplier mappings do not
  vary by location.

## COGS conflict resolution (required by Decision 2)

### The conflict
The POS already posts COGS to Easy2Bill expenses at period end, and COGS
includes purchases (COGS = opening + purchases − closing − waste). If each
supplier invoice is also recorded as an expense on receipt (Decision 2),
purchases are counted twice in the P&L: once as invoice expenses, once inside
the COGS post.

### Recommended resolution: linked receivings, COGS post excludes expensed purchases
- Every receiving (agent-drafted or manual) records its purchases in the POS.
- Agent-flow receivings link to the Easy2Bill expense created at confirmation.
- The period-end COGS post becomes:
  `opening + purchases from receivings WITHOUT a linked expense − closing − waste`
- Total P&L cost = invoice expenses + COGS post = true COGS, with no double
  count, regardless of the mix of agent and manual receivings.
- Books keep the real supplier invoices (better audit trail), and purchases
  hit the books when they happen; the period-end post trues up inventory
  change and waste.
- Build impact: POS COGS-posting logic must subtract linked-expensed
  purchases; receiving records need an `expenseId` link (null for manual
  receivings without an invoice expense).

### Alternative resolution: flagged purchase category
Record invoice expenses in a dedicated category (e.g. "Inventory purchases")
excluded from the P&L expense total; COGS post stays the single P&L cost.
No COGS logic change, but owners see expenses that do not count toward the
P&L total, which invites confusion. Only choose this if touching COGS
posting is off the table.

### Open detail — resolved 2026-12-08
IVU treatment: **pre-tax** (inventory cost valued without IVU; tax carried on
the Easy2Bill expense side, consistent with per-item tax on the existing
receipt-to-expense flow). The pending receiving and the expense must agree on
subtotal/tax/total so they reconcile to the receipt. Owner confirmed
2026-12-08.

### Clarifications logged 2026-12-08 (follow-up Q&A)
1. **IVU:** pre-tax.
2. **Fingerprint duplicate:** fallback — if `invoiceNumber` present:
   `normalize(supplier) + invoiceNumber + grandTotal`; else
   `normalize(supplier) + invoiceDate + grandTotal`. Warn only.
3. **Aliases:** global (not per-supplier) — `normalize(productName|sku) → stockItemId`.
   Changing supplier must not duplicate tomatoes. Collision handling:
   normalized key lowercased, accents/punctuation/pack-size stripped; if one
   normalized key maps to two different stock items, mark **ambiguous** and force
   manual assignment (no auto-learn until resolved). Supplier used only as
   tie-breaker when ambiguous.
4. **Conversion correction:** overwrite `purchaseToStock` immediately on confirm.
5. **Location default:** use POS terminal's session `locationId` (single-location
   POS as-is).
6. **Rejected history:** auto-hide after 30 days (still queryable, not in inbox).
7. **Unmatched → new item:** auto-learn alias for that new item.
8. **Duplicate warning:** block confirm with manager-PIN override
   ("Confirm anyway").

## Data shapes

### posPendingReceivings (new collection, written by MCP server, acted on by POS)
- id, companyId, locationId, status (pending / confirmed / rejected)
- supplier name + customVendorId, invoiceNumber, invoiceDate
- lines[]: receipt description, matched stockItemId (null if unmatched),
  match flag (matched / unmatched), receiptQty, receiptUnit, convertedQty,
  unitCost, lineTotal, line tax
- subtotal, taxTotal, grandTotal (must reconcile to the receipt)
- fingerprint (supplier + invoice number or date + grandTotal) for the
  duplicate warning
- submittedByKeyId / key name, submittedAt
- confirmedBy, confirmedAt, expenseId, movementIds[] (filled at confirmation)

### Stock item additions
- supplierAliases[]: {supplier, productName, sku} written by the POS at
  confirmation (alias learning, Decision 3)
- conversion corrections written back at confirmation (Decision 4)

### Receiving / movement additions
- expenseId link on the receiving (null for manual receivings without an
  invoice expense) — drives the COGS-post adjustment
- movements created at confirmation reference the pending receiving id

## Build outline

### Phase A — MCP server + Agent Access
1. POS scopes (Decision 5) in token issuance and Agent Access UI, grouped by
   module (Facturación / POS), entitlement-gated granting.
2. Server-side per-key scope enforcement on every tool, closing the
   query_collection gap. posStaff and posInvoiceLinks stay blocked for all
   agent tokens.
3. `submit_pending_receiving` tool: validation (totals reconcile, supplier
   resolution with vendor-first rule, fingerprint + duplicate check),
   writes posPendingReceivings as pending. Requires write:posReceiving;
   unpaid-company read-only blocks it.
4. Summary read tools gated by their read scopes: sales summary, closeout
   report, stock/low-stock check, reservations. No raw POS collection reads.
5. Submission status tool (own key's submissions only).

### Phase B — POS
1. Pending-receiving inbox: list, duplicate warnings, unmatched-line flags,
   receipt vs converted quantities side by side.
2. Confirm/edit flow with manager PIN: fix matches, quantities, conversions;
   assign or create stock items for unmatched lines.
3. On confirm: apply stock movements locally (locationId stamped), update
   last unit costs, write alias + conversion learning, create and link the
   Easy2Bill expense, mark pending confirmed with who/when.
4. Reject/dismiss pendings (kept visible in inbox history).
5. Reversal flow: append-only reversing movement + corrected receiving.
6. COGS-post adjustment: exclude purchases from receivings with a linked
   expense (see COGS conflict resolution).

### Phase C — Verification (dummy company first)
1. End to end: receipt photo -> agent submits pending -> owner confirms in
   POS -> stock, movements, last costs, and linked expense all correct;
   totals reconcile to the receipt.
2. Duplicate: same receipt submitted twice triggers the inbox warning.
3. Matching: second receipt from the same supplier auto-matches via aliases.
4. Scopes: POS-only key cannot reach invoicing tools and vice versa; key
   without write:posReceiving cannot submit; posStaff/posInvoiceLinks denied.
5. Unpaid company: submit blocked (read-only), reads still work.
6. COGS: period-end post plus invoice expenses equals true COGS, no double
   count, including a manual receiving without an invoice expense.
7. Reversal: confirmed receiving reversed and corrected; trail intact.
