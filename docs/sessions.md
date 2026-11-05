# Session Log

## Session: 2026-11-05 18:50

### Work Performed
- **Connector (C1-C5 complete)** — `docs/connector-plan.md`: runtime Firebase config plumbing (`src/lib/connector/model.ts`, `persist.ts`, `discover.ts` init.json auto-discovery, `form.ts`, `errors.ts`), `firebase/config.ts` connector->env->null resolution, emulator-from-config in `profile.ts`, `SessionGate` applies saved connector, Settings > Connector tab (`ConnectorSection`, `BackendFormCard`, `AccountSection`), terminal sign-in lifecycle, first-run wizard in `LoginScreen`.
- **Closeout (K1-K4 complete)** — `docs/closeout-plan.md`: `lib/closeout/preview.ts` (expected-cash math, variance/threshold, `buildDailyInvoiceDraft`), `lib/closeout/terminal.ts` (kv float/tolerance), Rust `close_day` (atomic closeout + first-close Daily Summary Invoice + per-sale links, open-tab guard, idempotent), rebuilt `CloseoutScreen`, Close nav. Removed per-sale invoices (Register panel, Reports action, deleted `invoiceSale.ts`); Reports shows Invoiced/Pending close.
- **Polish** — rebuilt `ReversalsScreen` (filter chips, type badges, reasons); Reports demo gated to dev mode + wider invoice-link loading; extracted `lib/reservations/status.ts` overdue helper + tests; deleted stale StaffScreen.bak.
- **Printer plan (P1-P2 complete)** — `docs/printer-plan.md`: `printing/escpos.rs` (sanitize, wrap, ESC/POS byte render + cut), `printing/tcp.rs` (TCP 9100 with timeouts), V3 migration `print_jobs` table, `commands/printing.rs` queue (enqueue/list/claim-next w/ backoff/reprint/cancel/config), `CartLine.fired` flag, `lib/print/worker.ts` + AppShell wiring, Settings > Printing tab (config, Test Print, queue UI).
- Emulator roundtrip extended to all outbox routes incl. Daily Summary Invoice + connector read contract (16 checks PASS). Fixed an outbox-route bug: `invoices` entity type was missing from the worker map.
- Verification at close: `cargo test` 73, `npm test` 110, `npm run build` passes, `npm run test:emulator` 16/16.

### Open Items
- **Printer P3** — wire kitchen + Z flows: "Send to Kitchen" button (incremental `fired`), auto-print unfired lines on tab pay, "Print Z" button on closeout history, ticket builders in `lib/print/tickets.ts`.
- **Printer P4** — hardening + docs; real-printer checklist (needs hardware).
- Manual QA sign-offs owed by user: `ui-wiring-plan.md` §9 checklist, connector live sign-in, close-flow QA.
- Cross-repo / deferred: port production Firestore rules to Easy2Bill repo; ESC/POS receipt + cash-drawer kick; auto-updater; i18n coverage for newer screens (English-only).

---
