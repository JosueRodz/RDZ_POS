# RDZ POS — Implementation Decisions (for the POS implementation plan)

**Date:** 2026-12-21 · **Status:** owner decisions locked in the Easy2Bill clarification rounds (spec §10–§11)
**Source of truth:** `Easy2Bill/docs/easy2bill-implementation-spec_12-21-26.md` (§3 locations, §4 pairing/rules, §5 pricing/entitlement, §6 MCP, §7 migration, §8 shared contract, §10–§11 decisions)
**Companion context:** `docs/pos-multi-location-and-easy2bill-schema.md` (current-state schema; its §6 recipe is partly superseded by the decisions below)

This document extracts every POS-relevant decision from the Easy2Bill spec so the POS implementation plan can be written separately without re-litigating them. Items marked **OPEN** still need a decision inside the POS plan session — they are listed in §9, not pre-decided here.

---

## 1. Identity, pairing & terminal credential

- **Owner-first location creation.** The owner creates the location registry entry in Easy2Bill (name, address, timezone) and generates the pairing code there. The POS never creates registry entries.
- **Pairing code:** 6-digit numeric, single-use, ~10-minute expiry, **5 attempts then burned**. Owner generates a fresh code if it burns out.
- **Credential flow (exchange endpoint + custom token):** pairing code → long-lived opaque terminal token held only by the POS → POS exchanges it via an Easy2Bill endpoint for a short-lived Firebase custom token carrying `{companyId, locationId, terminalId, kind: 'terminal'}` → POS uses it for Firestore writes. No service-account key ever leaves the server.
- **Credential lifetime: until revoked.** No expiry. Revocation is server-side (POS page lists terminals with last sync + revoke); a revoked credential fails exchange immediately.
- **One terminal per location.** An extra terminal requires its own location (and, beyond the included count, an extra-location add-on — see §5).
- Pairing beyond the entitled location count is **blocked** (error surfaced in POS, not a silent queue).

**POS-side obligations:** store the opaque token in local kv/SQLite only (never in docs/logs), exchange proactively before custom-token expiry, retry once on auth failure after re-exchange, and treat exchange denial (revoked) as a terminal-locked state with a clear screen.

## 2. Locations & identity

- **Registry doc IDs stay `loc-{uuid}`** — existing stamped values on historical docs remain valid; backfilled entries get placeholder names ("Location 1", …) that the owner renames in Easy2Bill. No rewriting of historical `locationId` stamps.
- **Per-location timezone** on the registry entry (default `America/Puerto_Rico`, owner-editable). Business-date logic (sales "today", closeout day boundaries, report ranges) evaluates in the location's timezone; the terminal stamps `businessDate` accordingly.
- Backfilled locations come from distinct stamped `locationId`/`terminalId` pairs in existing POS data. **Catalog/inventory/settings assign to the primary location only** (first/backfilled primary); other locations start empty.
- Location is a first-class entity, **not a client**. Clients are real customers only.

## 3. Firestore layout changes (POS writer impact)

Operational POS collections move **under the location path**:

```
companies/{companyId}/locations/{locationId}/posSales
companies/{companyId}/locations/{locationId}/posTabs
companies/{companyId}/locations/{locationId}/posCloseouts
companies/{companyId}/locations/{locationId}/posInventory
companies/{companyId}/locations/{locationId}/posReservations
companies/{companyId}/locations/{locationId}/posCatalog
companies/{companyId}/locations/{locationId}/posRecipes
companies/{companyId}/locations/{locationId}/posStockMovements
companies/{companyId}/locations/{locationId}/posPendingReceivings
companies/{companyId}/locations/{locationId}/posSettings/{doc}   (per-location settings)
```

Shared at company level (unchanged path): `posStaff` (roster; PIN hashes never sync), `clients`, `customVendors`, `expenseCategories`, company profile/taxes.

**POS-side obligations:**
- Route outbox writes to the per-location paths (entity type → `locations/{ownLocationId}/{collection}`); a terminal only ever writes **its own** location.
- Local SQLite: singleton tables (`catalog_items`, `inventory_items`, `recipes`, `categories`, settings kv) gain/are scoped by `location_id` per the companion schema doc §6 — exact migration approach is a POS-plan decision (§9).
- Inventory quantity: with one terminal per location, absolute quantity last-write-wins is safe *within* a location; whether POS derives quantity from the movement ledger or keeps the absolute doc is a POS-plan decision (§9).
- Pending receivings inbox reads/writes move under the terminal's location path (the confirm flow itself is unchanged: manager PIN → stock movements + expense, status pushed back).

## 4. Posting contract (POS → Easy2Bill financials)

- **Daily summary invoices:** POS keeps minting invoice numbers at closeout (deterministic, idempotent on re-close; delta invoices on re-close, exactly-once via `posInvoiceLinks`). New end-state fields: `clientId: null`, `clientName: null`, `type: 'daily-summary'`, `locationId`, `locationName`, `source: 'pos'`, `status: 'paid'`. The legacy picked-client (`invoiceClient` setting) is retired for summaries.
- **COGS / waste / receiving expenses:** company-level `expenses`, tagged `locationId`, `source: 'pos'`, decimal dollars (existing convention), full scope tuple stamped (`companyId, userId, staffId, terminalId, locationId`).
- **Shared conventions unchanged:** client UUID = doc id = idempotency key; local-first outbox (`drainOutbox` → Firestore); MCP is never the sync mechanism and MCP agent tokens are out of scope for the POS app.

## 5. Entitlement lease & plan boundaries (POS enforcement)

- **Lease:** signed entitlement lease, refreshed on sync; POS enforces **read-only / no new sales past `validUntil`**, with a clock-rollback guard (persisted max-seen timestamp). **Lease validity runs until period end** (no short cap) — a terminal may keep selling offline until the subscription/trial period ends.
- **POS banner on expiry approach is POS-side** (Easy2Bill shows its own banner; email notifications deferred — banner-only in v1 on the Easy2Bill side).
- **Location limits by plan:** 1 location included in every tier (trial bundle, POS-only $25, Bundle $35); +$10/mo per extra location. Pairing beyond the entitled count is blocked.
- **Trial:** during the one-per-user 30-day trial the POS bundle is free with 1 location. POS-only ($25, paid) has **no trial of its own** and becomes purchasable after trial end.
- **POS-only plan ($25)** does not change terminal behavior: selling, sync, receivings, and local reports continue; Easy2Bill-side financials become read-only with all generated reports blocked (Easy2Bill-side enforcement, §11 of the Easy2Bill spec degrades gracefully — terminals are unaffected except lease expiry).

## 6. Security rules obligations (POS must conform)

- Terminal writes are validated by **credential claims**, never by client-supplied `locationId` alone.
- **Allowed for a terminal credential:** write its own location's POS operational collections; write daily-summary invoices + its own COGS/waste/receiving expense postings (tagged `locationId`, `source: 'pos'`); read company profile/taxes, `clients` (legacy picker only), `posStaff` roster, pending receivings.
- **Denied:** other locations' data, all other expenses, billing, agent keys, super-admin, the personal segment.
- Staff have no web logins; cashier PIN flow is unchanged and stays terminal-local.

## 7. MCP boundary (POS is a consumer, not a participant)

- POS app does **not** use MCP agent tokens (out of scope, Easy2Bill spec §8). MCP agents interact with POS data only through Easy2Bill's server-side tools.
- `posStaff` (PIN hashes) and `posInvoiceLinks` are **permanently blocked** for agents.
- Agent-submitted pending receivings (`write:posReceiving`) land in the pending inbox; the POS manager confirm flow is unchanged and remains the only path into stock/expense.
- POS-only subscribers' agent keys get POS-domain tools only (sales summaries, closeouts, low stock, reservations, submit-receiving) — enforced server-side in Easy2Bill; the POS app needs no change for this boundary beyond continuing to reject non-POS writes by claim.

## 8. Migration sequencing (big-bang)

1. Easy2Bill deploys merged rules (both old and new paths briefly? — **no**: big-bang means backfill first, then rules + POS release together; see Easy2Bill spec §10.20 as amended by the big-bang decision).
2. Backfill CLI (Easy2Bill side, dry-run first, per company): builds the location registry from stamped IDs, assigns unstamped singleton collections to the primary location, moves transactional collections under location paths, normalizes summary invoices (`clientId: null` + type/location/source fields).
3. POS release switches writers to per-location paths in the same window. Stale terminals keep selling local-first (outbox queues locally) and sync resumes after update — **forced-update handling in POS is a POS-plan item** (§9).
4. Acceptance checks (both sides): pairing beyond limit blocked; expired lease cannot sell; re-close posts delta only, exactly once; queued outbox drains after upgrade; location P&L reconciles to consolidated (Easy2Bill-side).

## 9. OPEN items for the POS implementation plan session

> **Resolved 2026-12-23** in the POS spec Q&A session — all seven items decided; see `rdz-pos-implementation-spec_12-21-26.md` §9 (decision log) for the authoritative outcomes. Kept below for provenance.

These were explicitly left for the separate POS plan — decide them there, don't guess:

1. **Local schema migration:** how `location_id` is added to singleton tables (`catalog_items`, `inventory_items`, `recipes`, `categories`, settings kv, `reservations`, `print_jobs`) — new column + backfill vs. per-location databases vs. kv namespacing.
2. **Inventory quantity model:** derive from movement ledger vs. keep absolute per-location item docs (safe now that it's one terminal per location).
3. **`posInvoiceLinks` placement:** Easy2Bill §3.2 lists operational collections under the location; `posInvoiceLinks` is omitted there but named in §8. Confirm per-location vs company-level and align both specs (§8 shared contract = POS §7 by reference — a POS companion spec file still needs to exist under that name/section).
4. **Lease signing:** algorithm + key distribution for the signed entitlement lease (payload fields beyond `validUntil`: plan, locationLimit, companyId), and where the POS verifies it (exchange response vs. sync payload).
5. **Stale-terminal handling:** minimum-version gate on exchange (update-required response) vs. natural outbox drain after manual update; user-facing copy.
6. **First-run UX:** location binding step replaces `ensureTerminalIds()` minting (picker from paired locations, kv storage, validation against registry at sign-in) — detailed flow design.
7. **Settings split:** `posSettings/settings` (company singleton) → per-location docs: which keys are per-location vs. company-wide (taxes/profile mirrors stay company-level per §3.2).

## 10. Explicit non-goals / unchanged

- Easy2Bill UI never displays the POS menu/catalog; POS remains the only writer of operational data.
- No API bridge, no sync pipeline, no second database — one Firestore DB, POS writes directly via outbox.
- POS local reports/Z/closeout screens remain terminal-local operational views (Easy2Bill's "no generated reports" rule for POS-only governs Easy2Bill surfaces, not the till).
- Staff PINs never sync; roster sync direction unchanged.
