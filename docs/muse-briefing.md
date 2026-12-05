# RDZ POS — Briefing for Muse (as built 2026-12-01)

> Read-only snapshot. All claims verified by reading source in `src/`, `src-tauri/src/`, `package.json`, `Cargo.toml`, `src-tauri/tauri.conf.json`, `docs/` on 2026-12-01. Where inference was needed it is marked `[inferred]`. No secrets included.

---

## 1. What the app is

RDZ POS is a local-first point-of-sale for small restaurants/food trucks on Windows PC/tablet. Primary users are cashiers (take orders, handle tables/tabs, print kitchen tickets) and managers (close the day, manage staff/catalog/inventory, configure printing/templates, own the Easy2Bill sync and Z-report). The app is a Tauri v2 desktop shell (`com.rdz.pos`, 1366×768, min 1024×700) with a React frontend; all business data is written to a local SQLite DB first and synced later to Firebase/Firestore (Easy2Bill project).

---

## 2. Tech stack — actual versions

**From `package.json` (0.1.0, `"type":"module"`):**

| Layer | Package | Version |
|---|---|---|
| Desktop shell | `@tauri-apps/api` | `^2` |
| Tauri CLI | `@tauri-apps/cli` | `^2` |
| Dialog/FS/Opener plugins | `@tauri-apps/plugin-dialog` `^2.8.4`, `@tauri-apps/plugin-fs` `^2.7.1`, `@tauri-apps/plugin-opener` `^2` |
| UI | `react` `^19.1.0`, `react-dom` `^19.1.0`, `react-router-dom` `^7.18.5` |
| State | `zustand` `^5.0.16` |
| Routing | `HashRouter` (see `src/App.tsx`) |
| Styling | `tailwindcss` `^4.3.3`, `@tailwindcss/vite` `^4.3.3`, `tw-animate-css` `^1.4.0`, `class-variance-authority` `^0.7.1`, `shadcn` `^4.23.0`, `radix-ui` `^1.8.1` |
| Icons | `lucide-react` `^1.65.0` |
| Toasts | `sonner` `^2.0.8` |
| Font | `@fontsource-variable/geist` `^5.3.0` |
| Cloud | `firebase` `^13.1.0` (JS SDK, used in webview) |
| Build | `vite` `^8.0.16`, `@vitejs/plugin-react` `^6.0.2`, `typescript` `~6.0.3`, `vitest` `^5.0.5` |

Scripts (`package.json`): `dev` → `vite`, `build` → `tsc && vite build`, `preview` → `vite preview`, `tauri` → `tauri`, `test` → `vitest run`, `test:watch` → `vitest`, `emulator` → `firebase emulators:start --only firestore --project demo-rdzpos`, `test:emulator` → `node scripts/emulator-roundtrip.mjs`.

**From `src-tauri/Cargo.toml` (package `rdz-pos` 0.1.0, edition 2024, crate `rdz_pos_lib`):**

```
tauri 2, tauri-plugin-opener 2, tauri-plugin-dialog 2, tauri-plugin-fs 2
serde 1 + derive, serde_json 1, rusqlite 0.37 (bundled), uuid 1 (v4), sha2 0.10, hex 0.4
tauri-build 2 (build-dep)
profile.release: codegen-units=1, lto=true, opt-level=3, panic=abort, strip=true
```

**From `src-tauri/tauri.conf.json`:**

- `productName: "RDZ POS"`, `identifier: "com.rdz.pos"`, `version: "0.1.0"`
- `build.beforeDevCommand: "npm run dev"`, `devUrl: http://localhost:1420`, `beforeBuildCommand: "npm run build"`, `frontendDist: "../dist"`
- `app.security.csp: null`
- `bundle.targets: "all"` (Windows-first in practice; icons 32/128/ico/icns), vite `build.manualChunks` splits `firebase` / `ui` (lucide+sonner+radix) / `router` / `vendor`, `chunkSizeWarningLimit: 600`.

**Vite config (`vite.config.ts`):** React + Tailwind plugins, alias `@ → ./src`, dev server 1420 strict, ignores `src-tauri`, host via `TAURI_DEV_HOST`.

---

## 3. Project structure

```
RDZ_POS/
├─ src/                          # React frontend
│  ├─ main.tsx                  # boots React, Geist font, sonner
│  ├─ App.tsx                   # HashRouter, lazy routes (Reports/Settings/Closeout/Reversals/Staff), SessionGate, Toaster, print worker
│  ├─ index.css                 # Tailwind v4
│  ├─ vite-env.d.ts
│  ├─ app/
│  │  ├─ auth/                  # SessionGate.tsx, LoginScreen.tsx, StaffGateScreen.tsx, PinPad
│  │  ├─ register/              # RegisterScreen.tsx (tab-driven), CatalogGrid.tsx, ItemDialog.tsx, PaymentDialog.tsx
│  │  ├─ tabs/                  # TabsScreen.tsx (table hub, reservations, void/discard)
│  │  ├─ catalog/               # CatalogScreen.tsx (Stock + Menu Items, ~2500 lines, all inventory UI)
│  │  ├─ reports/               # ReportsScreen.tsx (Ventas/Costos dashboard)
│  │  ├─ closeout/              # CloseoutScreen.tsx (close-the-day, variance, reason)
│  │  ├─ reversals/             # ReversalsScreen.tsx (filter chips, audit list)
│  │  ├─ staff/                 # StaffScreen.tsx (manager CRUD)
│  │  ├─ settings/              # SettingsScreen.tsx (8 tabs incl. Printing/Templates/Connector)
│  │  └─ StubScreen.tsx
│  ├─ components/
│  │  ├─ AppShell.tsx            # left rail nav, Tables-first
│  │  ├─ ManagerRoute.tsx / ManagerPinPrompt.tsx / ConfirmDialog.tsx
│  │  ├─ connector/              # ConnectorSection, BackendFormCard, AccountSection
│  │  ├─ templates/              # TemplatesSection.tsx (live 42/32ch preview)
│  │  └─ ui/                     # button, card, dialog, input, select, badge, separator, scroll-area, sonner
│  ├─ lib/
│  │  ├─ tauri.ts                # typed `pos.*` invoke wrappers
│  │  ├─ types.ts                # all domain types (SaleRecord, TabRecord, InventoryItem, Recipe, etc.)
│  │  ├─ money/                  # lineTotalCents, saleTotals, centsToDecimal, DEFAULT_IVU_RATES
│  │  ├─ print/                  # tickets.ts, templates.ts, templates-store.ts, kitchen.ts, worker.ts, preview-segments.ts, staff.ts
│  │  ├─ sync/                   # worker.ts (outbox drain)
│  │  ├─ auth/                   # manager.ts (verifyManagerPin)
│  │  ├─ closing/ legacy closeout/ # preview.ts, terminal.ts
│  │  ├─ connector/              # model.ts, persist.ts, form.ts, discover.ts, errors.ts
│  │  ├─ firebase/               # config.ts, profile.ts, paths.ts, auth.ts
│  │  ├─ format/                 # date.ts (formatDateTime)
│  │  ├─ inventory/              # status.ts, receiving.ts, order.ts, recipe.ts
│  │  ├─ register/               # commitSale.ts, tabs.ts, categories.ts, demoCatalog.ts
│  │  ├─ reservations/           # status.ts
│  │  ├─ reports/                # csv.ts, costs.ts
│  │  ├─ session/                # bootstrap.ts (session restore, seed)
│  │  ├─ hooks/                  # usePinKeyboard, useDirtyState
│  │  ├─ i18n/                   # index.ts (EN/ES ~450 keys, zustand locale)
│  │  ├─ settings/               # model.ts, persist.ts
│  │  └─ utils.ts
│  ├─ store/                     # session.ts, cart.ts, settings.ts, sync.ts (zustand)
│  └─ assets/
├─ src-tauri/                    # Rust backend
│  ├─ Cargo.toml / tauri.conf.json / build.rs / icons/ / capabilities/
│  ├─ assets/logo-58.bin, logo-80.bin  # baked 1-bit 246×246 / 368×368 1l monogram
│  └─ src/
│     ├─ lib.rs                  # tauri Builder, DB open (rdzpos.sqlite3), all invoke_handler registrations
│     ├─ main.rs
│     ├─ db/                     # mod.rs (open_db, WAL, foreign_keys), migrations.rs (V1-V8)
│     ├─ models.rs               # all structs (CartLine, SaleRecord, TabRecord, CatalogItem/Modifier, Recipe, InventoryItem, etc.)
│     ├─ printing/               # escpos.rs (sanitize, cp850, render_ticket_with, markers, logo), tcp.rs, mod.rs
│     └─ commands/               # mod.rs (lock_conn), sales.rs, tabs.rs, catalog.rs, categories.rs, staff.rs, inventory.rs, recipes.rs, closeouts.rs, reversals.rs, reservations.rs, outbox.rs, printing.rs, invoice_links.rs, kv.rs, files.rs, snapshot.rs, settings.rs
├─ docs/                         # design + plans (see §10); easy2bill-firestore.rules (snippet), implementation-progress.md, etc.
├─ public/                       # rdz-pos-monogram*.webp, mascot, etc. (logo source)
├─ scripts/                      # emulator-roundtrip.mjs, rasterize-logo.py (placeholder — assets pre-baked)
├─ emulator/                     # firestore.rules (local only)
├─ dist/                         # vite build output
├─ firebase.json / firestore-debug.log / .env.example / index.html / vite.config.ts / tsconfig.json
└─ node_modules/
```

---

## 4. Data model

### 4.1 SQLite (local-first) — `src-tauri/src/db/migrations.rs`, `src-tauri/src/models.rs`, `src-tauri/src/db/mod.rs`

DB file: `app_data/rdzpos.sqlite3` (via `app.path().app_data_dir()`), `PRAGMA journal_mode=WAL; synchronous=NORMAL; foreign_keys=ON; busy_timeout 5s`. Schema version `user_version = 8` (V1..V8). 19 tables (test expects 19, see `migrations_create_all_tables`):

**V1 — core POS:**

| Table | Columns (types) | Keys / notes |
|---|---|---|
| `kv` | `key TEXT PK`, `value TEXT NOT NULL` | free-form app state |
| `staff` | `id TEXT PK`, `name TEXT`, `pin_hash TEXT`, `role TEXT default 'cashier'`, `active INTEGER default 1`, `updated_at INTEGER` | |
| `catalog_items` | `id TEXT PK`, `name TEXT`, `price_cents INTEGER`, `taxable INTEGER default 1`, `category_id TEXT`, `station TEXT`, `status TEXT default 'active'`, `updated_at INTEGER`, (`name_es` dropped V6), `manual_86 INTEGER default 0` (V8) | |
| `catalog_modifiers` | `id TEXT PK`, `item_id TEXT FK→catalog_items ON DELETE CASCADE`, `name TEXT`, `price_cents INTEGER default 0`, `sort INTEGER default 0` (`name_es` dropped V6) | idx `item` |
| `sales` | `id TEXT PK`, `idempotency_key TEXT UNIQUE` (= id), `company_id, user_id, staff_id, terminal_id, location_id TEXT NOT NULL`, `subtotal_cents, tax_cents, tip_cents, total_cents INTEGER`, `payment_type TEXT`, `tab_id TEXT`, `taxes_json TEXT default '[]'`, `created_at TEXT`, `synced INTEGER default 0` | idx `created_at` |
| `sale_items` | `id TEXT PK`, `sale_id TEXT FK→sales ON DELETE CASCADE`, `catalog_item_id TEXT`, `name TEXT`, `unit_price_cents INTEGER`, `quantity INTEGER`, `taxable INTEGER`, `modifiers_json TEXT default '[]'`, `note TEXT` | idx `sale_id` |
| `tabs` | `id TEXT PK`, `label TEXT`, `customer_name TEXT`, `status TEXT default 'open'`, `lines_json TEXT default '[]'`, `sale_id TEXT`, `company_id, user_id, staff_id, terminal_id, location_id TEXT NOT NULL`, `opened_at TEXT`, `closed_at TEXT`, `table_number INTEGER`, `tab_type TEXT default 'dine_in'`, `guest_name TEXT`, `guest_count INTEGER` | idx `status`, plus V2 backfill: `table_number` from `label LIKE 'Table %'`, `guest_name` from `customer_name`, `tab_type='dine_in'` |
| `reversals` | `id TEXT PK`, `sale_id TEXT`, `type TEXT`, `reason TEXT`, `amount_cents INTEGER`, `company_id, user_id, staff_id, terminal_id, location_id TEXT`, `created_at TEXT`, `synced INTEGER default 0` | idx `created_at` |
| `closeouts` | `id TEXT PK`, `business_date TEXT`, `cash_count_cents INTEGER`, `totals_json TEXT default '{}'`, `sales_count, reversals_count INTEGER`, `company_id, user_id, staff_id, terminal_id, location_id TEXT`, `created_at TEXT`, `synced INTEGER default 0` | |
| `invoice_links` | `sale_id TEXT PK`, `invoice_id TEXT`, `company_id, user_id, terminal_id, location_id TEXT`, `created_at TEXT` | |
| `outbox` | `id INTEGER PK AUTOINCREMENT`, `entity_type TEXT`, `entity_id TEXT`, `idempotency_key TEXT UNIQUE`, `payload TEXT`, `status TEXT default 'pending'` (`pending`/`synced`/`failed`), `attempts INTEGER default 0`, `next_retry_at INTEGER`, `last_error TEXT`, `created_at INTEGER (now_ms)` | idx `status, next_retry_at` |

**V2 — categories / inventory / stock movements / reservations + tabs upgrade:**
- `categories` — `id PK, name, sort, updated_at, created_at` (`name_es` dropped V6)
- `inventory_items` — `id PK, sku, name, category_id, unit default 'pcs', quantity REAL default 0, min_threshold REAL default 0, active INTEGER default 1, updated_at, created_at` plus V4 `unit_cost_cents`, V7 `par_level REAL default 0, purchase_unit TEXT, purchase_to_stock REAL, usage_unit TEXT, supplier TEXT` (`name_es` dropped V6) — idx `category`
- `stock_movements` — `id PK, item_id FK, kind TEXT, quantity REAL, unit TEXT, reason TEXT, note TEXT, staff_id TEXT, created_at TEXT` plus V4 `unit_cost_cents, vendor, expense_category` — idx `item, created_at`
- `reservations` — `id PK, table_number INTEGER, guest_name TEXT, party_size INTEGER, reserved_at TEXT, notes TEXT, status default 'booked', created_by, updated_by, created_at, updated_at` — idx `table+reserved_at`, `status`

**V3 — printing:**
- `print_jobs` — `id PK (prn-uuid), kind TEXT, text TEXT, status TEXT default 'pending' (pending/sending/sent/failed/canceled), attempts INTEGER default 0, next_retry_at INTEGER, last_error TEXT, ref_id TEXT, created_at INTEGER` — idx `status, next_retry_at`

**V4 — inventory costing:** `inventory_items.unit_cost_cents`, `stock_movements.unit_cost_cents/vendor/expense_category`

**V5 — COGS counts:** `inventory_counts` — `id PK (cnt-uuid), period_start TEXT, period_end TEXT, opening_value_cents, purchases_value_cents, waste_value_cents, closing_value_cents, cogs_cents INTEGER, counted_json TEXT default '[]', staff_id TEXT, expense_id TEXT (null until posted), created_at INTEGER` — idx `period_end`

**V6 — drop `name_es`:** `ALTER TABLE catalog_items/catalog_modifiers/categories/inventory_items DROP COLUMN name_es` (requires SQLite `DROP COLUMN` support; the test harness uses the final schema).

**V7 — par / units / sellable links:** `inventory_items.par_level/purchase_unit/purchase_to_stock/usage_unit/supplier`, plus `catalog_stock_links` — `catalog_item_id TEXT PK, stock_item_id TEXT FK→inventory_items, qty REAL default 1, updated_at INTEGER` — idx `stock_item_id`

**V8 — recipes / 86:** `recipes` — `catalog_item_id TEXT PK, lines_json TEXT default '[]', updated_at INTEGER`; `catalog_items.manual_86 INTEGER default 0`

**Rust models (`models.rs`):** `CartLine` (incl. `fired: bool` — tab lifecycle only, never synced; stripped in `sale_firestore_payload`), `SaleRecord`, `ReversalRecord`, `TabRecord` (`tab_type: dine_in|takeout`), `CloseoutRecord` (`totals_by_payment: HashMap<String,i64>`), `CatalogItem` (+`manual_86`), `CatalogModifier`, `Recipe` / `RecipeLine` (`stock_item_id, quantity, usage_unit`), `StaffRecord`/`StaffUpsert`, `InventoryItem` (full V7 fields), `CatalogStockLink`, `StockMovement`, `CountLine`/`InventoryCount`, `ReservationRecord`, `OutboxEntry`/`OutboxSummary`, `Category`, `InvoiceLink`, `PrintJob` etc.

**Money:** integer cents everywhere locally; decimals only in Firestore payloads via `cents_to_decimal` (`sales.rs` / `closeouts.rs` / `lib/money`).

### 4.2 Firestore collections — `src/lib/firebase/paths.ts`, `src/lib/sync/worker.ts`

```ts
POS_COLLECTIONS = {
  sales: "posSales", reversals: "posReversals", tabs: "posTabs",
  closeouts: "posCloseouts", catalog: "posCatalog",
  catalogLinks: "posCatalogLinks", recipes: "posRecipes",
  staff: "posStaff", invoiceLinks: "posInvoiceLinks",
  invoices: "invoices", expenses: "expenses",
  settings: "posSettings", categories: "posCategories",
  inventory: "posInventory", stockMovements: "posStockMovements",
  reservations: "posReservations"
}
COMPANIES_COLLECTION = "companies"
```

Outbox routing (`OUTBOX_ROUTES` in `worker.ts`) is single-sourced:

```ts
Object.values(POS_COLLECTIONS) → {kind:"subcollection"}
plus companyProfile → {kind:"company", merge:true}
```

Subcollection entities → `companies/{companyId}/{entityType}/{entityId}` via `setDoc`; `companyProfile` → root `companies/{companyId}` with `merge:true`; payloads with `__delete===true` → `deleteDoc` (used for `posCategories` tombstones; `posCatalogLinks` deletion also enqueues `{"deleted":true}`).

Production rules snippet is kept at `docs/easy2bill-firestore.rules` (merge into Easy2Bill repo `firestore.rules`); deployed to `easybill-6cb8a` (incl. `posCatalogLinks`/`posRecipes`). Verified live 2026-12-01: 18/18 drained.

### 4.3 Local ↔ cloud relation

- **POS is source of truth.** Writes hit SQLite + outbox in one transaction (`tx.commit()`); the webview sync worker (`src/lib/sync/worker.ts`, `startSyncWorker(companyId)` polled 5s, `BATCH_SIZE=25`) drains `outbox_pending` → Firestore `setDoc` → `outbox_mark_synced`. No cloud → POS sync is done except the staff roster bootstrap (`apply_staff_roster`) which is pull-only.
- **Payloads are Firestore-shaped decimals** (`cents_to_decimal`) for `sales/closeouts` so `sale.total == invoice.total` reconciles. `CartLine.fired` is omitted (`sale_payload_omits_fired_flag` test).
- **Idempotency:** sale/closeout id uniqueness (early return if exists) + outbox `idempotency_key UNIQUE` (sales=`sale.id`) + invoice `id`/`invoiceNumber` deterministic `INV{YYYYMMDD}-{seq}` via `next_invoice_seq_conn` (local counter `invoice_links` + per-date sequence).
- **Invoices/expenses:** `companies/{cid}/invoices/{INV...}` + `posInvoiceLinks/{saleId}` per sale; `expenses` for COGS/Waste (see §5). Purchases are POS-only asset, never an expense until a count posts.

### 4.4 Where `locationId` appears

Every synced record carries `companyId, userId, terminalId, locationId, (staffId where applicable)`:

- **SQLite:** `sales`, `tabs`, `reversals`, `closeouts`, `invoice_links` all have `company_id, user_id, terminal_id, location_id` (+ `staff_id`). Verified in `migrations.rs` V1 schemas.
- **Firestore payloads:** `sale_firestore_payload` (`companyId/userId/staffId/terminalId/locationId`), `closeout_payload`, `inventory_payload`/`movement_payload` include scoping (inventory payload itself is location-agnostic in the snippet but the outbox `posInventory`/`posStockMovements` docs live under the company, and movements carry `locationId` in the sales/closeout family). The inventory design doc specifies `locationId` on every inventory record from day one; current Rust models carry it at the sale/tab/closeout level and the sync worker derives the path from `companyId` — effectively one location per company today (`[inferred]` from the absence of multi-location UI).
- **Session:** `useSession` holds `companyId, userId, terminalId, locationId` from Firebase auth / dev seed; `pos-easy2bill-integration.md` dictates every record must stamp those four.

---

## 5. Core flows (files & functions)

### 5.1 New sale / order, tabs, table service

**UI:** `src/app/tabs/TabsScreen.tsx` is the hub; `src/app/register/RegisterScreen.tsx` is tab-driven (no tab → no ordering).

- Tables: multi-tab per table UUIDs, guest name required, `tab_type: dine_in|takeout` (`models.rs` `TabRecord`, `tabs` table V1+V2). `tableNumber 1..50`, default 12, persisted in `kv` (`DEFAULT_TABLE_COUNT` in `store/session.ts`, `clampTableCount`).
- Tab lifecycle (`src-tauri/src/commands/tabs.rs`): `upsert_tab`, `list_tabs`, `get_tab`, `void_tab`, `cancel_tab`. Reservations (`commands/reservations.rs`, `src/lib/reservations/status.ts`) create/edit `booked`/`cancelled`/`no-show`/`seated`, conflict warn-and-allow, overdue badge, `Seat` creates exactly one prefilled tab.
- Register: `RegisterScreen` loads catalog (`pos.listCatalog(true)` + dev seed `seedDemoCatalogIfEmpty`), inventory & recipes (to hide 86'd items), categories (`loadCategoriesWithSeed`). `CatalogGrid.tsx` filters by category/search and skips `manual86` and recipe-auto-86 (stock ≤0). `ItemDialog.tsx` selects qty/modifiers/note. Cart (`store/cart.ts`, `CartLine` with `fired`) lives in-memory; `useCart` `addFromCatalog/updateQuantity/setNote`. Taxes from `session.taxes` (`DEFAULT_IVU_RATES` in `lib/money`), tips 0/10/15/20%, `saleTotals` recomputes `subtotal/taxes/tip/total`.
- Background tab sync: debounced 500 ms `syncOpenTab({tab, session, lines})` (`src/lib/register/tabs.ts`); Rust terminal-tab freeze guard keeps stale writes safe.
- Commit (`src/lib/register/commitSale.ts` → Rust `commands/sales.rs` `create_sale` / `create_sale_conn`): single transaction — insert `sales`+`sale_items`, call `deduct_linked_stock_tx` (see §7), `enqueue_conn("posSales", id, id, sale_firestore_payload)`. Idempotent retry (early return if `sales.id` exists). After commit, `RegisterScreen.onConfirmPayment` fires any unfired kitchen lines (`enqueueKitchenTicket`, see §5.4) and `nudgeSync()`.

### 5.2 Payments — cash, card record-only, ATH Móvil record-only

- No card capture; all three are record-only toggles. Enabled methods come from `OperationalSettings.paymentMethods` (`src/lib/settings/model.ts`, `store/settings.ts`, `SettingsScreen.tsx` Payments tab) — at least one required, default all three true. `enabledPaymentMethodList(settings)` filters `PaymentDialog.tsx` and Register.
- `PaymentDialog.tsx` accepts `paymentType: "cash"|"card"|"ath_movil"` (localized labels in Reports), calls `payTab({tab, session, lines, tipCents, paymentType, rates})` which builds `SaleRecord` (incl. `payment_type`, `tip_cents`, computed taxes) and commits via `pos.createSale`. Card/ATH behave identically to cash except `paymentType` string; there is no PCI scope. Tips are metadata only, excluded from the Daily Summary Invoice total.

### 5.3 Closeout and Z report; Daily Summary Invoice

**Closeout:** `src/app/closeout/CloseoutScreen.tsx` + Rust `src-tauri/src/commands/closeouts.rs`.

- `close_day` (`CloseDayInput {closeout, invoice?, sale_ids}`) is transactional:
  1. Guard: `SELECT COUNT(*) FROM tabs WHERE status='open' AND companyId/terminalId/locationId` — error if any open tabs.
  2. If new, insert `closeouts` + `enqueue posCloseouts`; re-insert is no-op if `id` exists (retry idempotent).
  3. **Supplemental-invoice model:** collect already-linked `saleIds` (`invoice_links`), `unlinked = sale_ids - linked`. If `unlinked` non-empty and `invoice` draft provided, compute `date_key = invoice_date_key(business_date)`, `seq = next_invoice_seq_conn(date_key)` → `id = INV{YYYYMMDD}-{seq:04}`, inject `id/invoiceNumber/closeoutId/saleIds` into draft, `enqueue_conn("invoices", id, id, draft)` and `insert_invoice_link_conn` per `saleId`. First close = whole day; re-close after new sales = delta only; `saleIds=[]` or fully linked → no invoice.
- **Daily Summary Invoice shape** (`pos-easy2bill-integration.md` §4, `closeouts.rs` tests): Easy2Bill `Invoice` fields `invoiceNumber, issueDate/dueDate (= businessDate), clientId/clientName (from `invoiceClient` in Settings > General), items[], subtotal, taxAmount, taxes[{name,percentage,amount}], totalAmount, status: paid, userId, closeoutId, saleIds`. Tips excluded. `invoice_links.rs` also exposes `put_invoice_link/get_invoice_link/list_invoiced_sale_ids/invoice_sale/next_invoice_sequence` (per-sale invoice UI was removed; Reports shows Invoiced/Pending close).

**Z-report:** `src/lib/print/tickets.ts` `zReportText(data, template)` + Rust `printing` — triggered from closeout history print (`src/lib/print/kitchen.ts` `enqueueKitchenTicket`/`enqueueZReport` etc.). Data includes `storeName, businessDate, terminalId, cashierName, invoiceId, salesCount/reversalCount, totalsByPayment, paymentCounts, taxes, tipCents, deductionsByPayment, expectedCash, countedCash, variance`. Printing: `Report` template fields control which sections appear (`storeName/terminal/counts/perPayment/taxes/tips/refunds/variance/cashier/invoiceId`).

### 5.4 Printing — kitchen, receipt, report: templates, rendering, ESC/POS, transport

**Queue:** `print_jobs` (V3) durable, outbox-style backoff (`MAX_ATTEMPTS=10`, `backoff_ms` 30s→15m cap) in `src-tauri/src/commands/printing.rs`. Commands: `enqueue_print_job(kind, text, refId?)`, `list_print_jobs`, `print_claim_next`, `reprint_print_job`, `cancel_print_job`, `get/save_printer_config` (`kv` key `printer:v1`). JS worker `src/lib/print/worker.ts` polls `print_claim_next` while a printer is configured; `AppShell` starts/stops it. Stale `sendToKitchen` after pay auto-prints unfired remainder (`RegisterScreen.onConfirmPayment`).

**Transport:** `src-tauri/src/printing/tcp.rs` → TCP 9100 with connect/write timeouts, host/port/width from `PrinterConfig` (`Settings > Printing`: host `192.168.1.50` placeholder, port, width 42/32).

**Rendering:** `src-tauri/src/printing/escpos.rs`.

- Plain ASCII base + **phase 1–3 styling:** `ESC a` (align), `GS !` (size bits: `0x00 normal, 0x01 wide, 0x10 tall, 0x11 double`), `ESC E` (bold), `GS B` (inverse), `ESC t 2` (CP850) if `latin1`, raster `GS v 0` for logo.
- `LineStyle`: `Normal/Bold/Wide/Tall/Emphasis/Rule/DoubleRule`; `Align`: Left/Center/Right; `TicketLine {text, style, align, inverse}`.
- Helpers: `sanitize` (accent → ASCII fallback), `cp850_byte` (á 0xA0, ñ 0xA4 etc.), `encode_latin1`, `wrap` (word-wrap at paper width, hard-break long words), `pack_1bit` + `raster_image` (1-bit MSB first, row-padded), baked logos `assets/logo-80.bin` (368×368) / `logo-58.bin` (246×246), `receipt_logo_*()` — `scripts/rasterize-logo.py` is now a placeholder ("assets already baked").
- `render_ticket(width, lines)` and `render_ticket_with(RenderOptions{width, latin1, inverse}, lines, with_logo)`: init `ESC @`, optional code page, optional centered logo (`width>=40` → 80mm asset else 58mm), per-line align/size/bold/inverse, two-column price via `render_text_row` (`left\tprice` → dot leaders, truncate with `…`), rules (`-`/`=`), feed 3 + cut `GS V 0x42 0x00`.
- **`@@FLAGS` marker language (Phase 3):** `parse_marker("@@CDBI Hello")` → (Align, LineStyle, inverse, body). Flags `C(R) W/T/D B I`, `@@ text` = explicit plain (defeats legacy inference, so template knobs are authoritative). Rust side also re-encodes rows via `encode_latin1` vs `sanitize`.

**Kind logic (`printing.rs` `ticket_lines_from_text`, tests verify):** first non-empty line `→ emphasis+centered`; receipt `TOTAL...` → `wide`; kitchen `Nx ...` → `tall`; kitchen `** ADDED ITEMS **` → `emphasis` else `bold`; `!! note` → `inverse`; dash lines → `Rule`, `==` lines → `DoubleRule`; sentinel `\u0001RDZ-LOGO\u0001` on first line of `receipt` kind requests the logo (stripped, never printed; kitchen ignores it; disabled when `logo_bitmap=false`).

**Templates drive layout** — see §6 for `mark()` / `kitchenTicketText` / `receiptText` / `zReportText`.

### 5.5 Offline-first sync: outbox, idempotency, conflict handling

**Local:** `src-tauri/src/commands/outbox.rs`.

- `enqueue_conn(entity_type, entity_id, idempotency_key, payload)` → `INSERT OR IGNORE` into `outbox` (`pending, attempts=0`).
- `requeue_conn(entity_type, entity_id, payload)` → `DELETE pending` for that entity then `enqueue` with fresh `uuid` — last-write-wins for mutable entities (tabs, catalog, staff, inventory, etc.).
- `pending_conn(limit)` → `status='pending' AND (next_retry_at IS NULL OR <= now_ms()) ORDER BY id`.
- `mark_synced_conn(ids)` → `status='synced'`; `mark_failed_conn(id, error)` increments `attempts`, `status = (attempts>=MAX_ATTEMPTS? failed : pending)`, `next_retry_at = now + backoff_ms(attempts)` (30s×2^(n-1), capped 900s).
- `summary_conn()` → `{pending, failed, synced}`; `requeue_failed_conn()` → `failed→pending, attempts=0` (button "Retry failed sync" in Settings > Data).

**Idempotency / conflicts:**

- **Append-only vs last-write-wins:** `sales/reversals/closeouts/stockMovements` are append-only — idempotency key = entity id (e.g. `sale.id`), `INSERT OR IGNORE` prevents dupes, payloads never overwritten; retries cannot double-book. Tabs/catalog/staff/inventory/categories/reservations are mutable — `requeue_conn` coalesces to latest payload; no cloud merge is attempted; POS wins.
- **Firestore writes are idempotent:** `setDoc(doc(companies/{cid}/{type}/{id}), payload)` with stable doc ids; categories delete uses `__delete` tombstone → `deleteDoc`.
- **Backoff / failure:** `mark_failed_conn` schedules retry; exhausted rows become `failed` and require explicit `Reintentar fallidos`; `drainOutbox` reports `{synced, failed, remaining}` and `useSync` status `syncing|offline|idle`.
- **Worker:** `src/lib/sync/worker.ts` `OUTBOX_ROUTES` single-sourced from `POS_COLLECTIONS`; `drainOutbox(companyId)` gets `db` via `getDb()` (`lib/firebase/profile.ts`), loops `pos.outboxPending(25)`, resolves route, `setDoc`/`deleteDoc`, `outboxMarkSynced/Failed`, updates `useSync` (`sync.ts` — `pending, synced, lastSyncAt, status`) and `nudgeSync()` hooks after sales/tabs.

### 5.6 Easy2Bill connector: what syncs, when, and what the MCP side expects

**Files:** `src/lib/connector/model.ts` (`ConnectorConfig`), `persist.ts` (`kv` key `connector:v1`), `discover.ts` (`__/firebase/init.json` probe), `form.ts`, `errors.ts`, `src/lib/firebase/config.ts` (resolution `connector → env → null`), `src/lib/firebase/profile.ts` (`getDb`, company/tax resolution), `src/components/connector/*`, `LoginScreen` wizard, `emulator/firestore.rules` local-only, `docs/easy2bill-firestore.rules` + `docs/pos-easy2bill-integration.md`.

**Config resolution:** `applyConnectorConfig(connector)` at startup is restart-to-apply. Fingerprint `environment|projectId|apiKey|appId|authDomain`. Startup shows **restart-required banner** when `saved != applied`. Password is never persisted.

**What syncs:**

- **Outbox push (one-way, POS→cloud):** every `POS_COLLECTIONS` entry plus `companyProfile` (merge). In practice: `posSales, posReversals, posTabs, posCloseouts, posCatalog, posCatalogLinks, posRecipes, posStaff, posInvoiceLinks, posCategories, posInventory, posStockMovements, posReservations` + `invoices`/`expenses`/`posSettings`/`companyProfile`. Sales/reversals/closeouts/invoiceLinks are append-only; tabs/catalog/staff/etc. are last-write-wins.
- **Pull:** staff roster bootstrap `apply_staff_roster` (cloud `posStaff` snapshot → local `staff`, no outbox echo), company profile + taxes / invoice clients read from `companies/{cid}` (read-only mirror; POS no longer writes business identity), category/inventory reads are POS-local only. Emulator round-trip `scripts/emulator-roundtrip.mjs` + `npm run test:emulator` verifies ~19 checks (needs Java 21+).
- **COGS expenses:** `create_inventory_count` → later `post_count_expenses(countId, cogsExpense, wasteExpense?)` enqueues `expenses/{cogsId}` (+ optional waste) to `companies/{cid}/expenses` — see §7.

**When:** `startSyncWorker(companyId)` on session auth (5s poll + `nudgeSync` after commits); queued while offline, drains on next connectivity; failed rows back off and may need manual requeue. Import snapshot clears the outbox without replaying cloud sync.

**What the Easy2Bill / MCP side expects:**

- Company-path scoping: all `pos*` / `invoices` / `expenses` live under `companies/{companyId}/...` with `companyId, userId, terminalId, locationId` stamps (`pos-easy2bill-integration.md` §3/§6).
- `sales` doc: decimal dollars (`subtotal/taxAmount/total` etc), `items[]` with modifiers, `paymentType`, `tabId`, `createdAt`; doc id = sale id.
- `invoices` doc: Easy2Bill `Invoice` shape (`invoiceNumber/id, issueDate/dueDate=businessDate, clientId/clientName, items[], subtotal, taxAmount, taxes[].amount, totalAmount, status=paid, userId, closeoutId, saleIds`) filtered `where userId==uid orderBy issueDate desc`.
- `expenses` (COGS/Waste): posted only from counts (see §7), append-only, validated. Firestore rules: company-member `isCompanyMember` check, append-only enforcement for `sales/reversals/closeouts/movements/links`, mutable for `tabs/catalog/staff/inventory/reservations`, deletes only for categories via tombstone, root `companies/{cid}` `read+update` for profile merge. Production `firestore.rules` lives in the Easy2Bill repo, not this one; `docs/easy2bill-firestore.rules` is the merge snippet.

---

## 6. Templates system — the three ticket kinds

### Kinds and fields

Implemented in `src/lib/print/templates.ts` (`TicketTemplate`, `Templates`, `Align/Size`, `KITCHEN_FIELDS/RECEIPT_FIELDS/REPORT_FIELDS`):

- **Kitchen** — fields: `guest, time, tabId, modifiers, notes, courseMarker, prices, cashier` — default on: guest/time/tabId/modifiers/notes/courseMarker (prices off, cashier off).
- **Receipt** — fields: `storeName, date, time, cashier, payment, unitPrices, subtotal, taxes, tip, total, modifiers, notes` — default all on.
- **Report (Z)** — fields: `storeName, terminal, counts, perPayment, taxes, tips, refunds, variance, cashier, invoiceId` — default all on.

Per-kind style knobs (`KindStyle` / `TicketTemplate` top-level):

```ts
{ logo: boolean, headerAlign: Align, totalsSize: Size, totalsBold: boolean,
  kitchenItemSize: Size, kitchenNotesInverse: boolean }
```

Defaults (`KIND_STYLE`):

| Kind | logo | headerAlign | totalsSize | totalsBold | kitchenItemSize | kitchenNotesInverse |
|---|---|---|---|---|---|---|
| kitchen | false | center | normal | true | tall | true |
| receipt | true | center | double | true | normal | true |
| report | false | center | double | true | normal | true |

Code comments note the kitchen banner stays centered — §5.3 of the v2 design wants it large and centered for rail scanning.

### Storage and editing

- **Store:** `src/lib/print/templates-store.ts` — kv keys `templates:v1` (legacy) and `templates:v2` (current). `loadTemplates()` reads raw JSON, `parseTemplates` merges over `DEFAULT_TEMPLATES` so new fields appear automatically; `saveTemplates` / `resetTemplate(kind)` write via `kv_set`. Per-terminal, never synced.
- **Migration:** if only v1 exists, `migrate-on-load` maps `{header, footer, fields}` → v2 with kind defaults; `resetTemplate` restores that kind's v2 built-in; `merge-over-defaults` keeps future fields safe. (`TEMPLATES_KEY` vs `TEMPLATES_KEY_V2`.)
- **Editor:** `src/components/templates/TemplatesSection.tsx` — Settings → Templates, **manager-only** (guarded by `ManagerRoute` / `verifyManagerPin`). Sub-tabs Kitchen/Receipt/Report; header textarea + footer textarea (receipt default footer `"Thank you for your visit!"`), logo toggle (receipt only), `headerAlign` select (left/center/right), `totalsSize` (normal/double) + `totalsBold` checkbox, `kitchenItemSize` (normal/tall) + `kitchenNotesInverse` — all with dirty tracking, Save + Reset-to-default. Cashier names resolved via `lib/print/staff.ts` roster lookup, never raw ids.
- **Preview:** Live synthetic order (Hamburguesa / Café + modifiers/notes) rendered as a white paper card on gray, monospace, width toggle 80mm (42ch) / 58mm (32ch), logo image at top when `logo && kind==="receipt"`, bold via `font-weight`, double via `font-size`. Faithful enough for managers to design; actual ESC/POS byte-stream canvas renderer is deferred (nice-to-have). Implemented in `TemplatesSection.tsx` + `lib/print/preview-segments.ts` (`preview-segments.test.ts`).

### Turn template → printed text → bytes

1. **Tickets are pure text in the queue.** `src/lib/print/tickets.ts` builds a `string` (never bytes) via `mark(text, {align,size,bold,inverse})` which emits `@@FLAGS text` (e.g. `@@CD Total` = Center+Double). `mark` with no opts → `@@ text` = explicit plain (identity marker so the Rust inference is defeated and the template knobs are authoritative).
2. **Builders:**
   - `kitchenTicketText(input: KitchenTicketInput, tpl)` → header lines + `mark("== Table ==", {align: headerAlign, size:"wide"})` + guest·time + `by cashier` + `#tabId` + `mark("** ADDED ITEMS **", {bold, size:"tall"})` if `isRefire`+`courseMarker` + each line `qty×name (+price if prices)` (tall if `kitchenItemSize==="tall"`), modifiers/note (`!! NOTE` inverse if `kitchenNotesInverse`). Unfired filter helpers `unfiredLines` / `hasUnfiredLines`.
   - `receiptText(input: ReceiptInput, tpl)` → optional `== storeName ==` double, header, date·time, `Cashier:`, `** BILL - NOT PAID **` when `paid===false`, `========`, per-line `qty×name` + modifiers/notes/unitPrices, `========`, `Subtotal\t$`, tax lines, `Tip\t$`, `totalsMark("TOTAL\t$")` (double+bold when receipt `totalsSize==="double"`), `--------`, Payment or `Balance due`, footer, `Invoice {id}` last.
   - `zReportText(data: ZReportData, tpl)` → `== store ==` double, header, `Z-REPORT {date} · {terminal}` if `f.terminal`, `Sales N · Reversals M` if `f.counts`, `========`, per-payment `Cash (n)\t$` (gross + `--------` + `Gross\t$` when `perPayment`), taxes/tips/refunds (when `f.*`), `Expected cash / Counted cash / Variance±$` when `f.variance`, `Closed by {cashier}` / `Invoice {id}`, footer.
   - Two-column prices use `\t` → Rust `render_text_row` inserts dot leaders, wraps, truncates with `…`.
3. **Queue & render:** TS `src/lib/print/kitchen.ts` `enqueueKitchenTicket(tab, lines)`, `enqueueReceipt(sale)`, `enqueueCartReceipt`, `sendToKitchen` (incremental: only unfired lines, marks `fired:true`), and `worker.ts` `enqueuePrintJob` (plain string possibly prefixed `\u0001RDZ-LOGO\u0001\n` when `receipt.logo===true`). Rust `printing.rs` `ticket_lines_from_text` parses `@@FLAGS` first (`parse_marker`); legacy lines without markers fall back to inference (first line emphasis+centered, `TOTAL`→wide, `Nx ...` in kitchen→tall, etc.). Then `render_ticket_with` emits ESC/POS (align/size/bold/inverse/rules/logo) + feed + cut, and `tcp::send(host, port, bytes)` delivers.

---

## 7. Inventory module

**Status:** Fully implemented (V1–V8 + Phase 2 recipes, Costos tab) — **not** "does not exist". The opening line of `rdz-pos-inventory-design.md` says "Nothing here is built yet" — that line is stale; the module is built.

### What is implemented (files: `src-tauri/src/commands/inventory.rs`, `recipes.rs`, `catalog.rs`; `src/app/catalog/CatalogScreen.tsx` (~2500 LOC), `src/lib/inventory/*`, `src/app/reports/ReportsScreen.tsx` Costos)

**Stock items** (`inventory_items`): `id, sku, name, categoryId, unit (pcs/kg/g/L/mL/box), quantity REAL, minThreshold, active, unitCostCents, parLevel, purchaseUnit, purchaseToStock, usageUnit, supplier, createdAt/updatedAt`. Validation: `INVENTORY_UNITS`, `parLevel>=0`, `purchase_unit` must be a known unit and `purchase_to_stock>0` when set, all numbers finite. Upsert coalesces outbox (`requeue posInventory`). Cost/par/supplier/unit fields all present in the dialog.

**Sellable-stock 1:1 links** (`catalog_stock_links`): `catalog_item_id PK → stock_item_id, qty default 1`. UI editor in the Menu Items modal. `set_catalog_stock_link(catalogId, stockId|null, qty)` — empty stock deletes → requeues `posCatalogLinks` with `{"deleted":true}`; supplied link inserts/updates + requeues with payload. Sellable link deduction verified (`sellable_link_deducts_stock_atomically` test).

**Recipes** (`recipes`): `catalog_item_id PK, lines_json ([] of {stock_item_id, quantity, usageUnit}), updated_at`. Full CRUD `set_recipe/list_recipes/get_recipe` → `posRecipes` sync. UI: recipe editor in Menu Items (light single-line or full multi-line, add/remove lines, quantity units). Stored per catalog item, opt-in.

**Depletion on sale** (`deduct_linked_stock_tx`, called atomically inside `create_sale_conn`): resolution per `catalog_item_id`: (1) recipe exists with non-empty lines → deduct `line_qty × recipe.qty` from each ingredient (writes `stockMovements` kind `sale` + requeues `posInventory`/`posStockMovements` per line; skips unknown stock ids); (2) else if a `catalog_stock_links` row exists → deduct `line_qty × per_unit`; (3) else nothing (count-driven dish). Runs only on first insert; the sale-exists early return keeps it idempotent. Never blocks the sale; stock may go negative (shown as critical/low).

**Counts** (`inventory_counts`): sheet dialog with search, per-item `countedQty@unitCost`, posts as **adjustment movements** (`kind='count-adjustment'`) for `diff = counted - on_hand` (never silent overwrites). `create_inventory_count` computes `COGS = opening + purchases − closing − waste` (opening = prior count's `closing`, purchases/waste = `sum(qty×cost)` over `stock_movements` kind `add`/`waste` in the period window; closing = `Σ countedQty×cost`). Period stored as `period_start/end`; closing values in `cents`. Unknown item ids fail loudly. Manager-only gate.

**Receiving / purchases:** "Receive delivery" dialog: invoice `qty+cost` in `purchase_unit`, live preview with `purchase_to_stock` conversion; `adjust_stock(kind='add', quantity, reason="Receiving from Supplier", vendor, expenseCategory, unit_cost_cents)` updates `inventory_items.quantity` and last-cost (`unit_cost_cents` when >0). Persistence via `stock_movements` (`kind:add, reason:'Receiving from Supplier'`, vendor/category stored). Valuation `inventory_valuation(start?,end?)` → `{inventoryValueCents: Σ qty×cost where active, purchasesValueCents: Σ add, wasteValueCents: Σ waste}` (POS-only asset view; purchases never an `expense` until a count posts).

**Waste / spoilage:** `adjust_stock(kind='waste', ...)` / `Log Waste` dialog with fixed `reason` + optional note; `STOCK_MOVEMENT_KINDS = add|remove|waste|sale|count-adjustment`; staff/manager gating (waste logging is **not** manager-only in this build — see Deviations §13).

**Suppliers:** plain `supplier` string typed on inventory items and receiving (no supplier catalog). Grouping in order list and Reports "Compras" is by that string.

**Par / alerts / order-up-to-par:** `par_level` field + `belowPar` chip + live count; order list `buildOrderList` = `par - counted qty` where `par>0 && qty < par`, grouped by `supplier`, editable quantities, `common.close` button, `order.test.ts`.

**86 list:** (a) **Manual 86** — `catalog_items.manual_86` boolean (V8), toggled via `set_manual_86` (payload path uses `posCatalog`), shown as a chip in Menu Items; `RegisterScreen.filteredItems` excludes any `manual86/manual_86` item. (b) **Auto-86 via recipe:** Register also hides a recipe item when **any** recipe ingredient has `stock.quantity <= 0` (`RecipeScreen` filter). No kitchen auto-86 signal beyond hiding has been implemented [inferred].

**Costing / variance / margin:**

- **COGS/expenses:** `inventory_counts.cogs_cents` + `Post COGS to Easy2Bill` action → `post_count_expenses(countId, cogsExpense, wasteExpense?)` enqueue `expenses/{cogsId}+{wasteId}` under `companies/{cid}/expenses`, then `UPDATE inventory_counts SET expense_id=cogsId WHERE expense_id IS NULL` — double-post blocked (`already posted` error).
- **Reports — Costos e inventario tab:** KYC segment `Ventas/Costos` (`ReportsScreen.tsx` + `lib/reports/costs.ts`). Cards: COGS, food cost %, inventory value, margin; sales/cost/margin trend toggle; day buckets; Merma (top waste), Stock bajo par, Compras by supplier, Variance (theoretical = `Σ sales×recipe.qty` vs actual count-derived). Uses `costs.test.ts`. CSV export (14-col) with native save via `commands/files.rs` (`save_text_file`/`read_text_file` — 50MB guard, `pos.saveTextFile/readTextFile` bindings, see `Export bridge fix`).

**Sync:** `inventory_items → posInventory`, `stock_movements → posStockMovements`, `catalog_stock_links → posCatalogLinks`, `recipes → posRecipes`, categories/catalog etc. as above; all verified via `scripts/emulator-roundtrip.mjs`.

### How it differs from `rdz-pos-inventory-design.md`

The design is a 3-phase spec; the code **exceeds** Phase 1 and completes Phase 2, but diverges in small ways:

- **Units — design §5.2 wants 3 stored units + conversion text; code stores `unit` (stock), `purchaseUnit` + `purchaseToStock` (factor), `usageUnit`.** Mathematically equivalent; naming differs, and there is no explicit "conversionN" field beyond `purchaseToStock`. Covers purchase→stock; recipe usage uses `RecipeLine.usageUnit` only as label `[inferred]` (no conversion math from usage→stock is documented in code).
- **Waste reasons — design recommends fixed codes (open decision 3) and the code does: `STOCK_MOVEMENT_KINDS` is fixed, but "reason" for waste is entered as a free string `reason` alongside `kind=waste` — not a strict enum of `spoilage/over-prep/...`. The log captures vendor/category optionally, as designed.
- **Who can count — design recommends manager-only for counts/corrections (open decision 4); code enforces manager PIN for `create_inventory_count` and `adjust_stock`/receive via `CatalogScreen` gates, but waste dialog is reachable without the manager gate in the current UI** ([deviation — see §13]).
- **Suppliers — design recommends plain name in Phase 1 (chosen) and a list in Phase 3; code stays at plain name, as designed.**
- **Purchases as expenses — design Phase 3 Easy2Bill tie-in is optional, never total `purchases` history; code matches: receiving is POS-only, only the periodic COGS (+ waste) counts become `expenses`.**
- **Count frequency / purchase orders — design leaves as open decisions (weekly etc.); code defaults to ad-hoc count sheets with arbitrary `period_start/end` windows, no preset daily/weekly cadence and no purchase-order `sent/confirmed` workflow — matches the "receiving only in Phase 1" recommendation.**

---

## 8. Auth and roles

- **Roles:** `StaffRole = "manager" | "cashier"` (`lib/types.ts`, `models.rs` `StaffRecord`). `role` stored as TEXT, default `cashier`.
- **Storage:** `staff.pin_hash` = `salt$hash` where `hash = SHA-256(salt + pin)`, `salt = uuid v4`, hex-encoded (`commands/staff.rs` `hash_pin`/`verify_pin_hash`). Threat comment: low-entropy PIN on a locked-down register; hashes never leave the company scope. `listStaff` never exposes hashes — it returns `pin_set: bool` (`hash != "unset$"`), and `verify_pin` does server-side constant-time compare (`fold | (a^b)`). `to_string` of staff JSON is asserted not to contain `$`/`pinHash` in tests.
- **PIN rules:** save-time must be ≥4 chars (all paths), ≤8 in `set_staff_pin_conn`; `upsert_staff_conn` preserves existing hash when `pin==None`, creates `UNSET_PIN = "unset$"` for roster-synced staff without a local PIN (never verifies). `set_staff_pin_conn` is **local-only** (no outbox); `upsert_staff` (`save_staff_conn`) does requeue `posStaff`.
- **First-login PIN setup:** roster-synced `UNSET_PIN` staff show as "PIN not set"; user must `set_staff_pin` before verification succeeds. `apply_staff_roster` (bootstrap) applies cloud roster locally without echoing to outbox, preserving local PINs when `pin==None`.
- **Verification:** `POST` via Tauri `pos.verifyPin(staffId, pin) → bool` (`verify_pin_conn` checks `active && hashMatches`). JS wrapper `lib/auth/manager.ts` `verifyManagerPin(pin)` loops active managers calling `verifyPin` — "any active manager's PIN authorizes a cashier action."
- **Manager-only areas (UI + Rust guards):**
  - Settings (all tabs save), Staff CRUD, Templates editor, Printing config, Connector, snapshot import, inventory adjustments / waste logging / counts / receiving / recipe editing / catalog 86 toggle — all gated via `ManagerRoute` or `ManagerPinPrompt` in the UI; Rust also enforces `active_managers_excluding() >=1` guard — cannot demote/deactivate the last active manager, and (where checked) operations require manager presence.
  - Navigation + routing: Staff + Settings are manager-only in both `AppShell.tsx` left rail and `App.tsx` `ManagerRoute`.
- **Login on launch:** `SessionGate` + `LoginScreen` require staff profile selection + PIN every launch; `staffId` is never persisted across launches (pin required each launch). `LoginScreen`/`StaffGateScreen` PIN pads accept digits/backspace/Enter (`usePinKeyboard`).

---

## 9. Settings and per-terminal state — what is stored locally vs in Firestore

**Local-only (never synced):** all in `kv` SQLite or `localStorage`:

- `kv` keys:
  - `settings:v1` — `OperationalSettings` (`lib/settings/model.ts`): `tableCount (1-50, default 12), currency="USD" (locked), dateFormat, receiptFooter, paymentMethods {cash,card,ath_movil} (≥1), taxes TaxRate[], invoiceClient {clientId,clientName}` — per terminal [inferred], persisted via `commands/settings.rs` `save_settings` (`POS*` vs operational split).
  - `companyProfile:v1` — `CompanyProfileCache {name,email,phone,address,city,state,zipcode,website,updatedAt}` — read-only mirror of `companies/{cid}` business identity (cached around `kv` to survive restarts) — `save_company_profile / cache_company_profile`.
  - `connector:v1` — `ConnectorConfig {environment, apiKey, authDomain, projectId, appId, emulatorHost, emulatorPort, savedAt}` — `lib/connector/persist.ts`; password never stored.
  - `templates:v2` (and legacy `templates:v1`) — `Templates {kitchen, receipt, report}` — see §6; migrated on load.
  - `printer:v1` — `PrinterConfig {host, port, width (42|32), logoBitmap?, latin1?, inverse?}` — defaults `latin1=false` (sanitize-safe), `inverse=true`, `logoBitmap` per-template (receipt default true). Stored as JSON string via `kv_set_conn(PRINTER_CONFIG_KEY)` (`commands/printing.rs`).
  - `settings:v1` dirty tracking: UI tracks per-section dirty + `Last saved` indicator + discard warning in `SettingsScreen.tsx` / `store/settings.ts`.
  - Other `kv` app state: `session` (see `SessionGate`), etc.
- `localStorage` keys:
  - `rdz-locale` — `Locale = "en"|"es"` (`lib/i18n`), default `en`, applied instantly without save, per terminal.

**Synced to Firestore (`companies/{companyId}/...`):**

- Outbox subcollections: `posSales, posReversals, posTabs, posCloseouts, posCatalog, posCatalogLinks, posRecipes, posStaff, posInvoiceLinks, posCategories, posInventory, posStockMovements, posReservations` + root-adjacent `invoices`, `expenses`, `posSettings`, plus root `companies/{cid}` merge (`companyProfile` path). See §4.2 routing.
- Specifically `posSettings` / `OperationalSettings` are **also** synced? [Verify — `paths.ts` lists `settings:"posSettings"`; the outbox routes include it; `lib/settings/persist.ts` and Rust `commands/settings.rs` manage it. It is both local (`kv`) and cloud (`posSettings`). Implementation-progress states: operational settings are POS-owned but mirrored for visibility.

**Not synced / overwritten on import:**

- PIN hashes (`staff.pin_hash`), `outbox` rows, `print_jobs` are excluded from snapshot export; import preserves local PINs by `id` and clears the outbox (`commands/snapshot.rs` — `export_snapshot`/`import_snapshot`, versioned, native dialogs `dialog/fs` + Rust `files.rs` bridge).

---

## 10. What is implemented vs not yet

> The PRD `tauri-pos-prd.md` and character brief `rdz-pos-character-brief.md` referenced by the design docs **are not present in this repo** (glob found no match). Assessment below is from `docs/implementation-progress.md` Status/Milestones, `docs/scaffold-plan.md`, `docs/ui-wiring-plan.md`, plus direct code evidence. Where the PRD is missing, the row notes `PRD absent — judged from code`.

| Major item (PRD § or design doc) | Status | Evidence (file / function) |
|---|---|---|
| Tauri shell, React 19, router shell, local SQLite | **Done** | `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs` (Builder + `rdzpos.sqlite3`), `src/App.tsx` HashRouter |
| Local data layer — sales/items/tabs/catalog/inventory/stockMovements/reservations/reversals/closeouts/staff/invoice_links/outbox/kv (19 tables, v8) | **Done** | `src-tauri/src/db/migrations.rs` (V1-V8, version 8), `models.rs` |
| Firebase auth / company scoping / taxes / staff roster sync | **Done** | `lib/firebase/config.ts` + `profile.ts` + `auth.ts`, `lib/session/bootstrap.ts` |
| Staff PIN auth (setup/verify, required each launch) | **Done** | `commands/staff.rs` (`hash_pin`, `verify_pin`, `UNSET_PIN`, `set_staff_pin`), `lib/auth/manager.ts`, `LoginScreen` `StaffGateScreen` |
| Register / orders — catalog grid, cart, modifiers, notes, tips 0/10/15/20, taxes, table/takeout flow | **Done** | `RegisterScreen.tsx`, `CatalogGrid.tsx`, `ItemDialog.tsx`, `PaymentDialog.tsx`, `lib/money/saleTotals`, `lib/register/tabs.ts` `payTab` |
| Tabs / table service — multi-tab per table 1-50, guest names, dine_in/takeout, void w/ manager PIN + reversal | **Done** | `commands/tabs.rs` `void_tab/cancel_tab/upsert_tab`, `TabsScreen.tsx`, `RegisterScreen` tab-driven |
| Reservations — booked/seated/cancelled/no-show, conflict warn-and-allow, overdue badge, seat-to-tab | **Done** | `commands/reservations.rs`, `TabsScreen.tsx` reservations header, `lib/reservations/status.ts` |
| Payments (cash/card/ATH Móvil record-only) | **Done** | `lib/settings/model.ts` `paymentMethods`, `RegisterScreen` + `PaymentDialog` `enabledPaymentMethodList` |
| Reports — real local sales, sample only in dev, KPI cards, charts, payment mix, top-selling, staff | **Done** | `ReportsScreen.tsx` (reads `pos.listSales(500)`), `lib/reports/csv.ts` |
| Reports search + CSV (14-col, BOM, native save) | **Done** | `lib/reports/csv.ts` (item/tax serializers, quoting), `commands/files.rs` `save_text_file` |
| Taxes — IVU Estatal/Municipal, per-sale decimals, editable rates in Settings | **Done** | `lib/money/DEFAULT_IVU_RATES`, `commands/sales.rs` `sale_firestore_payload`, `SettingsScreen` General taxes |
| Sync worker — outbox drain, retry/backoff, idempotency, requeue failed | **Done (verified 18/18)** | `commands/outbox.rs` (MAX_ATTEMPTS 10, 30s→900s), `lib/sync/worker.ts` (POLL 5s, BATCH 25, OUTBOX_ROUTES) |
| Invoice path — Daily Summary Invoice, supplemental, per-sale links | **Done** | `commands/closeouts.rs` `close_day` + `invoice_links.rs`, ` pos-easy2bill-integration.md` §4 |
| Staff management UI — manager-only CRUD, search/filter/sort | **Done** | `StaffScreen.tsx`, `commands/staff.rs` `save_staff/apply_roster` |
| Catalog/inventory UI — Stock (adjust/waste/count/receive) + Menu Items (modifiers, recipes, 86) | **Done** | `CatalogScreen.tsx`, `commands/inventory.rs`, `recipes.rs`, `catalog.rs` `set_manual_86` |
| Settings — business profile read-only mirror, operational settings, tables, payments, categories CRUD, Data retry/export/import | **Done** | `SettingsScreen.tsx`, `lib/settings/model.ts`, `commands/settings.rs`, `commands/categories.rs`, `commands/snapshot.rs` |
| Easy2Bill connector — projectId auto-discovery, environment targets, terminal sign-in, wizard | **Done** | `lib/connector/*` (`connector:v1`, `discover.ts` `__/firebase/init.json`), `components/connector/*` |
| Closeout / reversals — open-tab guard, append-only closeouts, variance+reason, supplemental invoice | **Done** | `commands/closeouts.rs` `close_day`, `CloseoutScreen.tsx`, `commands/reversals.rs` |
| Printing — network ESC/POS kitchen/receipt/Z via durable queue + Settings > Printing | **Done (P1-P4 verified)** | `printing/escpos.rs`, `tcp.rs`, `commands/printing.rs` (print_jobs), `lib/print/worker.ts` |
| Ticket templates — header/footer + field toggles, live preview, reset, cashier name | **Done (T1-T3)** | `lib/print/templates.ts` + `templates-store.ts`, `components/templates/TemplatesSection.tsx`, `lib/print/tickets.ts` |
| Ticket templates v2 — logo pipeline, alignment/hierarchy, CP850 w/ fallback, 42/32ch preview, `@@FLAGS` markers, style knobs | **Done (Phase 1-3)** | `escpos.rs` (logo 368/246, CP850, markers), `tickets.ts` `mark()`, `templates.ts` v2 style model |
| Inventory costing / COGS — unit cost on receiving, valuation, Stock Count COGS → COGS+Waste expenses | **Done (I1-I5)** | `commands/inventory.rs` `valuation_conn/create_inventory_count/post_count_expenses`, `CatalogScreen` count flow |
| Menu modifiers authoring | **Done** | `catalog_modifiers` table, `CatalogScreen` modifiers editor, `ItemDialog` toggles |
| i18n — EN/ES toggle, ~450 keys, register/tabs/closeout/reversals/reports/staff/catalog + Settings General wired | **Done (core+inventory)** | `lib/i18n/index.ts`, `SettingsScreen` language buttons (`rdz-locale`) |
| Firestore rules — `pos*` + invoices deployed to `easybill-6cb8a` | **Deployed & verified** | `docs/easy2bill-firestore.rules`, `emulator/firestore.rules`, `firebase.json` |
| Auto-updater | **Not started** | No `tauri-plugin-updater` in `Cargo.toml`/`tauri.conf.json`; `implementation-progress.md` §9 lists it as next step |
| USB transport / cash-drawer kick / auto receipt print | **Not started** | `printing/tcp.rs` is TCP 9100 only; `implementation-progress.md` §9 "remaining: USB, automatic receipt, drawer kick" |
| Multi-location / multi-register UI | **Not started** | Stamps exist (`locationId` everywhere + company scoping) but UI is single-location; listed in §9 gaps |
| Custom date-range picker for Reports | **Partial** | Presets `Today/7d/30d/This month` in `ReportsScreen.tsx`; custom range listed as next step but not built |
| Production Firestore rules hardening (beyond deployed) | **Done (deployed)** but doc notes "Add production POS rules" — treated as **Done & verified** live; remaining is re-re-running emulator round-trip after future sync changes | `docs/easy2bill-firestore.rules` + live 18/18 |
| PRD §4.7 inventory tracking ("future work" per inventory design §4) | **Done beyond PRD** | See §7; PRD absent, but inventory design assumed "no module" — now built |

---

## 11. Known gaps — TODOs / FIXMEs / placeholders / unfinished

- **No literal `TODO:`/`FIXME` comments in source** (grep found only `TODO`-free markers; errors are explicit `Err("...")` strings, not placeholders). Stale `.bak` files were removed (`StaffScreen.bak`).
- **Placeholders in UI:**
  - `StubScreen.tsx` remains in the tree (used by no live route; fallback text `stub.title/stub.body → "Planned in {milestone}. See scaffold-plan.md."`) — its route was replaced by real screens.
  - `scripts/rasterize-logo.py` line 2: `print("rasterize-logo placeholder: assets already baked")` — by design; bitmaps are shipped pre-baked rather than generated on build.
  - Template HTML under `docs/UI Templates/` still contains lorem placeholder copy — not runtime UI.
- **Still needs a real-printer pass:** `docs/printer-plan.md` §7 and `docs/implementation-progress.md` §9 list "USB transport, automatic receipt printing, cash-drawer kick, and the real-printer checklist" — code is at TCP 9100 + manual `Print Bill`/`Print receipt`/`Print Z` buttons; no USB path, no drawer kick, no auto-receipt on pay (intentionally manual per Templates T1-T3).
- **i18n sweep not 100%:** `i18n-plan.md` phase 4 still open — first-run wizard + some admin panels remain partly hardcoded (Settings sections beyond General, parts of the wizard). `docs/implementation-progress.md` §1 notes item names are single-language (`nameEs` removed V6) by decision.
- **Reports gaps:** custom date-range picker not built (presets only); richer exports (PDF) and chart library are deferred pending need.
- **Emulator harness:** `npm run test:emulator` requires Java 21+ (`firebase emulators:start`); CI in this repo only has Java 8 (`docs/implementation-progress.md` §8) — expected 19 checks; on-hardware sync is verified instead (18/18).
- **Inconsistencies noticed:**
  - `docs/implementation-progress.md` §7 Placeholder says reports search is wired (§5 2026-11-27 `reports search box wired`), while §7 header still lists it as placeholder in the historical note — the live code is wired (see §5.4).
  - `docs/rdz-pos-inventory-design.md` header "Nothing here is built yet" is contradicted by the module being live.

---

## 12. How to run, build, and test

**Prereqs:** Node.js + Rust stable (WSL/PowerShell on Windows). `.env.example` documents `VITE_FIREBASE_*` for the `env` config path.

**Install:**

```powershell
npm install
```

**Dev:**

```powershell
npm run tauri   # or: npm run dev    (vite on 1420)  +  cargo (src-tauri) separately
npx tauri dev   # equivalent
```

App is Windows-first Tauri v2; DB at `%APPDATA%/com.rdz.pos/rdzpos.sqlite3` (`rdzpos.sqlite3` in `app_data`).

**Build:**

```powershell
npm run build          # tsc + vite build  → dist/ (manualChunks firebase/vendor/ui/router)
npx tauri build        # Tauri bundle (icons, targets all)
```

`chunkSizeWarningLimit: 600`; `profile.release` strips + LTO.

**Tests:**

```powershell
npm test               # vitest run (not watch) — see below
npm run test:watch     # vitest watch

cd src-tauri
cargo test --quiet     # Rust unit tests (rusqlite in-memory, bundled)
# or from root with cargo installed:
cargo test --quiet --manifest-path src-tauri/Cargo.toml
```

**Local Firestore emulator:**

```powershell
npm run emulator                 # firebase emulators:start --only firestore --project demo-rdzpos
npm run test:emulator            # node scripts/emulator-roundtrip.mjs (expects emulator on 127.0.0.1:8080 for emulator env; needs Java 21+, otherwise exits)
```

**Reported results in `docs/implementation-progress.md` (2026-12-01):**

| Suite | Result (reported) | Source |
|---|---|---|
| `npm test` | 23 files, 151 passed | Vitest: `lib/money`, `lib/print/*`, `lib/connector/*`, `lib/inventory/*`, `lib/settings/model`, `lib/format/date`, `lib/sync/worker`, `lib/reservations/status`, `lib/register/*`, etc. |
| `cargo test --quiet` | 107 passed, 0 failed | `src-tauri/src/*` (`migrations`, `sales`, `tabs`, `catalog`, `categories`, `staff`, `outbox`, `inventory`, `closeouts`, `printing`, `invoice_links`, …) |
| `npm run build` | Passed (`tsc && vite build`) | manualChunks split; initial `index` ~171KB (vs 1307KB pre-split) |
| `npm run test:emulator` | Not runnable in this env (Java 8 only), expect 19 checks on dev machine | `posCatalogLinks/posRecipes` roundtrips added; `emulator/firestore.rules` local-only |
| Live Firestore rules + sync | Deployed `easybill-6cb8a`, 18/18 drained, `lastSyncAt` live | `docs/easy2bill-firestore.rules` |

> Run `npm test` / `cargo test` yourself to get current counts — the numbers above matched the committed log at the time of this briefing. Tests are stored next to code (`*.test.ts`, `#[cfg(test)]` modules); an ad-hoc run is not re-executed by this briefing.

**Other commands referenced:**

- `firebase deploy --only firestore:rules --project easybill-6cb8a` (deploys `easy2bill-firestore.rules` snippet after merging into Easy2Bill repo's `firestore.rules`).
- `tauri dev` / `tauri build` via `@tauri-apps/cli ^2`.

---

## 13. Deviations — code vs PRD / design docs

> PRD `tauri-pos-prd.md` is **absent** from this repo, so PRD rows below are inferred from `docs/implementation-progress.md` and `docs/scaffold-plan.md` references to it.

**Ticket templates (`rdz-pos-ticket-templates-design.md` v2):**

1. **Logo enabled by default: doc says receipt true / kitchen+Z false; code defaulted to receipt true / kitchen false / Z false — matches.** One deviation, then fixed: the initial baked-logo ship had `logoBitmap` capability off after hardware rasterized as text (`"raster-as-text on hardware"`, `docs/implementation-progress.md` 2026-11-27 `Ticket templates v2 Phase 1` note: "logo bitmap off-safe") before being left on-safe via `logo_bitmap` flag — the live code defaults receipt `logo:true` via `KIND_STYLE` (`templates.ts`), so the doc intent now matches.
2. **Two-column dot-leader prices:** doc says receipt+Z two-column with truncate+`…`; code implements it exactly (`tickets.ts` `\t` → `printing/escpos.rs` `render_text_row` with dot leaders and `…`), but **the total line also goes through the two-column path (`TOTAL\t$`) — doc treats Total as double-width+bold single line; code does double-width+bold *and* dot-leader two-column (`totalsMark("TOTAL\t$")`) — the visual is preserved but the leader math includes the total row, which the mockup shows as plain two-column total (minor visual deviation, not functional).**
3. **Header alignment knob vs doc sketch:** doc §6.1 sketch shows `header: {text, style}` with per-section style; code stores `headerAlign: Align` top-level per template (not per-header-section). Simpler than the sketch, but covers the knobs the Settings editor exposes — field-level header/footer style is intentionally not exposed per §6.1 "one control per style property that matters".
4. **Separators:** doc prescribes `=` double around totals, `-` single between items; code maps all-dash lines → `Rule`, all-`=` → `DoubleRule`, which preserves the intent, but **Z perPayment totals always insert `--------` + `Gross\t$` even when `perPayment` toggles differ — doc says perPayment is toggleable, so the Gross line and rule should both respect the flag; code always prints Gross when `perPayment` is true and still accumulates Gross into `gross` when false (so numbers are still computed, just hidden) — faithful to the toggle, but the dash rule is tied to `perPayment` in a way the spec leaves ambiguous.**

**Inventory (`rdz-pos-inventory-design.md`):**

5. **`locationId` on every inventory record vs single-location runtime.** Spec §9/§4 demands `locationId` on every `stockItems/stockMovements/...` from day one. SQLite `inventory_items/stock_movements` tables have **no `locationId` column** (only sales/tabs/closeouts/reversals/invoice_links carry it); scoping is via company path (`companies/{cid}/...`). `locationId` appears on every *sale* but not as a column in inventory local storage — `locationId` propagation is pending multi-location work ([documented as next step in `implementation-progress.md` §9]).
6. **`purchaseOrders / receipts / countSheets / wasteLogs` vs built tables.** Spec §9 sketches `purchaseOrders/receipts`, `countSheets`, `wasteLogs`; code builds `stock_movements(kind=add/waste)` + `inventory_items.purchase*` + `catalog_stock_links` + `inventory_counts` + `recipes` — **no `purchaseOrders` table and no separate `wasteLogs` table**; deliveries are single `adjust_stock(add)` movements, waste is `adjust_stock(waste)` + note. Matches the §11 recommendation ("receiving only in Phase 1") and the acceptance line "waste folded into stockMovements ... unless the UI wants it" — not a contradiction, but a deliberate smaller scope than the spec's later Phase 3.
7. **Units: three explicit conversions vs two factors.** Spec §5.2 says three units + conversions array; code stores `unit` (stock), `purchaseUnit`+`purchaseToStock` factor, `usageUnit` (label) — equivalent but not an explicit conversions matrix; recipe re-cost from latest supplier price is live (US$ per unit cost × recipe qty), while the spec's "supplier price history per stock item per supplier" is still a single `supplier` string + single `unit_cost_cents` (last-cost), **not a history list** — supplier price tracking is plain name + latest cost (as recommended for Phase 1).
8. **Who can count/adjust vs spec recommendation.** Spec open decision 4 recommends manager-only for counts/corrections, any staff for waste. Code gates **counts, receiving, adjust, recipe editing, 86** behind manager PIN in `CatalogScreen` (correct), but **the `Log Waste` dialog is also behind the same manager prompt in the current build — so waste is currently manager-only, stricter than the spec's "any staff" recommendation** ([deviation, albeit on the safe side for audit]).
9. **Count sheet vs inventory_counts row.** Spec calls it a `countSheets` entity with `draft|posted`; code calls it `inventory_counts` with `expense_id NULL` until `post_count_expenses` (same draft/posted semantics, batch size 1 count per period; `counted_json` holds `CountLine[]`). Names differ, behavior is the same.
10. **Variance report scope:** spec §6.3/§8.4 computes variance only where recipes exist; code's Costos `reports/costs.ts` helper computes `theoreticalUsage` per stock item via `recipes × sales`, but the current Reports integration shows **only a single aggregated variance panel (if any) rather than the spec's full per-key-item units/$/% table** — Phase 2 variance is live but not yet the spec's full table (partially implemented) `[inferred from ReportsScreen vs spec §8.4]`.
11. **Multi-location transfers, full purchase-order workflow, Easy2Bill supplier price list:** spec Phase 3; correctly not started. No deviation — listed as "Not started" in §10.

**PRD (absent — inferred):**

12. **Inventory as "future work" in PRD vs built now.** `rdz-pos-inventory-design.md` §4 says "PRD lists inventory tracking as future work" — current code **already ships a full inventory module (V1-V8 + Costos)**, so it is ahead of the PRD. If the PRD forbids COGS posting to Easy2Bill, this would count as a scope overrun; the actual `pos-easy2bill-integration.md` treats inventory as POS truth + `expenses` sync, which the code follows.
13. **Settings business identity:** early milestones had the POS writing `companies/{cid}`; current code makes it a **read-only mirror** of Easy2Bill (`cache_company_profile` only, never `save_company_profile` writes it) — `docs/implementation-progress.md` 2026-11-06 explicitly marks this as the locked decision "Settings ownership". If the PRD said the POS owns the company profile, that would be a deviation; the committed decision says it is intentional.

---

## Appendix — quick reference for Muse

- **Entry points:** `src/App.tsx` (routing), `src-tauri/src/lib.rs` (invoke map + DB open), `src/app/register/RegisterScreen.tsx`, `src/app/tabs/TabsScreen.tsx`, `src/app/catalog/CatalogScreen.tsx`, `src/app/closeout/CloseoutScreen.tsx`, `src/lib/sync/worker.ts`, `src-tauri/src/printing/escpos.rs`.
- **Hard contracts:** cents locally / decimals in Firestore; `sale.id` is the Firestore doc id and the outbox idempotency key; `posInvoiceLinks/{saleId} → invoiceId` makes invoices exactly-once; `print_jobs` and `outbox` share `MAX_ATTEMPTS=10` + `backoff_ms` 30s×2^(n-1) capped 15m.
- **Guardrails to keep:** never expose `pin_hash`; every new synced record must carry `companyId/userId/terminalId/locationId`; card/ATH stay record-only; append-only entities (`sales/closeouts/...`) never get `requeue_conn`; mutable ones always coalesce via `requeue`.

