# RDZ POS — Implementation Spec (POS App)

Audience: OpenCode, building in the RDZ POS repo (Tauri v2 + React 19 + SQLite + Firebase; v0.3.0 as built).
Companion doc: `easy2bill-implementation-spec.md` (web app + MCP server). Shared contract: §7 of this doc = §8 of the Easy2Bill doc — keep them in sync.
Decisions locked 2026-12-20/21.

## 1. Product model

- POS = operations: what sold, what's in stock. Easy2Bill = financials: P&L, reports, invoicing. The POS does not provide real financial reports; that is the bundle's added value.
- POS is a subscription bundle paired with the customer's Easy2Bill **business book**. It is not a standalone style. One terminal per location; extra terminal = extra location.
- Offline-first operation with later sync is a hard requirement. Local-first writes: SQLite commit + outbox row in the same transaction; sync worker drains to Firestore; client UUID = doc id = idempotency key; retries never double-book.
- One backend, one Firestore DB, one company record per book segment. No API bridge, no sync pipeline, no second database. POS is the only writer of POS operational data. MCP is an agent interface, never the sync mechanism. MCP agent tokens are out of scope for the POS app — its connector handles Firebase project + terminal auth only.

## 2. Terminal identity and pairing

- Replace install-minted random `loc-`/`term-` UUIDs as the source of truth: terminal identity comes from **pairing**.
- Flow: owner generates a short, single-use pairing code in the Easy2Bill POS page, bound to a chosen location. POS connector accepts the code and exchanges it for a scoped terminal credential bound to company + location + terminal. Owner password never lives on the register.
- Persist bound `companyId`, `locationId`, `terminalId`, and credential in local storage; stamp every transactional record with the scope tuple (company/user/staff/terminal/location).
- Credential scope: write this location's POS collections + daily summary invoice/`posInvoiceLinks` + its own COGS/waste/receiving expense postings (tagged `locationId`, `source: pos`); read company profile/taxes, clients, staff roster, pending receivings. Nothing else.
- Revoked/expired credential: POS surfaces a clear re-pair state; local data is preserved, sync pauses, no data loss.
- Backfill: existing installs keep their stamped IDs until paired; pairing binds the install to the registry location (Easy2Bill side backfills registry entries from stamped IDs).

## 3. Data and sync

### 3.1 Firestore layout (target)
- Operational collections under the location: `companies/{companyId}/locations/{locationId}/posSales`, `posTabs`, `posCloseouts`, `posInventory`, `posReservations`, `posCatalog`, `posRecipes`, `posStockMovements`, `posPendingReceivings`, `posSettings` (per-location settings — replaces the company-wide singleton).
- Shared company-level: business profile/taxes (read-only mirror; POS tax edits push via `posSettings`), `clients` (read, for invoice client pick), `posStaff` roster.
- Financial postings to company level, tagged `locationId` + `locationName` + `source: pos`: daily summary invoice at closeout, COGS/waste/receiving expenses. Summary invoice has no client; `type: daily-summary`; delta invoices on re-close; exactly-once via `posInvoiceLinks` (one link row per sale).
- Append-only ledgers (sales, reversals, closeouts, stock movements, invoice links) stay create-only. Tabs mutable until paid/voided/cancelled, then frozen.
- Payload conventions: decimal dollars in Firestore, integer cents locally; transactional payloads stamp the full scope tuple.

### 3.2 Menu/catalog
- Menu lives in the POS app per location; edited in the POS only.
- `posCatalog` keeps syncing to Firestore (backup/restore + MCP `read:posCatalog`). Easy2Bill UI never displays it. Do not build catalog pull/editing into Easy2Bill.
- Inbound pull paths only: staff roster, company profile/taxes, clients, pending receivings. Catalog/inventory/settings are outbound-only (one terminal per location — no cross-terminal merge needed).

### 3.3 Inventory
- Per location. Derive quantity from the stock-movement ledger; stop relying on absolute quantity last-write-wins.
- COGS posts to Easy2Bill expenses tagged `locationId`. Receiving confirmations create stock movements + expense; linked receivings prevent COGS double-counting (agent-submitted receivings land as pending; manager PIN confirms in POS before stock/expense land).
- Still open from inventory design: count cadence, fixed waste-reason codes vs free text, who can count/log waste (verify current gating).

### 3.4 Staff and PINs
- Staff are POS-app users/roles; no web logins. Roster managed in the POS app only.
- **PIN hashes sync company-wide** via `posStaff` (one PIN on every terminal/location): slow hash (bcrypt/argon2) + per-staff salt. `posStaff` is permanently blocked for MCP agents.
- Locally deleted staff IDs stay suppressed on roster pull (existing kv behavior).

## 4. Entitlement and expiry

- POS runs on a signed entitlement lease from Easy2Bill, refreshed on sync, checked at launch and shift open.
- Past valid-until (trial/subscription expiry): **read-only, no new sales**, even offline. Open tabs freeze until payment. Reports/export/subscribe remain available. Never allow finish-tabs/closeout-then-lock (never closing out would keep the app free forever).
- Clock-rollback guard: persist last-seen timestamp; reject lease checks against a rolled-back clock.
- Expiry notifications in POS at 7/3/1 days (manager-visible banner). Paying refreshes the lease and unlocks without data loss.
- Trial: 30 days, one per user ever (Easy2Bill-enforced), bundle trial includes 1 location.

## 5. Reporting boundary

As built (v0.3.0): Reports → Ventas, Reports → Costos, Close Register/Z — local terminal DB only, preset ranges (Today / Last 7 / Last 30 / This month), CSV export. Gross sales includes tax + tip; refunds net only at closeout.
- Ventas + Z-report = operational; remain available to all roles.
- **Gate Reports → Costos and per-item cost/margin (in Ventas top-items) behind manager PIN.** Currently visible to all staff roles — fix this.
- No P&L, balance sheet, tax-declaration report, or cross-location consolidation in the POS — that is Easy2Bill's job from synced data.
- Receipts use the customer's own logo, never RDZ branding/mascot. Kitchen tickets logo-free. No QR on tickets.

## 6. Settings (decided 2026-12-08)

- Four pill-tab sections: General, Register (tables/payments/taxes), Printing (printer/templates), System (sync/backup/updates/connection; raw backend config under Advanced).
- Print queue visible to all roles via header printer icon with failed-job badge; printer config/templates manager-only. Nothing else opens to cashiers.
- Menu categories live in Inventory. Explicit save with unsaved-changes warning and real last-saved indicator. Tax components editable in POS.

## 7. Shared contract with Easy2Bill

- Easy2Bill provides: pairing codes + terminal credentials, entitlement lease, profile/taxes mirror, clients read, pending-receivings inbox, locations registry.
- POS provides: per-location operational collections, closeout summary invoices, COGS/waste expenses, catalog sync, staff roster/PIN hash sync, last-sync heartbeat for the POS page dashboard.
- Shared reference data (profile/taxes, vendors/categories, clients, staff) is company-level; menu, inventory, sales, financials are per-location. Financial separation comes from the `locationId` tag, not duplicated lists.

## 8. Build order

1. Pairing flow + bound identity persistence + credential-scoped sync; re-pair state.
2. Move sync paths to per-location collections + per-location `posSettings`; summary invoice/COGS tagging (`locationId`, `locationName`, `source: pos`, no client).
3. PIN hash sync via `posStaff`.
4. Entitlement lease enforcement + expiry banners + read-only lock.
5. Manager-PIN gate on Costos + per-item margins.
6. Inventory quantity from movement ledger.
7. Acceptance checks: paired terminal cannot write another location; unpaired/revoked terminal preserves local data; expired lease blocks new sales offline and unlocks on payment; closeout posts exactly one summary invoice per day (deltas on re-close); cashier cannot see Costos/margins; same PIN works at a second location.
