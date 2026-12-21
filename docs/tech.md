# Offlog — Technical Documentation

How Offlog is built and laid out, and the parts the code doesn't make
obvious.

> Conventions and invariants: [CLAUDE.md](../CLAUDE.md) ·
> Planned work: [roadmap.md](roadmap.md) ·
> Why choices were made: [decisions.md](decisions.md) ·
> Version history: [changelog.md](changelog.md) (don't duplicate it here or in README.md) ·
> Pitch: [README.md](../README.md)

**Contents:** [Stack](#stack) · [Architecture](#architecture) ·
[Source File Map](#source-file-map) · [Data Model](#data-model) ·
[Performance & Reliability](#performance--reliability) ·
[Testing & Dev Workflows](#testing--dev-workflows) ·
[How Sync Works](#how-sync-works) · [Theme System](#theme-system) ·
[View Persistence](#view-persistence) · [Notifications](#notifications) ·
[Mobile (Android)](#mobile-android) · [Desktop (Tauri)](#desktop-tauri) ·
[Website (offlog.io)](#website-offlogio)

## Stack

| Layer | Technology |
|---|---|
| UI / build | Svelte 5 + TypeScript, Vite 8; CSS custom properties, no framework |
| Local database | PouchDB 9 (IndexedDB in the browser; CouchDB replication protocol) |
| Sync server | Optional, self-hosted, any CouchDB-protocol server (CouchDB or NyxDB) |
| Android | Capacitor 9 (Android 8 and newer), same `dist/` in a WebView |
| Windows | Tauri 2 (`offlog-desktop/`), same `dist/`, embeds a NyxDB sync host |
| Notifications | `@capacitor/local-notifications` / Web Notification API / `tauri-winrt-notification` |
| Android plugins | `@capgo/capacitor-native-biometric` (opt-in, with the PIN), `@capacitor/privacy-screen` (opt-in, blocks screenshots), `capacitor-zeroconf` (mDNS), other `@capacitor/*` (see `package.json`) |
| Notes editor | Home-made live Markdown, no library: `shared/MarkdownEditor.svelte` + `markdownLive.ts`, `editorCaret.ts`, `editHistory.ts` |
| Font | Hanken Grotesk only |

**TypeScript 7.1, one copy.** svelte-check reads `.svelte` files through
`@sveltejs/ts-content-mapper` (the `contentMappers` entry in
`tsconfig.app.json`).

## Architecture

```mermaid
flowchart LR
    UI["UI<br/>App.svelte + views"] --> Store["store.ts<br/>Svelte stores"]
    Store --> DB["db.ts<br/>PouchDB"]
    DB -.->|replication| Sync["Sync server<br/>optional"]
```

Layer rules are in CLAUDE.md. All devices replicate through one server
database: `offlog`, or `offlog-e-…` with a sync key (see How Sync Works).

- **Chunks.** Each shell is its own dynamic chunk: `phone/PhoneApp.svelte`
  on a phone, `desktop/desktopViews.ts` everywhere else. App.svelte awaits
  the desktop chunk before `ready` (the Tauri window never shows a half-built
  UI) and must reference those components only through it; a static import
  pulls them back into the main bundle.
- **`public/pouchdb.js`** is PouchDB's `dist/pouchdb.min.js`; on an upgrade
  copy that file, not the unminified one.
- **Search** (`searchAllTasks()`): archived tasks of active projects come
  last; those of archived projects never. A leading `#` searches tags only.
  `searchAllTasks()` returns every match; both shells render only the first
  `SEARCH_RESULT_LIMIT` (100, `constants.ts`) after ranking, then "Showing
  100 of N — keep typing to narrow it down" (3,000 rows cost ~0.4 s of main
  thread). Desktop arrow keys move within the shown rows.
- **Focus** ranks with `shared/focusRank.ts` on both shells.
- **Agenda month dots** follow Settings → Appearance → Calendar dots
  (`offlog_calendar_dots`, per device, `priority` by default): priority or
  the task's space color, through `shared/calendarDots.ts` on both shells.
  Desktop day-cell title chips get the space dot too.
- **Overdue** has Move all to today and Complete all on both shells (phone
  Overdue screen, desktop Agenda's Overdue group), one implementation in
  `shared/overdueActions.ts`. Move skips repeating tasks (their due date
  anchors the next repeat); Complete moves each task to its last status like
  ticking it (one-status projects skipped). Each offers one Undo for exactly
  the tasks written.

### Dates (`utils.ts`, `today.ts`)

- `fmtDay` is the one UI date style ("Wed 30 Sep", year only when not this
  year); phone `shortDate()` (`phone/format.ts`) matches it.
- All date-only logic goes through `localDateStr()`. Never
  `toISOString().slice(0, 10)` for a calendar day: it shifts to UTC.
- **Day rollover.** Views stay mounted across midnight, so anything labeled
  or grouped by "today" reads the `today` store, never a date captured at
  mount. The store re-arms a timeout to local midnight (calendar fields, so
  DST days work) and re-checks on `visibilitychange`, `focus` and `resume`,
  since timers stall in sleep. Templates pass `$today` into the due helpers'
  optional `today` argument; query-driven screens reload via `onNewDay()`.

### Phone shell

`phone/PhoneApp.svelte` renders when `PHONE_QUERY` (`phone/nav.ts`) matches,
never in the Tauri window: four tabs (Home, Today, Agenda, Search), each a
stack of screens.

- **Screens.** Only the top screen is mounted; state it wants back lives on
  its stack entry via `nav.memo()`. Spaces, tags and Fields are managed in
  `phone/settings/organize/`, never the desktop manager overlays.
- **Back.** Every pushed screen owns one `modalStack` history entry (LIFO
  with overlays). At Home's root Back calls `CapApp.minimizeApp()`, never
  `exitApp()` (that means a cold start next time). With nothing open on
  Home, Back goes to the system (`toggleBackButtonHandler`; Android 13+,
  never under App Lock) for predictive back. `scripts/patch-capacitor-app.js`
  (postinstall) wraps the plugin's switch in `runOnUiThread`. Trust
  `openLayers` over `canGoBack`: Chrome hides history entries pushed without
  a gesture.
- **Routing.** Widget and notification jumps use `nav.navigate()`, which
  waits for `closeAll()`'s history jump before pushing. Widget deep links
  (`com.offlog.app://focus|quickadd|dashboard|agenda|project|today|overdue|task`) arrive via
  `@capacitor/app` (`getLaunchUrl()` cold, `appUrlOpen` warm); a quick add
  is queued until the shell has mounted. Android's Share menu (`ACTION_SEND`,
  text only) comes the same way: `MainActivity` rewrites it as
  `com.offlog.app://share`, and `share.ts` makes the Quick Add draft.
- **Board/List** is per device (`offlog_phone_view_<projectId>`; first open
  follows `default_view`). The phone never writes the synced `default_view`.
- **Undo.** Reversible actions act at once with an Undo snackbar. Confirms
  only for deleting a project, deleting for good, emptying the bin and
  clearing History. A second Undo merges into a live one. A write with no
  Undo of its own (field edit, step tick, Focus picks) calls
  `nav.sealUndo()`, so no Undo can reach past it and revert it.
- **Rows.** Cross-project rows (`TaskCard`) finish through the project list's
  `toggleDone`, so haptic, snackbar and Undo match; holding one opens
  `CardMenuSheet` via `TaskMenu`.
- **Sheets** are `Sheet.svelte` (`closeOnBack` consumer, z-index 650),
  confirms `ConfirmSheet.svelte` (raised, 700); `ConfirmDialog` is desktop-only.
- **Landscape** (`(orientation: landscape) and (max-height: 500px)`): both
  ends keep the same margin, clear of the camera hole (`--side`); pages keep
  one column, at most 760px (`--p-col`), sheets 600px. Only the Board uses
  the width: its statuses sit side by side (`phone/sideways.ts`).
- **Note editor chunk.** The note editor (~13 KB) is a third chunk, prefetched
  1.5 s after mount (`phone/noteEditor.ts`). Nothing on the phone path may
  import `MarkdownEditor.svelte` statically.
- **Styles.** `phone.css`, scoped under `.phone-shell`/`.psheet`. Grid tokens:
  `--p-edge` 16px, `--p-in` 16px, `--p-lead` 34px; gaps `--p-gap-s/m/l`
  8/12/16. Rhythm tokens, one value per role on every screen: `--p-head` 64px
  (every TopBar is the glass panel; only the task screen's `bare` bar is not),
  `--p-row` 52px (one-line row), `--p-row-2` 64px (a row with `.p-sub`),
  `--p-sec-top` 24px above a section label; row titles 16px, second lines 13px.
  Screen-only margins use `:not(:where(.psheet .x))` so a
  component's own rule wins; the `.i` icon rule stays at two classes.

## PC windows over the page

- **Order.** A task window is at 600, above the panels, so a task opened from
  History covers it. A panel opened *after* a task (Settings, Search, Quick
  Add, History, the Recycle bin, shortcuts) must cover the task: it calls
  `panelOpened()` (`desktop/openPanels.ts`) and the task steps down to 190.
- **Text size.** Ctrl with + − 0 sets the WebView's zoom, 80–150%, kept per
  device (`desktop/textSize.ts`). The snap overlay multiplies by it.
- **Long lists** (Board and List, both shells) draw 60 rows and 60 more as the
  end comes near (`shared/grows.svelte.ts`): 3,000 tasks in one project used to
  freeze the first open for 0.8 s, now 0.07 s. The phone's Agenda list, Today,
  Overdue, Pinned, Recycle bin, Focus's other open tasks and a project's
  Archived tasks do the same; counts, Restore all, Move all and the like still
  act on every task. At 3,000 tasks and 4x CPU slowdown Agenda went from
  12,721 elements and a 450 ms freeze to 786 and 64 ms. Back to a deep scroll
  lands where it was (`phone/keepScroll.ts` holds it while rows are drawn).
  Tests reach a list's end through `tests/scrollEnd.ts`.
- **The + button's room.** `fabRoom` adds 64px under a list only when it
  scrolls.
- **Keyboard.** A global shortcut whose keys type a letter on any installed
  layout starts off (`shortcuts.rs`).

## Licenses

`node scripts/notices.js` writes `public/licenses.json` (npm packages that
ship, Windows crates, NyxDB, Android libraries, the font): an A–Z list of
name, version and license, each pointing into a list of texts stored once.
Settings → Privacy lists it with a search box; a row opens its text. `tests/notices.test.ts` fails when a dependency is missing from it.

## Source File Map

Paths relative to `offlog-app/`. A note marks files with a rule attached;
the rest are listed by name. Every file is named here, except the screens and
sheets under `phone/` and the Settings categories and modals under
`desktop/settings/`, which their line covers (`tests/fileMap.test.ts`).

```
src/
  App.svelte          Root: picks the shell, hosts the views, overlays and lock gate; logic in lib/app/
  app.css             All color tokens (light + dark)
  config.ts           Barrel over config/; always import from here
  config/             Settings in localStorage, one module per subject: platform,
                      sync, credentials (secure storage), device, display,
                      reminders, updates, appLock; env.ts for local development
  quickadd.ts         Entry of quickadd.html, the Windows Quick Add window
  main.ts, vite-env.d.ts

  lib/
    db.ts             Barrel over db/; import order is in CLAUDE.md
    db/
      core.ts             PouchDB instance, task cache, write queue, logChange, positions, log reads
      entities/           Entity CRUD; index.ts re-exports the public names only
        tasks.ts            Task reads, createTask, updateTask (done check, recurrence reset), move, archive
        taskLinks.ts        "Related" links and "Blocked by"
        taskAttachments.ts  Attachments in the task doc's _attachments
        taskMerge.ts        Merges an open editor's edits into the task as stored (saveTaskEdits)
        trash.ts            Undo of a delete, Recycle bin, permanent deletion
        projects.ts         Project reads, create, edit, status-list changes; never imports tasks.ts
        projectCascade.ts   Project operations that rewrite its tasks (template, delete, archive, remove status)
        projectMeta.ts      Saved filters and project notes (meta:filter:, meta:note:)
        focus.ts            meta:focus and the Focus picker
        seed.ts             First-run seed, wipeAndReseed, clearing an untouched seed before pairing
        tombstone.ts        tombstone(): the bare purge revision
        spaces.ts, customFields.ts, syncHost.ts
      sync.ts, encryptedFetch.ts, tags.ts, stats.ts, maintenance.ts
    store.ts          The only reactive state layer
    diagnostics.ts    Copy diagnostics: counts, versions, recent errors (names and addresses removed)
    watch.svelte.ts   watch(deps, body): runs body before paint when deps change
    touch.ts          nonpassive(): a touch listener that may preventDefault()
    textField.ts      TEXT_FIELD, isTextField(): where typing happens, the notes editor's contenteditable included
    syncCrypto.ts     End-to-end sync encryption
    completion.ts     COMPLETION_FIELDS: what a status change rewrites; Undo restores it. finishOnce(): one finish per double click
    openEdits.ts      Open editors save when the window is left, on Quit and before an update
    modalStack.ts     closeOnBack(); a window Escape handler acts only if isTopLayer()
    lockThrottle.ts   Wrong-PIN count and pause, in localStorage (a restart resets neither)
    confirm.ts        confirmAction(): desktop ConfirmDialog or phone ConfirmSheet answers
    discovery.ts, pairingCode.ts   mDNS discovery, pairing handshake and code entry
    pairingQr.ts      What the pairing QR holds (drawn with `qr`, read with `jsqr`; `qr`'s own reader misses tilted codes)
    focusLock.ts      The day's Focus commitment, as this device's views read it
    focusSync.ts      Shares it between devices through the meta:focus doc
    quickCreate.ts    Quick Add's form result → task; shared by the panel and the Windows window
    logFormat.ts      log: docs → plain English for History; isRealDiff()
    nlpParse.ts       parseQuickAdd(): local regex parsing, no network
    haptics.ts        Single gate for every haptic call; the kinds and where each is used
    deviceRegion.ts   Android: the phone's own first day and clock as defaults, read before mount
    demoSeed.ts       Demo workspace for `npm run build:demo`; compiled out otherwise
    phone/bigText.ts, bigText.css   Android's larger text sizes: classes on body, and every rule for them
    Android-only: localNetwork, focusCard, todayWidget, share, launch .ts
    types, utils, theme, motion, modalHold, focusTrap, notifications, autoBackup,
    attachments, today, undoToast, tagColors, spaceIcons, constants .ts

    app/              The root's pieces; only App.svelte imports them
      startup.ts          The startup sequence, in its load-bearing order
      router.svelte.ts    Which desktop view shows; saves and restores it per session
      lockGate.svelte.ts  App lock's idle and background timers
      deepLinks.ts        Widget and share links (com.offlog.app://…), both shells
      shortcuts.ts, backButton.ts, undoDelete.ts   Window keys, Android Back, Undo after a delete
      connectionLost.ts   A sync request cut off by a lost connection: unhandled, but not an error
      StorageLost.svelte  Stays up once storage has closed, since every action fails until a restart
      ProjectHeader, ShortcutsPanel, Toasts, UpdateBanner, StartScreen, QuickAddFab .svelte

    shared/           Pieces both shells use (cardOrder.ts: a status's cards and Move up/down; blockers.ts)
      iconPaths.ts        The one icon set: one shape per meaning, never redrawn per shell
      privacyPoints.ts    The short privacy page + policy URLs; change with privacy.md
      savedFilters.ts     The only access path to saved filters (meta:filter:)
      needsInput.ts       A button waiting for a field: dimmed, tappable; a tap points at the field and says why
      MarkdownEditor.svelte  The note editor: a plain-text model shown in a contenteditable
      markdownLive.ts     Lines to escaped HTML (the Markdown subset), Enter's list continuation
      editorCaret.ts      Text offset <-> DOM position; reads back what the browser typed
      editHistory.ts      The editor's undo/redo, typing grouped by word and pause
      ProjectNote.svelte  A project's note: load, autosave, follow other devices
      grows.svelte.ts     Grows: a long list drawn only as far as it has been scrolled
      importSummary.ts    What a backup would restore, in words that add up to the button's number
      projectNameHint.ts  The "already exists" nudge while naming a project; never blocks
      Licenses.svelte     Everything shipped A–Z with search, fetched only when opened
      settings/           Settings logic both shells run (classes, *.svelte.ts): displayPrefs,
                          appLockSettings, backupSettings, syncStatus, maintenanceRun; each
                          shell passes its own feedback (toast, dialog or sheet) as options
      AppearanceSettings, TaskHistoryPanel .svelte; calendarDots,
      conflictFormat, conflictPrompt, focusRank, mark, overdueActions, parsedSegments,
      projectGroups, settingsHelpers, shareFile, stepOrder, taskHelpers .ts

    desktop/          Desktop only; the phone path never imports from here
      desktopViews.ts     The views as one chunk; imported dynamically only
      TitleBar.svelte     Windows app only; portal.ts moves sidebar parts into it
      nativeFeel.ts       Windows app only: keeps browser habits (reload etc.) out of it
      openWebLink.ts      On Windows via the open_web_link command (http(s) only)
      textSize.ts         Windows app only: Ctrl with + − 0 sizes the page, kept per device
      openTask.ts         taskToOpen(): a linked task and its project, or the reason shown
      openPanels.ts       Panels drawn over the page in opening order: which task sits under which;
                          menusOpen/holdMenu, so the floating + hides while a menu is open
      fabRoom.ts          Room under a scrolling list's last row for the floating +
      AppLock.svelte      PIN lock; Escape must not dismiss it
      ConfirmPinGate.svelte  Proves the current PIN before changing or removing it
      CardDetail.svelte + carddetail/  one .svelte per block (ActionsMenu, AttachmentsBlock, ChecklistBlock,
          CustomFieldsBlock, ExtrasSection, FieldRows, LinkedBlock, RepeatReminderBlock, StatusPills, TagsField)
      SettingsPanel.svelte + settings/  SettingsHome, a *Settings.svelte per category (categories.ts; Appearance is shared/AppearanceSettings.svelte),
          five *Modal.svelte, the PC-only state classes advancedTools and lazyModal
          (*.svelte.ts; see below the map)
      Sidebar.svelte + sidebar/  ProjectTree (spaces, the rename editor; owns the form rules under
          `.tree-section`), ProjectRow, NewProjectForm,
          SidebarFooter (History/Recycle bin/Settings/sync buttons), projectOrder.ts
      KanbanBoard.svelte + kanban/  ColumnGap, ColumnHeader, CardList, BoardCard, CardMenu .svelte;
          boardDrag.svelte.ts (card, status and touch drag), cardActions.ts (a card's ⋯ actions);
                             Undo for a task change: desktop/taskUndo.ts
      ListView.svelte + listview/  ListToolbar (search, Archived, View menu), BulkBar, ListHead (sort,
          column drag), ListRowCells (one row's cells; the keyed row and its flip stay in ListView),
          RowCheck; pure listSort.ts and listColumns.ts (tests/listSort.test.ts)
      DashboardView, FocusView, AgendaView, FilterBar,
      TimeTravelView, QuickAdd, QuickAddForm, QuickAddWindow, GlobalSearch, TrashView,
      SpaceManager, TagManager, CustomFieldManager, ArchivedProjectsManager, CustomSelect
      (replaces every <select>), CalendarPicker, TimePicker, ConfirmDialog, NamePrompt,
      UpdateModal, PinStar, NotesPanel, PairingQr, OpenFileNotice, PrintSheet .svelte;
      commands, openNotice, printGroups, quickWindow, updateChecker .ts

    phone/            Phone shell; own chunk
      PhoneApp.svelte     Tabs, stacks, nav bar, +, snackbar, keyboard handling
      nav.ts              Tab/stack stores, push/back, navigate(), actions, memo()
      keepScroll.ts       A covered screen's scroll position, put back on Back or tab return
      screenFocus.ts      Focus on a new screen's title; Back puts it on the control that opened it
      reopen.ts           Puts back what was open after Android closed the app in the background
      settings/PrefsPage.svelte  Runs the shared/settings classes so every setting
                          behaves as on desktop; SyncPage.svelte uses SyncStatus the same way
      One .svelte per screen/sheet (Home, TaskScreen, …); PhoneLock, Welcome, Sheet,
      ConfirmSheet, TaskCard, TaskMenu, TopBar, Wheel, TimeWheels, Month; phone.css
      Helpers: format, icons, livingHero, noteEditor, sideways, fabScroll, holdTip,
      presets, rowMotion, openLink .ts
      project/ quickadd/ task/ settings/ agenda/   Per-screen sheets, pages, helpers:
          quickadd/memory.ts (last project, keyboard height), agenda/month.ts (Month grid, picked day),
          settings/syncNow.ts (the one Sync now), settings/rowTaps.ts (a tap on a row toggles its
          switch), settings/cameraPermission.ts (hands the camera permission back to Android)
```

Windows Rust (`offlog-desktop/src-tauri/src/`): `lib.rs` (plugin setup,
`setup()`, the command list), `window.rs` (show/hide, saved state, close to
tray), `tray.rs` (tray menu), `autostart.rs` (the login entry, this user's
only), `shortcuts.rs` (global hotkeys),
`quick_add.rs` (Quick Add window), `region.rs` (first day and clock), `notifications.rs` (reminder toasts),
`open_external.rs` (links and attachments), `sidecar.rs` (NyxDB start with
retries, supervision, teardown), `page_recovery.rs` (reload after a page crash), `sync_commands.rs` (device name, sync info and
password, pairing offer), `sync_host.rs`, `lan_server.rs` (the small HTTP
server behind pairing), `pairing.rs` (its tests in `pairing_tests.rs`), `discovery.rs`,
`snap_layout.rs`, `debug_capture.rs`, `secure_storage.rs` (DPAPI-encrypted
sync password), `webview_env.rs` (the one WebView2 environment every window
uses: same profile and arguments as wry's, crash dumps kept on the PC; the
main window is created in `setup()` for it), `diagnostics.rs` (the log's end
and crash dates for Copy diagnostics), `main.rs`.

**Split components.** `CardDetail` and `SettingsPanel` own the class rules
several children share, as `:global()` under a wrapper of theirs
(`.detail-content`, `.settings-modals`; ExtrasSection owns `.extras-panel`
for the More details blocks). A rule only one child uses lives in that child
(CLAUDE.md, "Splitting markup into children"). Settings' modals (Conflicts,
ConnectDevice, ImportPreview, Maintenance, RecoveryCode) stay mounted while
Settings is open and show themselves. A tab's state and handlers live
in a `*.svelte.ts` class: the ones both shells use in `shared/settings/`
(displayPrefs, appLockSettings, backupSettings, syncStatus, maintenanceRun;
the phone's PrefsPage and SyncPage use the same classes, so a fix lands
on both), the PC-only ones in `desktop/settings/` (advancedTools,
lazyModal); a task's staged
attachments in `carddetail/attachmentDraft.svelte.ts`. `KanbanBoard` owns the inline forms' shared rules (`.col-name-input`, `.quick-add-actions`, `.add-btn`) under
`.board`, and `.col-header`'s hover reveal; `CardList` owns `.card-slot`, whose hover lifts the card and
its menu button. The Board's drag state is one `BoardDrag` (`kanban/boardDrag.svelte.ts`).

## Data Model

One PouchDB database, `offlog`. The `_id` prefix is the document type.

| Prefix | Type | Key fields |
|---|---|---|
| `space:` | SpaceDoc | `name`, `color`, `icon`, `position` |
| `project:` | ProjectDoc | `space_id`, `name`, `columns[]`, `default_view`, `archived` |
| `task:` | TaskDoc | `project_id`, `column_id`, `title`, `body`, `priority`, `due_date`, `tags`, `deleted`, `archived` |
| `log:` | LogDoc | `ts`, `source`, `source_id`, `ref`, `action`, then `field`/`from`/`to` or `diffs` |
| `tag:` | Tag color override | `tag`, `color` |
| `meta:custom_fields` | Field definitions | `fields[]` |
| `meta:sync-host` | Hosting PC's name | `device_id`, `name` |
| `meta:filter:<projectId>:<name>` | One saved filter | `project_id`, `name`, `deleted`, filter fields |
| `meta:note:<projectId>` | A project's note | `project_id`, `body` |
| `meta:focus` | Today's Focus picks; a conflict settles itself, the later pick wins | `date`, `taskIds[]` |

### Rules

CLAUDE.md's Database invariants cover positional done, soft delete,
ordering, `column_id` and the prefixes. In addition:

- **Ties.** Two cards of one status can share a position (pin and unpin, two
  devices adding while apart, a gap halved past what a number holds). A move
  goes through `positionFor()`, which first numbers that group evenly when
  its neighbours tie (`slotIsTied`). A Board drop places the card before the
  shown card it was dropped above, among every card of the status
  (`groupDropSlot`), so filtered-out cards keep their places.
- **Missing status.** A task whose status was removed elsewhere shows under
  the first status (`shownColumnId`) until Repair or a move.
- **Recycle bin** clears tasks binned over 3 months ago (`TASK_RETENTION_MONTHS`).
- **`meta:sync-host`** is written only when the host's name changes, no History.
- **Saved filters** are their own docs, so a filter save can't collide with
  a status edit. Deleting sets `deleted: true`, so an old
  `offlog_saved_filters_<id>` localStorage copy can't bring it back.
  `deleteProject` removes them.
- **Project notes** are their own doc for the same reason. A read that fails
  must surface, never count as empty: an empty note would be saved over the
  real one. `deleteProject` removes it; archiving keeps it.
- **Archive.** Archiving a project archives its open tasks with
  `archivedWithProject: true`; un-archiving restores exactly those.
- **History** is best-effort, excerpted, kept 6 months
  (`LOG_RETENTION_MONTHS`; pruned at most weekly by hourly housekeeping).
  `logChange()` never rejects: a failed log write is a `console.warn` (error
  name only) and the action still resolves. Strings over 120 characters in
  `from`/`to`/`diffs` are stored as 120 characters + `…` and flagged
  `changed: true`; readers must use `isRealDiff()`, not compare excerpts.
  Some entries hold full bodies, so views always show a notes change as
  "Notes updated", never its text.
- **Priority** is `1` low, `2` medium, `3` high. **Pinned** sorts to the top.
- **Source** is the writing device's name, for History (default: the
  device's own, set by `initDeviceName()` before sync starts). Writes read it
  fresh via `currentSource()`; caching it at import stamps the default and
  misses renames.

### Fields with behavior attached

- **Recurrence** (`daily`/`weekly`/`monthly`, interval, weekdays-only): one
  task per series. Finishing moves it back to the first status with the due
  date advanced from the *original* date, computed from the task as edited in
  that save. `repeat_day` brings a monthly task back to its own day after a
  short month; `snoozed_from` keeps a Snooze or Tomorrow out of the next
  reminder; `last_done` tells Focus it was finished today. Undo restores
  everything in `COMPLETION_FIELDS`, not just the status.
- **Attachments.** Bytes live in the task's `_attachments`, so they
  replicate with it; `TaskAttachment` holds metadata only, and its `key` is
  not the filename (two files can share one). 10 MB per file, 10 per task.
  Photos are downscaled to ~1600px and re-encoded as JPEG; PNG stays PNG,
  downscaled only when larger, else kept byte for byte.
  - **Desktop open.** Clicking the file name runs `open_attachment`: copy to
    `<app cache>/open-attachments/<random>/` and ShellExecute it. Copies
    older than an hour are cleared at each open, all of them at start-up;
    debug builds use a `-dev` folder. First use asks once through
    `OpenFileNotice` (`askOpenFile()`, mounted at the App root; flag
    `offlog_attachment_open_notice_off`). Save a copy uses the save dialog.
    A blob `<a download>` works only in a browser.
  - **Android** shares through `shareViaCache()`: one `cache/share/` folder,
    emptied before each share, so at most the latest shared file stays
    (deleting right after the share would break apps that read later).
  - The filename can arrive over sync or from an edited backup, so
    `safeFileName()` strips directory components and leading dots before
    either platform writes it.
- **Related** (`related[]`): non-directional, stored only on the task it was
  added from; the reverse is computed at read time (PouchDB can't write two
  docs atomically).
- **Blocked by** (`blocked_by[]`): directional (the desktop shows both kinds
  in one Linked tasks block). A blocker's done-ness uses the positional rule,
  so it can't drift. A deleted blocker, or one in an archived project, no
  longer blocks.

## Performance & Reliability

Scale-sensitive read paths: `getDashboardData()`, `getTasksForProject()`,
`searchAllTasks()` (benchmarked by `tests/perf.bench.ts`).

- **Indexing.** One Mango index, `idx-type-ref` (`['type', 'ref']`), for
  `getLogsForTask()`: logs aren't cached and a scan grows with the changelog
  (5 ms vs 5.4 s at 100,000 logs). `getTasksForProject()` filters the task
  cache instead (<1 ms; a Mango index would rebuild on first use, 116 s at
  20,000 tasks). Leave `_design/idx-type-project` (created by older builds,
  never queried) in place: design docs replicate, so deleting it would
  ping-pong.
- **Startup never waits for the index.** `createIndex()` ends with a query
  that brings the index up to date, which after a big pairing means every
  doc written since the last start (3.0 s phone start at 4x CPU after 400
  tasks + 4,800 logs, vs 0.3 s). `init()` skips it; `startup.ts` calls
  `buildIndexesWhenIdle()` once the first screen is up (1.5 s, then
  `requestIdleCallback`). `getLogsForTask()` awaits `initIndexes()` itself,
  so History opened sooner just waits. Callers share one promise; a failure
  resolves (History falls back to an `allDocs` scan) and the next call
  retries. `initIndexes()` also registers `pouchdb-find` by dynamic import,
  keeping it (~50 KB) out of the startup chunk; `db.find`/`createIndex`
  don't exist before it runs.
- **Task cache.** `getAllTasksRaw()` caches the full task scan for search,
  dashboard, agenda and tag autocomplete. Each invalidation bumps a
  generation; a reload marks the cache current only if none landed while it
  read. Reads arriving mid-refresh share it while the generation is
  unchanged, so a burst opens one change feed.
- **Change feed.** `subscribe()` shares one live feed (opened with the first
  subscriber, closed with the last). The cache invalidates per change;
  subscribers fire once per 50 ms quiet period. A dead feed restarts after
  2 s and notifies everyone (the gap's changes were never delivered).
- **Storage closed for good.** One aborted IndexedDB write (a full disk)
  closes the database and PouchDB never reopens it. `noteStorageError()`
  (`db/core.ts`) spots it from the feed, `bulkWrite` and task writes, and
  `app/StorageLost.svelte` shows one lasting message with Restart.
- **Permanent deletes take every version.** `everyVersion()` deletes the
  winner and each `_conflicts` rev (Delete forever, Empty bin, project and
  space delete, reset); removing only the winner revives the other version.
  The 3-month clean-up skips an item with an open conflict.
- **Tasks left in a deleted project.** After a sync that pulled something,
  `rehomeLostTasks()` moves live tasks whose project is gone to Unsorted and
  `syncState.rehomed` makes the store say so once.

**Integrity check** (`checkIntegrity()`, ten issue types; list in
`db/maintenance.ts`).

- It reads every doc except `log:` in two `allDocs` range scans
  (`conflictBearingRows()`, `db/sync.ts`). Don't narrow it to a per-prefix
  allowlist: the conflict pass shares those rows and would miss conflicts the
  sync badge counts (e.g. `meta:custom_fields`). `log:` ids have a random
  suffix, so they can't conflict.
- Repairs of a reference to something missing are skipped while sync is
  running or has never completed (`WAITS_FOR_SYNC`): the doc may not have
  arrived yet.
- `repairDatabase()` fixes all but no-statuses and **conflicts**. Conflicts
  are never auto-resolved: PouchDB's winner is arbitrary, not newest.
  `scanConflicts()` settles only the safe cases (pristine default vs real
  edit; phantom conflicts); the rest go to Settings → Sync → Resolve
  conflicts.
- Repair has no undo, so it asks first via `MaintOptions.confirmRepair` (a
  callback, since db/ never imports UI).

**Maintenance run.** `runMaintenanceSteps()`: check → repair → prune
history → prune trash → compact, reported via `onStep`. `isCancelled` is polled between steps; a
running step always finishes.

- Compaction runs once per database ever (`offlog_compacted`): the db uses
  `auto_compaction`, so the pass only matters for databases created without
  it. It is costly (walks the feed from seq 0) and can starve the main
  thread for minutes.
- Every purge writes a bare `{_id, _rev, _deleted: true}` tombstone
  (`tombstone()`, `db/entities/tombstone.ts`). A deleted revision that keeps
  fields keeps attachment digests alive and replicates the deleted content.

**Automatic backup** (`autoBackup.ts`). At most every ~20 h, the same JSON
as a manual export goes to app-private storage (desktop
`appDataDir()/auto-backups/`, Android `Directory.Data`; none on web). Newest
7 kept. Plain unencrypted JSON, on-device, never uploaded.

- The timestamp advances only on success. A future timestamp (clock once set
  ahead) counts as due, as do the two retention stamps.
- It reads through the app's own `db`: a second `PouchDB('offlog')` shares
  the IndexedDB connection, and closing it breaks the app until restart.
- `readAutoBackup()` takes only a name matching the copies' pattern, never a
  path. The Windows app may read text files only inside
  `$APPDATA/auto-backups` and `$APPDATA/auto-backups-dev`
  (`fs:allow-read-text-file`). Debug builds use `auto-backups-dev` so the
  rotation can't push out the installed app's copies.
- The folder is outside IndexedDB, so `getAutoBackupUsage()` adds it to the
  storage figure.

**Restore** (`importJSON()`) updates docs in place.

- A `{stub: true}` attachment whose key the live doc still holds is kept.
- `meta:custom_fields` merges by field id (backup wins on the same id), and
  statuses merge via `mergeColumns`, so anything added since the backup
  keeps its values and tasks.
- `_deleted` and `_revisions` are stripped (a deletion can only come from an
  edited file and would hard-delete across devices). Attachments over
  `ATTACHMENT_MAX_BYTES` or past `ATTACHMENT_MAX_PER_TASK` are dropped.
- Today's Focus picks (`meta:focus`) and the sync-host record are not
  restored: they describe now, not the backup's day.
- Tasks made after the backup follow their restored project: its space, and
  its archived state as archiving or unarchiving it would leave them
  (`alignTasksWithProjects`). A task archived on its own stays archived.

## Testing & Dev Workflows

Test conventions: CLAUDE.md's Testing section. From `offlog-app/`:

| Command | What it is |
|---|---|
| `npm test` | vitest; `tests/setup.ts` shims the `PouchDB` global, an in-memory `localStorage` (Node's shadows jsdom's), `Element.animate`, `matchMedia`, `scrollIntoView` |
| `npm run bench` | `perf.bench.ts`, `scale.bench.ts`; not a CI gate (`perfGuard.test.ts` is) |
| `npm run coverage` | `@vitest/coverage-v8`: per-file line/branch coverage of `src/`, writes `coverage/` (gitignored); not a CI gate |

### CI (`.github/workflows/`)

Jobs that set up Node use Node 26. All but `release.yml` and `audit.yml` cancel
superseded runs on the same ref.

| Workflow | Runs on | Does |
|---|---|---|
| `ci.yml` | `offlog-app/**`, `offlog-desktop/src-tauri/**` | version check, type-check, zero-warning build (`svelte.config.js` makes warnings errors under `CI`), tests |
| `desktop-ci.yml` | `src-tauri/**`, `setup/**`, NyxDB fetch script, `scripts/phase0-repro/**`, the sync-encryption files, `package-lock.json` (deliberately not all of `offlog-desktop/**`) | edit-replication check, encrypted-sync and come-home e2e against real NyxDB, the PC app's `cargo test`, release `cargo build`, then the Setup window's `cargo test` |
| `codeql.yml` | any non-docs change + weekly | JS/TS, Rust, Actions; build-mode `none` |
| `codeql-android.yml` | `android/**`, `capacitor.config.ts`, `package-lock.json` + weekly | Java/Kotlin via `compileDebugJavaWithJavac --no-build-cache` (a cached compile runs no javac). The JDK must install *before* CodeQL init, or the extractor sees nothing. `node_modules` excluded in `.github/codeql/codeql-config.yml` |
| `release.yml` | `vX.Y.Z` tag | version/type/tests first; then the APK (refuses without the release keystore; never debug-signed) and, after the encrypted-sync and come-home e2e, `cargo test` and an updater-key check, the Windows installers; all to a draft Release |
| `audit.yml` | weekly (Monday) + by hand | known vulnerabilities: `npm audit` in `offlog-app`, `cargo audit` on both desktop `Cargo.lock` files (Rust and `cargo-audit` at pinned versions). "Unmaintained" notices don't fail it; SECURITY.md lists the accepted ones |
| `pages.yml`, `release-published.yml` | see Website | |

### Windows distribution

- The installer is **not code-signed** (Windows shows "unknown publisher").
  Why: decisions.md ("Windows code signing"); winget plan: roadmap.md.
- The **updater** has its own signing key (generated once, stored only as a
  GitHub Actions secret), unrelated to code signing.
- The updater reads `releases/latest/download/latest.json`. A draft is
  invisible to it, and for a few minutes after publishing GitHub's redirect
  may still point at the previous tag (propagation, not caching; no throttle
  in `checkForUpdate()`).

### Generating test data

Seed scripts (`offlog-app/scripts/`) run in the DevTools console.
`scripts/audit-shots.js` (Node) drives a demo build in headless Edge from a
JSON plan for the deep audit's scenario sweep: page-only PNGs plus a layout
report (`audit-page.js`, the part that runs in the page). Android text sizes,
touch, rotation and the PC title bar are options; the header lists them. Sync
is off and every request outside the preview page is failed. `--self-test`
checks it against planted faults.

| Source | Gives | Wipes first (`WIPE_EXISTING`) |
|---|---|---|
| `seed-scenario.js` | every feature, random messy content | no |
| `seed-demo.js` | deterministic demo data for screenshots | no |
| `seed-full.js` | every feature to **exact** counts (`TARGET` block) | **yes** |
| `npm run build:demo` | a fresh install fills itself with the demo workspace (`demoSeed.ts`, `VITE_DEMO_DATA=1` via `.env.demo`); debug APKs come from it | — |

- Never serve `seed-full.js` from `public/`: writing there (or running
  build/vitest) with the dev server up reloads the page mid-run.
- **Smaller sets**: write to `new PouchDB('offlog')` (`column.id`, never the
  column object), then reload.

### Resetting to a fresh state

Do this after any real test round.

- **Desktop**: `offlog-desktop/scripts/reset-dev-env.ps1` (debug files
  only). `-IncludeRelease` also wipes the installed app's host config, NyxDB
  data and log; only when confirmed disposable.
- **Web**: `new PouchDB('offlog').destroy().then(() => localStorage.clear())`,
  then reload. Destroying PouchDB alone leaves `offlog_seeded` and a
  zero-spaces state no real install has.
- **Android**: `adb shell pm clear com.offlog.app.debug`, or reinstall.
- **Automatic backups** live outside PouchDB and survive `destroy()`.

### Debugging sync discovery

`offlog-desktop/mdns-browse/` (`npm install && node browse.js`) prints the
`_offlog._tcp` hosts it sees. It separates a discovery problem from a
pairing or replication one.

## How Sync Works

Every device holds a full copy; the optional server is just another copy.
`startSync()` opens live bidirectional replication; remote changes fire
`.changes()` and `store.ts` reloads. Retries wait 30 seconds at most (PouchDB's own wait grows to ten minutes).

**Away and back** (decisions.md). A nearby computer that doesn't answer is
`offline`, never `error`. On Android, `discovery.ts` `watchForHost()` tries at
once when the app is opened or Wi-Fi replaces mobile data
(`@capacitor/network`; the page itself isn't told), and looks for the paired PC
over mDNS if it doesn't answer in 3 seconds, then every minute while the app is
open. Not found: stays quiet. Found: follows it to a new address, or sets
`syncState.hostHere` (`blocked`, `moved`), which is an error and marks Home's
gear. `tests/comeHome.e2e.test.ts` plays it against a real NyxDB.
capacitor-zeroconf keeps one browser: a `watch()` before `close()` is ignored,
and only `close()` lets go of Wi-Fi multicast. So searches take turns
(`takeTurn()`), each ends with `unwatch` + `close`, and the plugin is patched to
read the phone's addresses again on every search (the stand-in in
`discoveryWatch.test.ts` follows the same rule).

**Sync state** (`syncState`): `lastSynced` persists; `describeSyncError()`
makes errors whole plain sentences.

**Conflicts.** Both revisions survive; PouchDB picks a deterministic winner
and the loser stays a live branch until each losing revision is removed.

- Counted only after a sync that pulled something (and the session's first
  settle).
- `resolveConflict()` gets the revisions the screen showed and throws
  `ConflictChangedError` if sync changed them meanwhile.
- On a project or `meta:custom_fields` it combines: other sides' extra
  statuses go before the chosen side's last (`mergeColumns`) and extra
  fields are kept, since tasks use them. A status deleted on one side can
  come back; nothing is lost.
- **Phantom conflicts** (made by NyxDB before v0.1.7; decisions.md):
  `removePhantomConflicts()` runs once per device and removes a losing leaf
  only if the server's history of the shown version lists it; marked done
  (`offlog_phantom_cleanup_v1`) only after every conflicting doc is checked.

**End-to-end encryption.** With a sync key (`offlog_sync_key`, 32 bytes,
base64, from the PC), the remote PouchDB gets `fetch: encryptedFetch(...)` and the database is
`encryptedDbName(key)` (`offlog-e-` + 16 hex of SHA-256 of the key, same in
`sync_host.rs`). Without a key it is the readable `offlog` (a hand-set
server or a PC without a key).

- **What the fetch covers.** It rewrites `_bulk_docs`, `_revs_diff`,
  `_bulk_get`, `_changes`, `_all_docs` and single-doc/attachment reads, and
  seals `_local/` checkpoints (`sealLocal`; one that won't open reads as
  404, so comparison restarts; one turning up in a listing or as a document
  was planted and is refused and counted). `_design/` docs are encrypted like any
  other. Only the server root (its uuid feeds the replication id) and the
  database's info and create request pass through. Docs are sealed one at a
  time.
- **Keys.** `syncCrypto.ts` derives five keys by HKDF, among them:
  - **ids**: `x:` + base64url(iv ‖ AES-GCM(id)), iv = HMAC(id)[0..12].
    Deterministic, so revisions match and any device can reverse a server
    id; only the exact spelling opens (a loose twin would alias a real doc).
  - **documents**: `{_id, _rev, _deleted?, _revisions?, _attachments?, e}`,
    `e` sealing `{i: id, d: body, a: {name: {content_type, digest}}, r: _revisions}`.
    AAD binds server id, rev and deleted flag; the sealed history must end
    in that rev and replaces the server's; server attachment names must be
    exactly the sealed ones.
  - **attachments**: 2-byte type length, content type, bytes, under their
    own key; AAD = server id + name, IV = HMAC of all that (same content
    seals to the same bytes, so NyxDB dedupes). Stored as
    `application/octet-stream`, returned with the real type.
- **Rejected docs.** What doesn't open is dropped before the replicator and
  counted once per server revision in `syncState.rejected` (Settings → Sync;
  reset per remote).
- **Fails closed.** A request outside its database, an unhandled endpoint, a
  filtered `_changes` or keyed `_all_docs`, or any write other than
  `_bulk_docs` with `new_edits: false` and checkpoint PUTs is refused.
  `remote()` refuses an `offlog-e-` address without a key.
- **Desktop.** `initTauriSyncDefaults()` takes the key from `get_sync_info`.
  Moving off a `/offlog` URL sets `offlog_plain_server_to_retire`;
  `retirePlainServer()` (after a settled sync, from `markSynced`) pulls that
  database in, unchecked, destroys it and clears the flag. An app without
  encryption can't recreate it, since pairing requires protocol `v: 3`
  (`pairing.rs` `PAIRING_VERSION`, 426 otherwise).
- **Phone.** It gets the key in the pairing reply. `clearPairedHost()` (Own
  server, a hand-typed desktop URL) drops it, so a hand-set server syncs
  readable.
- **Test.** `tests/encryptedSync.e2e.test.ts` runs two devices through real
  NyxDB and reads the server raw (Desktop CI, release.yml; skips without the
  binary).

## Theme System

Color rules (tokens only, both blocks, `color-mix` tints, brand-color file
list) are in CLAUDE.md's Theming section; this table is the only copy of the
tokens. `constants.ts`'s `PRIORITY_COLOR` is fixed hex for medium and high;
low has no hue (`--border-strong`), so green keeps meaning done.

| Token | Light | Dark | Role |
|---|---|---|---|
| `--bg` | `#F6F7F9` | `#181A20` | page background |
| `--surface` | `#FFFFFF` | `#242934` | cards, panels |
| `--sidebar-bg` | `#FBFBFC` | `#101218` | sidebar |
| `--top-tint` | `--accent` 11% over `--bg` | same | where the phone background `--wash` starts |
| `--statusbar-fill` | `#f6f7f9` | `#181a20` | Android status-bar strip: `--bg` (`--wash` under `body.statusbar-glow`), `--hero` under `body.statusbar-hero` |
| `--col-bg` | `#ECEEF2` | `#1E222C` | Board status column fill |
| `--border` | `#E2E4EA` | `#2F3542` | hairlines |
| `--border-strong` | `#C7CBD6` | `#3F4657` | stronger dividers, scrollbar |
| `--state-hover` / `--state-press` | `8%` / `12%` | same | hover / pressed tint alpha; `16%` / `22%` in high contrast |
| `--hover` / `--press` | derived | derived | `color-mix(--text, --state-*, transparent)`: tint of the element's own ink, visible on any ground |
| `--text` | `#1F2937` | `#F3F4F6` | primary ink |
| `--muted` | `#4B5563` | `#A3A9B7` | secondary ink |
| `--faint` | `#5F6674` | `#8B93A5` | tertiary ink, placeholders |
| `--accent` | `#575FCA` | `#8590E5` | indigo: buttons, active states |
| `--accent-ink` | `#4C54BD` | `#9AA3EE` | accent text on an accent tint, 4.5:1 |
| `--check-ring` | `--faint` 75% | same | unticked check border, 3:1 on cards (declared on `body`) |
| `--on-accent` | `#FFFFFF` | `#181A20` | ink on accent/overdue/due-soon/faint fills |
| `--hero-base` / `--hero` | `#575FCA` | `#373D81` | phone loading screen and Home hero light; `--hero` = base shifted by `--hero-dh` / `--hero-dl` (`phone/livingHero.ts`) where relative color works |
| `--ink-fixed-dark` | `#181A20` | `#181A20` | ink on `--success`, the pairing QR |
| `--paper-fixed` | `#FFFFFF` | `#FFFFFF` | the pairing QR's paper, text over the camera |
| `--danger` | `#BD4138` | `#E77F7C` | destructive actions |
| `--prio-medium` | `#9A6412` | `#F0C25F` | Medium priority dot, bar, label |
| `--prio-high` | `#C93445` | `#EC7483` | High priority dot, bar, label |
| `--success` | `#5ABE73` | `#74D791` | done, sync ok (dots, fills) |
| `--switch-off` | `--border-strong` 60% + `--text` | same | off switch track (3:1+) |
| `--success-ink` | `--success` 50% + `--text` | same | green text/icon (`--success` alone is 2.3:1 on white) |
| `--success-mark` | `--success` 70% + `--text` | `--success` | meaningful green dot, line or tick (3:1+) |
| `--due-soon-bg` / `-ink` | `#FAF3D4` / `#884826` | `#372F1A` / `#EFC365` | due today/tomorrow chips |
| `--overdue-bg` / `-ink` | `#F8E4E4` / `#AB3730` | `#351A21` / `#EA7F8C` | late chips and counts |
| `--toggle-knob` | `#FFFFFF` | `#FFFFFF` | fixed; the track carries the theme |
| `--inverse-surface` / `--on-inverse` | `#2B313D` / `#F3F4F6` | `#353B49` / `#F3F4F6` | the line shown while files are dragged over a task |
| `--glass-fill` / `--glass-solid` | `--surface` 48% / `--surface` 96% + `--bg` | `--surface` 62% / same | glass see-through fill / solid fallback |
| `--glass-edge` / `--glass-hi` | `--text` 7% / `--surface` 45% | `--text` 7% / `--text` 3.5% | glass hairline / inset top highlight |
| `--glass-edge-hover` | `--text` 18% | `--text` 20% | hairline on hover (glass never grows a shadow) |
| `--glass-shadow` | 1px + 2px black 3% / 2% | 10% / 6% | hint of shadow under glass |
| `--ambient` | 160° wash, `--accent` 3% → clear → 2% | 4% → clear → 3% | the desktop window's one even light |
| `--glass-blur` | `blur(10px)`, no saturation | same | the one blur; never animated |
| `--pop-fill` / `--pop-blur` / `--pop-edge` / `--pop-hi` / `--pop-shadow` | `--surface` 80% / `blur(16px)` / `--text` 14% / `--surface` 70% / 2px + 10px black 6% / 8% | same / same / same / `--text` 18% / same | menus and drop-downs (`.glass.pop`): frosted, brighter edge, unsaturated |
| `--glow` | `--accent` 8% | `--accent` 9% | faint halo of a selected item |
| `--sel-fill` / `--sel-ring` | `--text` 8% / 1px `--accent` 14% + 6px `--glow` | same | where you are (tab, day, page, field focus) where scoped rules outrank `.is-selected` |
| `--pick-fill` / `--pick-ink` | `--text` / `--surface` | same | the chosen one of several options: chips, segments, status, priority, icon pickers, chosen calendar day, dropdown value |
| `--rail-bg` / `--rail-hover` | `--text` 6% / 7% | same | desktop header rail (34px, 26px buttons, selected = `--surface` pill + glow); phone `.p-seg` is the same on `--col-bg` |
| `--field-bg` | `--text` 5% | same | desktop fields and secondary buttons: soft fill, transparent 1px border (focus colors it), never an outline |
| `--line` | `--text` 7% | same | the one divider tone; only for dense tables, menu groups, the Board card footer, pinned bars over scrolling content; never under a heading |
| `--r-s` / `--r-m` / `--r-l` / `--r-xl` | 8 / 10 / 14 / 20px | same | inner controls / fields, buttons / cards, columns / dialogs, glass (`--radius` = `--r-l`, `--radius-sm` = `--r-m`) |
| `--fs-2xs` … `--fs-t` | 10 / 11 / 12.5 / 13.5 / 15 / 17 / 20px | same | desktop and shared-component type scale (phone screens use `--p-fs-*`) |
| `--elev-1` / `-2` / `-3` | 1–3px soft / 12px soft / 32px 14% (+ `-up`, `-side`) | 1px `--text` 7% edge + darker | the only shadows: resting / floating chrome / overlays. Phone `--p-shadow` = `--elev-1`. Only knobs, scroll fades, the drag ghost and scrims keep their own |

### Fluid glass (`.glass`, `.is-selected` in app.css)

- **Where.** Floating chrome (bars, menus, drop-downs, sheets, toasts, view
  headers) and, on desktop, the sidebar, home cards, Board columns and
  cards, Agenda panels. The error toast stays solid. The desktop sits on
  `--ambient`; no solid color bands.
- **When solid.** Solid by default; see-through only where
  `backdrop-filter` works and neither `prefers-reduced-transparency` nor
  Settings → Reduce transparency (`body.reduce-transparency`; Android feeds
  the media query nothing) objects. Also solid inside other glass (except
  `.glass-inner`) and under High contrast (2px edge). Never glass on forms
  or over a scrim (it turns muddy): palette, dialogs and phone sheets stay
  solid (`.glass.solid`). Quick add is the exception: frosted, over a
  lighter scrim.
- **Blur gotchas.** A parent with `opacity`, `filter` or `clip-path` confines
  the blur. A blurred element contains its `position: fixed` descendants and
  walls off what a menu inside can blur, so static glass (Board columns,
  Agenda panels) carries `.flat`: same fill, no blur.
- **Menus.** `.glass.pop` is frosted even inside glass; a drop-down inside a
  menu goes solid.
- **Selected.** Neutral pill plus weight, accent glow on `::after`; hover
  never glows.
- **Color policy.** Primary buttons neutral (`--text` fill, `--bg` ink),
  destructive `--danger`. The + buttons are neutral glass; only toast Undo
  is filled accent. The chosen one of several options (chips, segments,
  status, priority, icons, a calendar's chosen day, a dropdown's current
  value, a Focus pick) is solid `--pick-fill` with `--pick-ink`;
  where you are (tab, page, counts, field focus) is the softer
  neutral pill (`--sel-fill`) with `--sel-ring`; accent is left for today's
  ring, checks and drop lines. No dashed lines.
- **Phone floating glass** (tab menu, +, toast, select bar) is
  `.glass.pop.p-float` (`phone.css`); scrollers pad their end from
  `--menu-end`. The select bar takes the menu's place. A chosen pill is
  `--pick-fill`.
- **Phone cards** (`.p-card`) and groups (`.p-group`) are solid glass:
  `--glass-solid` with the edge and highlight, never see-through. Nothing
  moves behind them, so see-through only lowered text contrast.

### Other theme facts

- Saturated colors are muted (OKLCH chroma ×0.8, every text pair still AA).
  Space and tag colors are stored as picked and muted at render by `soften()`
  (`tagColors.ts`), which uses `oklch(from …)` (Chromium 119+; older
  WebViews drop it and the dot goes blank).
- `body.high-contrast` / `body.dark.high-contrast` raise `--border`,
  `--border-strong`, `--text`, `--muted`, `--faint`, never meaning colors.
  Phone `--p-fs-*` and `--p-shadow` live in `phone/phone.css`.
- Widget colors mirror `--text`/`--accent`; `colorWidgetBg` = `--bg` light,
  `--surface` dark.
- `generate-icons.cjs` and `generate-splash.cjs` need
  `npm i --no-save sharp` in `offlog-app/` first.
- `SettingsPanel` is a DOM *sibling* of the sidebar; neither inherits tokens
  from the other.

## View Persistence

Desktop: last view in `sessionStorage` `offlog_view` (`{ view, projectId,
mode }`); active space/project ids in `localStorage`. The phone opens on
Home when the person starts it. When Android closed it in the background
(opening the camera is enough), `phone/reopen.ts` puts back the open tab,
screens and the whole Quick Add draft (text, note, project, date, priority,
reminder, tags): `keepOpen()` saves them to `localStorage`
`offlog_phone_open` as the app leaves, and MainActivity opens
`com.offlog.app://restore` on the restart, which calls `reopen()` (read once,
then removed). Unfolding a foldable (the phone layout goes away) keeps the
Quick Add draft too, and reopens it when the phone layout comes back.
Back keeps each covered screen's scroll place (`phone/keepScroll.ts`) and its focused control (`phone/screenFocus.ts`); a newly opened screen puts focus on its title.

## Notifications

`notifications.ts` imports `db.ts`, never the reverse. `reminder_at` is an
absolute ISO instant, independent of `due_date`. Permission is requested
lazily, never on load.

- **Recompute everything.** `rescheduleAll()` runs from `store.ts`'s
  `reload()` (after every mutation and sync change) and computes every
  active task's reminder afresh; done, deleted or archived tasks simply drop
  out. Web and Windows re-arm their timers each time. Android cancels and
  re-arms only when the plan (each alarm's id, ring time, title and text,
  plus the exact-alarm grant) differs from the last completed pass or
  `getPending()` no longer lists exactly those alarms; otherwise a pass is
  one `getPending()` call. The plan is forgotten before any alarm is
  touched, so a failed pass is redone in full, and a permission change
  forces a pass. The channel and action types are set up once per session
  (again after a failure).
- **Quiet hours** (`applyQuietHours()`) push a reminder to their end,
  staggered, on every platform. Android re-arms by when a reminder rings, not
  by `reminder_at`, and leaves an alarm due in the last 15 minutes alone: it
  may only be late, and the plugin lists rung ones as pending too.
- **Firing never writes to the task.** Clearing `reminder_at` would sync and
  cancel the phone's alarm, and offline clears would conflict. Desktop and
  web remember shown reminders in `offlog_fired_reminders` (localStorage,
  `id:reminder_at`, last 500). Catch-up clears a fired reminder once 24 hours
  old, except on a repeating task, whose next reminder comes from it.

| Platform | How reminders fire |
|---|---|
| Android | `AlarmManager`, so they fire with the app closed (details below); after a restart, one-time reminders from the last 24 h that never rang ring once (patched plugin, below) |
| Windows | JS `setTimeout` timers in the tray app plus the web's 24-hour catch-up, re-armed hourly; nothing fires after Quit |
| Web | Best-effort, no push backend: `setTimeout` only while the tab stays open, plus a load-time catch-up for the last 24 h (`CATCH_UP_WINDOW_MS`); older missed reminders are cleared |

**Android.** Task ids hash to 32-bit ints. Needs `POST_NOTIFICATIONS`,
`SCHEDULE_EXACT_ALARM`, `RECEIVE_BOOT_COMPLETED`. The plugin's `schedule()`
asks for missing grants itself, so Offlog gates both:

- Exact alarms are requested only while `exactAlarmState` is `granted`
  (else it opens "Alarms & reminders" every launch). Without the grant,
  reminders are inexact and `exactAlarmNudge` prompts the user.
- `scheduleNative()` schedules nothing until `POST_NOTIFICATIONS` is granted;
  it is asked at the first reminder the user sets, never at launch. A fresh
  install's "not asked" reads `default`, not `denied`.
- `recheckGrants()` on every resume reschedules if the exact-alarm grant
  changed.

**Windows.** At fire time `check_desktop_notification_setting` reads
Windows' per-app switch (off: the reminder is kept, permission reads
denied). Toasts come from `send_task_notification` (Reminder scenario);
actions return as `notification-action`, with the due date the toast rang
for: on both platforms a button on an old reminder does nothing once its turn
of a repeating task is over. There is no COM activator, so a
toast acted on after Quit does nothing. AUMID `com.offlog.app`, registered
by the Start-menu shortcut.

## Mobile (Android)

Notification icons, build steps and the no-Gradle rule: CLAUDE.md.

**Release builds are shrunk by R8** (44% smaller); debug builds aren't, so a
class R8 wrongly removes fails only in a release. Test a release build after
adding a plugin. Names are kept (`-dontobfuscate`), so stack traces stay
readable. `scripts/patch-capacitor-app.js` also patches capacitor-zeroconf's
build file for Android Gradle plugin 9, its `watchService()` to re-read the
phone's addresses, and @capacitor/local-notifications so each reminder notes
when it rang (`offlog_rang`) and the boot restore rings the ones that came due
while the phone was off. `tests/pluginPatches.test.ts` checks they landed; the
script fails the install if upstream code moved.

- **Breakpoints** 900/768/600/440px.
- **System font size**: `fontScale` is in MainActivity's `configChanges`
  (no activity recreate, which would lose the open screen);
  `onConfigurationChanged` rescales WebView text zoom.
- **Touch drag on the desktop Board** (tablets get desktop views): HTML5 drag
  doesn't fire on touch, so `kanban/boardDrag.svelte.ts` uses touch events +
  `document.elementFromPoint`.
- **Status bar** (CLAUDE.md, Android gotchas; needs `viewport-fit=cover`).
  The phone has one background, `--wash` (app.css): a tint under the clock
  easing into `--bg`. The strip, screens and sticky bars all paint it from
  the same point, so no seam shows; never give a bar its own fill or edge.
  Screens claim the strip via `claimStatusBar()` (theme.ts): Home and TopBar
  the glow (`body.statusbar-glow`), Welcome plain (`null`). The newest live
  claim wins; releasing hands it back. The class changes only after the
  native icon style lands. `setStatusBarOnHero()` is only for the loading
  screen. Tints drop under App Lock (`setStatusBarSuppressed`) and on a 0px
  strip (`stripVisible()`). The strip (z-index 299) sits under every scrim.
- **Keyboard** (`adjustResize`): PhoneApp hides the nav bar and + while a
  text field is focused and the visual viewport is >150px shorter than its
  tallest at this width (and not pinch-zoomed).
- **Quick add panels vs keyboard** never share the screen. Refocusing the
  title must happen inside the tap (Android raises the keyboard only for
  gesture focus). Panels take the last measured keyboard height
  (`quickadd/memory.ts`).
- **Quick add parse feedback**: the input has transparent text over an
  `aria-hidden` mirror tinting `parseQuickAdd()`'s `spans`; both must share
  font, line-height and padding, and the mirror sizes the field as text
  wraps. "Keep as text" inserts the parser's `\` escape.
- **Home-screen widget** (`OffologWidgetProvider.java`,
  `res/xml/offlog_widget_info.xml`): "Quick actions" (Focus, Quick Add,
  Home). PendingIntent changes need re-adding (CLAUDE.md).
- **Today widget** (`TodayWidgetProvider.java`): how many tasks are left
  today, how many are overdue, and the first tasks (an empty day shows the
  next day's). Every store reload sends the open dated tasks of the next
  month through `todayWidget.ts` and `TodayWidgetPlugin` to private storage.
  The widget sorts them by day itself, so it turns over at midnight with the
  app closed. A change made on another device shows once the phone's app has
  synced it.
- **First day and clock** (`RegionPlugin.java`, `deviceRegion.ts`): the
  WebView's `Intl` sees only the language, not Android 14's Regional
  preferences or the 24-hour switch, so `main.ts` asks the phone before
  mounting (300 ms at most) and its answer replaces the locale default. The
  first day is the Regional preferences one if set (the locale's `fw`
  extension), else the custom of the time zone's country (ICU
  `TimeZone.getRegion`): English (US) is used everywhere, so the language's
  region is a poor guess. A calendar app's own first-day setting is private to
  it. A choice saved in Settings still wins.
- **Haptics** (`HapticsPlugin.java`, `haptics.ts`): Android's own clicks
  through `View.performHapticFeedback`, each kind falling back to the nearest
  constant on older Android. Wheel and drag ticks are spaced at least 35 ms
  apart; a "could not save" click comes only within 1.5 s of a touch.
- **Focus on the lock screen** (`FocusCard.java`, `focusCard.ts`): an
  ongoing notification; on Android 16+ a Live Update with a status bar chip.
  Off by default (Settings, Notifications); when on, it comes up with the
  day's picks. It ends when all are done, at midnight, or for the day on Stop
  or a swipe. Done is kept in private storage until `focusCard.ts` writes it
  to the database: at once while the app is alive, else on the next open.
  With App Lock on it carries no titles and no Done.

## Desktop (Tauri)

`offlog-desktop/`'s `frontendDist` is `offlog-app/dist`; the only new code
is Rust.

- **No bounce.** `overscroll-behavior: none` (app.css) and
  `ElasticOverscroll` in `additionalBrowserArgs` (tauri.conf.json) stop the
  page bouncing past its end. That setting replaces Tauri's own switches, so
  the line repeats them.
- **Print.** Ctrl+P or the header button prints the open project's open
  tasks, as its view filters them: `PrintSheet.svelte` replaces the app on
  paper and calls `window.print()`. Not on Android, whose WebView cannot
  print.
- **First day and clock** (`region.rs`, `deviceRegion.ts`): WebView2 takes
  its language from the Windows display language, while the first day and the
  taskbar clock follow the Regional format (an English (United States) display
  with a German format: Monday, 24-hour). Both windows ask `get_region`
  before mounting (`GetLocaleInfoEx`, user overrides included), as on
  Android.

**Title bar.** No native frame (`decorations: false`);
`window_state_flags()` never saves or restores `DECORATIONS`.
`TitleBar.svelte` sits above the page and the lock screen; sidebar parts
portal into its slots, which go inert under lock or a modal (caption buttons
never). Full-height panels start at `--chrome-top`.

- **Snap layouts** need `WM_NCHITTEST` → `HTMAXBUTTON`, which WebView2 never
  receives, so `snap_layout.rs` lays an invisible child window over the HTML
  maximize button. It must stay `WS_CHILD | WS_CLIPSIBLINGS` with no
  extended styles. TitleBar reports the button rect on every resize and
  scale change (a monitor move fires no page resize).
- In System theme `theme.ts` calls `setTheme(null)`: a forced window theme
  also forces the WebView's `prefers-color-scheme`.
- **Debug page capture** (`debug_capture.rs`, debug only): writing a path
  into `%TEMP%\offlog-debug-capture.req` renders the page via WebView2
  `CapturePreview` to that PNG. Page pixels only; never capture the screen.

### Embedded sync host (`sync_host.rs`)

First launch generates a random port, admin password and 32-byte sync key,
saves them to `app_data_dir()/sync-host.json`, and spawns
[NyxDB](https://github.com/hrach-gevorgyan/nyxdb) configured only by env
vars. A Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) kills it on every
exit path, crashes included. `scripts/fetch-nyxdb-win.ps1` builds it from a
pinned tag (`$Ref`), checked against its commit id, `--locked`; the binary
is not committed. An installed app runs only its bundled copy; only debug
falls back to `vendor/nyxdb-win`.

- **Identity.** `sync-host.json` is the host's identity; regenerating it
  breaks every paired phone. Written via temp file + rename. Unparseable →
  renamed `.bad-<unix-secs>` before a new identity; unreadable →
  session-only identity, file left alone.
- **Adding a key.** A file without a key gains one once, with a new
  password, so phones without the key stop syncing rather than write
  readable docs. `ensure_database` creates the key-named database
  (`encrypted_db_name`), so a new key starts empty and the app re-uploads;
  nothing is wiped under a running replication. Old-key databases
  (ciphertext only) stay.
- **Port** is drawn once from Windows' dynamic range and saved.
  `ensure_port_usable()` moves to a fresh port (same password) when another
  program holds it. `initTauriSyncDefaults()` re-reads URL and credentials
  every start.
- **Readiness** is NyxDB's welcome document (`fetch_uuid`), never a bare TCP
  accept, so a foreign listener never gets the password. Database creation,
  pairing server and mDNS wait for it; after 20 s the thread keeps retrying
  (1 s → 30 s backoff) while the process lives.
- **Data folder** (`nyxdb.sqlite` + `att/<db>/<sha256>`): NyxDB sweeps it
  itself; Offlog never deletes inside it while NyxDB runs. NyxDB upgrades an
  old sled store on first start and keeps those files as `sled-backup/`.

**Supervision** (`supervise_nyxdb()` in `sidecar.rs`, every 5 s):

- An exit respawns NyxDB with the same settings in the original Job
  (`respawn_nyxdb()`). `RestartPolicy`: doubling to 60 s; a burst within
  `CRASH_WINDOW` pauses for `REST_AFTER_CRASH_BURST`, then starts over.
- Pairing server and mDNS start once per session. A ready restart emits
  `sync-host-restarted` → `syncNow()` (as does waking from sleep).
- **Damaged store**: exit code 3 twice in a row → the data dir (with `att/`)
  is renamed `<name>.damaged-<unix-secs>`, NyxDB starts fresh and devices
  re-upload; Settings → Sync shows where. Newest two set-asides kept.
- **Teardown** (`terminate_nyxdb()`, debug `reset_sync_data`) sets
  `NYXDB_STOPPING`, re-checked under the `NyxdbProcess` lock, so a quit
  isn't a crash. It sends Ctrl+Break (NyxDB has its own process group),
  waits 1.5 s, then kills the Job.

**Sync URL default:**

| Platform | Default |
|---|---|
| Android | `''` |
| Desktop web | `127.0.0.1:5984` (hand-installed server) |
| Tauri | resolved at boot by `initTauriSyncDefaults()` before `startSync()`; the sidecar uses a random port, so skipping it hits whatever listens on 5984 |

**Firewall.** NyxDB listens on `0.0.0.0`; pairing and mDNS run in
Offlog.exe. First start prompts for `nyxdb.exe` and `Offlog.exe`; the
per-user install can't add rules, and after Cancel Windows won't ask again.
Pairing errors and the phone's "Can't reach" card name the firewall; fix via
Windows Security › Firewall & network protection › Allow an app through
firewall, for both.

**Debug vs release on one machine.** Same identifier, same app-data folders;
per-build files split on `debug_assertions`. Release names must never
change.

| | release | debug |
|---|---|---|
| host identity | `sync-host.json` | `sync-host.dev.json` |
| NyxDB data | `nyxdb-data/` | `nyxdb-data-dev/` |
| sync credential (DPAPI) | `sync-secret.enc` | `sync-secret.dev.enc` |
| WebView2 profile | `%LOCALAPPDATA%\com.offlog.app\EBWebView` | `…\com.offlog.app\webview-dev\` |
| log | `…\com.offlog.app\logs\Offlog.log` | `…\logs\Offlog-dev.log` |
| single-instance lock | yes | none (keyed on identifier; would surface the installed app) |
| "Start with Windows" | toggles and refreshes | disabled, never rewritten |

Both load `tauri.localhost`, so without the WebView2 split a dev run would
use the installed app's data. Debug sets `create: false` on the window in
`run()` and builds it in `setup()` with `.data_directory(...)`.

### Discovery and pairing (`discovery.rs`, `pairing.rs`, `discovery.ts`)

Full protocol and limits: [security.md §1](security.md#1-connecting-a-phone-to-your-pc-pairing).

- mDNS `_offlog._tcp` carries a uuid and pairing port, no credentials.
- **Android 17** (the app targets it) blocks the local network until allowed
  (`ACCESS_LOCAL_NETWORK`, shown as "Nearby devices"); connections just time
  out. `localNetwork.ts` explains and asks: before pairing, at startup when
  sync is on with a local address (weekly at most), and from the Sync card.
  Its Java half is `LocalNetworkPlugin`.
- The PC's QR carries the code plus its LAN addresses, so pairing works
  without mDNS; re-finding a PC whose address changed still needs mDNS. The
  phone scans with the WebView's camera (`getUserMedia`, which Capacitor
  turns into Android's permission question) and decodes in JS.
- Pairing is a separate small HTTP server (`POST /pair`; `/prove` below). The PC shows a
  10-character code (Crockford base32; the phone ignores case and dashes,
  reads O/I/L as 0/1), single-use, valid 5 minutes. The phone posts a
  PBKDF2-derived proof (never the code) and gets the credentials and sync
  key back AES-256-GCM-encrypted under a key derived the same way. No fixed
  username/password constants.
- The same port answers `/prove` (`host_proof`): `discovery.ts` follows the
  PC to a new address only after this shows it holds the sync key, and
  pairing saves nothing until it does. A PC on 7.3 or older has no `/prove`
  (403 or 404): the phone says to update Offlog there; it never pairs
  without the proof, since a relay could answer the same.
- Logs only outcomes ("succeeded", a count of rejections), never code,
  proof, nonce or response. `lan_server.rs` allows 16 connections, 4 per
  device, 10 s each; over that they are closed unanswered.
- The phone keeps the host uuid (to re-find it) and
  `offlog_paired_host_name` (display only). Own server clears both
  (`clearPairedHost()`), or the stale-host re-resolve would point sync back
  at the computer.
- Before advertising, the PC browses 1.5 s for other hosts
  (`browse_for_others` → `get_detected_other_hosts`); Settings → Sync warns
  (`checkForOtherHosts()`, `otherHostsDetected`).

**Tray-resident** (`window.rs`, `tray.rs`). Closing hides; Quit is only in the tray (Show
Offlog / Quick Add / Settings / Start with Windows / Quit), with the same NyxDB
cleanup. Quit first emits `quitting`, waits up to 4 s for the page to save an
open task and call `quit_now`, then exits anyway. Every hide goes through
`hide_to_tray()`, whose `window-away` event (true: hidden, false: minimized)
saves open editors and drives App Lock. Only Offlog's own pages may load
(`is_own_page`). `bring_to_front()` toggles `always_on_top` because a bare
`set_focus()` from a background thread hits Windows' foreground lock.

- **Start with Windows** (tray menu, Settings → Advanced, and a switch on the
  Setup window's options step, on by default; the plain NSIS pages used
  without WebView2 show a finish-page box, ticked on a first install and
  showing the current choice where Offlog ran before, `installer-hooks.nsh`): HKCU `Run` = `Offlog.exe --minimized` (stays in
  tray). `autostart.rs` writes only this user's entry, never HKLM, even when
  Offlog runs as administrator (the tray switch could not remove that one).
  Release starts rewrite an enabled entry, except when Windows' Startup apps
  switch is off (`enable()` would turn it back on).
  `markUpdateRelaunch` makes the post-update start show the window. Updates
  install with no window (updater `installMode: quiet`, NSIS `/S /R`): the
  installer itself starts Offlog again; per-user, so no admin prompt. The
  tray checkmark is re-read from the registry each time.
- **Window placement** (tauri-plugin-window-state) never restores
  visibility. The plugin saves only on normal exit, so `window.rs` also saves on
  close-to-tray, Quit and before an update.
- **Global shortcuts**: `Ctrl+Alt+O` brings the window back on Dashboard,
  `Ctrl+Alt+N` opens Quick Add's small window. Each is skipped if its file
  (`global-shortcut-off`, `quick-add-shortcut-off`) exists in the config
  folder (Settings › Advanced › Shortcuts, `set_global_shortcut_enabled`),
  since AltGr arrives as Ctrl+Alt and would swallow e.g. Polish "ó".
- **Quick Add window** (`quickadd.html`, label `quickadd`): made on first
  use, then kept hidden; Windows' acrylic glass, always its form's height.
  It has no database, and may only use events, its theme and its own
  show/size/hide commands (`build.rs` declares every command, `capabilities/`
  says which window may call it): the main
  window's page (`quickWindow.ts`, alive in the tray) sends it the projects
  and creates the task it sends back. Behind App Lock it never opens; the
  main window does. WebView2 arguments must match the main window's, and
  window-state skips it. Each add carries an id: the main window answers an
  id once (the last 20 kept), so a slow answer retried never adds twice. The
  window takes Ctrl+F/K/N/P itself so the engine's own never run.
- **Page crash** (`page_recovery.rs`): if the page's process ends, it is
  loaded again, at most 3 times in 10 minutes; a hung page is left alone.
- **Updates** (`updateChecker.ts`): an offer on screen stays through a later
  check; "Restart to install" goes to an `installing` step that runs once.
- **Sync server start** (`sidecar.rs`): a first start that fails is tried
  again after 5 s, doubling to 5 minutes, until it works or Offlog quits; a
  failure later is the supervisor's (crash restarts).

**Content Security Policy.** Desktop: `tauri.conf.json`; web and Android:
`vite.config.ts`'s `cspPlugin` (build only). Rule-by-rule rationale:
security.md §5. `connect-src` needs `http://*:* https://*:*` (bare
`http://*` is port 80 only; sync targets use random ports); `style-src`
keeps `'unsafe-inline'` for per-space color attributes.

### Installer

Two files per release: `Offlog_X_Setup.exe`, the download, and Tauri's NSIS
`Offlog_X_x64-setup.exe`, which the updater installs.

- **Setup** (`offlog-desktop/setup/`, a wry window in its own crate) is one
  HTML page (`ui.html`, in a window that only looks like a browser) over
  `engine.rs`, which runs the NSIS installer packed behind it
  (`scripts/pack-setup.cjs`) with `/S`. No links leave it; release notes and
  license are built in.
- `Offlog_X_Setup.exe /S [/D=folder]` installs with no window: the
  recommended options, an update keeping its folder, no downgrade, Offlog
  not opened. Exit 0 installed, 1 failed, 2 newer already installed. A
  `/D` folder gets `Offlog` inside it unless it is one, as Change does.
- A bare copy is bundled into the app (`tauri.setup.conf.json`, release
  only) and is what Windows' Uninstall opens (`NSIS_HOOK_POSTINSTALL`).
  Without WebView2 both fall back to NSIS's own pages.
- Build with `node scripts/build-setup.cjs --test <folder>`, never by hand:
  a window rebuilt alone leaves the old one as the uninstaller. `--test`
  makes `OfflogSetupTest`, which shares nothing with the real Offlog; never
  test under the real name. `engine.rs`'s ignored test does the whole round
  trip.

**NSIS pages:**

- `sidebarImage`: 24-bit uncompressed BMP (NSIS requires it) from
  `generate-installer-art.cjs`, at 1.5x (246x471). **No `headerImage`**:
  MUI2 can't recolor the rest of that white bar.
- `installer-hooks.nsh` defines MUI page texts first (MUI sets them only if
  undefined); `installer-english.nsh` replaces Tauri's English strings,
  including the uninstaller's delete-data checkbox (it removes tasks,
  backups and settings under `%APPDATA%` and `%LOCALAPPDATA%\com.offlog.app`
  and must say so). After a bundler upgrade, diff it against the new
  `English.nsh`; it must carry every key.

```bash
cd offlog-app && npm run build
cd ../offlog-desktop
powershell -ExecutionPolicy Bypass -File scripts/fetch-nyxdb-win.ps1   # once
cargo tauri build
```

Local test installers: `CARGO_PROFILE_RELEASE_INCREMENTAL=true` (~3 min →
<30 s rebuild). Never in CI.

## Website (offlog.io)

`site/`: static HTML/CSS plus `site.js`; the page is complete without the
script.

- Every animation stops under prefers-reduced-motion and the nav's pause
  (`html.paused`).
- New features: one `<li data-cat>` in `index.html`'s showroom.
- `guide.html` (offlog.io/guide, own `guide.css`/`guide.js`): how-tos by
  topic, PC and phone side by side, each a `<details id>` so an issue reply
  can link `offlog.io/guide#add-status`. A UI change that moves a control or
  renames a label updates its answer in the same commit; a user question the
  guide didn't answer gets an answer added. Both apps link it from Settings →
  Advanced → Feedback, and GitHub's new-issue chooser lists it first.
- Guide pictures: `site/img/guide/<name>-light.webp` and `-dark.webp`, made
  by `scripts/guide-shots.js` from the demo build (`scripts/guide-shots.json`
  lists each: steps, the ringed control, the crop). The page picks one by
  `prefers-color-scheme`. A UI change a picture shows retakes it:
  `npm run build:demo -- --outDir <dir>`, then
  `node scripts/guide-shots.js --dist <dir> --only <name>`. The phone's
  Connect to my computer screen exists only in the Android app, so it has no
  picture.
- Follows brand.md; fonts self-hosted in `site/fonts/`; loads nothing from
  other origins; its CSP meta forbids inline styles and scripts (use
  `style.css`).
- **Screenshots**: WebP in `site/img/`, each as `name.webp` (quality 0.8)
  and `name-2x.webp` (0.72) via `srcset`/`sizes`, both from the full-size
  capture (2880 wide desktop, 1170 wide phone), never upscaled. Captures:
  demo workspace (`vite --mode demo`) at 1440×900 ×2 and 390×844 ×3.
  README's copies: 1440 and 585 wide PNGs from the same captures.
- **Deploy**: `site/CNAME` = `offlog.io`. `pages.yml` publishes on pushes to
  `main` touching `site/`, daily, and on release publish
  (`release-published.yml` runs it on `main`; Pages refuses tag deploys).
  `.github/scripts/stamp-release.mjs` stamps the latest release into
  `data-rel` elements and `site/downloads.json`; committed values are the
  fallback.
- The APK is `Offlog_X_Android.apk` (renamed in `release.yml`), so the
  Android button's link is stamped per release like the installer's;
  `site/img/qr-apk.svg` encodes `https://offlog.io/#download`, which never changes.
- Preview: `offlog-site` in `.claude/launch.json` (port 4200). offlog.co is
  a registrar redirect, not a second site.
