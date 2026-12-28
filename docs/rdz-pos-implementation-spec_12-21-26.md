# RDZ POS — Implementation Spec (POS App)

Audience: OpenCode, building in the RDZ POS repo (Tauri v2 + React 19 + SQLite + Firebase; v0.3.0 as built).
Companion doc: `easy2bill-implementation-spec.md` (web app + MCP server). Shared contract: §7 of this doc = §8 of the Easy2Bill doc — keep them in sync.
Decisions locked 2026-12-20/21; §9 OPEN items + contradictions resolved 2026-12-23 (see §9 decision log).

## 1. Product model

- POS = operations: what sold, what's in stock. Easy2Bill = financials: P&L, reports, invoicing. The POS does not provide real financial reports; that is the bundle's added value.
- POS is a subscription bundle paired with the customer's Easy2Bill **business book**. It is not a standalone style. One terminal per location; extra terminal = extra location.
- Offline-first operation with later sync is a hard requirement. Local-first writes: SQLite commit + outbox row in the same transaction; sync worker drains to Firestore; client UUID = doc id = idempotency key; retries never double-book.
- One backend, one Firestore DB, one company record per book segment. No API bridge, no sync pipeline, no second database. POS is the only writer of POS operational data. MCP is an agent interface, never the sync mechanism. MCP agent tokens are out of scope for the POS app — its connector handles Firebase project + terminal auth only.

## 2. Terminal identity and pairing

- Replace install-minted random `loc-`/`term-` UUIDs as the source of truth: terminal identity comes from **pairing**.
- Flow: owner generates a short, single-use pairing code in the Easy2Bill POS page, bound to a chosen location. POS connector accepts the code and exchanges it for a scoped terminal credential bound to company + location + terminal. Owner password never lives on the register.
- UX (locked 2026-12-23): fresh install opens on a **pairing-code wizard** (Advanced keeps account/connector sign-in for legacy recovery); revoked/expired terminals **re-pair from Settings → System**. Token stored in **SQLite kv** for v1 (never logged; OS-keychain migration is a possible follow-up). Exchange failures (revoked) → terminal-locked re-pair state.
- Persist bound `companyId`, `locationId`, `terminalId`, and credential in local storage; stamp every transactional record with the scope tuple (company/user/staff/terminal/location).
- Credential scope: write this location's POS collections + daily summary invoice/`posInvoiceLinks` + its own COGS/waste/receiving expense postings (tagged `locationId`, `source: pos`); read company profile/taxes, clients, staff roster, pending receivings. Nothing else.
- Revoked/expired credential: POS surfaces a clear re-pair state; local data is preserved, sync pauses, no data loss.
- Backfill: existing installs keep their stamped IDs until paired; pairing binds the install to the registry location (Easy2Bill side backfills registry entries from stamped IDs).

## 3. Data and sync

### 3.1 Firestore layout (target)
- Operational collections under the location: `companies/{companyId}/locations/{locationId}/posSales`, `posTabs`, `posCloseouts`, `posInventory`, `posReservations`, `posCatalog`, `posRecipes`, `posStockMovements`, `posPendingReceivings`, `posInvoiceLinks`, `posSettings` (per-location settings — replaces the company-wide singleton). `posInvoiceLinks` is per-location (locked 2026-12-23, §9).
- Shared company-level: business profile/taxes (read-only mirror; POS tax edits push via `posSettings`), `clients` (read, for invoice client pick), `posStaff` roster.
- Financial postings to company level, tagged `locationId` + `locationName` + `source: pos`: daily summary invoice at closeout, COGS/waste/receiving expenses. Summary invoice has no client; `type: daily-summary`; delta invoices on re-close; exactly-once via `posInvoiceLinks` (one link row per sale).
- Append-only ledgers (sales, reversals, closeouts, stock movements, invoice links) stay create-only. Tabs mutable until paid/voided/cancelled, then frozen.
- Payload conventions: decimal dollars in Firestore, integer cents locally; transactional payloads stamp the full scope tuple.

### 3.2 Menu/catalog
- Menu lives in the POS app per location; edited in the POS only.
- `posCatalog` keeps syncing to Firestore (backup/restore + MCP `read:posCatalog`). Easy2Bill UI never displays it. Do not build catalog pull/editing into Easy2Bill.
- Inbound pull paths only: staff roster, company profile/taxes, clients, pending receivings. Catalog/inventory/settings are outbound-only (one terminal per location — no cross-terminal merge needed).

### 3.3 Inventory
- Per location. **Quantity stays absolute** on the item doc (local + `posInventory`), last-write-wins is safe with one terminal per location (locked 2026-12-23 — supersedes the earlier derive-from-ledger direction); stock movements remain the audit/COGS ledger.
- COGS posts to Easy2Bill expenses tagged `locationId`. Receiving confirmations create stock movements + expense; linked receivings prevent COGS double-counting (agent-submitted receivings land as pending; manager PIN confirms in POS before stock/expense land).
- Still open from inventory design: count cadence, fixed waste-reason codes vs free text, who can count/log waste (verify current gating).

### 3.4 Staff and PINs
- Staff are POS-app users/roles; no web logins. Roster managed in the POS app only.
- **PINs stay terminal-local — never sync** (locked 2026-12-23, supersedes the earlier company-wide PIN-sync direction): hashes live only in the terminal's SQLite; `posStaff` carries roster fields only (name/role/active). A staff member moving locations re-sets their PIN via a manager at the new terminal.
- Locally deleted staff IDs stay suppressed on roster pull (existing kv behavior).

## 4. Entitlement and expiry

- POS runs on a signed entitlement lease from Easy2Bill, refreshed on sync, checked at launch and shift open.
- **Lease signing (locked 2026-12-23): Ed25519.** Easy2Bill signs `{companyId, plan, locationLimit, validUntil, issuedAt}`; POS verifies offline with a baked-in public key (same pattern as the updater pubkey). Delivered with the exchange/sync refresh; no shared secret in the binary.
- Past valid-until (trial/subscription expiry): **total freeze** (locked 2026-12-23) — no new sales, no paying/refunding/voiding existing tabs, no move/merge, no closeout; reports/export and subscribe/unlock flows remain available. Never allow finish-tabs/closeout-then-lock (never closing out would keep the app free forever).
- Clock-rollback guard: persist last-seen timestamp; reject lease checks against a rolled-back clock.
- Expiry notifications in POS at 7/3/1 days (manager-visible banner). Paying refreshes the lease and unlocks without data loss.
- Trial: 30 days, one per user ever (Easy2Bill-enforced), bundle trial includes 1 location.
- **Timezone (locked 2026-12-23):** the paired location's timezone (registry, default `America/Puerto_Rico`, cached in kv at pairing/refresh) governs POS report ranges, closeout `businessDate`, and the Z-report day — everywhere. Sale `createdAt` stays UTC ISO.

## 5. Reporting boundary

As built (v0.3.0 + follow-ups): Reports → Ventas, Reports → Costos, Close Register/Z — local terminal DB only, preset ranges (Today / Last 7 / Last 30 / This month), CSV export. Gross sales includes tax + tip; refunds net only at closeout.
- **Reports (Ventas + Costos) is manager-only as a whole** (locked 2026-12-23; shipped): nav hidden for cashiers and the `/reports` route is manager-gated (direct-URL redirect). This supersedes the earlier split-gate direction (Ventas open / Costos PIN-gated).
- Close Register + Z-report remain available to all roles (their nav entries are not manager-gated).
- No P&L, balance sheet, tax-declaration report, or cross-location consolidation in the POS — that is Easy2Bill's job from synced data.
- Receipts use the customer's own logo — **logo printing is in v1 scope** (locked 2026-12-23): customer logo upload in Printing settings + ESC/POS raster on receipts; never RDZ branding/mascot. Kitchen tickets logo-free. No QR on tickets.

## 6. Settings (decided 2026-12-08)

- Four pill-tab sections: General, Register (tables/payments/taxes), Printing (printer/templates), System (sync/backup/updates/connection; raw backend config under Advanced).
- Print queue visible to all roles via header printer icon with failed-job badge; printer config/templates manager-only. Nothing else opens to cashiers.
- Menu categories live in Inventory. Explicit save with unsaved-changes warning and real last-saved indicator. Tax components editable in POS.
- **Settings split (locked 2026-12-23):** per-location `posSettings` carries operational keys (tableCount, payment methods, date format, receipt footer/templates); tax rates + business-profile mirror stay **company-level** at companies/{companyId} (POS tax edits push there as today).

## 7. Shared contract with Easy2Bill

- Easy2Bill provides: pairing codes + terminal credentials, entitlement lease, profile/taxes mirror, clients read, pending-receivings inbox, locations registry.
- POS provides: per-location operational collections (incl. per-location `posInvoiceLinks`), closeout summary invoices, COGS/waste expenses, catalog sync, staff roster sync (PINs **terminal-local, never synced**), last-sync heartbeat for the POS page dashboard.
- Shared reference data (profile/taxes, vendors/categories, clients, staff) is company-level; menu, inventory, sales, financials are per-location. Financial separation comes from the `locationId` tag, not duplicated lists.

## 8. Build order

1. Pairing flow (first-run wizard + Settings re-pair) + bound identity persistence (token in SQLite kv) + credential-scoped sync; re-pair state. Connector Advanced remains for backend config (project/emulator/API base URL); password auth is removed (locked 2026-12-28). **Done 2026-12-28** (POS side): pairing wizard (companyId + 6-digit code), token exchange → custom-token session with boot exchange + 10-min-before-expiry refresh timer, offline-tolerant boot, dedicated revoked-terminal locked screen, Settings pairing panel (status/Re-pair/Unpair), password auth removed everywhere, legacy sessions force re-pair at upgrade. Lease stored raw (verification is step 4). Easy2Bill must display the Company ID on its POS page for owners to copy (owner-side follow-up).
2. Move sync paths to per-location collections (incl. `posInvoiceLinks`) + per-location `posSettings` ops keys (taxes stay company-level); summary invoice/COGS tagging (`locationId`, `locationName`, `source: pos`, no client, `type: daily-summary`). **Done 2026-12-28** (POS side): outbox routes operational collections under `locations/{locationId}/` (payload `locationId` wins when draining queued entries; roster/invoices/expenses stay company-level), `posSettings` per-location by path, pending-receivings dual-read/dual-push during transition, `locationName` read from the registry doc at pairing and kv-cached, summary invoices stamp `clientId/clientName: null` + `locationName` + `source: 'pos'` (invoice-client picker retired), COGS/waste/receiving expenses tagged `locationId`/`locationName`/`source: 'pos'`. Master-data payloads carry no new stamps (path-only, locked).
3. Local DB: **implicit binding** — singleton tables stay unscoped (the DB belongs to the paired location); re-pairing to a different location triggers a wipe-or-keep prompt. No `location_id` column migration. **Done 2026-12-28:** `beginPairing` detects location change + existing business data and prompts (full-reset wipe via `wipe_business_data`, kv/session preserved) in both the first-run wizard and Settings re-pair.
4. Entitlement: Ed25519 lease verify (baked pubkey), refresh on sync, expiry banners (7/3/1), **total-freeze** read-only enforcement, clock-rollback guard. Location timezone applied to report ranges + businessDate + Z day. **Done 2026-12-28 (POS side):** `verifyLeaseToken` via WebCrypto with kid→PEM map (`LEASE_PUBLIC_KEYS`, owner to fill the production PEM from the setup script; `VITE_LEASE_PUBLIC_KEY_PEM` overrides for dev) — unknown kid = no freeze; max-seen-timestamp rollback guard; gates on open/pay/void/discard/move/merge/refund/closeout/kitchen-fire/print-bill/count-posting (receipt/Z reprints allowed); banners (warnings manager-only, expired for all); location tz from the registry doc drives report ranges/trend buckets and closeout `businessDate`/bounds.
5. Customer receipt logo: upload in Printing settings + ESC/POS raster on receipts (kitchen tickets stay logo-free).
6. Inventory: keep absolute quantity per location (no derivation rebuild), movements remain the ledger.
7. Acceptance checks: paired terminal cannot write another location; unpaired/revoked terminal preserves local data and re-pairs from Settings; expired lease totally freezes transactional actions offline and unlocks on payment/refresh; closeout posts exactly one summary invoice per day (deltas on re-close) with `clientId: null`; cashier cannot see Reports (Ventas or Costos); stale pre-pairing terminal drains its queued outbox to the new paths after updating; PINs remain per-terminal (set independently at each location).

## 9. Resolved decisions log (2026-12-23 Q&A — decisions-doc §9 OPEN items)

1. **Local schema (§9.1): implicit binding.** One terminal = one location; singleton tables stay unscoped. Re-pair to a different location → wipe-or-keep prompt.
2. **Inventory quantity (§9.2): absolute stays.** Item-doc quantity is source of truth; movements are audit/COGS only.
3. **`posInvoiceLinks` (§9.3): per-location**, under the location path with other operational collections.
4. **Lease signing (§9.4): Ed25519**, baked pubkey in POS, payload `{companyId, plan, locationLimit, validUntil, issuedAt}`, delivered at exchange/refresh, verified offline.
5. **Stale terminals (§9.5): natural drain.** No version gate; updater prompts the update, queued outbox drains to new paths after upgrade.
6. **First-run UX (§9.6): pairing wizard at first run** (Advanced = legacy account/connector), re-pair from Settings → System; token in **SQLite kv** for v1.
7. **Settings split (§9.7): ops per-location, taxes company.** tableCount/payment methods/date format/receipt footer+templates per-location; taxes + profile mirror company-level.
8. **PINs (§3.4 contradiction): terminal-local, never sync.** Spec §3.4 corrected; decisions doc §6/§10 stand.
9. **Reports gating (§5 contradiction): whole Reports manager-only** (shipped). Ventas-open split-gate direction superseded.
10. **Expiry edges (§4): total freeze** — pay/refund/void/move/merge/closeout all blocked past `validUntil`; reports/export/subscribe remain.
11. **Timezone (§2): everywhere** — location tz governs POS ranges, `businessDate`, and Z day; `createdAt` stays UTC.
12. **Receipt logo (§5): in v1** — customer logo upload + raster print; RDZ branding/QR never on tickets.
