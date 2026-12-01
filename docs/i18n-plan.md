# i18n & Menu Modifiers Plan

_Last updated: 2026-11-11. Companion to `implementation-progress.md` §6 (i18n / language)._

## Decisions (locked with the user)

1. **Menu item modifiers**: authored **directly per item** in the Add/Edit Menu
   Item modal (name + optional price rows) — not a shared library. The register
   `ItemDialog` shows them as click-to-toggle buttons ("No tomato" without
   typing). Additive extras only; no choice groups; no inventory consumption
   (priced add-ons only).
2. **Notes complement modifiers**: notes stay the free-text, order-time field
   in `ItemDialog`. No per-item default notes.
3. **Single name + UI-only i18n**: the bilingual `nameEs` field was removed
   everywhere (items, modifiers, categories, stock). One name field; type it
   in any language. Translation happens at the **UI level** via the locale
   toggle.
4. **Language preference lives in Settings > General**: English/Español
   buttons, applied instantly, persisted per-terminal in
   `localStorage["rdz-locale"]` (not synced, not part of operational
   settings).
5. **Sweep order**: core flows first (register, tabs, closeout, reversals,
   staff, reports, general settings); admin screens in a later pass.

## Implementation status

| Phase | Scope | Status |
|---|---|---|
| 1 | Modifier editor in the menu item modal (frontend-only; `save_catalog_item` already persisted `catalog_modifiers`) | Done |
| 2 | Language toggle in Settings > General + `nameEs` removal end-to-end + **V6 migration** (drops `name_es` from catalog_items, catalog_modifiers, categories, inventory_items); sync payloads stop emitting `nameEs` | Done |
| 3 | Core-flow string sweep: ~180 new keys (en+es) wired into Register, Tabs (reservations/void/discard/seat dialogs), Closeout, Reversals, Staff, Reports (KPI cards, range chips, payment chips, CSV headers), Settings > General | Done |
| 4 | Admin sweep (part 1): Catalog/Inventory fully wired (~120 `catalog.*` keys: tabs, valuation cards, both tables, stock/move/waste/count dialogs; reason + movement-kind + stock-status labels translated for display via `REASON_LABEL`/`KIND_LABEL`/`STATUS_KEY` maps while **stored values stay English-stable**); shared `ConfirmDialog` + `ManagerPinPrompt` defaults translated; Tabs void-PIN description | Done |
| 5 | Admin sweep (part 2): Settings sections beyond General (Tables, Menu, Payments, Data, Printing, Templates, Connector), first-run wizard | Done (2026-11-27) |

## Dictionary notes

- `src/lib/i18n/index.ts`: single `en` object is the source of truth; `es` is
  `Record<keyof typeof en, string>`, so a missing translation fails `tsc`.
- Conventions: `screen.purpose` keys; `{var}` interpolation via
  `t(key, vars)`; loading/progress labels keep the trailing period style
  ("Saving.", "Sending.").
- Language names are shown untranslated on the toggle (English / Español) —
  standard practice.
- Reused existing keys where semantics matched (e.g. `register.cash/card/ath`
  for Reports payment chips, `common.cancel`, `settings.saving`).

## Verification

`npm run build` (tsc strict) + `npm test` (124) + `cargo test` (81) +
emulator roundtrip (17 routes) all green after Phases 1-3.

## Remaining (Phase 5 candidates)

- SettingsScreen sections beyond General: Tables, Menu (categories), Payments,
  Data, Printing, Templates, Connector.
- First-run wizard + connector cards.
- Toast strings inside those admin flows (e.g. "Printer saved").
- "SKU" label intentionally left untranslated (identical in both languages).
