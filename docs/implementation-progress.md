# RDZ POS - Implementation Progress & Decisions

_Last updated: 2026-12-01_
_Purpose: Structured reference for what is implemented, which decisions are locked, what is UI-only, and what remains open._
_Companion docs: `ui-wiring-plan.md`, `connector-plan.md`, `closeout-plan.md`,
`printer-plan.md`, `templates-plan.md`, `inventory-cogs-plan.md`, `i18n-plan.md`, `scaffold-plan.md`, `pos-easy2bill-integration.md`, `open-source-tool-stack-map.md`, `sessions.md`._

## 1. Status Summary

| Area | Status | Notes |
|---|---|---|
| Tauri shell | Done | Windows-first Tauri v2 app, router shell, local SQLite |
| Local data layer | Done | Sales, items, tabs, catalog, categories, inventory, stock movements, reservations, reversals, closeouts, staff, invoice links, outbox, kv |
| Firebase auth/scoping | Done | Terminal auth, company scoping, taxes, staff roster sync |
| Staff PIN auth | Done | Local hashed PINs, setup/verify/confirm flows, PIN required each launch |
| Register/orders | Done | Catalog grid, cart, modifiers, notes, tips, taxes, payments, table/takeout flow |
| Sync worker | Done (verified 18/18) | Outbox drain to Firestore, retry/backoff, idempotent doc writes; `posCatalogLinks`/`posRecipes` deployed to `easybill-6cb8a` and fully drained (0 pending, 18 synced) |
| Invoice path | Done | Daily Summary Invoice per terminal close; exact sequence, per-sale links, outbox (per-sale invoice UI removed) |
| Staff management UI | Done | Manager-only CRUD with PIN set/reset, first-login PIN, status changes, search/filter/sort/refresh |
| Inventory/catalog UI | Done | Stock tab with movements/adjust/waste and Menu Items tab with full catalog CRUD |
| Table management UI | Done | Multi-tab picker, takeout lane, filters, void/cancel flows, Register tab-driven, reservations (seat/cancel/no-show/overdue) |
| Reports dashboard | Done | Real local sales; sample data only in dev mode; CSV export; per-sale Receipt print; sales awaiting the daily invoice show "Pending close" |
| Settings UI | Done | Read-only business profile from Easy2Bill; POS-owned operational settings (taxes, table count, date format, footer, payment toggles, invoice client), category CRUD, snapshot export/import, retry-failed sync |
| Data tools | Done | Versioned snapshot export/import with native dialogs, validation, PIN preservation, outbox clear |
| Easy2Bill connector | Done | Settings > Connector + first-run wizard: projectId auto-discovery, environment targets, terminal account sign-in, restart-to-apply |
| Closeout/reversals | Done (close flow) | Transactional close_day: open-tab guard, append-only closeouts, variance + reason, Daily Summary Invoice on first close; reversals list view remains minimal |
| Printing | Done (P1-P4 verified) | Network ESC/POS kitchen tickets, receipts, and Z-report via a durable queue + Settings > Printing; all automated + hardware manual checks pass |
| Ticket templates | Done | Settings > Templates: per-kind header/footer + field toggles, live preview, reset; cashier shown by name; `templates-plan.md` (T1-T3) |
| Inventory costing / COGS | Done | Periodic-count COGS (opening + purchases - closing - waste) posted to Easy2Bill as COGS + Waste expenses; purchases kept as a POS-only asset; unit cost + vendor/category on receiving; Stock Count flow. `inventory-cogs-plan.md` (I1-I5) |
| Menu item modifiers | Done | Per-item modifiers authored in the Add/Edit Menu Item modal (name + optional price); register `ItemDialog` toggles them per order; notes remain the free-text complement |
| i18n / language | Done (core + inventory) | EN/ES toggle in Settings > General (per-terminal, localStorage); ~450 dictionary keys; register/tabs/closeout/reversals/reports/staff/catalog + Settings General fully wired; Settings sections beyond General + first-run wizard still partly hardcoded; item names are single-language (nameEs removed, V6) |
| Production Firestore rules | Deployed & verified | `pos*` + invoice rules live on `easybill-6cb8a` (company-path + membership scoping, incl. `posCatalogLinks`/`posRecipes`); source kept at `docs/easy2bill-firestore.rules` and merged into the Easy2Bill repo `firestore.rules`; permission-denied backlog cleared |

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
   Invoice with per-payment lines and exact taxes.
3. The invoice is emitted in **Easy2Bill's `Invoice` shape** so it actually
   appears in Easy2Bill's invoice list (which filters `where userId == <uid>`
   and `orderBy('issueDate','desc')`): `invoiceNumber`, `issueDate`/`dueDate`
   (= business date), `clientId`/`clientName` (chosen in Settings > General),
   `items[]`, `subtotal`, `taxAmount`, `taxes[{name,percentage,amount}]`,
   `totalAmount`, `status: paid`, `userId`. Tips are metadata only, excluded
   from the total.
4. Rust injects the deterministic `id`/`invoiceNumber` from the local counter,
   `closeoutId`, and `saleIds`, and enqueues `invoices` plus one
   `posInvoiceLinks/{saleId}` per sale in the same transaction.
5. Re-closes post a **supplemental invoice** covering only the day's still-
   unlinked sales (so late same-day sales are never stranded); a re-close with
   no new unlinked sales posts no invoice. Already-linked sales are never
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
| 2026-11-05 | Hardening | Phase 7: emulator roundtrip extended to all outbox routes (all PASS); Vitest suites for stock status, settings model, date format, manager PIN; docs closed out with follow-ups |
| 2026-11-05 | Closeout K1-K2 | Close-the-day: preview math + kv float/threshold; Rust `close_day` (atomic closeout + first-close Daily Summary Invoice + per-sale links); rebuilt CloseoutScreen with variance/reason flow; Close nav item |
| 2026-11-05 | Closeout K3 | Per-sale invoice UI removed (Register panel, Reports action, `invoiceSale.ts` + test); Reports sales show Invoiced/Pending close status; docs synced to daily-invoice model |
| 2026-11-05 | Polish pass | Reversals screen rebuilt (filter chips, type badges, reasons, formatting); Reports demo data gated to dev mode + wider invoice-link loading; overdue logic extracted to `lib/reservations/status.ts` with tests; stale StaffScreen.bak removed |
| 2026-11-05 | Printer plan | Created `docs/printer-plan.md`: network ESC/POS kitchen tickets (incremental firing, durable queue, Settings > Printing) + manual Z-report; implementation not started |
| 2026-11-05 | Integration fix | `invoices` entity type added to the outbox route map; emulator roundtrip now verifies invoices + posInvoiceLinks exactly-once mapping |
| 2026-11-06 | Printer P1-P2 | `printing/escpos.rs` + `printing/tcp.rs`, V3 `print_jobs` queue + commands (claim/backoff/reprint/cancel/config), `CartLine.fired`, `lib/print/worker.ts` + AppShell, Settings > Printing (config, Test Print, queue UI) |
| 2026-11-06 | Printer P3 | `lib/print/tickets.ts` + `kitchen.ts`: Send to Kitchen (incremental), auto-print unfired on pay, Print Z on closeout |
| 2026-11-06 | Ticket templates | Templates plan + T1-T3: `templates.ts`/`templates-store.ts`/`staff.ts`, template-driven kitchen/receipt/report renderers, Settings > Templates editor (preview, toggles, reset), Reports Print receipt, cashier name not id |
| 2026-11-06 | Inventory COGS I1-I5 | Unit cost + vendor/category on receiving (V4); `inventory_valuation` (on-hand/purchases/waste); Stock Count + `inventory_counts` (V5) computing COGS = opening + purchases − closing − waste; `post_count_expenses` emits COGS + Waste to `companies/{cid}/expenses` (append-only, double-post blocked); purchases POS-only; emulator `expenses` route (17/17) |
| 2026-11-05 | Connector plan | Created `docs/connector-plan.md`: in-app Easy2Bill connector (projectId auto-discovery + account, restart-to-apply, manager-only tab, first-run wizard); implementation not started |
| 2026-11-05 | Closeout plan | Created `docs/closeout-plan.md`: close-the-day flow (expected cash from sales - payouts + float, counted entry, variance threshold + reason, open-tab block, append-only re-close, Close nav); implementation not started |
| 2026-11-05 | Connector C1-C5 | Implemented connector end to end: runtime config plumbing (`connector:v1`, discovery, emulator from config), Settings > Connector tab (status/backend/account), terminal sign-in lifecycle with friendly errors + disconnect, first-run wizard; emulator roundtrip extended with connector read contract (16 checks PASS) |
| 2026-11-06 | Firestore rules artifact | Authored `docs/easy2bill-firestore.rules` (merge snippet): company-path + membership scoping (no id-prefix matches, which would reject the app's UUID/seeded ids), append-only sales/reversals/closeouts/movements/links, mutable tabs/catalog/staff/inventory/reservations, categories delete for tombstones, company-root read+update for the profile merge; corrected the §9 example caveat in the integration doc. Deploy in the Easy2Bill project, not from this app |
| 2026-11-06 | Rules deployed | Merged the `pos*` matches into `C:\Users\josue\Design\WebApps\Easy2Bill\firestore.rules` (reused existing `isCompanyMember` helper; `invoices` already covered) and deployed to production `easybill-6cb8a` via `firebase deploy --only firestore:rules`. Resolves the `permission-denied` sync failures; `failed` outbox backlog still needs requeue |
| 2026-11-06 | Settings ownership + invoice fix | General business profile is now a read-only mirror of Easy2Bill's company doc (POS stops writing it); taxes + a new daily-invoice client picker moved into POS operational settings. Daily invoice re-emitted in Easy2Bill's `Invoice` shape (`userId`, `issueDate`, `dueDate`, `invoiceNumber`, `clientId/clientName`, `items`, `totalAmount`, `taxes[].amount`, `status`) so it actually appears in the invoice list. Added a "Retry failed sync" button (requeues exhausted outbox rows) |
| 2026-11-06 | Supplemental invoices | Re-close posts a supplemental invoice for the day's still-unlinked sales (was first-close-only), so late same-day sales are never stranded. New `list_invoiced_sale_ids` command + binding; `close_day` invoices the delta with a new seq. PIN pads (login, staff gate, manager auth) accept keyboard digits/backspace/Enter | `cargo test` 77; `npm test` 124; `npm run build` passes |
| 2026-11-06 | Inventory COGS plan | Created `docs/inventory-cogs-plan.md`: periodic-count COGS (opening + purchases - closing - waste) posted to Easy2Bill as expenses; purchases kept as a POS-only asset; vendor/category via Easy2Bill pickers; append-only corrective expenses. Implementation not started (I1-I5) |
| 2026-11-11 | Menu modifiers editor | Add/Edit Menu Item modal now authors per-item modifiers (name + optional price rows, `m-{uuid}` ids, sort by order); backend already persisted `catalog_modifiers` (delete+insert on save). Register toggle buttons unchanged; notes stay order-time-only |
| 2026-11-11 | Language preference | EN/ES buttons in Settings > General wired to `useI18n.setLocale`; persisted per-terminal in localStorage (`rdz-locale`); applies instantly without save |
| 2026-11-11 | Spanish name removal | `nameEs`/`name_es` removed everywhere (UI forms, TS types, Rust models/queries/payloads, demo seeds); V6 migration drops the columns from catalog_items, catalog_modifiers, categories, inventory_items; sync payloads stop emitting nameEs (decision: single name + UI-only i18n) |
| 2026-11-11 | i18n sweep (core flows) | ~180 new en/es keys; Register, Tabs, Closeout, Reversals, Staff, Reports, and Settings > General fully wired to `t()` (toasts, placeholders, titles, dialogs, filters, KPI cards, CSV headers, payment labels); `i18n-plan.md` tracks remaining admin-screen sweep |
| 2026-11-11 | i18n sweep (inventory) | ~120 `catalog.*` keys: CatalogScreen tabs/tables/dialogs/count flow fully wired; reason/kind/status labels translated for display via maps while stored values stay English; shared ConfirmDialog + ManagerPinPrompt defaults translated; Tabs void-PIN description; count-dialog description corrected (posting now real) |
| 2026-11-27 | Toaster mount (bugfix) | `src/components/ui/sonner.tsx` existed but was never rendered, so every toast app-wide was invisible; mounted sonner's `Toaster` in `App.tsx` (top-center, richColors). All feedback now visible |
| 2026-11-27 | Export bridge fix | Webview `fs` scope denied writes/reads to user-chosen folders (CSV + snapshot export/import all dead); new Rust `commands/files.rs` (`save_text_file`/`read_text_file` via `std::fs`, 50MB guard, 2 tests) + `pos.saveTextFile/readTextFile` bindings; CSV export, snapshot export/import rerouted through it. Owner-verified on hardware |
| 2026-11-27 | Fuller CSV export | `src/lib/reports/csv.ts` + tests (item/tax serializers, 14-col rows, quoting); Reports search box wired (filters table + export, KPIs stay range-based); BOM + dated filename; translated button/headers; native save dialog on desktop |
| 2026-11-27 | i18n Phase 5 | Settings (tabs/header/tables/payments/categories/printing/data/discard), Templates (incl. 30 field labels), Connector cards fully wired (~150 keys EN+ES); `open-items.md` translation entries closed |
| 2026-11-27 | Ticket templates v2 Phase 1 | Per design §4: logo pipeline (1l bitmap 368x368/246x246 baked), alignment/hierarchy, CP850 accents w/ fallback, capability toggles (logo default off after raster-as-text on hardware), receipt logo toggle; graceful fallbacks throughout |
| 2026-11-27 | Ticket templates v2 Phase 2 | Layout per design §5: two-column prices w/ dot leaders, `=` totals rules, tall kitchen items, refire emphasis, structured receipt footer w/ invoice line, Z two-column; TS+Rust, tests green |
| 2026-11-27 | Ticket templates v2 Phase 3 | Model v2 + marker language + faithful preview: style knobs (header align, totals size/bold, kitchen item/notes), kv v2 w/ migrate-on-load, `@@` markers end-to-end (Rust+TS parsers), 42/32ch paper preview w/ logo; EN+ES |
| 2026-11-28 | Inventory V3 (counts as adjustments + roles) | `create_inventory_count` sets quantities + posts count-adjustment movements in one tx (unknown items fail loudly), manager PIN gate for stock/menu/count/adjust/receive flows, waste stays open + optional note, cargo test for adjust-on-count |
| 2026-11-28 | Inventory V4 (par + order list) | `belowPar` chip w/ live count, order-up-par dialog grouped by supplier w/ editable qtys (`buildOrderList` + tests, `common.close`), EN/ES |
| 2026-11-28 | Inventory V5 (Costos tab) | Ventas/Costos segmented tabs in Informes; `reports/costs.ts` pure helpers + tests (COGS, closingBefore, topWaste, purchasesBySupplier, day buckets); KPI cards (COGS, food cost %, margin, inventory value), sales/cost/margin trend toggle, Merma/Bajo-par/Compras panels, Costos CSV export; EN/ES |
| 2026-11-30 | Inventory Phase 2 (recipes, 86, margin, variance) | V8 migration (`recipes`, `manual_86`), `recipes` CRUD + `posRecipes` sync + emulator roundtrip, catalog `manual86` payload + toggle (`set_manual_86`), sellable vs recipe deduction precedence in `create_sale` (atomic), recipe editor in Menu Items (light/full, add/remove lines), manual 86 chip + Register hide, auto-86 via stock≤0, top-selling margin, theoretical-usage variance helper + panel; EN/ES, snapshot handles recipes/links |
| 2026-11-28 | Inventory V6 (hardening) | Full battery green (cargo 107, npm 151, build); emulator roundtrip for `posCatalogLinks`/`posRecipes` added — re-run `npm run emulator` + `npm run test:emulator` on dev machine (expect 19 checks) |
| 2026-11-28 | Inventory V1 (data layer) | V7 migration (`par_level/purchase_unit/purchase_to_stock/usage_unit/supplier` + `catalog_stock_links`), model+upsert/list/payload round-trip with validation, `set/list_catalog_stock_link` cmds + `posCatalogLinks` outbox route + emulator roundtrip, cargo tests (migration defaults, validation, link CRUD+outbox) |
| 2026-11-28 | Inventory V2 (flows + UI) | Cost/par/supplier/unit fields in stock dialog w/ validation, receive-delivery dialog (invoice qty+cost, purchase-unit conversion, live preview), sellable 1:1 link editor in menu modal, auto-deduct sale movements in create_sale (atomic, idempotent), cost column in stock table, receiving math helper + tests, full EN/ES |
| 2026-12-01 | Inventory hardening closed | `posCatalogLinks`/`posRecipes` rules deployed to `easybill-6cb8a` (`firebase deploy --only firestore:rules`), outbox fully drained via `Reintentar fallidos` → 18/18 synced, `Última sync` live, `Last saved` verified on header; `open-items.md` cleared — no open items |
| 2026-12-01 | Cold-start & dedup | Route-based lazy (Reports/Settings/Closeout/Reversals/Staff) + `manualChunks` (firebase/vendor/ui) — initial `index` ~171KB vs 1307KB; centralized `clampTableCount` (store/session) + `centsToDecimal` (lib/money / sales.rs), pruned dead `posTerminals`/`posLocations`/`posDailySummaries` collections, `POS_COLLECTIONS` single-sourced to `OUTBOX_ROUTES` |
| 2026-12-01 | Sync bridge | Rust `save_text_file`/`read_text_file` (`commands/files.rs`) bypassing webview `fs:scope` for CSV + snapshot; `Toaster` mounted in `App.tsx`; `formatDateTime` centralized in `lib/format/date` |

## 6. UI Implementation

### App shell and navigation

- Left rail navigation with route links: Tables, Orders, Inventory, Reports, Close, Staff, Settings.
- Dashboard entry has been removed.
- Default landing after login and on launch is `/tabs`.
- Staff and Settings are manager-only in both navigation and routing.
- Main content area is scroll-managed per screen.
- Orange accent (`orange-500`) with white cards, gray surfaces, and green/blue status chips.

### Staff Management (`/staff`)

- Template-style staff table with Name, Role, Status, and a PIN-set indicator; manager-only.
- Real CRUD via `pos.listStaff` / `pos.upsertStaff`: add, edit name/role, set or reset PIN, deactivate/reactivate; list refreshes after each write.
- Guards: cannot deactivate yourself or the last active manager (UI + Rust).
- Search, All/Active/Inactive filters, sort, and refresh are functional.
- Header table clipping fixed with proper cell padding and a scroll wrapper.

### Inventory / Catalog (`/catalog`)

- Two tabs: Stock (inventory_items) and Menu Items (catalog_items).
- Stock: create/edit with SKU, category, fixed unit, threshold; quantity only
  changes through Adjust Stock / Log Waste, each appending a movement record.
- View dialog lists recent movements; negative stock shown distinctly and
  treated as Critical; computed Critical/Low/Stable counts and filters.
- Menu Items: create/edit name, price, taxable, category, station, status;
  a **modifiers editor** (name + optional price rows) per item; active/inactive
  toggle re-enqueues. Single language name (Spanish-name field removed).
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

- Client-side tabs: General, Tables, Menu, Payments, Data, Printing, Templates, Connector.
- Staff tab removed; staff management lives in the dedicated Staff screen.
- General shows the business profile (name, email, phone, address, website,
  currency) as a **read-only mirror of Easy2Bill's `companies/{companyId}`**;
  the POS no longer edits or writes it. Editable here are the POS-owned
  operational settings: tax components (stored in `posSettings`), date format,
  receipt footer, and the **daily-invoice client picker** (lists Easy2Bill
  clients, stores `invoiceClient`). Currency locked to USD.
- General also hosts the **Language preference** (English/Español buttons):
  per-terminal UI locale, applied instantly, persisted in localStorage
  (`rdz-locale`); it is not part of the saved operational settings payload.
- Tables section saves table count with `persistTableCount` and blocks
  reductions while open tabs or active reservations use higher tables.
- Menu section performs real category CRUD with reorder and guarded delete.
- Payments section toggles enabled methods (at least one required); disabled
  methods are hidden in Register and PaymentDialog.
- Data section shows real outbox stats, a **Retry failed sync** button
  (re-queues exhausted `failed` outbox rows), and versioned snapshot
  export/import via native dialogs (import validates version/schema, confirms
  before replacing, preserves local PINs by staff id, clears the outbox without
  replaying cloud sync); no reset option exists.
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

### Printing & Templates (`/settings` > Printing / Templates)

- Network ESC/POS over TCP 9100. `printing/escpos.rs` renders plain-ASCII
  tickets (double-size header, bold, rules, cut; Spanish accents stripped);
  `printing/tcp.rs` delivers with connect/write timeouts.
- Durable `print_jobs` queue (V3 migration) with outbox-style backoff,
  claim-next, reprint, cancel; `lib/print/worker.ts` polls and auto-stops when
  no printer is configured. Settings > Printing: host/port/width, Test Print,
  queue UI.
- Kitchen tickets fire incrementally via a per-line `fired` flag ("Send to
  Kitchen" + auto-print unfired remainder on pay). Customer receipts print
  manually from the Register (pre-payment "Print Bill" and a post-payment
  "Print receipt" panel) and from a Reports per-sale button; never automatic.
  Z-report prints on demand from closeout history.
- Templates (`lib/print/templates.ts`, kv `templates:v1`) drive all three
  ticket types: per-kind header/footer text + field toggles, live preview,
  reset-to-default, built-in defaults for fresh terminals. Cashier is shown by
  name (roster lookup), never the long id. Tracked in `printer-plan.md`
  (P1-P3; P4 real-printer checklist) and `templates-plan.md` (T1-T3).

### Inventory costing / COGS (`/catalog` > Stock)

- Receiving stock captures a **unit cost + vendor + cost category**; the item's
  last unit cost updates on receipt (V4). Waste captures a unit cost.
- Stock tab shows **Inventory value / Purchased (month) / Waste (month)** via
  `inventory_valuation` (POS-only asset view; nothing synced here).
- **Stock Count** dialog records a physical count and computes
  **`COGS = opening + purchases − closing − waste`** (opening = prior count's
  closing) into an `inventory_counts` row (V5).
- **Post COGS to Easy2Bill** emits a `companies/{cid}/expenses` COGS expense
  (+ Waste expense if any) via the outbox, marked append-only (double-post
  blocked). Purchases themselves stay POS-only. Tracked in
  `inventory-cogs-plan.md` (I1-I5).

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

### i18n / language (`src/lib/i18n`)

- Zustand store with `locale`, `setLocale`, and `t(key, vars)` (`{var}`
  interpolation); en/es dictionaries share one key set (es is typed against
  en, so a missing translation is a compile error).
- Language chosen in Settings > General; persisted per terminal in
  `localStorage["rdz-locale"]`; default `en`.
- Core flows fully wired: Register, Item/Payment dialogs, Tabs (incl.
  reservations, void/discard/seat dialogs), Closeout, Reversals, Staff,
  Reports (KPI cards, range chips, payment chips, CSV headers), Settings >
  General, Login/StaffGate, nav shell.
- Catalog/Inventory, Settings sections beyond General, Templates, Printing,
  Connector, and the first-run wizard remain partly hardcoded (later pass,
  tracked in `i18n-plan.md`).
- Menu/category/inventory names are single-language; `nameEs` was removed
  end-to-end (V6 migration) in favor of UI-level translation.
- `formatMoney`/`formatDateTime` already follow the locale.

## 7. Placeholder / UI-Only Features

These look interactive but do not yet persist changes or perform the implied backend action:

- Reports search field and sample-data generation beyond demo fallback.
- Closeout/Reversals presentation is minimal (data is real).
Everything previously listed here (Staff modals, Inventory adjust/waste/new
item, table filters and card menus, Settings saves, export/import, printing
queue + kitchen/Z/receipt flows) is now wired end to end. Printing's only
remainder is the real-hardware checklist (`printer-plan.md` §7).

## 8. Verification Status

Last verified 2026-12-01 (inventory Phase 2 + sync full drain):

| Check | Result |
|---|---|
| `npm test` | 23 files passed, 151 passed |
| `cargo test --quiet` | 107 passed, 0 failed |
| `npm run build` | Passed (`tsc && vite build`) — route lazy + `manualChunks` (firebase 562KB, vendor 234KB, ui 108KB), initial `index` ~171KB |
| `npm run test:emulator` | NOT runnable here (needs Java 21+, only Java 8 present): `posCatalogLinks` + `posRecipes` roundtrips added; expect 19 checks on dev machine |
| `Firestore rules` | Deployed to `easybill-6cb8a` (`posCatalogLinks`/`posRecipes` added) — `✔ firestore: rules file compiled successfully` |
| `Live sync` | Verified 18/18 — `pending 0`, `synced 18`, `lastSyncAt` live, no `permission-denied`; `Last saved` updates on Settings save |
| `Outbox` | `posTabs`/`posCatalogLinks`/`posRecipes` all `Write 200` after `Reintentar fallidos` |

Closed: inventory hardening (V1-V6 + Phase 2 recipes, cost/par/receive/links/recipes/86/margin/variance/Costos) — battery green, sync bridge verified, `open-items.md` cleared.

## 9. Known Gaps & Next Steps

### Product logic

- UI wiring plan Phases 0-7 are implemented; remaining manual checks are the
  QA checklist in `ui-wiring-plan.md` section 9 and the connector GUI sign-in
  against a live backend (`connector-plan.md` C5).
- Add richer closeout and reversal presentation if needed.
- i18n: core flows are wired; remaining sweep for Catalog, Settings sections
  beyond General, Templates, Printing, Connector, and the first-run wizard
  (`i18n-plan.md` phase 4).
- Done: `pos*` Firestore rules deployed to `easybill-6cb8a` and production-verified (18/18 synced). Backlog requeue completed via `Reintentar fallidos`; no pending `failed` rows remain.

### Reports

- Add custom date range picker if required.
- Resolved: Reports sample fallback is now dev-mode only.
- Add more report exports (PDF/print) later.
- Add chart library only if richer interactions justify the dependency.
- Resolved: invoice links load for the latest 50 sales.

### Platform / infrastructure

- Add production POS rules in the Easy2Bill repo before live Firestore use.
- ESC/POS network printing is implemented; remaining: USB transport, automatic
  receipt printing, cash-drawer kick, and the real-printer checklist.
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
- `src/lib/i18n/index.ts`: EN/ES dictionaries + `useI18n` locale store.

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
- `src-tauri/src/printing/escpos.rs`: ASCII sanitize + ESC/POS byte render.
- `src-tauri/src/printing/tcp.rs`: TCP 9100 delivery with timeouts.
- `src-tauri/src/commands/printing.rs`: print_jobs queue (enqueue/list/claim-next/backoff/reprint/cancel/config).

### Docs and templates

- `docs/ui-wiring-plan.md`: approved UI decisions, phases, and progress tracker.
- `docs/scaffold-plan.md`: milestone plan and progress log.
- `docs/pos-easy2bill-integration.md`: architecture rules and Firestore rules proposal.
- `docs/easy2bill-firestore.rules`: ready-to-merge production Firestore rules snippet (deploy in the Easy2Bill repo).
- `docs/i18n-plan.md`: language/modifier decisions and sweep phases.
- `docs/open-source-tool-stack-map.md`: stack context.
- `docs/UI Templates/`: Staff, Inventory, Tables, Settings, and User Auth templates.
