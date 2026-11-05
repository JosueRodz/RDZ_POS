# RDZ POS — Scaffold Plan & Progress Tracker

_Status: APPROVED — execution starting with M1._
_Last updated: 2026-10-31_
_Companion docs: `pos-easy2bill-integration.md` (binding rules), `open-source-tool-stack-map.md` (services context)._

## Locked decisions (2026-10-30)

| Decision | Choice |
|---|---|
| Shell | Tauri v2, Windows-first (counter PCs, Windows tablets) |
| Frontend | React + TypeScript, Zustand, react-router |
| UI | Tailwind + shadcn/ui, touch-first register layout |
| Package manager | npm |
| Local-first store | SQLite via Rust commands (rusqlite), outbox pattern |
| Cloud | Firebase JS SDK in webview (Auth + Firestore) |
| Firestore schema | `companies/{companyId}/pos*` subcollections + field-stamped `companyId/userId/terminalId/locationId/staffId` |
| Staff auth | One Firebase terminal session + local staff PINs (hashed, verified in Rust) |
| Identity | Product "RDZ POS", bundle `com.rdz.pos` |
| Taxes | Company-configured `CompanyInfo.taxes[]`; default IVU 10.5% + 1% municipal; per-item taxable flags |
| Restaurant-bot | Out of scope; `posCatalog` stays Firestore-readable for Dify later |
| Repo/testing | git init; Vitest (TS: sync, tax math) + cargo test (Rust: outbox, SQLite) |
| Scaffold scope | Full shell (stubs) + register depth + working sync skeleton |

## Firestore collections (under `companies/{companyId}/`)

`posSales`, `posReversals`, `posTabs`, `posCloseouts`, `posCatalog`, `posTerminals`,
`posLocations`, `posStaff`, `posDailySummaries`, `posInvoiceLinks/{saleId}` (exactly-once
sale→invoice map; separate collection because sales are append-only).
Invoices reuse `counters/invoiceSequences` → `INV{YYYYMMDD}-{####}`, full UI shape
(per integration doc §6 lesson).

## Non-negotiables inherited from `pos-easy2bill-integration.md`

- Local-first: sale writes SQLite → returns instantly → outbox syncs with retries.
- Idempotency: client-generated UUID = Firestore doc ID; retries never double-book.
- Append-only: voids/refunds/payouts are reversal records with staff attribution.
- Money: integer cents locally; Firestore numbers match Easy2Bill conventions so
  sale total = invoice total reconciles exactly.
- Card/ATH Móvil are record-only. No PCI scope. No offline card promises.
- Web/Easy2Bill never edit POS data; POS is the source.
- No agent keys in code/docs/memory.

## Milestones & progress

- [x] **M1 — Project bootstrap**: `create-tauri-app` (React-TS), Tailwind + shadcn/ui,
      router, i18n (es/en) skeleton, git init, app boots via `npm run tauri dev`
- [x] **M2 — Rust data layer**: SQLite schema + migrations (sales, sale_items, tabs,
      catalog, reversals, closeouts, staff, invoice_links, outbox, kv), Tauri commands,
      cargo tests
- [x] **M3 — Auth & scoping**: Firebase init, terminal sign-in, `users/{uid}.companyId`
      resolution, posStaff roster sync + PIN verification command
- [x] **M4 — Register flow (local)**: catalog grid → cart (modifiers/notes) → payment
      (cash/card/ATH record-only) → tip → IVU breakdown → commit + outbox enqueue →
      pending-sync badge
- [x] **M5 — Sync engine**: outbox worker → Firestore emulator, backoff retries,
      idempotency + offline round-trip tests (Vitest)
- [x] **M6 — Shell stubs + nav**: catalog, tabs, closeout, reversals, reports, settings
- [x] **M7 — Invoice path**: "invoice this sale" → full UI-shaped invoice +
      `posInvoiceLinks` (behind emulator until rules land)
- [x] **M8 — Docs & verification**: README, proposed `firestore.rules` snippet for
      Easy2Bill repo (pos* + counters), all tests green

## Cross-repo dependency (Easy2Bill)

`firestore.rules` currently has **no** `pos*` or `counters` matches — must be added in
the Easy2Bill repo before live sync. Scaffold develops against the Firestore emulator.

## Out of scope (v1 scaffold)

ESC/POS printing implementation (stub interface only), auto-updater, multi-location /
multi-register UI, Android, restaurant-bot, kitchen display.

## Progress log

| Date | Milestone | Note |
|---|---|---|
| 2026-10-30 | Planning | Decisions locked; schema verified against Easy2Bill workspace (`firestoreService.ts:142`, `types.ts:161`, `firestore.rules`) |
| 2026-10-30 | M1 done | Tauri v2 + React 19 + TS scaffold; Tailwind v4 + shadcn (radix/nova); HashRouter shell (register + 6 stubs); i18n es/en toggle; Zustand stores (session/cart/sync); money lib with IVU calc + 8 Vitest tests green; `vite build` + `cargo check` green; crate `rdz-pos` / `com.rdz.pos`; `.env.example` for Firebase config |
| 2026-10-30 | Repo created | github.com/JosueRodz/RDZ_POS (private), `main` tracking `origin/main` |
| 2026-10-30 | M2 done | rusqlite (bundled) + `user_version` migrations; 11 tables incl. outbox with UNIQUE idempotency key; 25 Tauri commands (kv, sales, reversals, tabs, closeouts, catalog, staff+PIN sha256-salted, invoice_links exactly-once, outbox pending/mark_synced/mark_failed/summary with exp backoff 30s→15min cap, failed after 10 attempts); Firestore-shaped decimal-dollar payloads with full stamps; tabs/catalog coalesce pending outbox entries (last-write-wins), sales/reversals/closeouts dedupe on client UUID; paid tabs frozen; **31/31 cargo tests green**, no warnings |
| 2026-10-30 | M3 done | Firebase Auth terminal sign-in + `users/{uid}.companyId` resolution + CompanyInfo.taxes → session; Firestore emulator wiring (`VITE_USE_FIRESTORE_EMULATOR`); posStaff roster sync (offline-safe, PINs never synced — local per terminal, `UNSET_PIN` marker + `pinSet` flag); SessionGate boot (kv restore, staffId never persisted — PIN every launch, silent Firebase re-auth); LoginScreen + StaffGate PIN pad (verify/setup/confirm); dev-mode offline session seeds demo staff (Ana 1234 / Beto 2345); typed invoke wrappers (`lib/tauri.ts`); **33/33 cargo + 15/15 vitest green**, `vite build` green |
| 2026-10-30 | M4 done | Register flow end-to-end locally: catalog grid (category chips, ES/EN names, touch targets) → ItemDialog (qty, modifiers, note) → cart (qty ±, note edit) → tip quick % (0/10/15/20) → IVU breakdown from session taxes → PaymentDialog (cash tendered/change + quick-cash, card & ATH Móvil record-only notice) → `commitSale` (UUID = idempotency key = Firestore doc id, full stamps, single Rust transaction sale+items+outbox) → pending-sync badge via `outbox_summary`; dev-mode demo catalog seed (8 items); **21/21 vitest green** (commitSale stamps/totals/guards, sync badge offline flip), `vite build` green |
| 2026-10-30 | M5 done | `drainOutbox → Firestore setDoc` to `companies/{companyId}/{entityType}/{entityId}`, mark synced/failed, nudge from `commitSale`; worker badge status fixed (`synced === 0 && failed > 0 ? "offline"`), `startSyncWorker / stopSyncWorker / isSyncWorkerRunning`, stopped on `endTerminalSession`; emulator files `firebase.json` + `emulator/firestore.rules` + `scripts/emulator-roundtrip.mjs`; emulator launch workaround via `cmd /c` with Java 21 runtime; Firestore emulator round-trip verified on port 8090 because 8080 is occupied by unrelated Python process; **28/28 Vitest + `vite build` green**. Note: `firebase emulators:start` has no `--port`; emulator Java requires JDK 21+ with current firebase-tools v15.34.1. |
| 2026-10-30 | M7 invoice path done | Rust invoice sequence `INV{YYYYMMDD}-{####}` from SQLite kv, full UI-shaped invoice payload built from sale lines/taxes/totals, `invoice_sale` + `next_invoice_sequence` registered, exactly-once `posInvoiceLinks/{saleId}` with stable outbox idempotency key `posInvoiceLinks:{saleId}` to avoid global UNIQUE collision; TS wrapper `invoiceSale` added/nudged sync; Vitest added for exactly-once invoke path; EN/ES invoice labels added; Reports shows recent sales with invoice buttons, Register shows invoice action after a recorded sale; **36/36 cargo tests + 30/30 Vitest green**, `vite build` green |
| 2026-10-30 | M5 re-verified | Fresh emulator boot on port 8090 (`demo-rdzpos`) → `scripts/emulator-roundtrip.mjs` **PASS** twice (new doc write + retry reused same doc id, no double-book). Emulator processes stopped, `firebase-check.json`/`emulator-verify.log`/debug logs removed, `git status` clean. No source changes. |
| 2026-10-30 | M6 done | M6 shell screens implemented and wired: Catalog/Tabs/Closeout/Reversals/Reports/Settings under `src/app/...`; i18n EN/ES keys added for tab/closeout/reversal/report/settings labels; Catalog seeds dev-mode demo items and reads status/price; Tabs/Closeout/Reversals/Reports read typed invoke lists with localized rows and money totals; Settings shows session state, tax rates, language badge, and staff roster; App.tsx routes updated from stubs to real screens; **28/28 Vitest + `vite build` green** (TS unused import issues fixed). |
| 2026-10-30 | M8 docs done | README documents setup, Rust/TypeScript test commands, Vite build, emulator files, and links to docs; `pos-easy2bill-integration.md` adds proposed production `firestore.rules` pattern for `posSales`, `posInvoiceLinks`, and `counters/invoiceSequences` with company-scoped notes; all verified: **36/36 cargo tests + 30/30 Vitest green**, `vite build` green. No source/product behavior changed. |
| 2026-10-31 | Tab/table flow | Session/settings got a configurable fixed table count (`1-50`, default `12`); Register screen added Dine-in/Take-out mode controls, available numbered table buttons, active table card, and cart-to-tab sync. Dine-in payment is blocked until an open table is claimed; Take-out requires explicit mode selection before payment; table pay closes the tab as one sale linked to `tabId`. Added `src/lib/register/tabs.ts`, tab unit tests, EN/ES labels, and verified `36/36 Vitest` + `vite build` green. |
| 2026-10-31 | M6 localization + docs | `tableNumberFromLabel` localized displayed labels to Spanish `Meja {number}` without storing Spanish ids; Register hides table picker for takeout and requires explicit service mode before payment; proposed POS rules updated in `pos-easy2bill-integration.md` for all POS collections including `posTabs`; verified `36/36 cargo`, `36/36 Vitest`, and `vite build` green. |
| 2026-10-31 | ES localization pass | Spanish i18n strings cleaned: settings table-count labels, staff no-staff copy, dine-in/takeout service-mode copy, and tab/table rows now use Spanish wording while Firestore/tab ids stay English-stable; verified 36/36 Vitest, 36/36 cargo, vite build green. |
| 2026-10-31 | MESA wording pass | Switched Spanish table UI to action-style `MESA` wording (`Open MESA`, `Claim MESA`, `MESA {number}`, `Cobrar MESA`) and kept stable English tab ids; verified `36/36 Vitest` + `vite build` green. |
