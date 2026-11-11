# Easy2Bill Connector Plan

_Status: C1-C5 implemented; automated checks pass; manual GUI sign-in check
against a live backend pending_
_Last updated: 2026-11-05_
_Purpose: track implementation of the in-app Easy2Bill connector (Settings >
Connector) so a POS terminal can be pointed at an Easy2Bill backend and signed
in without rebuilding the app._
_Companion docs: `pos-easy2bill-integration.md`, `ui-wiring-plan.md`,
`implementation-progress.md`._

## 1. Goal

One generic POS installer connects to any Easy2Bill company:

1. Manager enters the Firebase **projectId** (config auto-discovered) or pastes
   the full web config, picks an environment (Production / Staging / Emulator),
   and signs in with the company-scoped account (email + password).
2. The POS validates the account has a `companyId`, loads the company profile
   and staff roster, and the outbox sync worker starts.
3. Staff PIN remains the operator identity layer on top (two-tier auth:
   terminal account -> company scope; staff PIN -> who is ringing).

## 2. Current State

- Firebase config is build-time only: `VITE_FIREBASE_*` env vars read in
  `src/lib/firebase/config.ts`.
- `signInTerminal(email, password)` exists in `src/lib/firebase/auth.ts` but
  **no UI calls it**; LoginScreen is staff-PIN only.
- Session restore (`restoreSession`), company fetch, roster sync, and the sync
  worker all activate once a session exists.
- Emulator target is an env flag (`VITE_USE_FIRESTORE_EMULATOR`).

## 3. Locked Decisions

| Topic | Decision |
|---|---|
| Credential model | Config + account with auto-discovery: projectId -> fetch `https://{projectId}.firebaseapp.com/__/firebase/init.json`; full-config paste is the fallback |
| Env default | Build-time `VITE_FIREBASE_*` remains the default and pre-fills the form; a saved connector overrides it |
| Password storage | Never stored. Firebase Auth persists the signed-in session itself; reconnect on launch is silent |
| Config storage | SQLite `kv` key `connector:v1` (apiKey/authDomain/projectId/appId are public identifiers, not secrets) |
| Apply semantics | Restart to apply. After a config change the UI shows a "Restart required" banner; no runtime Firebase re-init |
| First run | When neither env config nor saved connector exists, the login screen shows the connector setup as a wizard |
| Environments | Environment selector: Production / Staging / Emulator (host:port), replacing reliance on the env flag |
| Access | Manager-only tab (inherits the Settings route guard and nav filtering) |
| Disconnect | Clears connector config + signs out Firebase Auth; all local SQLite data is kept (local-first) |
| Out of scope | MCP agent tokens (`e2bagt.*`) — that path belongs to agents, not the POS |

## 4. Architecture Changes

### 4.1 Runtime config plumbing

- `src/lib/connector/model.ts`: `ConnectorConfig` type
  `{ environment: "production" | "staging" | "emulator"; projectId; apiKey;
  authDomain; appId; emulatorHost?; emulatorPort?; savedAt }` + parse/validate.
- `src/lib/connector/discover.ts`: `discoverConfig(projectId)` fetches
  `init.json`, maps to `ConnectorConfig`, clear error if Hosting is not enabled.
- `src/lib/connector/persist.ts`: load/save/clear `connector:v1` via `kv`
  commands.
- `src/lib/firebase/config.ts`: resolution order becomes
  **saved connector -> env vars -> unconfigured**. A synchronous
  `applyConnectorConfig(cfg)` is called during bootstrap before any Firebase
  call (`SessionGate` awaits it first).
- `src/lib/firebase/profile.ts`: connect the emulator when the saved
  environment is `emulator` (host/port from config instead of env flag).

### 4.2 Rust

- No schema changes: `kv` stores `connector:v1`. No new commands needed.
- Connector values are non-secret config; safe to keep in `kv` like settings.

### 4.3 UI

- Settings gains a sixth tab: **Connector** (manager-only) with:
  - Connection status card: Not configured / Configured (project) / Signed in
    (email, company name) / Sync (worker running, pending, failed, last sync).
  - Backend form: environment select; projectId with "Discover config"; or
    paste full config (JSON snippet or four fields).
  - Account form: email + password -> sign in; sign out; disconnect.
  - "Restart required" banner after config save until the app is relaunched.
- LoginScreen first-run wizard reuses the same form components when nothing is
  configured.
- Shared components in `src/components/connector/` to avoid duplication.

## 5. Phase Tracker

| Phase | Name | Status | Depends on | Deliverable |
|---|---|---|---|---|
| C1 | Config plumbing | Complete (verify) | - | Connector model, kv persistence, runtime config resolution, emulator from config |
| C2 | Discovery + Connector tab | Complete (verify) | C1 | init.json discovery, Settings > Connector form + status card |
| C3 | Sign-in lifecycle | Complete (verify) | C1 | Sign in/out via connector account, company validation, restart banner, disconnect |
| C4 | First-run wizard | Complete (verify) | C2, C3 | LoginScreen setup flow when unconfigured |
| C5 | Hardening + docs | Complete (verify) | C1-C4 | Tests, emulator roundtrip with connector, doc updates |

## 6. Phase Details

### C1 - Config plumbing

Status: Complete (pending user verification)

Tasks:

- [x] `src/lib/connector/model.ts`: types, validation, environment enum.
- [x] `src/lib/connector/persist.ts`: load/save/clear `connector:v1` via `kv`.
- [x] `src/lib/connector/discover.ts`: `discoverConfig(projectId)` with
      fallback error messaging.
- [x] `src/lib/firebase/config.ts`: connector -> env -> unconfigured order;
      `applyConnectorConfig()` sync hook; `firebaseConfigured()` respects it.
- [x] `src/lib/firebase/profile.ts`: emulator connection driven by connector
      environment.
- [x] Bootstrap: `SessionGate` applies saved connector before first Firebase
      use.
- [x] Unit tests for model parsing and resolution order.

### C2 - Discovery + Connector tab

Status: Complete (pending user verification)

Tasks:

- [x] Connector tab in SettingsScreen (manager-only), status card first.
- [x] Backend form: environment select, projectId + Discover, manual config
      paste fallback.
- [x] Save writes `connector:v1` and shows the "Restart required" banner.
- [x] Pre-fill from env config when present; show source (env vs saved).

### C3 - Sign-in lifecycle

Status: Complete (pending user verification)

Tasks:

- [x] Account form: email + password -> `signInTerminal`.
- [x] Validate `users/{uid}.companyId` (reuse `NoCompanyError`); surface
      friendly errors (wrong password, no company, network).
- [x] On success run `startTerminalSession(uid)` (profile, roster, sync worker).
- [x] Sign out + Disconnect (clears config, keeps local data).
- [x] Status card live values: signed-in email, company, pending/failed,
      last sync.

### C4 - First-run wizard

Status: Complete (pending user verification)

Tasks:

- [x] LoginScreen detects "no env config and no saved connector" and renders
      the connector setup step before staff selection.
- [x] After config save: restart prompt; after restart, account sign-in step,
      then staff PIN as usual.

### C5 - Hardening + docs

Status: Complete (automated checks pass; GUI sign-in against a live backend remains a manual check)

Tasks:

- [x] Vitest: discovery mapping, config resolution order, status derivation.
- [ ] Manual: point at `demo-rdzpos` emulator via UI (no .env), seed
      `users/{uid}` + company docs, verify end-to-end connect. (Automated
      substitute done: emulator roundtrip verifies the connector read
      contract; GUI run still owed by the user.)
- [x] Update `pos-easy2bill-integration.md` and `implementation-progress.md`.

## 7. Acceptance Criteria

- A POS build with no `VITE_FIREBASE_*` env can be fully connected from the UI
  to an Easy2Bill project and sync sales.
- Switching environment (production/staging/emulator) requires only the
  Connector tab + a restart.
- Password never appears in SQLite, logs, or exports; snapshot export remains
  connector-credential-free.
- Disconnect keeps all local data; the terminal keeps working offline.
- An account without `companyId` is rejected with a clear message and no
  session is created.

## 8. Test Matrix

- [x] `discoverConfig` maps init.json fields; surfaces Hosting-not-enabled.
- [x] Resolution order: saved connector beats env; env used when no connector.
- [ ] Emulator environment connects to host:port from config.
- [x] Sign-in without companyId -> rejected, no session.
- [x] Restart banner appears after config save and clears after relaunch.
- [ ] Disconnect removes config, keeps SQLite data, stops sync worker.
- [ ] First-run wizard blocks staff selection until configured or skipped to
      dev mode.
- [x] `npm test`, `cargo test --quiet`, `npm run build`, `npm run test:emulator`.

## 9. Decision Log

| Date | Decision |
|---|---|
| 2026-11-05 | Config + account model chosen over account-only so one installer serves all customers/environments |
| 2026-11-05 | projectId auto-discovery via `__/firebase/init.json`; manual paste as fallback |
| 2026-11-05 | Restart-to-apply chosen over runtime Firebase re-init |
| 2026-11-05 | Passwords never stored; rely on Firebase Auth session persistence |
| 2026-11-05 | Connector is manager-only; first-run wizard on the login screen |
| 2026-11-05 | MCP agent tokens explicitly out of scope for the POS |
| 2026-11-06 | POS stops writing the company profile: business identity + taxes are read from Easy2Bill's company doc (General is a read-only mirror); taxes + the daily-invoice client are now POS operational settings (posSettings). The companyProfile merge write and its outbox route are no longer used by the POS |

## 10. Progress Log

| Date | Area | Status | Summary | Verification |
|---|---|---|---|---|
| 2026-11-05 | Plan | Done | Created connector plan with locked decisions (config+account w/ discovery, restart-to-apply, wizard, emulator target) | Document review |
| 2026-11-05 | C2 discovery + tab | Done (verify) | Settings > Connector tab: status card (applied source, environment, sync stats, restart-required detection via saved-vs-applied fingerprint), environment + discover/manual modes, init.json fetch with paste fallback, emulator host/port fields, save/remove actions | `npm test` 87 passed; `npm run build` passes |
| 2026-11-05 | C3 sign-in lifecycle | Done (verify) | Terminal Account card: email/password sign-in via `signInTerminal` + `startTerminalSession` (profile, roster, sync worker), friendly error mapping (bad credentials, network, rate limit, missing companyId), sign out, Disconnect (sign out + clear connector, keeps local data) with confirm; status card adds account email + last cloud sync | `npm test` 91 passed; `npm run build` passes |
| 2026-11-05 | C4 first-run wizard | Done (verify) | Backend form extracted to shared `BackendFormCard`; Settings Connector = status + form + account; LoginScreen wizard steps: backend setup when unconfigured, terminal sign-in when configured without session, staff selection once a session exists; `Continue offline (dev mode)` skip preserves the old flow; staff seeding gated to the staff step | `npm test` 91 passed; `npm run build` passes |
| 2026-11-05 | C5 hardening + docs | Done (verify) | Fingerprint/status-derivation tests; emulator roundtrip extended with the connector read contract (users companyId, company profile, roster) - 16/16 PASS; integration + progress docs updated. GUI sign-in against a live backend remains a manual check | `cargo test` 60; `npm test` 93; `npm run build`; `npm run test:emulator` all pass |
| 2026-11-05 | C1 config plumbing | Done (verify) | `connector/model.ts` (types, parse/serialize, port clamp), `connector/persist.ts` (kv `connector:v1`), `connector/discover.ts` (init.json fetch + paste-config fallback errors), `firebase/config.ts` connector->env->null resolution with `applyConnectorConfig`, `profile.ts` emulator from connector environment (env flag fallback), `SessionGate` applies saved connector before first Firebase use; 13 new Vitest tests | `npm test` 83 passed; `npm run build` passes |

## 11. Risks and Follow-ups

- `init.json` requires Firebase Hosting enabled on the project; manual paste
  fallback covers this, and the error message must say so.
- Staging vs production projectId confusion: show the resolved projectId and
  environment prominently in the status card and login wizard.
- Firebase Auth persistence lives in the WebView profile; if Tauri wipes
  storage, the terminal silently drops to offline - surface "signed out"
  state in the status card rather than failing mysteriously.
- Multi-account terminals (restaurant owner vs employee accounts) are out of
  scope: one terminal account at a time, matching the one-backend rule.
- If Easy2Bill later issues device credentials (beyond Firebase users), revisit
  a pairing-code flow as an additional discovery path.