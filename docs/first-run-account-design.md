# First-run / account-only access — design (decisions locked 2026-12-20)

Status: implemented P1–P4 (commits aebf82e, a01485d, c6a4162, 778ea84). Not pushed until owner approval.

## Problem (found on fresh install in another company)
Fresh install auto-started in dev mode with seeded Ana (manager) + Beto (cashier) who could only be deactivated, never deleted — demo users polluted real terminals. Connector required typing a projectId + discovery before sign-in.

## Locked decisions
1. **Remove auto-dev entirely.** No seeded demo session/users on fresh install; no “Continue offline” path in production boot/login.
2. **Bake in Easy2Bill production.** `easybill-6cb8a` public web config is built in (`BAKED_PRODUCTION_CONFIG`, verified vs `__good/firebase/init.json`). Resolution: saved connector → build env → baked. First-run asks only Easy2Bill **email + password**; company/roster populate from the account. Project discovery remains only in Settings → System → Advanced (staging/emulator/other), restart-to-apply as before.
3. **Enforcement:** app is unusable unless logged in with an existing Easy2Bill account:
   - `SessionGate`: no dev fast-path, no `startDevSession` fallback; silent sign-in only when a persisted Firebase user exists; revoked/expired → account screen.
   - `restoreSession`: stored `devMode` sessions are **invalidated on launch** (kv company/user/dev keys cleared; terminal/location/tableCount kept).
   - `LoginScreen`: no auto-seed in `ensureSession`/`loadStaff`, no offline buttons, no backend wizard step (account step first; staff PIN after real session).
   - `startDevSession` remains only as a unit-tested helper with **no production callers**.
4. **Staff lifecycle:** real **local-only delete** (manager-only Staff screen; guards: not self, not last active manager; suppressed-ids kv so roster re-sync doesn’t resurrect). Legacy dev seeds (`dev-manager`/`dev-cashier`) purged on first real sign-in via `purge_dev_staff`.
5. **Empty roster:** after real sign-in with no staff, LoginScreen prompts **create first manager** (name → existing PIN setup/confirm; roster entry syncs, PIN stays local) instead of a dead end.
6. **Existing dev terminals:** on first real sign-in (staff logged in), one-time **wipe-or-keep prompt** (`realSignInDone:v1`): wipe deletes dev-company sales/tabs/reversals/closeouts/links + demo catalog/inventory (reservations/print jobs kept — no company scope); keep leaves data. No dev data → marked done silently.

## Verification
- TS 161 passed (incl. baked-config + dev-invalidation tests), Rust 116 passed (staff delete guards + wipe scope), build green.
- Manual check needed: fresh install → account screen → sign in with a real Easy2Bill account → staff PIN / first-manager → wipe prompt on a previously-dev terminal.
