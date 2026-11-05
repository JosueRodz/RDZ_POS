# RDZ POS - Implementation Progress & Decisions

_Last updated: 2026-11-05_
_Purpose: Structured reference for what is implemented, which decisions are locked, what is UI-only, and what remains open._
_Companion docs: `ui-wiring-plan.md`, `connector-plan.md`, `closeout-plan.md`,
`printer-plan.md`, `scaffold-plan.md`, `pos-easy2bill-integration.md`, `open-source-tool-stack-map.md`._

## 1. Status Summary

| Area | Status | Notes |
|---|---|---|
| Tauri shell | Done | Windows-first Tauri v2 app, router shell, local SQLite |
| Local data layer | Done | Sales, items, tabs, catalog, categories, inventory, stock movements, reservations, reversals, closeouts, staff, invoice links, outbox, kv |
| Firebase auth/scoping | Done | Terminal auth, company scoping, taxes, staff roster sync |
| Staff PIN auth | Done | Local hashed PINs, setup/verify/confirm flows, PIN required each launch |
| Register/orders | Done | Catalog grid, cart, modifiers, notes, tips, taxes, payments, table/takeout flow |
| Sync worker | Done | Outbox drain to Firestore, retry/backoff, idempotent doc writes |
| Invoice path | Done | Daily Summary Invoice per terminal close; exact sequence, per-sale links, outbox (per-sale invoice UI removed) |
| Staff management UI | Done | Manager-only CRUD with PIN set/reset, first-login PIN, status changes, search/filter/sort/refresh |
| Inventory/catalog UI | Done | Stock tab with movements/adjust/waste and Menu Items tab with full catalog CRUD |
| Table management UI | Done | Multi-tab picker, takeout lane, filters, void/cancel flows, Register tab-driven, reservations (seat/cancel/no-show/overdue) |
| Reports dashboard | Done with fallback | Real local sales when available; generated sample data otherwise |
| Settings UI | Done | Per-section saves, profile merge outbox, operational settings, taxes, table count guard, payment toggles, category CRUD |
| Data tools | Done | Versioned snapshot export/import with native dialogs, validation, PIN preservation, outbox clear |
| Easy2Bill connector | Done | Settings > Connector + first-run wizard: projectId auto-discovery, environment targets, terminal account sign-in, restart-to-apply |
| Closeout/reversals | Done (close flow) | Transactional close_day: open-tab guard, append-only closeouts, variance + reason, Daily Summary Invoice on first close; reversals list view remains minimal |
| Printing | Planned | ESC/POS network kitchen tickets + Z-report; tracked in `printer-plan.md` (P1-P4) |
| Production Firestore rules | Deferred | Must be added in the Easy2Bill repo |

## 2. Tech Stack

### Application

| Layer | Choice |
|---|---|
| Desktop shell | Tauri v2, Windows-first |
| UI framework | React 19 + TypeScript |
| Build tool | Vite 8 |
| Styling | Tailwind CSS v4 |
| Component system | shadcn/ui + Radix UI primitives |
| Icons | lucide-react |
| State | Zustand |
| Routing | react-router-dom v7 with HashRouter |
| Toasts | sonner |
| Font | Geist Variable via `@fontsource-variable/geist` |
| Class merging | `cn` package |

### Backend / local persistence

| Layer | Choice |
|---|---|
| Local database | SQLite via Rust commands (`rusqlite`, bundled) |
| Local-first outbox | Rust SQLite outbox with idempotency keys, retries, backoff |
| Cloud | Firebase Auth + Firestore JS SDK in the webview |
| Staff PIN hashing | SHA-256 salted/hashed in Rust |
| Rust edition | 2024 |

### Tooling / tests

| Item | Command |
|---|---|
| Frontend build | `npm run build` |
| TypeScript tests | `npm test` |
| Rust tests | `cargo test --quiet` from `src-tauri` |
| Firestore emulator | `npm run emulator` |
| Emulator round-trip | `npm run test:emulator` |

### Locked platform decisions

- One backend, one Firestore database, one company record. POS and Easy2Bill are modules on the same backend.
- POS is the source of truth for POS data. Web/Easy2Bill view, export, and invoice but do not edit POS records.
- Local-first: all POS writes hit SQLite first and sync later through the outbox.
- Integer cents everywhere locally; Firestore payloads match Easy2Bill money conventions.
- Card and ATH Movil are record-only. No card data, no PCI scope.
- Sales are append-only. Voids/refunds/payouts are separate reversal records.
- Every synced record carries `companyId`, `userId`, `terminalId`, `locationId`, and `staffId` where applicable.
- Sale UUIDs are stable Firestore document IDs, so retries cannot double-book.
- Invoices reuse exactly-once `posInvoiceLinks/{saleId}` mappings.

## 3. Architecture & Data Flow

### Boot and auth

1. `SessionGate` restores the session from SQLite `kv`.
2. Non-dev sessions must still match a live Firebase auth user.
3. If Firebase is configured and no session exists, silent auth may create a terminal session.
4. If Firebase is not configured, dev mode seeds a demo restaurant and staff.
5. `LoginScreen` requires a staff profile selection and PIN before entering the app.
6. `staffId` is never persisted across launches; PIN entry is required every launch.

### Sale flow

1. Register selects catalog items and builds cart lines.
2. `commitSale` computes subtotal, taxes, tip, and total.
3. Rust creates the sale, sale items, and outbox entry in one SQLite transaction.
4. Sync worker drains outbox entries to Firestore with stable document IDs.
5. UI refreshes sync status from `outbox_summary`.

### Invoice flow

1. Sales accumulate unlinked during the day (Reports shows them as "Pending close").
2. `close_day` runs at register close: after the open-tab guard it appends the
   closeout and, on the first close of a terminal/day, posts one Daily Summary
   Invoice (`INV{YYYYMMDD}-{seq}`) with per-payment lines and exact taxes.
3. Rust allocates the invoice sequence in SQLite `kv`, injects id/closeoutId/
   saleIds, and enqueues `invoices` plus one `posInvoiceLinks/{saleId}` per
   sale in the same transaction.
4. Re-closes append audit closeouts only; already-linked sales are never
   re-invoiced. Per-sale invoice creation was removed from the UI.

### Tables

1. Tables is the switching hub: multi-tab picker, takeout lane, reservations, void/discard.
2. Open tab records sync through the local store and outbox.
3. Register loads a tab from Tables; no tab means no ordering.
4. Paying a tab freezes only that tab and records a sale linked by `tabId`.

## 4. Milestones Completed

| Milestone | Status | Summary |
|---|---|---|
| M1 - Bootstrap | Done | Tauri v2 + React/TS + Tailwind/shadcn, router shell, i18n, money lib, docs, git |
| M2 - Rust data layer | Done | SQLite migrations, Tauri commands, outbox, 31 Rust tests |
| M3 - Auth & scoping | Done | Firebase auth, company/taxes resolution, staff roster sync, local PIN gate |
| M4 - Register flow | Done | Catalog, item dialog, cart, tips, taxes, payment dialog, local sale commit |
| M5 - Sync engine | Done | Outbox worker, Firestore emulator verification, retry/idempotency tests |
| M6 - Shell screens | Done | Initial catalog, tabs, closeout, reversals, reports, settings screens |
| M7 - Invoice path | Done | Invoice sequencing, invoice links, outbox, register/reports invoice actions |
| M8 - Docs & verification | Done | README, integration doc, proposed Firestore rules, tests green |

## 5. Post-Milestone Implementation History

| Date | Area | Implementation / Decision |
|---|---|---|
| 2026-10-31 | Tables | Added configurable table count (`1-50`, default `12`), persisted in `kv` |
| 2026-10-31 | Register | Added Dine-in / Take-out mode, table picker, table-linked cart sync, table payment |
| 2026-10-31 | Localization | Spanish table wording uses action-style `MESA` labels while ids stay English-stable |
| 2026-11-04 | UI system | Aligned Staff, Inventory/Catalog, Tables, and Settings screens to provided UI templates |
| 2026-11-04 | Staff | Rebuilt as template-style staff table with role/status chips and placeholder Department/Joined |
| 2026-11-04 | Inventory | Rebuilt as Inventory Management view with real catalog data plus inventory placeholders |
| 2026-11-04 | Tables | Rebuilt as Table Management card grid using real open tabs plus Free/Reserved placeholders |
| 2026-11-04 | Settings | Rebuilt as tabbed settings UI; later removed the Staff tab because Staff has a dedicated screen |
| 2026-11-04 | Login | Profile cards replaced dropdown-only flow; list scrolls inside card; PIN pad rebalanced |
| 2026-11-04 | Reports | Replaced minimal report list with a full analytics dashboard and sample-data fallback |
| 2026-11-05 | Navigation | Removed the disabled Dashboard entry; default landing is now Tables; login redirects to Tables |
| 2026-11-05 | Planning | Created `ui-wiring-plan.md` with approved UI decisions and phased wiring tracker |
| 2026-11-05 | Foundation | Phase 0: V2 migration + new entity commands, TS contracts, staffRole/manager guard, settings store + profile cache, date helper, outbox routing/merge/tombstones; tests and build pass |
| 2026-11-05 | Staff wiring | Phase 1: working manager-only staff CRUD with PIN set/reset, first-login PIN, search/filter/sort/refresh, self/last-manager guards, outbox sync + no-echo roster bootstrap, table header layout fix |
| 2026-11-05 | Settings wiring | Phase 2: persistent settings/profile with dirty tracking, editable taxes, table count guard, payment method enforcement, category CRUD + seed + Register chips, Last saved + discard warning, default tip removed |
| 2026-11-05 | Inventory wiring | Phase 3: Stock/Menu Items tabs, stock CRUD with adjust/waste movement records, negative stock + computed status counts, menu-item CRUD with category/station/status, catalog status re-enqueue, dev inventory seed |
| 2026-11-05 | Tables wiring | Phase 4: multi-tab uuid tabs with guest names, tab picker, takeout lane, filters, Register tab-driven flow, empty discard + manager-PIN void with atomic reversal, terminal tab freeze |
| 2026-11-05 | Payment polish | Removed inline payment method row; silent debounced background tab sync stops payment-area flicker |
| 2026-11-05 | Reservations | Phase 5: reservation create/edit dialog, conflict warn-and-allow, overdue badge, seat-to-tab with occupied warning (exactly one tab), cancel/no-show, booked-only filtering |
| 2026-11-05 | Data tools | Phase 6: tauri dialog/fs plugins, versioned snapshot export (no PIN hashes/outbox), validated transactional import preserving local PINs and clearing outbox, native-dialog export/import UI with confirmation |
| 2026-11-05 | Hardening | Phase 7: emulator roundtrip extended to all outbox routes (all PASS); Vitest suites for stock status, settings model, date format, manager PIN; docs closed out with follow-ups |`r`n| 2026-11-05 | Closeout K1-K2 | Close-the-day: preview math + kv float/threshold; Rust ``close_day`` (atomic closeout + first-close Daily Summary Invoice + per-sale links); rebuilt CloseoutScreen with variance/reason flow; Close nav item |`r`n| 2026-11-05 | Closeout K3 | Per-sale invoice UI removed (Register panel, Reports action, `invoiceSale.ts` + test); Reports sales show Invoiced/Pending close status; docs synced to daily-invoice model |
| 2026-11-05 | Polish pass | Reversals screen rebuilt (filter chips, type badges, reasons, formatting); Reports demo data gated to dev mode + wider invoice-link loading; overdue logic extracted to `lib/reservations/status.ts` with tests; stale StaffScreen.bak removed |
| 2026-11-05 | Printer plan | Created `docs/printer-plan.md`: network ESC/POS kitchen tickets (incremental firing, durable queue, Settings > Printing) + manual Z-report; implementation not started |
| 2026-11-05 | Integration fix | `invoices` entity type added to the outbox route map; emulator roundtrip now verifies invoices + posInvoiceLinks exactly-once mapping |
| 2026-11-05 | Connector plan | Created `docs/connector-plan.md`: in-app Easy2Bill connector (projectId auto-discovery + account, restart-to-apply, manager-only tab, first-run wizard); implementation not started |
| 2026-11-05 | Closeout plan | Created `docs/closeout-plan.md`: close-the-day flow (expected cash from sales - payouts + float, counted entry, variance threshold + reason, open-tab block, append-only re-close, Close nav); implementation not started |
| 2026-11-05 | Connector C1-C5 | Implemented connector end to end: runtime config plumbing (`connector:v1`, discovery, emulator from config), Settings > Connector tab (status/backend/account), terminal sign-in lifecycle with friendly errors + disconnect, first-run wizard; emulator roundtrip extended with connector read contract (16 checks PASS) |

## 6. UI Implementation

### App shell and navigation

- Left rail navigation with route links: Tables, Orders, Inventory, Reports, Staff, Settings.
- Dashboard entry has been removed.
- Default landing after login and on launch is `/tabs`.
- Staff and Settings are manager-only in both navigation and routing.
- Main content area is scroll-managed per screen.
- Orange accent (`orange-500`) with white cards, gray surfaces, and green/blue status chips.

### Staff Management (`/staff`)

- Template-style staff table with Name, Role, Department, Status, Actions.
- Real staff rows read from `pos.listStaff()`.
- Placeholder Department, Joined date, and some IDs.
- Search, status filters, and sort controls are presentational.
- View/Edit/Add/Deactivate/Reactivate modal flows are UI previews only.
- Header table clipping fixed with top padding and first/last column spacing.
- Footer removed because it was not part of the template.

### Inventory / Catalog (`/catalog`)

- Two tabs: Stock (inventory_items) and Menu Items (catalog_items).
- Stock: create/edit with SKU, category, fixed unit, threshold; quantity only
  changes through Adjust Stock / Log Waste, each appending a movement record.
- View dialog lists recent movements; negative stock shown distinctly and
  treated as Critical; computed Critical/Low/Stable counts and filters.
- Menu Items: create/edit name, Spanish name, price, taxable, category,
  station, status; modifiers preserved; active/inactive toggle re-enqueues.
- Search, category chips (from the categories table), and stock filters work.
- Dev mode seeds demo inventory items alongside the demo catalog.

### Table Management (`/tabs`)

- Header with All/Occupied/Free/Reserved filter chips; New Table deep-links to
  Settings > Tables; refresh + last-updated in the stats bar.
- Stats bar shows Free, Occupied, Reserved, and Takeout counts.
- Multiple independent tabs per table: cards show tab count, guest of the
  first check, and the summed table total.
- Tapping an occupied table opens the tab picker (guest, items, total, open
  time, Open / Void / Discard per tab, New Tab).
- Guest name required for every new dine-in or takeout tab; tab ids are
  `tab-{uuid}`.
- Takeout lane lists open takeout tabs and creates new takeout tabs.
- Empty tabs discard without a reversal; non-empty voids require a manager
  (cashiers enter any active manager PIN) and a reason, creating one void
  reversal (subtotal + estimated tax) atomically.
- Register is tab-driven: loads the selected tab's lines, one tab at a time,
  returns to Tables to switch; paying one tab leaves the others open.
- Reservations: create/edit from the header or table cards (guest, party,
  date/time, table, notes); conflict warning for overlapping bookings or
  occupied tables without blocking; overdue badge stays booked; Seat creates
  exactly one prefilled tab and marks the reservation seated (warns when the
  table already has open tabs); cancel and no-show actions free the table.

### Settings (`/settings`)

- Client-side tabs: General, Tables, Menu, Payments, Data.
- Staff tab removed; staff management lives in the dedicated Staff screen.
- General saves the business profile (name, address, phone, email, editable tax
  component list) via merge outbox and operational settings (date format,
  receipt footer) to `settings:v1` + `posSettings`; currency locked to USD.
- Tables section saves table count with `persistTableCount` and blocks
  reductions while open tabs or active reservations use higher tables.
- Menu section performs real category CRUD with reorder and guarded delete.
- Payments section toggles enabled methods (at least one required); disabled
  methods are hidden in Register and PaymentDialog.
- Data section shows real outbox stats; versioned snapshot export/import via
  native dialogs (import validates version/schema, confirms before replacing,
  preserves local PINs by staff id, and clears the outbox without replaying
  cloud sync); no reset option exists.
- Per-section dirty tracking, Last saved indicator, and discard warning.
- Default tip removed from the settings model and UI.

### Connector (`/settings` > Connector)

- Manager-only tab: connection status card (applied source, environment,
  account email, sync stats, last cloud sync) with a restart-required banner
  derived from the saved-vs-applied config fingerprint.
- Backend form: environment (Production/Staging/Emulator), Discover from
  project id via `__/firebase/init.json`, manual full-config paste fallback,
  emulator host/port, save/remove actions.
- Terminal Account card: email/password sign-in (`signInTerminal` +
  `startTerminalSession`), friendly error mapping, sign out, and Disconnect
  (removes connector, keeps local data).
- First-run wizard on the login screen: backend setup when unconfigured,
  terminal sign-in when configured without a session, staff selection once a
  session exists; "Continue offline (dev mode)" preserves the old flow.
- Saved connector lives in kv `connector:v1`; password is never persisted.
  Tracked in `connector-plan.md` (C1-C5 complete; GUI live sign-in check
  pending).

### Login and PIN

- Login card matches template width (`max-w-md`) with a flexible viewport-capped container.
- Profile selection uses cards instead of a dropdown.
- Profile list scrolls inside the card when there are many staff.
- Selecting a profile goes to PIN verification or PIN setup/confirm.
- Successful verification or PIN setup redirects to `/tabs`.
- PIN pad uses balanced `h-16` keys with `gap-3`.
- PIN step uses compact form spacing and scrolls only if the viewport is very short.
- Sign-in button height and profile row heights are normalized.

### Reports / Analytics (`/reports`)

No template was provided for this screen. The implemented direction is a single scrollable analytics dashboard.

- Real local sales are loaded from `pos.listSales(500)` when available.
- If no sales exist, deterministic sample data is generated across the last 45 days.
- A visible `Sample data` / `Local sales` badge distinguishes the data source.
- Range presets: Today, 7 days, 30 days, This month.
- KPI cards: Gross sales, Orders, Average ticket, Items sold.
- Sales trend chart is rendered with CSS bars (no chart library dependency).
- Payment mix shows cash/card/ATH Movil amounts, order counts, and percentages.
- Top-selling items rank by revenue.
- Staff performance ranks by revenue with order count and average ticket.
- Recent transactions table shows order, date/time, cashier, payment, item count, total, and status.
- CSV export downloads the currently filtered sales.
- Invoice actions remain available for real local sales.

### Closeout / Reversals

- Closeout screen reads recent closeout records and shows sales/reversal counts, cash, and totals.
- Reversals screen reads recent reversal records and shows type, timestamp, sale reference, and amount.
- Both are functional data views but visually minimal compared with newer screens.

## 7. Placeholder / UI-Only Features

These look interactive but do not yet persist changes or perform the implied backend action:

- Reports search field and sample-data generation beyond demo fallback.
- Closeout/Reversals presentation is minimal (data is real).
- Printing-related actions remain unimplemented (ESC/POS deferred).
Everything previously listed here (Staff modals, Inventory adjust/waste/new
item, table filters and card menus, Settings saves, export/import) is now
wired end to end via the UI wiring plan Phases 0-7.

## 8. Verification Status

Last verified 2026-11-05 (closeout K4 hardening):

| Check | Result |
|---|---|
| `npm test` | 16 files passed, 106 tests passed |
| `cargo test --quiet` | 63 passed, 0 failed |
| `npm run build` | Passed (`tsc && vite build`) |
| `npm run test:emulator` | 16 checks PASS: all outbox routes (sales, tabs, reversals, catalog, staff, settings, categories, inventory, movements, reservations, invoices, posInvoiceLinks), company merge, tombstone delete, connector read contract (`users/{uid}.companyId`, company profile, roster) |

Known build warning: the main JS chunk exceeds 500 kB after minification. No action taken yet; code splitting is a future improvement.

## 9. Known Gaps & Next Steps

### Product logic

- UI wiring plan Phases 0-7 are implemented; remaining manual checks are the
  QA checklist in `ui-wiring-plan.md` section 9 and the connector GUI sign-in
  against a live backend (`connector-plan.md` C5).
- Add richer closeout and reversal presentation if needed.
- Port the section-9 Firestore rules into the Easy2Bill repo before real
  Firestore deployment.

### Reports

- Add custom date range picker if required.
- Resolved: Reports sample fallback is now dev-mode only.
- Add more report exports (PDF/print) later.
- Add chart library only if richer interactions justify the dependency.
- Resolved: invoice links load for the latest 50 sales.

### Platform / infrastructure

- Add production POS rules in the Easy2Bill repo before live Firestore use.
- Implement ESC/POS printing (USB/network).
- Add auto-updater.
- Add multi-location and multi-register UI when needed; data stamps already exist.
- Re-run emulator round-trip verification after future sync changes.

## 10. Key Files

### Frontend

- `src/App.tsx`: route registration.
- `src/components/AppShell.tsx`: left navigation shell.
- `src/app/auth/SessionGate.tsx`: boot/auth gate.
- `src/app/auth/LoginScreen.tsx`: profile + PIN login.
- `src/app/auth/StaffGateScreen.tsx`: staff PIN gate and shared `PinPad`.
- `src/app/register/RegisterScreen.tsx`: register/order workspace.
- `src/app/register/CatalogGrid.tsx`: catalog selection grid.
- `src/app/register/ItemDialog.tsx`: item quantity/modifiers/note dialog.
- `src/app/register/PaymentDialog.tsx`: payment capture dialog.
- `src/app/staff/StaffScreen.tsx`: staff management UI.
- `src/app/catalog/CatalogScreen.tsx`: inventory management UI.
- `src/app/tabs/TabsScreen.tsx`: table management UI.
- `src/app/settings/SettingsScreen.tsx`: settings UI.
- `src/components/connector/ConnectorSection.tsx`: connector tab (status + form + account).
- `src/components/connector/BackendFormCard.tsx`: shared backend setup form.
- `src/components/connector/AccountSection.tsx`: terminal account lifecycle.
- `src/lib/connector/`: connector model, persistence, discovery, form, errors.
- `src/app/reports/ReportsScreen.tsx`: analytics dashboard.
- `src/app/closeout/CloseoutScreen.tsx`: closeout list.
- `src/app/reversals/ReversalsScreen.tsx`: reversal list.
- `src/store/session.ts`: session and table count state.
- `src/store/cart.ts`: cart state.
- `src/store/sync.ts`: sync state.
- `src/lib/tauri.ts`: typed Tauri invoke wrappers.
- `src/lib/types.ts`: shared domain types.
- `src/lib/money/index.ts`: money and tax helpers.
- `src/lib/register/commitSale.ts`: local sale commit.
- `src/lib/register/invoiceSale.ts`: invoice bridge.
- `src/lib/register/tabs.ts`: table helpers.
- `src/lib/session/bootstrap.ts`: session boot, dev seed, roster sync.
- `src/lib/sync/worker.ts`: outbox sync worker.
- `src/lib/i18n/index.ts`: EN/ES strings.

### Backend

- `src-tauri/src/lib.rs`: Tauri builder and command registration.
- `src-tauri/src/models.rs`: Rust models.
- `src-tauri/src/db/migrations.rs`: SQLite schema/migrations.
- `src-tauri/src/commands/sales.rs`: sales commands.
- `src-tauri/src/commands/tabs.rs`: tabs commands.
- `src-tauri/src/commands/catalog.rs`: catalog commands.
- `src-tauri/src/commands/staff.rs`: staff and PIN commands.
- `src-tauri/src/commands/outbox.rs`: outbox commands.
- `src-tauri/src/commands/invoice_links.rs`: invoice sequencing and links.
- `src-tauri/src/commands/reversals.rs`: reversal commands.
- `src-tauri/src/commands/closeouts.rs`: closeout commands.
- `src-tauri/src/commands/kv.rs`: SQLite key/value commands.
- `src-tauri/src/printing/mod.rs`: printing stub.

### Docs and templates

- `docs/ui-wiring-plan.md`: approved UI decisions, phases, and progress tracker.
- `docs/scaffold-plan.md`: milestone plan and progress log.
- `docs/pos-easy2bill-integration.md`: architecture rules and Firestore rules proposal.
- `docs/open-source-tool-stack-map.md`: stack context.
- `docs/UI Templates/`: Staff, Inventory, Tables, Settings, and User Auth templates.
