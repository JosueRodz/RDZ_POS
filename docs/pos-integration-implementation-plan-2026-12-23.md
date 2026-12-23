# POS Integration — Implementation Plan

**Date:** 2026-12-23 · **Status:** plan derived from locked documentation; no implementation started on the POS phases yet
**Source of truth:** `Easy2Bill/docs/easy2bill-implementation-spec_12-21-26.md` (§§1–11, incl. decisions §10–§11)
**POS-side decisions:** `docs/pos-implementation-decisions-2026-12-21.md` · **Current-state schema:** `docs/pos-multi-location-and-easy2bill-schema.md`
**Repos/branches:** Easy2Bill → `pos-integration` (created 2026-12-21 from `58fdf1c`; `main` frozen, prod rolls out from `main` only) · RDZ POS → its own repo/branch · MCP server → `easy2bill-mcp` repo
**Standing rules:** no push/deploy of any phase without explicit owner consent; Firestore rules deploy only from the Easy2Bill repo's `firestore.rules` (single source of truth).

---

## 0. Product model in one paragraph

One Easy2Bill account, **two book styles only — Personal and Business** — each a separate sealed `companies/{companyId}` record (`bookType`), single-owner, one active at a time, switchable any time except while the POS bundle is active. **POS is not a style**: it's a subscription bundle on the Business book. POS = operations, Easy2Bill = financials. Data never mixes across styles; nothing is ever converted between segments.

Plans (all include MCP access, plan-scoped):

| Plan | Price | Books | POS | Reports/P&L |
|---|---|---|---|---|
| Trial (per user, once, 30d) | free | both (chosen segment active) | bundle free, 1 location | full |
| Business-only | $15/mo · $165/yr | business + personal full | — | full |
| **POS-only** | **$25/mo · $275/yr** (+$10/extra loc) | both **read-only** | full ops, 1 location incl. | **none** (all generated reports blocked) |
| Bundle | $35/mo · $385/yr (+$10/extra loc) | business + personal full | full ops, 1 location incl. | full |

Extra locations: always a $10/mo quantity item. POS-only is purchasable **after trial only**. Downgrades take effect at period end. Stripe item mechanics (swap vs. keep-item, proration) are deferred to a separate Stripe plan (§9 below).

---

## Phase 0 — Platform foundation (in flight, Easy2Bill repo)

Current uncommitted working-tree state on `pos-integration` must land first, as its own reviewed commit(s), before POS phases build on it:

- Next.js **15.2.9 → 16.5.3** + React **19.3.1** (Turbopack build; `serverExternalPackages` for `firebase-admin`; CSS dangling-selector fix in `landing-redesign.css`)
- `middleware.ts` → **`proxy.ts`** (Node runtime; verified: auth gate 401s correctly, `/dashboard` redirect intact)
- ESLint → **Biome 2.6.11** (223 packages removed; 532-warning backlog preserved as ratchet — includes 5 real Rules-of-Hooks violations to fix as a separate change)
- Exit criteria: typecheck/lint/tests/build green (already verified locally), owner commits, App Hosting test deploy of the branch succeeds (Next 16 adapter risk — verify on a non-prod backend before any `main` merge).

## Phase 1 — Segment model (Easy2Bill)

Spec §2 + decisions §10.1–10.7, §10.30 (MCP side in Phase 6).

- **Data:** `users/{uid}` gains `activeCompanyId`, `segments: {personal?, business?}`, `trial: {startedAt, endsAt, used}`. `companies/{companyId}` gains `bookType: 'personal'|'business'`. Legacy `users.companyId` kept in sync as the active-company mirror during transition.
- **Signup:** existing mode toggle writes the first segment's `bookType` (already wired for `uiMode`; replace with segment creation). Second segment is created **empty on first switch**.
- **Migration prompt** at next login for existing accounts: preselect from current `uiMode` (personal → Personal, else Business), user-confirmable; current company becomes that segment. Prompt states data stays separate per style.
- **Trial migration:** carry over remaining time (mid-trial `endsAt` moves to user level); expired stays expired (`used: true`); paid/exempt unchanged. Dummy/exempt mechanism verified before enforcement (spec §5).
- **Switcher:** active style displayed in header; toggle in Settings → Account (admin/owner only, confirm-first). Switch = write `activeCompanyId` → **hard reload** to `/dashboard`.
- **Rules:** user sessions may access **only the active segment's company** (`activeCompanyId` check replaces/augments `hasCompanyAccess`). Inactive segment is sealed at the database for browser sessions.
- **UI gating:** Personal = ingresos/gastos labels, no projects/time/locations/POS. Business = full suite; POS sections only when bundle entitled. Block Personal switch while bundle active until **period end** (not merely on cancel request).
- Exit criteria: switch hides the other segment everywhere in UI; hard reload lands populated (no stale-null-role class bugs); existing-account prompt + trial carryover verified.

## Phase 2 — Locations registry + POS page (read-only)

Easy2Bill spec §3.1–3.2, §3.4 (v1).

- **`companies/{companyId}/locations/{locationId}`**: `name, address, active, terminalId, lastSyncAt, pairedAt, timezone` (default `America/Puerto_Rico`). Doc IDs keep existing `loc-{uuid}` stamps for backfilled entries; owners rename placeholders in the POS page.
- **Owner-first creation:** location created in Easy2Bill POS page (name/address/tz), then pairing code generated for it (Phase 3). Terminals never create registry entries.
- **POS page (v1, read-only):** consolidated totals + one card per location (sales today per location tz, closeout status/variance, low stock, reservations, terminal last sync). Location detail: summary invoices + expenses for that location. **No POS menu/catalog display; Easy2Bill never edits POS operational data.**
- POS page hidden unless bundle-or-POS-only entitled (trial incl., 1 location). For POS-only accounts: no location P&L (all generated reports blocked, §11).
- Exit criteria: backfilled registry renders in POS page; per-location cards reconcile to consolidated totals.

## Phase 3 — Pairing, terminal credential & rules hardening

Easy2Bill spec §4 + POS decisions doc §§1, 6.

- **Flow:** owner generates single-use **6-digit** code in POS page (bound to a chosen location, ~10-min expiry, **5 attempts then burned**) → POS first-run enters code → exchange endpoint issues long-lived opaque terminal token (held only by POS) → POS exchanges token for short-lived Firebase custom token `{companyId, locationId, terminalId, kind:'terminal'}` → Firestore writes under custom-token auth.
- **Credential lifetime:** until revoked. POS page lists terminals (last sync) with per-terminal revoke — instant (exchange fails thereafter).
- **Rules:** validate claims, never trust client-stamped `locationId`. Terminal allow-list: write own location's operational collections + daily-summary invoices/`posInvoiceLinks` + own COGS/waste/receiving expenses (`locationId`, `source:'pos'`); read company profile/taxes, clients (legacy picker), `posStaff` roster, pending receivings. Denied: other locations, other expenses, billing, agent keys, super-admin, personal segment.
- **POS-side:** replace `ensureTerminalIds()` minting for new installs with registry binding (picker from paired locations, kv storage, validation at sign-in); existing installs keep their `loc-{uuid}`/`term-{uuid}` and bind during migration.
- Exit criteria: unpaired terminal cannot write; wrong-location claim denied by rules; revoked terminal fails exchange immediately; pairing beyond entitled location count blocked.

## Phase 4 — Stripe items, checkout & entitlement derivation

Easy2Bill spec §5/§11. Mechanics deferred to a separate Stripe plan — this phase implements the agreed shape:

- **Catalog (test mode first, script-created, idempotent by lookup key):** base $15/mo + $165/yr (existing), bundle add-on $20/mo + $220/yr, POS-only $25/mo + $275/yr, extra-location $10/mo (quantity item). Itemized single subscription per segment; entitlement derived from items present (`posOnly` XOR base+bundle XOR base-only).
- **Checkout:** plan-aware line items (Business / POS-only / Bundle × monthly/annual + extra-location quantity). Existing subscribers are rejected to the change endpoint, never double-subscribed.
- **Change endpoint (app-side):** subscriptions.update with item swaps + proration for upgrades (immediate); downgrades scheduled at period end (subscription schedule). Billing Portal remains for payment method/cancel/invoices only.
- **Webhook:** derive `plan`, `posBundle`, `extraLocations`, monthly-equivalent `pricePerMonth`, `currentPeriodEnd`, `stripePriceIds[]` from subscription items on every relevant event; `subscription.deleted` clears plan. Trial-once-per-user enforced app-side (user trial record, §Phase 1), never via Stripe trials.
- **Entitlement record** on the company (derived from trial state + active Stripe items) is what rules/UI/MCP read — never raw Stripe payloads at request time.
- Exit criteria: test-mode checkout→webhook→entitlement round-trip for all three plans + extra-location quantity; upgrade prorates; downgrade schedules to period end; expired trial/subscription → read-only segment.

## Phase 5 — Entitlement lease & expiry

Easy2Bill spec §5/§8 + POS decisions §5.

- **Lease:** signed entitlement payload issued/refreshed via the terminal exchange path (POS refreshes on sync; signing algorithm/key distribution is an OPEN item, §9). `validUntil` = **period end** (no short cap).
- **POS enforcement:** no new sales past `validUntil`; clock-rollback guard (persisted max-seen timestamp); POS-side expiry banner. Lease state never blocks already-synced data or local reporting on the terminal.
- **Easy2Bill notifications:** in-app banner only in v1 at 7/3/1 days before trial/subscription expiry; owner email deferred (no provider chosen).
- Exit criteria: expired lease blocks selling on terminal within one sync cycle; rolled-back clock does not resurrect selling; bundle cancellation still sells until period end, then stops.

## Phase 6 — MCP server

Easy2Bill spec §6 + §11.7–11.10; `easy2bill-mcp` repo.

- **POS tools (one per domain, scope-checked):** `get_pos_sales_summary` (range + optional location), `get_pos_closeouts` (range + variance), `get_pos_low_stock`, `list_pos_reservations`; write: `submit_pending_receiving` (+ status). No raw `query_collection` on POS collections. `posStaff` + `posInvoiceLinks` permanently blocked for agents.
- **Scope enforcement everywhere:** `query_collection`/`get_document` check `read:<collection>` for **all** collections (closes the known gap; existing keys keep granted scopes only).
- **Agent exchange:** lookup payload exchanges for a short-lived segment custom token (`kind:'agent'`, `companyId`, `keyId`) so keys keep working while their segment is inactive (active-only rules, Phase 1). Revoked keys die instantly via lookup-doc revocation (shipped Dec 2026).
- **bookType hard-deny:** personal-segment keys can never call project/time tools regardless of scopes.
- **Plan gating (POS-only anti-misuse):** POS-only keys get POS-domain tools only — all Easy2Bill financial/business tools denied server-side by plan even if scopes were granted; issuance strips non-POS scopes for POS-only accounts. `describe_schema` requires a valid key and returns **plan-filtered** schema. `get_dashboard_summary` is business logic and stays denied for POS-only.
- Exit criteria: POS-only key cannot read invoicing/expenses/clients or reconstruct P&L via any tool; business key unaffected; expired/revoked key 401s (already verified).

## Phase 7 — Migration & cutover (big-bang)

Easy2Bill spec §7 + POS decisions §8. Sequenced as one coordinated window:

1. **Backfill CLI** (Easy2Bill repo, dry-run first, per company, idempotent `--apply`): build location registry from distinct stamped `locationId`/`terminalId` pairs (keep `loc-{uuid}` IDs, placeholder names); assign unstamped singleton collections (catalog/inventory/settings) to the **primary location only**; move transactional POS collections under `locations/{locationId}/…`; normalize summary invoices (`clientId: null` + `type/locationId/locationName/source:'pos'`); remove location-as-client records from client lists/reports (never delete financial documents).
2. **Rules deploy** (Easy2Bill repo only, owner-consented): per-location terminal writes by claim; old company-level POS write paths denied.
3. **POS release** (same window): writers switch to per-location paths, pairing binding replaces minting, local `location_id` scoping lands (OPEN items §9 resolved by then). Stale terminals keep selling local-first; outbox queues and drains after update.
4. **Acceptance checks:** switch hides other segment in UI/reports/MCP · bundle blocks personal switch until period end · pairing beyond limit blocked · expired POS cannot sell · revoked key/terminal dead instantly · location P&L sums to consolidated · re-close posts delta exactly once · queued outbox drains post-upgrade.

---

## Shared contract (both repos, keep in sync)

One backend, one Firestore DB, no API bridge or sync pipeline. POS writes via local-first outbox (client UUID = doc id = idempotency key); MCP is an agent interface, never the sync mechanism, and MCP tokens are out of scope for the POS app. POS posts per-location operational collections, daily-summary invoices at closeout (delta on re-close, exactly-once via `posInvoiceLinks`), and COGS/waste expenses tagged `locationId`/`source:'pos'` in decimal dollars with the full scope tuple. Easy2Bill provides pairing/credentials, the entitlement lease, company profile/taxes mirror, clients read, and the pending-receivings inbox. *(Easy2Bill spec §8 = POS companion §7 — the POS-side file still needs to exist under that name/section; see OPEN items.)*

## Entitlement matrix (target end state)

| Surface | Trial | Business | POS-only | Bundle |
|---|---|---|---|---|
| Personal book | full | full | read-only | full |
| Business financials (web) | full | full | read-only records | full |
| Generated reports / P&L | full | full | **blocked** | full |
| POS page + pairing | free, 1 loc | locked (upsell) | full | full |
| Terminal selling (lease) | free, 1 loc | — | paid period | paid period |
| MCP business tools | full (scoped) | full (scoped) | **denied** | full (scoped) |
| MCP POS tools | full (scoped) | denied (no POS) | full (scoped) | full (scoped) |
| MCP supplier-invoice intake | yes | denied (no POS) | yes | yes |

## Risks & mitigations

- **Big-bang window:** rules + backfill + POS release must land together; stale terminals queue locally (local-first) — never lose sales, only defer sync. Mitigation: dry-run backfill, per-company execution, forced-update UX in POS.
- **Stray rules deploys:** the Dec 2026 incidents (snippet deployed wholesale twice) broke signup + MCP auth. Single source of truth = Easy2Bill `firestore.rules`; RDZ_POS snippet is stamped do-not-deploy. Any rules deploy needs explicit owner consent.
- **Next 16 on App Hosting:** unverified adapter support + `proxy.ts` on the platform. Phase 0 must prove a test deploy before POS phases merge toward `main` (prod reads `main` only).
- **Stripe catalog/env:** prices must exist in the deployment's Stripe account before checkout works; missing price env → clean 503, never a wrong charge. Test-mode catalog first; live creation + Secret Manager wiring only with explicit consent.
- **Exempt/dummy company:** verify the super-admin exemption mechanism covers bundle/POS-only entitlement before enforcement ships, or the preview company locks itself out (spec §5).

## OPEN items carried into the separate plans

**POS implementation plan session:** local SQLite `location_id` migration approach · inventory quantity model (ledger-derived vs absolute per-location docs) · `posInvoiceLinks` placement (per-location vs company-level) + aligning the POS companion spec (§7 shared contract) · first-run binding UX replacing `ensureTerminalIds()` minting.

**Stripe implementation plan session:** lease signing (algorithm/key distribution, payload fields) · item-swap vs keep-item upgrade mechanics (swap+prorate is the working assumption) · downgrade scheduling mechanics (subscription schedule phases) · portal configuration scope (payment/cancel vs item changes) · live catalog creation + Secret Manager/App Hosting env wiring.

**Already decided, not open:** pricing ($15/$25/$35, annuals $165/$275/$385, extras $10/mo), one-trial-ever with carryover, active-only sealing + agent/terminal custom-token claims, until-period-end leases, until-revoked terminal credentials, 6-digit pairing codes, owner-first location creation, consolidated-default remembered reports, blank-default expense location, banner-only expiry notices v1.
