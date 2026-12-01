# Kitchen Printing Plan (ESC/POS)

_Status: P1-P4 implemented and verified; all automated + manual checks pass_
_Created: 2026-11-05_
_Last updated: 2026-11-27_
_Companion docs: `pos-easy2bill-integration.md`, `closeout-plan.md`,
`implementation-progress.md`._

## 1. Purpose

Send kitchen tickets to a network ESC/POS printer when tabs are paid or fired,
and print a Z-report on request at register close. Printing must never block a
sale: jobs go through a durable local queue with retry, mirroring the outbox.

## 2. Current State (2026-11-26)

- `src-tauri/src/printing/escpos.rs` + `tcp.rs`: sanitize/wrap/byte render + TCP 9100 delivery with timeouts.
- `print_jobs` queue (V3 migration) + `commands/printing.rs`: enqueue/list/claim-next with backoff, reprint/cancel, per-terminal config in kv `printer:v1`.
- `src/lib/print/worker.ts` drains the queue from AppShell; Settings > Printing has config, Test Print, and queue UI.
- `src/lib/print/tickets.ts` + `kitchen.ts`: incremental `fired` flags, Send to Kitchen, auto-print unfired remainder on pay, Print Z from closeout history; `receipt` job kind end-to-end.
- Templates (`templates-plan.md` T1-T3) drive kitchen/receipt/report rendering; cashier shown by name.

## 3. Locked Decisions

| Topic | Decision |
|---|---|
| Transport | Network ESC/POS over TCP port 9100 first; USB deferred |
| Scope | Kitchen tickets + Z-report; customer receipts deferred |
| Triggers | Auto-print unfired lines when a tab is paid; "Send to Kitchen" button fires incrementally; no auto Z (manual button) |
| Firing model | Incremental: each cart line gets a `fired` flag; Send to Kitchen prints only unfired lines and marks them fired; paid tabs print only lines never fired |
| Stations | Single combined ticket in v1 (no kitchen/bar split) |
| Void tickets | No void printing; kitchen notified manually |
| Reliability | Durable `print_jobs` queue with status, attempts, backoff, and a reprint/cancel UI; sale and close flows never fail because of the printer |
| Text | Plain ASCII ESC/POS (init, bold, double-size header, cut); Spanish accents stripped ("Cafe", "Usted"); no images |
| Config | Settings > Printing (manager-only): host, port (default 9100), ticket width (42/32 chars), Test Print; stored in kv `printer:v1` per terminal |
| Auto-print toggle | Printing enabled only when a printer host is configured; no config = silent no-op queue |

## 4. Architecture

### 4.1 Rust

- `printing/escpos.rs`: `sanitize()` (accent map), `TicketLines` builder ->
  ESC/POS byte vec (ESC @ init, GS ! sizes, bold, 32/42-char rules, GS V cut).
- `printing/tcp.rs`: `send(host, port, bytes)` with connect + write timeouts
  using `TcpStream::connect_timeout` (resolve via `ToSocketAddrs`).
- `print_jobs` table: `id, kind ('kitchen'|'zreport'|'receipt'|'test'), text, status
  ('pending'|'sent'|'failed'|'canceled'), attempts, next_retry_at, last_error,
  ref_id, created_at`.
- Commands: `enqueue_print_job`, `list_print_jobs(status?)`,
  `print_claim_next()` (atomically marks a due pending job 'sending' and
  attempts TCP delivery; on success 'sent', on error 'failed' with
  outbox-style backoff via the shared `backoff_ms`), `reprint_print_job(id)`,
  `cancel_print_job(id)`.
- `CartLine` gains `fired: bool` (serde default false); tabs `lines_json`
  round-trips it; `sale_items` ignores it; Firestore payloads unchanged
  (field omitted from line_payload).

### 4.2 TypeScript

- `src/lib/print/worker.ts`: interval drain (same lifecycle as sync worker:
  start in AppShell when a printer host is configured, nudge after pay/send).
- `src/lib/print/tickets.ts`: pure builders — `kitchenTicket(tab, lines)`,
  `zReport(closeout, preview)` -> plain text (unit tested).
- Settings > Printing tab: config form (dirty-tracked like other sections),
  Test Print, queue list with status chips + Reprint/Cancel.
- Register: "Send to Kitchen" button (visible when the active tab has unfired
  lines); pay-tab flow enqueues the unfired remainder automatically.
- Closeout: "Print Z" button per history row (enqueues from stored record).

### 4.3 Ticket formats

Kitchen:
```
== Table 4 ==        (double size)
Marta · 05/11/2026 6:32 PM
#tab-3f2a
--------------------
2x Hamburguesa
   + Queso extra
   !! SIN CEBOLLA
1x Cafe
[NEW]               (course marker when refiring)
```
Z-report: business date, terminal, sales/reversal counts, totals per payment,
expected/counted/variance, invoice id, closing staff + time.

## 5. Phase Tracker

| Phase | Name | Status | Depends on | Deliverable |
|---|---|---|---|---|
| P1 | ESC/POS core + queue | Complete (verify) | - | escpos/tcp modules, print_jobs table + commands, sanitize + byte tests |
| P2 | Worker + Printing settings | Complete (verify) | P1 | print worker, Settings > Printing (config, test print, queue UI) |
| P3 | Kitchen + Z flows | Complete (verify) | P1, P2 | fired flags, Send to Kitchen, auto-print on pay, Print Z on closeout |
| P4 | Hardening + docs | Complete (verify) | P1-P3 | tests, build, docs closeout done; real-printer checklist remains manual |

## 6. Acceptance Criteria

- Paying a tab enqueues exactly one kitchen job containing only unfired lines;
  the worker delivers it when the printer is reachable and never blocks the
  sale.
- Send to Kitchen prints only new lines and marks them fired; a second press
  with no new lines is a no-op.
- Test Print reaches a real printer with bold header, correct rules, and cut.
- Failed jobs show in the queue with errors, retry with backoff, and support
  manual Reprint/Cancel.
- Z-report prints on demand from closeout history and matches the closeout
  record's numbers.
- No printer configured = everything still works; queue stays empty/no-op.

## 7. Test Matrix

- [x] sanitize(): accent map, control-char stripping, width wrap at 42/32.
- [x] escpos byte stream: init/header sizes/bold/cut present and ordered.
- [x] TCP send: unreachable host -> failed with backoff, not a panic.
- [x] Queue commands: claim atomicity, status transitions, reprint resets.
- [x] fired flag round-trips through tab lines_json; absent from Firestore
      payloads.
- [x] kitchenTicket/zReport builders: content, unfired-only filtering.
- [x] `npm test`, `cargo test --quiet`, `npm run build`.
- [x] Manual (2026-11-26 owner-verified): Test Print with bold header/rules/cut.
- [x] Manual (2026-11-26 owner-verified): kitchen happy path (Send to Kitchen + auto-print unfired remainder on pay, exactly one job, sale never blocks).
- [x] Manual (2026-11-26 owner-verified): unplug mid-print recovery (failed with backoff + error, Reprint/Cancel from queue UI).
- [x] Manual (2026-11-26 owner-verified): Z-report on demand matches closeout record.
- [x] Manual (2026-11-27 owner-verified): no-config no-op (host cleared → Send/pay/Print Z succeed, new jobs sit pending untouched, restore drains to sent).

## 8. Decision Log

| Date | Decision |
|---|---|
| 2026-11-05 | Network TCP 9100 first; USB deferred |
| 2026-11-05 | Kitchen tickets + Z-report only; receipts deferred |
| 2026-11-05 | Incremental firing via per-line `fired` flag; auto-print unfired remainder on pay |
| 2026-11-05 | No station split, no void printing in v1 |
| 2026-11-05 | Durable queue with backoff + reprint/cancel UI (outbox pattern) |
| 2026-11-05 | Manual Z print from closeout history |
| 2026-11-05 | Plain ASCII text, accents stripped; no bitmap rendering |
| 2026-11-05 | Config in Settings > Printing, per-terminal kv `printer:v1` |

## 9. Progress Log

| Date | Area | Status | Summary | Verification |
|---|---|---|---|---|
| 2026-11-05 | Plan | Done | Created printer plan with locked decisions | Document review |
| 2026-11-05 | P1 escpos core + queue | Done (verify) | `printing/escpos.rs` (sanitize accent map, wrap, ESC @ init / GS ! sizes / ESC E bold / GS V cut, pure-ASCII guarantee), `printing/tcp.rs` (connect+io timeouts), V3 migration `print_jobs` table, queue commands (enqueue/list/claim-next with outbox-style backoff/reprint/cancel/config), `CartLine.fired` flag (local-only), TS types + `pos` bindings | `cargo test` 73 passed; `npm test` 110 passed; `npm run build` passes |
| 2026-11-05 | P2 worker + settings | Done (verify) | `lib/print/worker.ts` (4s poll, claim-and-send, auto-stops when unconfigured, nudge on config/job change) wired into AppShell; Settings > Printing tab: host/port/width form (dirty-tracked), Test Print with status poll, print-queue list with status chips, attempts, errors, reprint/cancel | `npm test` 110 passed; `npm run build` passes |
| 2026-11-05 | P3 kitchen + Z flows | Done (verify) | `lib/print/tickets.ts` (kitchen + Z text builders, `unfiredLines`) with 4 tests; `lib/print/kitchen.ts` (`sendToKitchen` marks fired + syncs tab, `enqueueKitchenTicket`, `enqueueZReport`, `hasUnfiredLines`); Register: Send to Kitchen button (unfired only, refire marker) + auto-print unfired remainder on pay; Closeout: Print Z per history row; cart defaults `fired:false` | `cargo test` 73; `npm test` 114; `npm run build` passes |
| 2026-11-26 | P4 re-verify + docs | Done (verify) | Stale §2/§4-kind/§10 rewritten (receipt manual-print now live, stub text removed); automated battery re-run green; only manual hardware checklist remains | `cargo test` 81; `npm test` 124; `npm run build` passes |
| 2026-11-26 | P4 manual 1-4 | Done (verify) | Owner-verified on hardware: Test Print, kitchen happy path, unplug recovery, Z-report. Remains: no-config no-op check | Owner sign-off |
| 2026-11-27 | P4 manual 5 / closeout | Done (verify) | Owner-verified no-config no-op (clear host → Send/pay/Print Z succeed, jobs pending untouched, restore drains to sent). P1-P4 fully closed | Owner sign-off |

## 10. Risks and Follow-ups

- Cheap Chinese printers deviate from strict ESC/POS (code pages, init
  timing); the plain ASCII + basic-command choice minimizes this, but the
  manual checklist must run on the actual hardware.
- Hostname resolution is blocking; the worker calls it off the UI thread via
  the Tauri command runtime. A DNS-less IP-only config is recommended in the UI.
- Multiple printers (kitchen + bar) later: `print_jobs.kind` and a printer
  list per station are the natural extension point.
- Receipt printing (customer) and cash-drawer kick (`ESC p`): receipts are
  implemented as manual prints (Register pre-payment Bill + post-payment receipt,
  Reports per-sale reprint) via the same queue; cash-drawer kick remains deferred.
- If the WebView blocks raw TCP, fall back to a Rust-side command worker
  (already the plan: transport lives in Rust, TS only manages the queue).
