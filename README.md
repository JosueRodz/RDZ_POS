# RDZ POS

RDZ POS is a local-first restaurant POS built with Tauri, React, and TypeScript.
It maintains local sales, tabs, sync state, and invoice links, then syncs to the
Easy2Bill/Firestore company record through the outbox path. The register now
supports dine-in table claims/table pickers and explicit takeout orders before
payment.

## Project docs

- `scaffold-plan.md`: milestone plan and progress log
- `pos-easy2bill-integration.md`: architecture, sync rules, and anti-patterns
- `open-source-tool-stack-map.md`: stack references
- `emulator/firestore.rules`: local emulator rules only

## Setup

- Install Node.js and Rust stable.
- Install Tauri CLI/Vite dependencies with `npm install`.
- Firestore emulator is used for M5/M7 integration verification when needed.

## Run/test commands

- Rust unit tests:

```powershell
cd src-tauri
cargo test --quiet
```

- TypeScript/Vitest tests:

```powershell
npm test
```

- Vite TypeScript + UI build:

```powershell
npm run build
```

## Local Firestore emulator

The repo includes:

- `firebase.json`
- `emulator/firestore.rules`
- `scripts/emulator-roundtrip.mjs` for the verified local Firestore round-trip path.

Production Firestore rules are not final here yet; M8 adds a proposed Easy2Bill
rules pattern for `pos*` and `counters` in `pos-easy2bill-integration.md`.
