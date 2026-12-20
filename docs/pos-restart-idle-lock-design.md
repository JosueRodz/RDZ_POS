# Restart + inactivity lock — design (decisions locked 2026-12-20)

Status: implemented (idle lock + restart button), verified 165 TS / 116 Rust tests and build green. Left **uncommitted** per owner instruction — commit/push only on owner go-ahead. Manual in-app check still pending (60s idle lock defers during open dialogs; relaunch from Settings → System).

## Current state (before)
No restart button except `relaunch()` after updater install (`tauri-plugin-process`, already a dependency). No inactivity logout: staff PIN session lasts until manual sign-out or app close.

## Locked decisions
1. **Restart = full process relaunch** via `tauri-plugin-process` `relaunch()` (same mechanism as updater). Control lives in **Settings → System session actions (manager-only)**, behind a confirm (warns app will close/reopen; also satisfies connector restart-to-apply).
2. **Auto-logoff target = staff PIN screen.** Only staff identity is cleared (`staffId/name/role` → null); the Easy2Bill company session stays, so the next user just selects profile + PIN. Sync/print workers keep running in the background while locked.
3. **Timeout: fixed 60 seconds**, not configurable.
4. **Activity:** any pointer/key/touch/wheel interaction anywhere resets the timer.
5. **Active flows finish first:** if the minute expires while a modal/dialog is open (payment, PIN prompts, confirms, print drawer) or a commit is in flight, locking **defers** — transactions complete in the background (never interrupted); lock fires once idle again with nothing open. Any interaction resets.
6. **Order safety:** before locking, flush the open tab sync (lines + order discount) so the in-progress check survives on its tab; cart clears on Register unmount as today.

## Implementation
- `lib/idle.ts`: pure `shouldLock({now,lastActivityAt,hasOpenDialog,hasStaff})`, `hasOpenDialog()` DOM check (`[data-slot="dialog-content"]`, `[data-idle-block]` for the print drawer), tab-flush handler registry.
- `useIdleLock` in `AppShell`: passive activity listeners + 1s interval; on lock: await registered flush (2s cap) → `lockStaff()` on session store.
- Register screen registers its flush handler (latest lines/tab/orderDiscount/session via ref).
- System section: “Restart app” button + confirm (warns when Advanced backend edits are dirty) → `relaunchApp()`.
- i18n EN/ES for restart strings.
