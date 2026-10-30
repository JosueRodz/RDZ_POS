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

1. POS creates the invoice directly (primary). The POS writes an invoice
   document when a sale or tab is paid, or on demand ("invoice this sale"). The
   invoice references saleIds; it does not copy and re-own them.
2. Closeout summary (for the books). At day close, the day's totals flow into
   Easy2Bill as a daily sales summary. Per-sale detail stays in POS data.
3. MCP on-demand bridge. An agent converts on request ("invoice yesterday's
   sales") via POS read tools plus create_invoice. No new code; requires the
   invoice shape to be correct (Section 6).

Mapping rules:

- Items → invoice lines, carrying the taxable flag and IVU, so totals reconcile
  exactly (sale total = invoice total).
- Payment → invoice status: a paid sale (cash/card/ATH) becomes a paid invoice
  with a paid date; an unpaid tab becomes a draft or pending invoice, never
  paid.
- Customer → client: a named tab maps to a client (matched by name, or
  created). Anonymous counter sales never become per-customer invoices — they
  go to a walk-in client or into the daily summary.
- Exactly-once: keep a saleId → invoiceId mapping. Without it, the same sale
  can be invoiced twice — once by the POS, once by an agent, once by closeout.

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
