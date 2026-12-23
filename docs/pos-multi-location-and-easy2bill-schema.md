# RDZ POS — multi-location schema & Easy2Bill posting (agent handoff)

Status: describes the system as of v0.3.0 (Dec 2026). Written so another agent can work on
multi-location support without reverse-engineering the codebase. No secrets are included.

## TL;DR

- **Tenancy lives in the Firestore path**: everything syncs under
  `companies/{companyId}/…`. `companyId` comes from the signed-in Easy2Bill account
  (`users/{uid}.companyId`).
- **Location is a stamped string field, not a path segment.** Each terminal install mints one
  persistent `locationId` (`loc-{uuid}`) plus one `terminalId` (`term-{uuid}`) in its local
  kv store and stamps them on transactional records. Easy2Bill aggregates/filters by the
  `locationId` field; there is **no locations registry/collection** on either side today.
- **Local-first**: one SQLite DB per terminal. Writes commit locally **and** enqueue an
  outbox row in the same transaction; a 5 s worker drains the outbox to Firestore with
  `setDoc`. Client-generated UUID = idempotency key = Firestore doc id.
- **Not everything is location-scoped.** Sales/tabs/reversals/closeouts/invoice links and
  pending receivings carry the full scope tuple. Catalog, inventory, staff roster, recipes,
  categories and settings are **company-wide singletons** (no location stamp) — see
  “Gaps” before designing per-location behavior.

## 1. Identity & scope tuple

Every session carries (`src/store/session.ts`, `src/lib/session/bootstrap.ts`):

| Field | Meaning | Source / lifetime |
|---|---|---|
| `companyId` | Easy2Bill tenant. **Required** — accounts without one are rejected (`NoCompanyError`). | `users/{uid}.companyId`; persisted in kv |
| `userId` | Firebase Auth uid of the Easy2Bill account signed in **on this terminal** (usually the owner/manager account). | persisted in kv |
| `staffId` / `staffName` / `staffRole` | Roster member who entered their PIN on the register. | **Never persisted** — cleared on launch, idle lock (60 s), and manual log-off |
| `terminalId` | This install. Minted once (`term-{uuid}`), reused forever. | kv `terminalId` |
| `locationId` | This install’s location. Minted once (`loc-{uuid}`), reused forever. **v1 model: one terminal per location** (`ensureTerminalIds()`). | kv `locationId` |

`restoreSession()` rebuilds the session from kv on launch (staff fields null), then
`SessionGate` verifies a live Firebase user still matches `userId`. Stored dev-mode sessions
are invalidated on launch (account-only enforcement; see `docs/first-run-account-design.md`).

## 2. Local SQLite schema (20 tables, migrations V1–V11)

Source of truth: `src-tauri/src/db/migrations.rs` (`user_version` 11).

**Scoped transactional tables** (carry `company_id, user_id, terminal_id, location_id`;
sales/reversals/closeouts also `staff_id`):

- `sales` (+ `sale_items` children, `idempotency_key UNIQUE`, `synced` flag,
  `order_discount_json` V10)
- `tabs` (open checks; `lines_json`, `table_number`, `tab_type`, `guest_name/count`, V2;
  `order_discount_json` V10) — mutable until paid/voided/cancelled, then frozen
- `reversals` (voids/refunds; V11 adds `subtotal/tax/tip_cents`, `note`)
- `closeouts` (day close; `totals_json` by payment type)
- `invoice_links` (`sale_id` PK → `invoice_id`, scope-stamped)
- `pending_receivings` (V9; `company_id, location_id`, status lifecycle, fingerprint;
  indexes on `(status, fingerprint)` and `(company_id, location_id)`)

**Unscoped shared tables** (single copy per terminal DB — no company/location columns):

- `catalog_items`, `catalog_modifiers`, `categories`, `catalog_stock_links` (V7), `recipes` (V8)
- `inventory_items` (V7 adds par/purchase/usage units + supplier), `stock_movements`
  (V4 costs/vendor; V9 adds `expense_id`, `pending_receiving_id`), `inventory_counts` (V5)
- `staff` (PIN hashes are **local-only**, never synced)
- `reservations`, `print_jobs`, `kv` (settings, session ids, table count, deleted-staff
  suppression list, connector-adjacent mirrors)

**Sync**: `outbox` (`entity_type`, `entity_id`, `idempotency_key UNIQUE`, JSON `payload`,
`status`, `attempts`, `next_retry_at`, `last_error`).

⚠️ Most local list queries are **not** company/location-filtered (single-tenant DB
assumption). The exceptions worth knowing:

- Open-tab loading filters in TS by `sameTabScope` = company + user + terminal + location
  (`src/lib/register/tabs.ts`).
- Day-close blocks while open tabs exist **in the same company+terminal+location scope**
  (SQL in `close_day_conn`).
- Pending-receivings list filters by `status` only — not location.

## 3. Firestore layout (Easy2Bill project)

```
companies/{companyId}                          ← Easy2Bill CompanyInfo (name, taxes, …);
│                                                POS profile edits merge-write this doc
├── posSales/{saleId}                          append-only (rules: read+create)
├── posReversals/{id}                          append-only
├── posCloseouts/{id}                          append-only
├── posStockMovements/{id}                     append-only (ledger deltas)
├── posInvoiceLinks/{saleId}                   append-only
├── posTabs/{id}                               read+create+update (mutable until terminal)
├── posCatalog/{id}                            mutable
├── posCatalogLinks/{id}                       mutable
├── posRecipes/{id}                            mutable
├── posStaff/{id}                              mutable (roster; no PINs, no location)
├── posInventory/{id}                          mutable — ABSOLUTE quantity, last-write-wins
├── posCategories/{id}                         mutable + delete (tombstone → deleteDoc)
├── posSettings/settings                       mutable singleton doc (one per COMPANY)
├── posReservations/{id}                       mutable
├── posPendingReceivings/{id}                  mutable (MCP/agent submits, POS confirms)
├── invoices/{INV…}                            ← shared Easy2Bill collection (daily summary)
├── expenses/{id}                              ← shared Easy2Bill collection (COGS/waste/receivings)
└── clients/{id}                               ← Easy2Bill; POS only reads (invoice client pick)
```

- Collection-name mapping lives in `src/lib/firebase/paths.ts` (`POS_COLLECTIONS`);
  the sync worker derives outbox routes from it, so adding a collection there automatically
  makes it syncable.
- Security rules (`Easy2Bill/firestore.rules`, company membership = path-scoped):
  append-only ledgers allow create-only; mutable records allow update. **No rule inspects
  `locationId`** — any company-member terminal can stamp any location string (trusted client).
- Easy2Bill core has **no business-location concept** today (its only “locations” reference
  is the Firestore database region in the admin REST helper).

## 4. How posting to Easy2Bill works

1. **Local commit (one Rust transaction)**: record rows + outbox entry
   (`enqueue_conn`, or `requeue_conn` for mutable entities — replaces the pending entry,
   last-write-wins). Examples: sale commit (`sales.rs::create_sale_conn` also deducts
   1:1-linked stock atomically), tab upsert, closeout, receipt confirm.
2. **Worker** (`src/lib/sync/worker.ts`): polls every 5 s (batch 25), `setDoc` to
   `companies/{companyId}/{entityType}/{entityId}`. `nudgeSync()` fires right after a sale.
   `payload.__delete === true` → `deleteDoc`. Special route `companyProfile` merge-writes
   the company root doc.
3. **Retries** (`commands/outbox.rs`): exponential backoff 30 s·2ⁿ capped at 15 min,
   10 attempts → `failed` (needs manual requeue from Settings → System → Data).
   Idempotency: `INSERT OR IGNORE` on `idempotency_key`; doc ids are client UUIDs, so
   retries can never double-book.
4. **Payload conventions**: amounts are **decimal dollars** in Firestore (`cents_to_decimal`)
   vs integer cents locally — sale total = invoice total reconciles exactly. Transactional
   payloads stamp `companyId, userId, staffId, terminalId, locationId` (see
   `sale_firestore_payload`, `tab_payload`, `closeout_payload`, `reversal_payload`).
   Catalog/inventory/staff/settings payloads carry **no scope stamps** — tenancy comes
   from the path alone.

**Closeout → Easy2Bill invoice**: on day close, Rust posts one supplemental Daily Summary
Invoice (`INV{YYYYMMDD}-{seq}`) into the shared `invoices` collection covering only that
terminal/day’s not-yet-linked sales (`saleIds` on the draft), plus one `posInvoiceLinks`
row per sale. Re-closes post delta invoices only; retried closes are no-ops.

**Inbound (pull) paths** — everything else is outbound-only:

- Staff roster: `companies/{companyId}/posStaff` → local `staff` (PINs never sync;
  locally deleted ids are suppressed via kv so they don’t resurrect).
- Company profile + taxes: root company doc → session/settings cache (read-only mirror;
  POS edits to taxes are POS-owned and push back via `posSettings`).
- Clients: read for the daily-invoice client picker.
- Pending receivings: full-collection pull of `posPendingReceivings` (no location filter
  in the query; each doc’s `locationId` is preserved locally). POS confirms with manager
  PIN → creates stock movements + an `expenses` doc locally, pushes status back with a
  merge-write. POS is the writer of record (see `docs/pos-agent-receipt-inventory-plan.md`).

Reports/Z/closeout screens aggregate the **local** DB only (per-terminal view).

## 5. Multiple locations today — what works, what doesn’t

**Works**: install the POS at each location under the **same Easy2Bill company**. Each
install gets its own `loc-{uuid}` + `term-{uuid}`; every sale/tab/reversal/closeout/
invoice-link/pending-receiving lands in the same company subcollections, partitioned by
the `locationId` field. Easy2Bill-side reporting can group/filter by `locationId`
(and `terminalId`) with no schema change. Staff PINs/roster, open tabs, reservations and
print jobs stay terminal-local by design.

**Gaps / hazards for multi-location work**:

1. **No location registry or picker.** `locationId` is a random UUID minted at first run —
   there is no `locations` collection, no UI to name/pick/rename a location, and no link
   to an Easy2Bill-side location record. Two installs at the *same* physical location get
   *different* `locationId`s.
2. **Company-wide singletons collide across locations.** `posSettings/settings` is one doc
   per company (last terminal to save wins). Catalog, inventory, recipes, categories and
   staff roster have no location dimension — edits from any terminal overwrite the shared
   docs, and every terminal’s local copy diverges independently (no inbound pull for
   catalog/inventory/settings).
3. **Inventory quantity is absolute + last-write-wins.** `posInventory.quantity` is pushed
   from whichever terminal wrote last; two terminals (even at one location) can clobber
   each other’s counts. Stock *movements* are an append-only ledger and reconstructable,
   but the item doc quantity is not derived from them.
4. **Local queries assume one tenant.** Reports, catalog, inventory and most lists don’t
   filter by company/location; reports even contain a demo-data path with a hardcoded
   `locationId: "main"` (demo generator only, not real scope).
5. **Rules don’t enforce location.** Membership on the company path is the only gate;
   `locationId` correctness is entirely client-trusted.
6. **Users are per-terminal.** `userId` is whichever Easy2Bill account signed in on that
   terminal; cross-location staff movement requires the roster (`posStaff`) to be company-wide.

## 6. If you’re adding real multi-location support (recipe)

1. **Registry**: decide the source of truth for locations (e.g. `companies/{companyId}/locations/{id}`
   in Easy2Bill, or POS-owned `posLocations`). Give each location a stable, human-named id;
   stop minting random `loc-{uuid}` for new installs (keep backward compat for existing kv ids).
2. **Session**: replace `ensureTerminalIds()` minting with a picker/binding stored in kv
   (`locationId` + display name); validate against the registry at sign-in.
3. **Scoping**: add `location_id` where missing — first the singleton tables
   (`catalog_items`, `inventory_items`, `staff`, settings kv) or explicitly declare them
   company-wide and document it. Add `location_id` filters to list queries and indexes.
4. **Payloads**: stamp `locationId` (+ `terminalId`) on catalog/inventory/staff/settings
   payloads; change `posSettings/settings` to `posSettings/{locationId}` (route table in
   `paths.ts` supports per-name routes — the worker route key is the entity type, so key by
   collection and let `entity_id` carry the location).
5. **Inventory**: derive or reconcile `posInventory.quantity` from the movement ledger, or
   scope item docs per location (`posInventory/{locationId}__{itemId}`).
6. **Rules**: optionally validate `locationId` against the registry path in
   `firestore.rules`; at minimum keep membership checks.
7. **Migration**: existing docs keep their stamped `locationId`s — backfill a registry
   entry per distinct stamped id so historical data stays grouped.

## 7. Key files

| Area | Files |
|---|---|
| Session & ids | `src/store/session.ts`, `src/lib/session/bootstrap.ts`, `src/app/auth/SessionGate.tsx` |
| Local schema | `src-tauri/src/db/migrations.rs`, `src-tauri/src/models.rs` |
| Outbox | `src-tauri/src/commands/outbox.rs`, `src/lib/sync/worker.ts` |
| Firestore paths/rules | `src/lib/firebase/paths.ts`, `src/lib/firebase/profile.ts`, Easy2Bill `firestore.rules` |
| Sale/tab/closeout posting | `src/lib/register/commitSale.ts`, `src-tauri/src/commands/sales.rs`, `tabs.rs`, `closeouts.rs`, `invoice_links.rs` |
| Inventory & receivings | `src-tauri/src/commands/inventory.rs`, `pending_receivings.rs`, `src/lib/sync/pendingReceivings.ts` |
| Settings/profile | `src/lib/settings/persist.ts`, `src-tauri/src/commands/settings.rs` |
| Related design docs | `docs/pos-easy2bill-integration.md`, `docs/first-run-account-design.md`, `docs/connector-plan.md`, `docs/pos-agent-receipt-inventory-plan.md` |
