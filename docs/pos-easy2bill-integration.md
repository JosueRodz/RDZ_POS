# POS / Easy2Bill Integration — Agent Reference

Purpose: read this before making any tech-stack or feature decision that touches
the POS, Easy2Bill, sync, or the MCP server. It records the architecture as
decided, the rules that must not be broken, and the lessons already paid for.
Last updated 2026-10-30.

## 1. The one decision everything hangs on

One platform backend, one Firestore database, one account, one company record.
The POS and Easy2Bill are modules on that backend, not two systems: invoicing,
pos, mcp, restaurant-bot, each independently entitled. A POS-only customer gets
POS + MCP; adding Easy2Bill later is a flag flip, with sales history already in
the same company record.

Consequence: there is no "connection" to build between the POS and Easy2Bill —
no API bridge, no sync pipeline, no second database. Integration means shared
collections plus conversion rules (Section 4).

## 2. Direction of authority

- The POS is the main source. Everything is handled in the POS: sales, tabs,
  catalog edits, voids, refunds, closeout, staff actions.
- The web is an add-on: view + export (CSV) + templated PDF reports. It edits
  nothing: no catalog edits, no sales, no voids, no staff changes.
- Easy2Bill reads POS data; it never edits a POS sale. The only cross-write is
  invoice creation, which references a sale rather than modifying it.
- The MCP server is an interface for agents, not the sync mechanism. Sync is
  the POS outbox (Section 3).

## 3. Sync and data rules (non-negotiable)

- Local-first: every sale writes locally first, returns instantly, and syncs in
  the background via an outbox with retries.
- Idempotency: each sale carries a client-generated idempotency key; the server
  dedupes on it. A flaky connection retrying a sale never double-books it.
- Append-only: nothing ever edits a synced sale. Voids, refunds, and payouts
  are separate reversal records with staff attribution.
- Every write stamps companyId, userId, terminalId, and locationId. (Lesson:
  documents without companyId are invisible to company-scoped queries — see
  Section 6.)
- Sync status is visible on the register (e.g., pending sync count), so staff
  trust offline mode.
- Data model: companies/{companyId}/{collection}. POS records include sales
  (items with modifiers and notes, payment type, tip, taxable flags, IVU
  breakdown, staff attribution, terminalId, locationId), catalog items, tabs
  (table + customer name), closeouts, and reversal records.
- Single-location behavior in v1, multi-location-ready: every record carries
  locationId from day one. Full multi-location (per-location menus,
  cross-location staff, consolidated reporting) is deferred but must not
  require a migration.
- One terminal per location in v1; every sale still carries a terminalId so
  multi-register later is a flag flip.

## 4. How POS data becomes Easy2Bill data (three paths)

> Revised 2026-11-05: per-sale invoices were dropped. A day can be hundreds of
> sales, which produced an unreasonable number of invoices. The POS now posts
> one **Daily Summary Invoice** per terminal close. See `closeout-plan.md`.

1. POS creates the invoice directly (primary). At register close the POS writes
   one Daily Summary Invoice for the terminal's business date, referencing the
   day's saleIds; it does not copy and re-own them. No per-sale invoice is
   created at sale or tab payment, and there is no "invoice this sale" action.
2. Closeout record (for the books). At day close the day's totals, counted cash,
   and variance flow into Easy2Bill as an append-only closeout. The invoice is
   the accounting document; the closeout is the audit record. Per-sale detail
   stays in POS data.
3. MCP on-demand bridge. An agent reads POS sales and the daily invoice; it does
   not create per-sale invoices either. Requires the invoice shape to be correct
   (Section 6).

Mapping rules:

- Daily invoice lines aggregate per payment method ("Cash sales - 123
  transactions"), carrying the summed taxable flag and exact IVU from the
  underlying sales, so the invoice reconciles to the sum of its saleIds.
- Invoice status: the daily invoice is a paid invoice with a paid date equal to
  the close time; unpaid tabs cannot exist at close because closing is blocked
  while tabs are open.
- Tips are excluded from the invoice total (recorded as metadata); they are not
  restaurant income.
- Customer → client: the daily invoice posts to the walk-in / daily-summary
  client. Named-tab customers no longer receive per-customer invoices from the
  POS; if required, that is an Easy2Bill-side feature over `posSales`.
- Exactly-once: keep a saleId → invoiceId mapping (`posInvoiceLinks`). Each
  sale links to at most one daily invoice, which prevents a re-close or an
  agent from invoicing the same sale twice.

## 5. Tech stack (as decided)

- POS: one Tauri app for Windows — counter PCs first; Windows tablets cover the
  tablet/food-truck form factor. Android native deferred.
- Backend: Firebase (Firestore, App Hosting for the web app). MCP server on
  Cloud Run (Streamable HTTP, stateless, server easy2bill 0.1.0).
- MCP endpoint: https://easy2bill-mcp-71362460465.us-east4.run.app/mcp —
  published in https://easy2bill.com/.well-known/mcp. easy2bill.com/mcp is NOT
  the route (303 to /login via App Hosting middleware).
- Auth: exact string match of the Authorization: Bearer header against the
  EASY2BILL_AGENT_TOKEN env var; no-auth → 401. Tokens are company-scoped.
  App-issued opaque keys (e2bagt…) last 1 hour by deliberate safety choice
  while testing; longer-lasting keys are possible.
- Printing: ESC/POS over USB and network. One kitchen printer in v1.
- Payments: no card data anywhere, by design. Card and ATH Móvil are
  record-only; the restaurant's dedicated terminal handles the money. No PCI
  scope from payments.
- Language: bilingual Spanish/English toggle (screens, receipts, kitchen
  tickets).

## 6. Known lessons and open gaps (check before deciding)

- Invoice shape bug — FIXED 2026-10-30 (verified: invoice INV20261030-7531
  carries companyId, userId, total, taxRate, and INV-sequence numbering). Before
  the fix, MCP-created invoices lacked those fields and used DRAFT- random
  numbers, making them invisible on the webpage. Rule: any invoice writer (POS
  or MCP) must produce the full UI-shaped document. Old DRAFT- invoices (Oct
  29–30) remain in the old shape; they do not retroactively fix.
- create_customer stamps userId only, no companyId (found in the Oct 29 sweep;
  retest before relying on it). create_project, create_time_entry, and
  create_expense stamp both.
- query_collection reads are NOT scope-enforced (a valid bearer read the items
  collection with no read:items scope). Reads are effectively all-or-nothing
  per token; real per-key scoping needs server-side enforcement before scoped
  keys are sold as a feature.
- create_document rejects expenseCategories for agent tokens
  (permission_denied) despite its description advertising them — agent tokens
  cover clients, projects, invoices, timeEntries, expenses only.
- Dashboard invoicedTotal excludes drafts; the dashboard counts paid expenses
  only (the UI includes pending).

## 7. Anti-patterns (do not do these)

- Do not build a second database or a POS ↔ Easy2Bill sync pipeline. One
  database; shared collections.
- Do not duplicate sales into invoices by copying. Reference saleIds.
- Do not let Easy2Bill or the web edit POS data. Web = view, export, reports
  only.
- Do not create per-customer invoices for anonymous counter sales.
- Do not add a feature that requires editing a synced sale. Reversal records
  only.
- Do not promise offline card sales from the POS side — card is record-only;
  offline card behavior belongs to the reader provider.
- Do not store agent keys in memory, docs, or code. Keys pasted in chat are
  single-use test material.

## 8. Phase 2 implications for integration

- Full multi-location: queries filter by locationId; consolidated reporting
  aggregates by locationId; per-location menus need catalog scoping.
- Multi-register: terminalId is already on every record; closeout stays
  per-terminal.
- Integrated ATH Móvil: pending Evertec/ATH Business merchant API research;
  until then, record-only.
- Tip distribution, station routing, auto-updater, inventory, kitchen display
  screens: see the PRD Phase 2 list. None of them change the one-backend rule.

## 9. Proposed Easy2Bill Firestore rules for POS data

POS writes company-scoped records under `companies/{companyId}` in all POS
subcollections used by the local-first outbox: `posSales`, `posReversals`,
`posTabs`, `posCloseouts`, `posCatalog`, `posTerminals`, `posLocations`,
`posStaff`, `posDailySummaries`, `posInvoiceLinks`, `posSettings`,
`posCategories`, `posInventory`, `posStockMovements`, and `posReservations`.
`posInvoiceLinks` remains the exactly-once saleinvoice map, and a table sale may
carry a stable `tabId` for traceability. The outbox writes stable document IDs,
so retries cannot create duplicates. Proposed rules below scope POS access to its
own company subtree and to `counters/invoiceSequences` while leaving other
Easy2Bill permissions intact.

> **Use `docs/easy2bill-firestore.rules` (ready to merge) over the illustrative
> block below.** The example patterns here (`saleId.matches('S.*')`,
> `staffId.matches('s-*')`, etc.) do **not** match what the POS actually writes —
> sales and staff use raw UUIDs and categories use seeded ids like `mains`, so
> prefix rules reject valid writes. The ready file scopes purely by the
> `companies/{companyId}` path plus membership (`users/{uid}.companyId`) and
> enforces append-only where it matters. Invoice sequence is a local SQLite
> counter, so no `counters/invoiceSequences` rule is required.

POS business-profile edits use `setDoc(..., { merge: true })` on the root
`companies/{companyId}` document. Easy2Bill must allow the POS role to update only
its owned fields (`name`, `address`, `phone`, `email`, `taxes`) without removing
Easy2Bill-owned fields; merge writes never clear them.

```javascript
// Company-scoped POS data: the POS is the source of truth.
// Easy2Bill/MCP clients may read/write only their own company's POS subtree.
match /companies/{companyId} {
  match /counters/{counterType} {
    allow read, write: if counterType == "invoiceSequences";
  }

  match /posSales/{saleId} {
    allow read, write: if saleId.matches('S.*');
  }

  match /posInvoiceLinks/{saleId} {
    allow read, write: if saleId.matches('S.*');
  }

  match /posTabs/{tabId} {
    allow read, write: if tabId.matches('tab.*');
  }

  match /posReversals/{reversalId} {
    allow read, create: if reversalId.matches('R.*');
    allow update: if false;
  }

  match /posCloseouts/{closeoutId} {
    allow read, create: if closeoutId.matches('C.*');
    allow update: if false;
  }

  match /posCatalog/{itemId} {
    allow read, write: if itemId.matches('c-*');
  }

  match /posTerminals/{terminalId} {
    allow read, write: if terminalId.matches('T.*');
  }

  match /posLocations/{locationId} {
    allow read, write: if locationId.matches('L.*');
  }

  match /posStaff/{staffId} {
    allow read, write: if staffId.matches('s-*');
  }

  match /posDailySummaries/{summaryId} {
    allow read, write: if summaryId.matches('D.*');
  }

  match /posSettings/{settingsId} {
    allow read, write: if settingsId == "settings";
  }

  match /posCategories/{categoryId} {
    allow read, write: if categoryId.matches('cat-.*');
  }

  match /posInventory/{itemId} {
    allow read, write: if itemId.matches('inv-.*');
  }

  match /posStockMovements/{movementId} {
    allow read, create: if movementId.matches('mov-.*');
    allow update: if false;
  }

  match /posReservations/{reservationId} {
    allow read, write: if reservationId.matches('res-.*');
  }
}
```

Tombstones: category deletes are synced as `{ __delete: true }` payloads, which
the worker translates to `deleteDoc` on `posCategories/{categoryId}`.

Verification notes:
- The RDZ POS emulator uses permissive temporary rules in
  `emulator/firestore.rules`; production/Easy2Bill rules should be added to the
  Easy2Bill repo before real Firestore deployment.
- The POS writes local idempotency keys in SQLite; Firestore document IDs are
  intentionally stable per sale/link.

## 10. Terminal onboarding (connector)

Implemented in the POS (`docs/connector-plan.md`): Settings > Connector plus a
first-run wizard on the login screen. One generic installer connects to any
Easy2Bill project without rebuilding:

- The manager enters the Firebase **projectId**; the POS fetches the web
  config from `https://{projectId}.firebaseapp.com/__/firebase/init.json`
  (requires Firebase Hosting enabled on the project - manual config paste is
  the documented fallback).
- Environment targets: Production / Staging / Emulator (host:port).
- The manager signs in with the **company-scoped user** (`users/{uid}` with a
  `companyId`); the POS refuses accounts without one. Passwords are never
  stored - only the Firebase Auth session token persists on the terminal.
- Config changes are restart-to-apply; saved config lives in local SQLite
  (`connector:v1`) and is excluded from snapshot exports.

What Easy2Bill must provide for a POS terminal to connect:
1. A company record at `companies/{companyId}` (name, taxes[]).
2. At least one `users/{uid}` document with `companyId` set (an admin/manager).
3. Staff roster entries at `companies/{companyId}/posStaff/{staffId}`
   (`name`, `role`, `active`) - synced to the terminal; PINs are set locally.
4. Firestore rules from section 9 deployed, including the company-root merge
   allowance for POS-owned fields only.

