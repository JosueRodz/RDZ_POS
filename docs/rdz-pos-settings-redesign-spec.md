# RDZ POS — Settings Redesign Spec

Status: design decisions locked 2026-12-08 (owner Q&A). Implement in OpenCode.
Scope: Settings screen restructure + print queue relocation. No data-model changes;
existing kv stores (`settings:v1`, `printer:v1`, `connector:v1`, `companyProfile:v1`,
`templates:v2`) and the durable `print_jobs` queue stay as they are.

## Why

Current Settings has 8 pill tabs (General, Tables, Menu, Payments, Data, Printing,
Templates, Connector), organized by subsystem instead of task. Tables is a whole tab
for one number; Payments is three checkboxes. Every tab saves with a different button
label/placement, and the header indicator reads "Last saved: never" on every screen.
Worst: the print queue lives inside manager-only Settings, so a cashier cannot reprint
a receipt or kitchen ticket without a manager.

## Locked decisions

1. **Print queue visible to all roles.** It leaves Settings entirely (see §4).
   Printer configuration and ticket templates stay manager-only.
2. **Nothing else opens to cashiers.** Settings remains manager-only.
3. **Explicit save, one consistent pattern** on every section (see §3). No autosave.
4. **Four sections:** General, Register, Printing, System. Menu categories move to
   the Inventory screen, next to the products they organize.
5. **Backend/connector config** collapses under an "Advanced" disclosure in System;
   a connection summary card is what managers normally see.
6. **Tax components stay editable in the POS.** The Business Profile note is fixed to
   cover business identity only (it currently claims taxes are edited in Easy2Bill,
   contradicting the editable tax fields below it).
7. **Print queue entry point:** printer icon in the app header on every screen, with
   a badge for failed/pending jobs.
8. **Navigation:** top pill tabs, same pattern as today, four pills.
9. **Unsaved changes:** warn before leaving a section (Save / Discard / Stay).

## 1. Information architecture

Settings header: title, four pills (General, Register, Printing, System), and a
real last-saved indicator (see §3). Manager identity chip stays top-right.
Remove the "Last saved: never" placeholder behavior.

### General
- **Language** card at top: English / Español toggle, applies instantly on this
  terminal (existing behavior; exempt from the save pattern, as today).
- **Business Profile** card (read-only, synced from Easy2Bill): name, currency,
  email, phone, address. Note text: "Edit business identity in Easy2Bill; the POS
  reads it here." (Taxes no longer mentioned.)
- **Register Defaults** card: date format, daily invoice client, receipt footer.
  (Tax components move to Register.)

### Register (new — merges Tables + Payments + tax components)
- **Tables & Layout** card: total tables, table preview chips.
- **Payment Methods** card: Cash, Card (record only), ATH Móvil (record only)
  checkboxes. Existing rule stands: at least one method enabled.
- **Tax Components** card: name + rate rows (IVU Estatal 10.5%, IVU Municipal 1%
  defaults), add/remove row. Editable in POS per decision 6.

### Printing (merges Printing + Templates; queue removed)
- **Kitchen Printer** card: host (IP), port, paper width, capability checkboxes
  (receipt logo bitmap, accents as-written Latin-1, inverse kitchen notes),
  Test Print button.
- **Ticket Templates** card: Kitchen / Receipt / Report (Z) toggle, header/footer
  lines, header alignment, kitchen item size, inverse notes, fields-to-show
  checkboxes, live preview with 80mm/58mm toggle. Keep the existing editor and
  preview behavior; this screen is the visual model for the rest of Settings.

### System (merges Data + Connector)
- **Connection** summary card: status (Connected), environment (Production),
  account email, sync state (idle · N pending · N failed · N synced), last cloud
  sync time. Terminal session line (Online · company name).
- **Data, Sync & Backup** card: pending/failed/synced counters, last cloud sync,
  Retry failed sync, Export JSON, Import JSON, existing explanatory text
  (export excludes PIN hashes and pending sync rows; no data reset).
- **App Updates** card: current version, Check for updates.
- **Advanced connection settings** (collapsed disclosure, closed by default):
  environment, setup mode, project ID, API key (masked, reveal toggle), app ID,
  auth domain. Helper text stays: "These values identify the Easy2Bill backend;
  they are not secrets and are stored locally only."
- **Session actions**, visually separated at the bottom: Sign out, Disconnect.
  Both require a confirmation dialog naming the consequence (terminal stops
  syncing until reconnected). Disconnect is destructive-styled.

### Menu categories → Inventory screen
- Move the Menu Categories card (add, rename, reorder, delete) into the Inventory
  screen where products are managed. Keep existing behavior; drag-to-reorder is a
  nice-to-have, arrow buttons are acceptable for this pass.
- Deleting a category that still has products must warn and state what happens to
  those products (follow existing product/category rules; do not silently orphan).

## 2. Roles

- Settings (all four sections): manager-only, as today.
- Print queue (§4): all roles, view + reprint.
- No other settings surface opens to cashiers — including language and sync status.

## 3. Save pattern (identical on every section)

- One **Save** button per section, same label style, same placement (bottom of the
  section content), same enabled/disabled treatment. Retire the per-tab labels
  (Save General Settings, Apply Table Settings, Save Payment Settings, Save
  Printer, Save Template, Save Connector).
- Button is disabled when the section is clean; enabled when dirty. Dirty state is
  also visible in the header indicator ("Unsaved changes" replaces last-saved text).
- After a successful save, header indicator shows the real time ("Last saved
  5:15 PM"). It must never read "never" once a save has happened on this terminal.
- Switching pills (or leaving Settings) with unsaved changes shows a dialog:
  **Save / Discard / Stay**. Save persists then navigates; Discard drops edits then
  navigates; Stay cancels navigation.
- Validation errors (e.g., no payment method enabled, invalid printer host) block
  the save and point at the offending field; the section stays dirty.
- Instant-apply exceptions, unchanged from today: language toggle. Test Print and
  Check for updates are actions, not settings, and don't dirty the section.
- The Advanced connection fields save through the same section Save button when
  edited. Sign out / Disconnect are actions with their own confirmations (§1).

## 4. Print queue (all roles)

- Printer icon in the app header, visible on every screen and to every role.
- Badge shows count of failed + pending jobs; no badge when the queue is clean.
  Failed jobs make the badge visually distinct (error color) from pending-only.
- Tap opens the queue (drawer or screen — implementer's choice, must not lose the
  open tab/register state): job list with type (Kitchen / Receipt / Test / Report),
  status (SENT / pending / failed), short content preview, timestamp, and a
  **Reprint** action per job. Refresh control as today.
- Cashiers get view + reprint only. No printer configuration, no template editing,
  no job deletion from the queue.
- Queue data source unchanged: durable `print_jobs` table.

## 5. Consistency pass

- One primary-button style across Settings (today the save buttons render in a pale
  peach while toggles/CTAs elsewhere use solid orange). Primary = solid brand
  orange; secondary = outline.
- Card layout: consistent content max-width and card spacing across sections;
  section content should not change width when switching pills.
- Every field keeps a label; help text pattern (small grey text under the control)
  used consistently where it exists today (printer capabilities, export/import).
- All new/changed strings go through i18n (EN/ES), same as the rest of the app.

## 6. Out of scope

- Autosave. Floor-plan/table-layout editor. USB printing. Cash-drawer kick.
- Any change to sync, outbox, or Firestore behavior.
- Category drag-to-reorder (optional if trivial; not required).

## 7. Acceptance criteria

1. Settings shows exactly four pills: General, Register, Printing, System.
   No Tables/Menu/Payments/Data/Templates/Connector tabs remain.
2. Menu categories are manageable from the Inventory screen; category order still
   drives Register menu filters.
3. A cashier (non-manager) can open the print queue from the header on any screen
   and reprint a job, without manager PIN and without losing register state.
4. Header badge reflects failed/pending print jobs and clears when the queue is
   clean.
5. Every section uses the same Save button pattern; dirty/clean states and the
   last-saved time are accurate; switching sections with unsaved changes warns
   with Save / Discard / Stay.
6. System shows the connection summary by default; backend config fields are
   behind the collapsed Advanced disclosure; Sign out and Disconnect confirm
   before acting.
7. Tax components are editable in Register; Business Profile note no longer
   mentions taxes.
8. Existing settings values survive the restructure (same kv stores; a terminal
   upgrading keeps its printer, templates, payment methods, taxes, tables,
   language, and connector config).
9. EN and ES both render the new Settings completely (no missing-key fallbacks).
