# Start here

Your first hour on Offlog. This page is a map: it tells you where things are
and which doc to open next. The details live in the docs it links to.

**In one breath:** a task manager for one person or household. Everything
stays on the device, with no accounts, cloud or telemetry. One Svelte web app
runs as a Windows program (Tauri) and an Android app (Capacitor). Optional
sync goes over home Wi-Fi to a server the user owns, usually the one built
into the PC app.

## First 15 minutes

1. Install Node 24 or newer (CI uses 26), then from `offlog-app/`:
   `npm ci`, then `npm run dev`. Open http://localhost:5173.
2. Narrow the browser window to 768 px or less to see the phone shell.
   Widen it for the desktop shell.
3. Skim [CLAUDE.md](../CLAUDE.md) top to bottom once. Every rule lives
   there, and its Docs table says which doc to read before which change.
4. Run `npm test`. A green run is your baseline. Judge it by the exit code,
   not by the summary line.

## How the pieces connect

```mermaid
flowchart LR
    win["<b>Windows app</b><br/>offlog-desktop · Tauri"]
    android["<b>Android app</b><br/>Capacitor"]
    subgraph app["offlog-app · one web app, built to dist/"]
        direction LR
        desk["<b>Desktop shell</b><br/>lib/desktop/"]
        phone["<b>Phone shell</b><br/>lib/phone/"]
        store["<b>store.ts</b><br/>live app data"]
        db["<b>db.ts</b><br/>every read and write"]
        desk --> store
        phone --> store
        store --> db
    end
    pouch[("<b>PouchDB</b><br/>full copy on the device")]
    server[("<b>Sync server</b><br/>NyxDB in the PC app")]
    win --> desk
    android --> phone
    db --> pouch
    db -. "optional, sealed<br/>by encryptedFetch" .-> server
    style app fill:transparent,stroke-dasharray:5 4
```

- **One app, two wrappers.** `offlog-app/` is the whole product. Tauri and
  Capacitor wrap its `dist/` unchanged and add only native pieces:
  notifications, the sync host, widgets, the fingerprint lock.
- **Two shells, one data layer.** On a phone-sized screen (never inside the
  Windows window), `App.svelte` shows the phone shell instead of the desktop
  one. Both shells read `store.ts`. Anything both shells need goes in
  `lib/shared/`.
- **Data flows one way.** A component calls `store.ts`, which calls `db.ts`,
  which talks to PouchDB.
- **Sync is replication.** With a sync key, every server request passes
  through `encryptedFetch`, so the server only ever holds sealed documents.

Why each piece was chosen: [decisions.md](decisions.md). How it works inside:
[tech.md](tech.md#architecture).

## Where do I change…

| I want to change… | Look in |
|---|---|
| A color, in light or dark | `offlog-app/src/app.css` (tokens only; components never hold colors) |
| Something on the Board or List | `src/lib/desktop/KanbanBoard.svelte` with its pieces in `desktop/kanban/` (drag and drop in `boardDrag.svelte.ts`); `ListView.svelte` with `desktop/listview/`. Phone twins in `src/lib/phone/project/` |
| Agenda, Focus or Dashboard | `src/lib/desktop/` (`AgendaView`, `FocusView`, `DashboardView`); phone twins `phone/AgendaScreen.svelte`, `phone/FocusScreen.svelte`, and the phone's Home stands in for the Dashboard |
| The sidebar on PC | `src/lib/desktop/Sidebar.svelte` with its pieces in `desktop/sidebar/` |
| Keyboard shortcuts, deep links, startup, the lock gate | `src/lib/app/` (`shortcuts.ts`, `deepLinks.ts`, `startup.ts`, `lockGate.svelte.ts`); `App.svelte` only wires them up |
| The task window on PC | `src/lib/desktop/CardDetail.svelte`, its sections in `desktop/carddetail/` |
| The task screen on the phone | `src/lib/phone/TaskScreen.svelte`, its sheets in `phone/task/` |
| A Settings page | PC: `src/lib/desktop/settings/` (one file per page and popup; Appearance is `src/lib/shared/AppearanceSettings.svelte`, shared by both apps). Phone: `src/lib/phone/settings/` |
| How tasks, projects or spaces are saved | `src/lib/db/entities/` (`tasks.ts`, `projects.ts`, `spaces.ts` …). Always import from `./db` |
| Sync | `src/lib/db/sync.ts` and `encryptedFetch.ts`; the PC's server in `offlog-desktop/src-tauri/src/sync_host.rs` |
| Pairing a phone with the PC | `desktop/settings/ConnectDeviceModal.svelte`, `phone/settings/SyncPage.svelte` and its QR scanner `ScanCode.svelte`, what the QR holds in `src/lib/pairingQr.ts`, and `pairing.rs` in the PC app |
| Reminders | `src/lib/notifications.ts` |
| Saved preferences | `src/config/` (import from `src/config.ts`) |
| The Windows app itself | `offlog-desktop/src-tauri/src/`: `lib.rs` starts it; one file per job (`window.rs`, `tray.rs`, `sidecar.rs` for the sync server, `open_external.rs` …). The installer window is `offlog-desktop/setup/` |
| Android-only behavior, widgets | `offlog-app/android/` |
| The website | `site/` |
| A release | `offlog-app/scripts/version.js`, through `npm run release:prepare` (CLAUDE.md's Release section) |

Every file, one line each: tech.md's [Source File Map](tech.md#source-file-map).

## The ten rules that bite most often

Every rule is in [CLAUDE.md](../CLAUDE.md). The ones marked ✓ are checked
automatically: `npm test` fails when one is broken (`tests/rules.test.ts`,
`tests/layout.test.ts`).

| | Rule | |
|---|---|---|
| 1 | Components keep no app data: read it from `store.ts`, and after a write call `reloadTasks()` | [Layer rules](../CLAUDE.md#layer-rules) |
| 2 | Every write is wrapped in `try/catch` + `showError()`, and a test covers the failure | [Layer rules](../CLAUDE.md#layer-rules) |
| 3 | Tasks are never really deleted, only marked `deleted: true` | [Database](../CLAUDE.md#database-invariants-dbts) |
| 4 | "Done" means "in the last status", and `column_id` is the status's `id` string | [Database](../CLAUDE.md#database-invariants-dbts) |
| 5 | `db.find()` returns only 25 docs unless you pass `limit` ✓ | [Database](../CLAUDE.md#database-invariants-dbts) |
| 6 | With a sync key, the server is reached only through `encryptedFetch` | [Database](../CLAUDE.md#database-invariants-dbts) |
| 7 | The phone never imports from `desktop/`; move the piece to `shared/` ✓ | [CLAUDE.md](../CLAUDE.md) |
| 8 | A component that calls `closeOnBack()` sits behind a `{#key}` that changes on every open ✓ | [Layer rules](../CLAUDE.md#layer-rules) |
| 9 | No color values in components; use the tokens in `app.css` ✓ | [Theming](../CLAUDE.md#theming) |
| 10 | On-screen words: Status (never Column), "Could not … Please try again." (never "Failed to"), American spelling ✓ | [Style](../CLAUDE.md#style) |

## Commands

From `offlog-app/`:

| Command | What it does |
|---|---|
| `npm run dev` | Dev server at localhost:5173 |
| `npm run check` | Type check (svelte-check + tsc) |
| `npm test` | Every test; judge the run by its exit code |
| `npm run coverage` | Tests plus a per-file coverage table |
| `npm run build` | Builds `dist/`; must finish with zero warnings |
| `npx cap sync android` | Copies `dist/` into the Android project |

From `offlog-desktop/src-tauri/`: `cargo test` and `cargo clippy --all-targets`.

**Never run a Gradle or APK build locally.** Run `cap sync`, then say an
Android Studio rebuild is needed. Windows and Android build details are in
tech.md's [Desktop](tech.md#desktop-tauri) and
[Mobile](tech.md#mobile-android) sections.

## Your first change, step by step

Example: change the error shown when a status can't be removed.

1. **Find every copy.** Most behavior has a PC side and a phone side. Here it
   is `desktop/KanbanBoard.svelte` ("Could not remove status.") and
   `phone/StatusesScreen.svelte` ("Could not remove this status.").
2. **Read the doc it touches.** The Docs table in CLAUDE.md says which one.
   For wording, that is the Style section.
3. **Edit.** Match the code around it: Svelte 5 runes, compact CSS, and
   comments that state a rule, not the story.
4. **Fix the test.** `tests/PhoneStatuses.test.ts` checks the exact text.
   Break the code once and watch the test fail, so you know it checks
   something.
5. **Check.** Run `npm run check`, `npm test` and `npm run build`; all three
   must be clean. For anything visual, look at both shells in light and
   dark.
6. **Update the doc** from step 2 if your change made it wrong.
7. **Commit** with a short message (2–4 lines).

## Read next

| Doc | Open it when |
|---|---|
| [CLAUDE.md](../CLAUDE.md) | Before any change: every rule, and which doc to read |
| [tech.md](tech.md) | You need how something works: data model, sync, Android, Windows |
| [decisions.md](decisions.md) | You're about to propose a big change; it may already be settled |
| [roadmap.md](roadmap.md) | You want to know what's planned. If it isn't there, it isn't planned |
| [escaped-bugs.md](escaped-bugs.md) | You're fixing a bug someone hit: add its row and the check that now catches its kind |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | You're sending a change |
