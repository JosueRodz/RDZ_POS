# RDZ POS - UI Wiring Plan & Progress Tracker

_Status: Phases 0-7 implemented; automated checks pass; manual QA sign-off pending_
_Created: 2026-11-05_
_Last updated: 2026-11-05_
_Companion docs: `implementation-progress.md`, `pos-easy2bill-integration.md`,
`scaffold-plan.md`, `connector-plan.md`_

## 1. Purpose

This document is the single source of truth for wiring the current UI-only screens to real persistence and behavior. It records every approved decision, defines the implementation phases, and tracks progress.

Implementation must not begin until this document is explicitly approved for execution.

Status legend:

| Status | Meaning |
|---|---|
| Not started | No implementation work has begun |
| In progress | Active work exists for this phase |
| Blocked | Waiting on a decision, dependency, or defect |
| Done | Tasks, tests, and acceptance criteria are complete |

## 2. Platform Guardrails

These existing rules remain locked and must not be contradicted:

- One backend, one Firestore database, one company record.
- POS is the source of truth for POS records. Easy2Bill views, exports, and invoices them.
- Local-first: every POS write goes to SQLite first, then syncs through the outbox.
- Integer cents locally; Firestore money follows Easy2Bill conventions.
- Card and ATH Movil remain record-only. No card data, no PCI scope.
- Sales are append-only. Void/refund/payout records are separate reversals.
- Every synced POS record carries `companyId`, `userId`, `terminalId`, `locationId`, and `staffId` where applicable.
- Sale UUIDs are stable Firestore document IDs.
- Invoices use exactly-once `posInvoiceLinks/{saleId}` mappings.
- PIN hashes never leave the local terminal.

## 3. Approved UI Decisions

### 3.1 Navigation and access

- Dashboard is removed permanently.
- Default landing after login and on launch is `/tabs`.
- Sidebar order: Tables, Orders, Inventory, Reports, Staff, Settings.
- Cashiers see Tables, Orders, Inventory, and Reports.
- Staff and Settings are hidden from cashiers and restricted to managers.
- Staff writes, Settings saves, and Data export/import are manager-only.
- No disabled/locked items are shown in the sidebar.

### 3.2 Settings and profile

- Settings use explicit save per section with dirty tracking, Last saved timestamp, and unsaved-change warning.
- Operational settings persist in SQLite and sync to `companies/{companyId}/posSettings/settings`.
- Operational settings: table count, currency, date format, receipt footer, enabled payment methods.
- Currency is locked to USD for now. The selector is read-only or removed; no conversion logic.
- Business profile persists locally and syncs to `companies/{companyId}` with merge semantics.
- Business profile fields owned by POS: name, address, phone, email, and tax components.
- Easy2Bill-owned company fields must not be overwritten.
- Taxes are an editable component list and apply immediately to Register.
- Table count range remains `1-50`; the current `200`/`60` UI limits must be aligned.
- Pending local profile edits win at startup. If no pending edits exist, refresh the local profile from the company doc.
- Enabled payment methods are enforced in Register and PaymentDialog. At least one method must remain enabled; all three are enabled by default.
- Default tip is removed from Settings and the settings model.

### 3.3 Staff

- Staff CRUD is manager-only.
- Managers can add staff, edit name/role, set or reset PINs, deactivate, and reactivate.
- PINs remain local per terminal and are never synced.
- Name/role/active changes sync to `companies/{companyId}/posStaff/{staffId}` through the outbox.
- Roster bootstrap must not echo cloud data back into the outbox.
- A manager cannot deactivate themselves or the last active manager.
- Staff search, status filters, sorting, and refresh must be functional.
- Replace the preview-only modal with a real shadcn dialog form.
- Fix the TS/Rust mismatch where `StaffRecord.pinHash` is required in TypeScript but never returned by Rust.

### 3.4 Categories

- Categories move to a local `categories` table and sync to `posCategories`.
- Categories seed from existing distinct catalog `categoryId` values.
- Settings can add, rename, reorder, and remove categories.
- Deletion is blocked while catalog items still reference the category.
- Register filters and catalog forms use the category table, not hardcoded chips.

### 3.5 Inventory and menu items

- Inventory remains one nav item with two tabs: Stock and Menu Items.
- Menu Items edits sellable `catalog_items`: name, Spanish name, price, taxable, category, station, active status.
- Stock uses separate `inventory_items` and append-only `stock_movements`; raw goods are not sellable catalog rows.
- Stock item fields: SKU, name, category, unit, quantity, minimum threshold, active status.
- Adjust Stock and Log Waste update quantity and append a movement in one Rust transaction.
- Units are a fixed list: pcs, kg, g, L, mL, box.
- Negative stock is allowed for corrections and must be displayed distinctly.
- Stock status is computed: Critical, Low, Stable. Negative stock is treated as Critical.
- Search, category filters, and status filters are functional.
- Register continues to read only sellable catalog items.

### 3.6 Tables and tabs

- Table count is configured in Settings.
- A physical table can hold multiple independent tabs.
- Each tab is a separate customer check with its own lines, total, and payment.
- Guest name is required when creating a dine-in or takeout tab.
- Tapping a table opens a tab picker first, listing existing tabs plus a New Tab action.
- Selecting a tab opens Register with that tab loaded.
- No tab switcher inside Register. Waiters return to Tables to switch tabs.
- Paying one tab leaves the table occupied while other tabs remain open.
- The table becomes free when no open tabs remain.
- Takeout tabs use `tab_type = takeout` and a null `table_number`.
- Takeout tabs appear in a separate Takeout lane on Tables, not as numbered tables.
- The Takeout lane lists open takeout tabs with customer names, totals, and open time.
- New Table in the Tables header deep-links to Settings > Tables instead of adding a record.
- The fake Reserved card is removed and replaced with real reservations.
- Filters: All, Occupied, Free, Reserved.
- Reducing table count is blocked while open tabs or reservations exist above the new count.

### 3.7 Tab cancellation and void

- Tab statuses: `open`, `paid`, `voided`, `cancelled`.
- Empty tabs may be discarded by any staff member without a reversal.
- Discarded empty tabs become `cancelled` and create no reversal.
- Non-empty tabs require manager authorization. Cashiers may request it by entering any active manager's PIN.
- A manager void requires a reason and sets the tab to `voided`.
- The void creates a `void` reversal with no `saleId` and an amount equal to the tab line subtotal plus estimated tax using current settings.
- Voided tabs retain their lines for audit.
- Voided tabs are excluded from sales and sales revenue, but appear in Reversals and Closeout.
- Cancelled tabs create no reversal and are excluded from reporting.

### 3.8 Reservations

- Reservations include guest name, party size, date/time, table, notes, and status.
- Statuses: `booked`, `seated`, `cancelled`, `no-show`.
- Reservation conflicts with occupied tables show a warning but allow walk-ins.
- Overdue reservations stay `booked` with an overdue badge until manually changed.
- Seat action creates a tab prefilled with the guest name and marks the reservation `seated`.
- Seating on a table that already has open tabs is allowed after a warning and creates another independent tab.
- Reservation creation is available from the Tables header and individual table cards.

### 3.9 Data tools

- Data tab is manager-only and provides Export and Import only.
- Export produces a versioned JSON snapshot of local business data.
- Snapshot includes sales, tabs, catalog, inventory, categories, staff metadata, settings, reservations, reversals, closeouts, and invoice links.
- Snapshot excludes PIN hashes and the outbox.
- Import validates the snapshot version/schema, requires confirmation, replaces local business data, and clears the outbox.
- Import preserves existing local PINs by matching staff IDs.
- Import is a local restore and does not re-enqueue cloud sync.
- Reset is removed entirely from the product, plan, and backend scope. No reset button or command.
- Use native save/open dialogs through Tauri plugins.

## 4. Current Baseline

Completed before this plan was frozen:

- [x] Removed the disabled Dashboard navigation item.
- [x] Changed the default route from `/register` to `/tabs`.
- [x] Redirected successful PIN verification and PIN setup to `/tabs`.
- [x] Compared implementation progress against the approved decisions.
- [x] Documented all approved decisions in this file.

Current limitations this plan resolves:

- Staff modals do not edit data.
- Inventory stock, waste, and new-item actions are placeholders.
- Table actions and filters are placeholders; one tab per table is assumed.
- Settings saves are placeholders; table count is not saved from Settings.
- Data export and import are placeholders; reset is not part of the product.
- New multi-tab and reservation behavior does not exist yet.

## 5. Architecture Changes

### 5.1 Rust and SQLite

Add migrations for:

- `categories`
- `inventory_items`
- `stock_movements`
- `reservations`
- `tabs.table_number` (nullable for takeout)
- `tabs.tab_type` (`dine_in` or `takeout`)
- `tabs.guest_name`
- `tabs.guest_count`

Do not drop existing tables or rewrite existing sales. Migrate existing tabs by deriving `table_number` from labels, setting `tab_type = dine_in`, and copying `customer_name` into `guest_name`.

### 5.2 Settings storage

- Local operational settings: `kv` key `settings:v1`.
- Local company profile cache: `kv` key `companyProfile:v1`.
- Outbox entity `posSettings`, document id `settings`.
- Outbox entity `companyProfile`, routed to the root `companies/{companyId}` document with merge.

### 5.3 Outbox and sync worker

New entity routes:

| Entity type | Firestore path | Write mode |
|---|---|---|
| `posSettings` | `companies/{companyId}/posSettings/settings` | overwrite |
| `posCategories` | `companies/{companyId}/posCategories/{categoryId}` | overwrite |
| `posInventory` | `companies/{companyId}/posInventory/{itemId}` | overwrite |
| `posStockMovements` | `companies/{companyId}/posStockMovements/{movementId}` | create/overwrite |
| `posReservations` | `companies/{companyId}/posReservations/{reservationId}` | overwrite |
| `posStaff` | `companies/{companyId}/posStaff/{staffId}` | overwrite |
| `companyProfile` | `companies/{companyId}` | merge |

The worker currently assumes every entity is a subcollection document. It needs an explicit path-routing map and merge support for the company profile.

### 5.4 Session and permissions

- Add `staffRole` to the session.
- Populate `staffRole` during PIN verification and PIN setup.
- Add an `isManager` selector used by navigation and guards.
- Do not persist `staffRole`; it resets with the PIN gate.
- PIN login remains required every launch.

### 5.5 Formatting

- Keep USD formatting.
- Add a date-format helper driven by settings for tables, reports, closeout, and reversals.
- Receipt footer is stored for future printing.

### 5.6 Snapshots

Add Rust commands for consistent snapshot export and import:

- Export reads all business tables in one transaction.
- Import validates the snapshot before mutating, then replaces data in one transaction.
- Commands never export `pin_hash` or outbox rows.
- No reset command is implemented.

## 6. Phase Tracker

| Phase | Name | Status | Depends on | Primary deliverable |
|---|---|---|---|---|
| 0 | Foundation | Complete (verify) | - | Schema, settings contracts, role-aware session, outbox routing |
| 1 | Staff wiring | Complete (verify) | Phase 0 | Manager-only staff CRUD with PIN handling and roster sync |
| 2 | Settings and categories | Complete (verify) | Phase 0 | Persistent settings, profile/taxes, table count, category CRUD |
| 3 | Inventory and menu | Complete (verify) | Phase 2 | Menu-item CRUD plus stock items, movements, and filters |
| 4 | Tables and multi-tab | Complete (verify) | Phase 0, 2 | Multi-tab table picker, Register integration, tab void/cancel |
| 5 | Reservations | Complete (verify) | Phase 4 | Reservation CRUD, overdue state, seat-to-tab |
| 6 | Data tools | Complete (verify) | Phase 0 | Snapshot export and validated import |
| 7 | Hardening | Complete (manual QA pending) | Phases 1-6 | Full verification, emulator roundtrip, docs closeout |

## 7. Phase Details

### Phase 0 - Foundation

Status: Complete (pending user verification)

Goal: establish shared contracts so feature phases do not fork models or formatting.

Tasks:

- [x] Create Rust migration for categories, inventory, stock movements, reservations, and tab additions including `tab_type`.
- [x] Migrate existing tabs, derive table numbers, and default them to `dine_in`.
- [x] Add Rust models and commands for new entities.
- [x] Add TypeScript types and `pos` invoke bindings for new entities.
- [x] Add `staffRole` to the session and login paths.
- [x] Add manager guard and cashier nav filtering.
- [x] Add settings types, defaults, store, and local persistence.
- [x] Add company profile cache and load path.
- [x] Add date-format helper; keep USD money formatting.
- [x] Extend outbox routing with new entity paths and company merge.
- [x] Add reusable confirm dialog, manager PIN prompt, and dirty-state guard.
- [x] Document new Firestore rule requirements.

Files likely touched:

- `src-tauri/src/db/migrations.rs`
- `src-tauri/src/models.rs`
- `src-tauri/src/commands/*`
- `src-tauri/src/lib.rs`
- `src/lib/types.ts`
- `src/lib/tauri.ts`
- `src/lib/sync/worker.ts`
- `src/store/session.ts`
- `src/store/settings.ts` (new)
- `src/lib/settings/*` (new)
- `src/lib/session/bootstrap.ts`
- `src/App.tsx`
- `src/components/AppShell.tsx`

Acceptance criteria:

- Existing data remains readable after migration.
- Existing tests pass and new migration tests cover upgrades.
- Cashiers do not see Staff or Settings.
- Settings defaults load before screens render.
- No new entity writes bypass the outbox.

### Phase 1 - Staff Wiring

Status: Complete (pending user verification)

Goal: replace the staff preview modal with a working manager-only CRUD flow.

Tasks:

- [x] Replace modal with a real form dialog for name, role, optional initial PIN, and active state.
- [x] Allow staff to set their own PIN on first login when the manager leaves it blank.
- [x] Validate required fields and PIN length.
- [x] Wire add, edit, PIN reset, deactivate, and reactivate.
- [x] Add manager-only guards for every write action.
- [x] Hide Staff nav from cashiers.
- [x] Prevent deactivating self and the last active manager.
- [x] Sync staff changes to `posStaff` through the outbox.
- [x] Prevent roster bootstrap from echoing back to the outbox.
- [x] Wire search, filters, sorting, and refresh.
- [x] Fix `StaffRecord` typing mismatch.
- [x] Refresh the list after every successful write.

Acceptance criteria:

- Staff edits persist across restart.
- Deactivated staff cannot log in or appear in login selection.
- New staff can set a PIN on first login when none was assigned.
- Manager actions create outbox entries; roster sync does not.
- Cashiers cannot reach Staff UI or invoke staff writes through the UI.

### Phase 2 - Settings and Categories

Status: Complete (pending user verification)

Goal: make Settings fully persistent and make categories a real shared model.

Tasks:

- [x] Wire General form with dirty tracking and explicit save.
- [x] Add editable tax component list.
- [x] Apply company name, profile, and taxes to the session immediately.
- [x] Save company profile to the company doc through merge outbox.
- [x] Save operational settings to `kv` and `posSettings`.
- [x] Lock currency to USD and update the UI copy.
- [x] Apply date format and receipt footer persistence.
- [x] Wire table count save with `persistTableCount` and guard reductions.
- [x] Add Last saved indicator and unsaved-change warning.
- [x] Add category table CRUD and sync.
- [x] Seed categories from catalog.
- [x] Use categories in Register filters (menu item forms arrive with Phase 3).
- [x] Add payment method toggles; require at least one enabled.
- [x] Hide disabled payment methods in Register and PaymentDialog.
- [x] Remove default tip from Settings and the settings model.
- [x] Replace stale localStorage copy.

Acceptance criteria:

- Saved settings survive restart.
- Tax edits affect Register totals immediately.
- Table count changes reflect in Tables and Register.
- Disabled payment methods do not appear in Register or PaymentDialog.
- Category changes appear in Register without restart.
- Pending local profile edits are not overwritten at startup.
- Company doc merge does not remove Easy2Bill fields.

### Phase 3 - Inventory and Menu

Status: Complete (pending user verification)

Goal: implement real menu-item editing and separate stock tracking.

Tasks:

- [x] Add Stock and Menu Items tabs to the Inventory screen.
- [x] Wire menu-item create/edit, category, price, taxable, station, and status.
- [x] Wire stock item create/edit with SKU, category, fixed unit, quantity, threshold.
- [x] Implement Adjust Stock with transaction and movement record.
- [x] Implement Log Waste with transaction and movement record.
- [x] Allow negative stock and show it distinctly.
- [x] Compute real stock status and counts.
- [x] Wire search, category filters, and stock filters.
- [x] Sync inventory and movements.
- [x] Keep Register reading only sellable catalog items.

Acceptance criteria:

- Menu item edits change Register data.
- Stock changes append movements and update quantity atomically.
- Critical/Low/Stable counts match records.
- Negative stock is allowed and treated as Critical.
- No stock fields leak into sellable catalog data.

### Phase 4 - Tables and Multi-Tab

Status: Complete (pending user verification)

Goal: support multiple independent tabs per table and make Tables the switching hub.

Tasks:

- [x] Rewrite tab helpers for unique `tab-{uuid}` ids and `tableNumber`.
- [x] Group all open tabs by table and separate takeout tabs.
- [x] Build table cards showing Free, Occupied, Reserved, and tab counts.
- [x] Build a Takeout lane listing open takeout tabs.
- [x] Build tab picker with guest names, totals, open time, and New Tab.
- [x] Require guest name for dine-in and takeout tabs.
- [x] Route selected/new tab into Register with that tab loaded.
- [x] Load tab lines into the cart and clear the cart on return.
- [x] Maintain one active tab at a time in Register.
- [x] Pay one tab without closing other tabs on the same table.
- [x] Free the table only when no open tabs remain.
- [x] Wire filters and deep-link New Table to Settings.
- [x] Block table-count reduction above open tabs/reservations.
- [x] Implement empty-tab discard.
- [x] Prompt for any active manager PIN when a cashier voids a non-empty tab.
- [x] Implement manager void with reason and a reversal equal to subtotal plus estimated tax.
- [x] Sync cancel/void statuses and reversals.

Acceptance criteria:

- Two tabs on one table operate independently.
- No cart lines leak between tabs.
- Paying one tab does not affect other tabs.
- Empty discard creates no reversal.
- Manager void creates exactly one reversal and hides the tab from sales.
- Filters and table counts remain accurate after every action.

### Phase 5 - Reservations

Status: Complete (pending user verification)

Goal: implement basic reservations and seat-to-tab.

Tasks:

- [x] Add reservation create/edit form.
- [x] Add statuses: booked, seated, cancelled, no-show.
- [x] Show reservations on table cards and Reserved filter.
- [x] Add conflict warning without blocking walk-ins.
- [x] Add overdue badge based on current time.
- [x] Implement Seat action creating one tab prefilled with guest name.
- [x] Warn when seating onto a table that already has open tabs, then allow another tab.
- [x] Sync reservations.
- [x] Keep reservation state accurate across table count changes.

Acceptance criteria:

- Reserved tables display the correct guest and time.
- Seat creates exactly one tab and marks the reservation seated.
- Overdue reservations remain booked until manually changed.
- Cancelled/no-show reservations no longer reserve the table.

### Phase 6 - Data Tools

Status: Complete (pending user verification)

Goal: implement snapshot export and validated import.

Tasks:

- [x] Add Tauri dialog and filesystem plugins.
- [x] Add Rust snapshot export command.
- [x] Add Rust snapshot import with validation and transaction.
- [x] Export versioned JSON without PIN hashes or outbox rows.
- [x] Import validates version/schema and confirms before replacing.
- [x] Clear outbox after import.
- [x] Preserve existing local PINs by staff id during import.
- [x] Wire Export and Import UI buttons and error messages.
- [x] Remove reset UI and reset-related copy; no reset command.
- [x] Replace localStorage copy.

Acceptance criteria:

- Export/import roundtrip restores all business data.
- Malformed or incompatible files fail without modifying data.
- Import never replays cloud sync.
- PIN hashes never appear in exported files.
- No reset control or command remains.

### Phase 7 - Hardening

Status: Complete (manual QA checklist pending user sign-off)

Goal: verify the full wiring and close documentation.

Tasks:

- [x] Run `npm test`.
- [x] Run `cargo test --quiet` from `src-tauri`.
- [x] Run `npm run build`.
- [x] Run Firestore emulator roundtrip for new collections.
- [ ] Run the manual QA checklist.
- [x] Update this document with final statuses and dates.
- [x] Update `implementation-progress.md`.
- [x] Document required Easy2Bill Firestore rules.
- [x] Record follow-ups and deferred behavior.

Acceptance criteria:

- All automated checks pass.
- Manual QA passes for each phase.
- No placeholder copy remains on wired screens.
- Firestore rule gaps are documented outside this repo.

## 8. Data Model Appendix

### 8.1 New tables

`categories`

| Column | Type | Notes |
|---|---|---|
| id | TEXT PK | `cat-{uuid}` |
| name | TEXT | Display name |
| name_es | TEXT | Optional Spanish name |
| sort | INTEGER | Display order |
| updated_at | INTEGER | Milliseconds |
| created_at | INTEGER | Milliseconds |

`inventory_items`

| Column | Type | Notes |
|---|---|---|
| id | TEXT PK | `inv-{uuid}` |
| sku | TEXT | Optional human SKU |
| name | TEXT | Stock item name |
| name_es | TEXT | Optional |
| category_id | TEXT | FK to categories |
| unit | TEXT | Fixed list: pcs, kg, g, L, mL, box |
| quantity | REAL | Supports fractional and negative quantities |
| min_threshold | REAL | Low-stock threshold |
| active | INTEGER | 1/0 |
| updated_at | INTEGER | Milliseconds |
| created_at | INTEGER | Milliseconds |

`stock_movements`

| Column | Type | Notes |
|---|---|---|
| id | TEXT PK | `mov-{uuid}` |
| item_id | TEXT | FK to inventory_items |
| kind | TEXT | add, remove, waste |
| quantity | REAL | Positive amount |
| unit | TEXT | Unit snapshot |
| reason | TEXT | Required |
| note | TEXT | Optional |
| staff_id | TEXT | Acting staff |
| created_at | TEXT | ISO timestamp |

`reservations`

| Column | Type | Notes |
|---|---|---|
| id | TEXT PK | `res-{uuid}` |
| table_number | INTEGER | 1-50 |
| guest_name | TEXT | Required |
| party_size | INTEGER | Required |
| reserved_at | TEXT | ISO timestamp |
| notes | TEXT | Optional |
| status | TEXT | booked, seated, cancelled, no-show |
| created_by | TEXT | Staff id |
| updated_by | TEXT | Staff id |
| created_at | TEXT | ISO timestamp |
| updated_at | TEXT | ISO timestamp |

`tabs` additions

| Column | Type | Notes |
|---|---|---|
| table_number | INTEGER | Canonical table number; null for takeout |
| tab_type | TEXT | `dine_in` or `takeout` |
| guest_name | TEXT | Required for new tabs |
| guest_count | INTEGER | Optional |

Tab status values: `open`, `paid`, `voided`, `cancelled`.

### 8.2 Stamps

| Entity | Company | User | Terminal | Location | Staff | Timestamps |
|---|---|---|---|---|---|---|
| POS sales/tabs/reversals | path | yes | yes | yes | yes | created/closed |
| Staff roster | path | - | - | - | updatedBy | updatedAt |
| Categories | path | updatedBy | - | - | - | created/updated |
| Inventory items | path | updatedBy | - | locationId | - | created/updated |
| Stock movements | path | - | terminalId | locationId | staffId | createdAt |
| Reservations | path | createdBy/updatedBy | - | locationId | createdBy/updatedBy | created/updated |
| Operational settings | path | updatedBy | - | - | - | updatedAt |
| Company profile | root | updatedBy | - | - | - | updatedAt |

“Where applicable” means roster/settings/category records do not invent terminal or location stamps they do not own.

### 8.3 Outbox routing

The sync worker must map entity types explicitly:

- Subcollection types use `companies/{companyId}/{entityType}/{entityId}`.
- `companyProfile` uses `companies/{companyId}` with `setDoc(..., { merge: true })`.
- Unknown entity types must fail loudly instead of writing to an unintended path.

## 9. Test Matrix

> Cross-layer rows (takeout grouping, cashier manager-PIN, seat-to-tab) are
> covered by the combined Rust + Vitest suites; pure UI flows are verified by
> the Manual QA checklist below.

### Rust

- [x] Migration preserves existing data and creates new tables.
- [x] Existing tab rows derive table numbers and guest names.
- [x] Category CRUD and delete guard.
- [x] Inventory item CRUD and movement transaction.
- [x] Waste cannot corrupt quantity or skip movement creation.
- [x] Multiple tabs per table and per-tab payment.
- [x] Takeout tabs with null table number and separate lane grouping.
- [x] Empty discard and manager void reversal including estimated tax.
- [x] Cashier void requires a valid active manager PIN.
- [x] Reservation status transitions and seat-to-tab.
- [x] Negative stock accepted and classified as Critical.
- [x] Snapshot export excludes secrets and outbox.
- [x] Snapshot import validates before mutation.
- [x] Staff outbox write and roster bootstrap echo guard.

### TypeScript / Vitest

- [ ] Settings defaults, load, save, dirty state.
- [x] Currency stays USD and date formatting follows settings.
- [ ] Manager-only nav and action guards.
- [ ] Payment method filtering in Register and PaymentDialog.
- [x] At least one payment method enforced.
- [x] Table grouping with multiple tabs and takeout grouping.
- [ ] Tab picker creation and selection.
- [ ] Register cart hydration and cleanup.
- [x] Void validation requires manager authorization and reason.
- [x] Reservation overdue computation.
- [ ] Snapshot validation and manager-only export/import.

### Commands

- [x] `npm test`
- [x] `cargo test --quiet`
- [x] `npm run build`
- [x] `npm run test:emulator`

### Manual QA

- [ ] Cashier login hides Staff/Settings.
- [ ] Manager edits staff and that staff can log in with a new PIN.
- [ ] Settings persist across restart.
- [ ] Table count changes update Tables and Register.
- [ ] Two tabs on one table remain independent.
- [ ] Takeout tabs appear in the Takeout lane.
- [ ] Paying one tab leaves the other open.
- [ ] Disabled payment methods disappear from Register.
- [ ] Manager void appears in Reversals/Closeout.
- [ ] Reservation seat creates a prefilled tab and warns on occupied tables.
- [ ] Export/import roundtrip restores data.
- [ ] No reset control exists in the UI.

## 10. Decision Log

| Date | Decision |
|---|---|
| 2026-11-05 | Remove Dashboard; default landing is Tables; login redirects to Tables |
| 2026-11-05 | Settings persist locally and sync to `posSettings`; profile syncs to company doc with merge |
| 2026-11-05 | Business profile and operational settings use a split ownership model |
| 2026-11-05 | Pending local profile edits win; otherwise cloud refreshes local |
| 2026-11-05 | Currency locked to USD for now |
| 2026-11-05 | Taxes are an editable component list and apply immediately |
| 2026-11-05 | Staff CRUD is manager-only and syncs roster metadata; PINs stay local |
| 2026-11-05 | Inventory separates stock items from sellable menu catalog |
| 2026-11-05 | Categories become a local table and sync to `posCategories` |
| 2026-11-05 | Tables keep count-based configuration with multiple independent tabs |
| 2026-11-05 | Guest name is required per dine-in and takeout tab |
| 2026-11-05 | Tapping a table opens a tab picker first |
| 2026-11-05 | No in-Register tab switcher; return to Tables to switch |
| 2026-11-05 | Orders opens the last active tab, otherwise redirects to Tables |
| 2026-11-05 | Takeout uses special tabs in a separate Takeout lane; customer name required |
| 2026-11-05 | Empty tabs can be discarded; non-empty tabs require manager authorization |
| 2026-11-05 | Cashiers can request any active manager PIN to void a non-empty tab |
| 2026-11-05 | Void reversal equals tab subtotal plus estimated tax |
| 2026-11-05 | Reservations are implemented now with warnings, overdue state, and seat-to-tab |
| 2026-11-05 | Seating onto an occupied table warns, then allows another tab |
| 2026-11-05 | Data tools implement snapshot export/import only; reset is removed |
| 2026-11-05 | Payment method toggles are enforced; at least one must remain enabled |
| 2026-11-05 | Default tip is removed; all three payment methods are enabled by default |
| 2026-11-05 | Inventory uses fixed units and allows negative stock |
| 2026-11-05 | Staff PIN is optional at creation; staff can set it on first login |
| 2026-11-05 | Settings use explicit per-section saves |
| 2026-11-05 | Cashiers see Tables, Orders, Inventory, Reports; Staff/Settings are manager-only |

## 11. Progress Log

Append a row after each task or phase update.

| Date | Phase | Status | Summary | Verification |
|---|---|---|---|---|
| 2026-11-05 | Plan | Done | Created this wiring plan and decision log; no implementation started | Document review |
| 2026-11-05 | UI baseline | Done | Removed Dashboard, defaulted to `/tabs`, redirected login to `/tabs` | `npm run build`, `npm test` (36 passed) |
| 2026-11-05 | Plan refinement | Done | Resolved takeout tabs, manager PIN, stock rules, void amount, reset removal, payment methods, and staff PIN setup | Document review |
| 2026-11-05 | Phase 0 foundation | Done (verify) | V2 migration + entities/commands, TS contracts, staffRole session, manager guard/nav, settings store + profile cache, date helper, outbox route map + merge/tombstone, reusable dialogs | `cargo test` 50 passed; `npm test` 36 passed; `npm run build` passes |
| 2026-11-05 | Phase 1 staff wiring | Done (verify) | Real staff form dialog, add/edit/PIN/deactivate/reactivate, search/filter/sort/refresh, self + last-manager guards, outbox on manager writes, roster/PIN bootstrap without echo, table header layout fix | `cargo test` 53 passed; `npm test` 36 passed; `npm run build` passes |
| 2026-11-05 | Phase 2 settings/categories | Done (verify) | SettingsScreen rewritten: per-section dirty tracking + explicit save, editable tax list, profile merge save, table count guard + persistTableCount, payment toggles enforced (Register/PaymentDialog hide disabled), category CRUD + seed + Register chips, Last saved + discard warning, default tip removed, stale copy replaced | `npm test` 36 passed; `npm run build` passes |
| 2026-11-05 | Phase 3 inventory/menu | Done (verify) | Inventory screen rebuilt with Stock/Menu Items tabs: menu-item CRUD (price, taxable, category, station, status, modifiers preserved), stock CRUD with SKU/unit/threshold, Adjust Stock + Log Waste via transactions with movement records, negative stock shown distinctly, computed status counts, search/category/stock filters, catalog status toggles re-enqueue, dev demo inventory seed | `cargo test` 54 passed; `npm test` 36 passed; `npm run build` passes |
| 2026-11-05 | Phase 4 tables/multi-tab | Done (verify) | uuid tab ids + guest name + takeout type end-to-end; TabsScreen rebuilt (multi-tab cards with counts/totals, tab picker, takeout lane, All/Occupied/Free/Reserved filters, New Table deep-link); Register tab-driven with cart load/clear and last-active fallback; empty discard + manager-PIN void with atomic void reversal; terminal tab freeze; cancel/void sync | `cargo test` 57 passed; `npm test` 47 passed; `npm run build` passes |
| 2026-11-05 | Phase 4 polish | Done | Removed inline payment method row (dialog is the single method picker); payment area no longer flickers — background tab sync is silent + debounced and no longer gates button state | `npm test` 47 passed; `npm run build` passes |
| 2026-11-05 | Phase 5 reservations | Done (verify) | Reservation create/edit dialog from header and table cards, conflict warn-and-allow, overdue badge (stays booked), Seat creates exactly one prefilled tab and marks seated (with occupied warning), cancel/no-show actions, booked-only filtering | `cargo test` 57 passed; `npm test` 47 passed; `npm run build` passes |
| 2026-11-05 | Phase 6 data tools | Done (verify) | tauri-plugin-dialog + tauri-plugin-fs wired; versioned snapshot export (no PIN hashes, no outbox); import validates version/schema, replaces business data in one transaction, preserves local PINs by staff id, clears outbox without replay; export/import UI with native dialogs + confirm; reset stays removed | `cargo test` 60 passed; `npm test` 47 passed; `npm run build` passes |
| 2026-11-05 | Phase 7 hardening | Done (manual QA pending) | Emulator roundtrip extended to all outbox routes incl. company merge + tombstone (all PASS); new Vitest suites for stock status, settings model, date format, manager PIN (70 tests); test matrix and follow-ups recorded | `cargo test` 60; `npm test` 70; `npm run build`; `npm run test:emulator` all pass |

## 12. Reconciliation with implementation-progress.md

Resolved by this plan:

- Dashboard removal and Tables-first landing.
- Table count limit mismatch.
- Inventory storage decision.
- Reserved placeholder and fake filters.
- Data tab localStorage copy.
- Staff modal and typing mismatch.
- Multi-tab, takeout lane, and void semantics.
- Payment method enforcement and default-tip removal.
- Reset removal from the product scope.
- New outbox collections and Firestore rules.
- Stamp rules for new entities.

Rules for keeping the documents consistent:

- `implementation-progress.md` describes what currently exists.
- This document describes approved future behavior.
- Once a phase is done, move the corresponding item from this plan into the progress doc as implemented.
- Do not mark planned behavior as implemented before its acceptance criteria pass.

## 13. Risks and Assumptions

Risks:

- Cart/tab leakage if Register is not fully reset when returning to Tables.
- Company profile merge conflicts with Easy2Bill edits.
- Snapshot import could lock users out if PIN preservation fails.
- Service worker retries could duplicate company profile merges.
- Table count reduction with open tabs/reservations needs a clear block message.
- Existing tab IDs and labels need careful migration.
- Takeout tabs need clear separation from numbered tables in all filters and counts.
- Cashier-triggered manager PIN prompts must not expose manager actions after cancel.
- New Firestore rules must be added in the Easy2Bill repo.
- Resolved: `staffRole` is now carried in the session and drives nav and guards.

Assumptions:

- Empty-tab discard uses `cancelled` and creates no audit reversal.
- Voided tabs retain lines but are excluded from sales revenue.
- Reservation creation is available from the Tables header and table cards.
- Cashiers can view Reports and Inventory.
- Reservation overdue does not auto-transition.
- Settings and Data writes are manager-only.
- Table count range stays `1-50`.
- All three payment methods are enabled by default; default tip is not stored.
- Inventory units are fixed and negative stock is allowed.
- Export excludes outbox and PIN hashes; import does not re-enqueue sync.
- Reset is not implemented anywhere.

## 14. Open Questions

None blocking. Deferred items are recorded as assumptions above and should be revisited only if product behavior changes.

## 15. Follow-ups and Deferred Behavior

- Manual QA checklist (section 9) still needs user sign-off on a running
  desktop build; all automated checks pass.
- Printing (ESC/POS receipts/kitchen tickets) remains deferred per
  scaffold-plan M8; receipt footer and date format settings are persisted and
  ready for it.
- Resolved: Closeout (close flow, K2) and Reversals (filter chips, type
  badges, reasons, sale links) screens rebuilt to the template style.
- Resolved: Reports sample data is dev-mode only; online terminals see an
  empty state until real sales exist.
- Some newer screens (Staff, Inventory, Settings, Tables) use hardcoded
  English strings; i18n coverage is partial and can be extended later.
- Resolved: overdue logic extracted to `lib/reservations/status.ts` with
  tests. Seat-to-tab remains in TabsScreen pending more reservation features.
- Production Firestore rules for the new `pos*` collections and the company
  root merge must be ported to the Easy2Bill repo (documented in
  `pos-easy2bill-integration.md` section 9); the emulator uses permissive
  local rules.
- `staffRole` is intentionally not persisted; every launch requires a fresh
  PIN, which re-derives the role.
