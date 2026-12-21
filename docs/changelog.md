# Changelog

All notable changes to Offlog are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

**This is the maintainer record** — implementation detail, file names and
root causes. For what ships to users in plain language, see
[release-notes.md](release-notes.md); that file is what the GitHub Release
body is generated from.

The newest 10 releases are kept here in full. Older ones are compressed to
one line each in
[archive/history.md](archive/history.md). When this list
exceeds 10 releases, move the oldest into the archive.

---

## [7.5.0] — 2026-12-20

**Upgrade order: the PC first, then phones.** A 7.5 phone cannot pair with a
7.3 PC; devices already paired keep syncing across the two versions.

QR pairing, Focus on the Android lock screen, Undo across the PC app, calm
offline mode, Capacitor 9 / Android 17 / NyxDB on SQLite, every component on
Svelte 5 runes, and two deep audits (154 and 260 findings, all closed). No
document format changed: 7.3 backups restore and 7.3 data opens untouched
(`upgrade73*.test.ts` run 7.3.0's real code against this one). A 7.5 phone
does not pair with a 7.3 PC (no `/prove`); a paired 7.3 PC keeps syncing.

### Added
- Android Quick Add: **More details** adds the task and opens it, for steps,
  files, notes and the rest (opened once the sheet leaves history).
- Pair by QR code: the PC shows a QR beside the ten-character code; the phone
  scans it (camera asked once) or the code is typed.
- Pairing proof: the phone checks the PC's `/prove` answer before saving the
  sync password, pairs only to home-network addresses, and runs on its own
  limited server. A 403/404 means a 7.3 PC: "Update Offlog there, then pair
  again." instead of a network error.
- Android: today's Focus on the lock screen (Live Update with Done and Stop),
  behind Settings → Notifications, off by default; restored after a reboot.
- Android: haptics through `performHapticFeedback` (wheel, drag, swipe ticks,
  CONFIRM on done); the VIBRATE permission is gone.
- Windows: Undo for almost every change; Move up/Move down for tasks and
  spaces; calendar keyboard keys; screen-reader names on drop-downs and toggles.
- Windows: a Sync page listing this PC and its phones; calmer settings pages.
- Windows: Start with Windows in Settings, the tray menu and Setup (on by
  default in Setup; a reinstall keeps the current choice).
- Windows: `Offlog_X_Setup.exe /S [/D=folder]` installs with no window, using the
  recommended options; exit code 2 when a newer Offlog is already installed.
- Copy diagnostics on both apps (Settings → Advanced; phone: Diagnostics):
  versions, counts, recent errors, log tail, crash dates; names, addresses and
  the Windows account removed; nothing is sent. WebView2 crash reports stay on
  the PC.
- New installs follow the device's region for the week start and 12- or 24-hour time.
- A how-to guide at offlog.io/guide (`site/guide.html`), linked from Settings →
  Advanced → Feedback on both shells and first in GitHub's issue chooser.

### Changed
- Android: one spacing rhythm on every screen (`--p-head`, `--p-row`, `--p-row-2`,
  `--p-sec-top` in `phone.css`): every header is the same 64px glass panel,
  Settings pages included (`TopBar`'s `panel` prop is gone: panel unless `bare`);
  one-line rows 52px, two-line rows 64px, row text 16px, 24px above section labels.
- A fresh install's starter project is **Inbox**, not Draft (`project:draft`, id
  unchanged); an untouched Draft from an older install still counts as the seed
  when pairing.
- The chosen one of several options is a solid `--pick-fill` (`--text`) fill with
  `--pick-ink` on both shells: chips, segments, status and priority pills, icon
  pickers, the Board/List and List/Month switches, calendars' chosen day, dropdown
  values and Focus picks. Small text that measured under 4.5:1 (filter counts, the
  phone top bar's text buttons, the tag ×, calendar weekdays, collapsed space icons)
  now passes.
- Open-source licenses: an A–Z list with search (`public/licenses.json`, each text
  stored once); a row opens its license, reflowed to read on a phone.
- The release APK is `Offlog_X_Android.apk`, named like the Setup; the site's
  Android button is stamped per release and its QR opens offlog.io/#download.
- **Bundled NyxDB v0.2.0** (was v0.1.8; tag commit `99db2f23`). Its store moves from sled to
  SQLite (`<data>/nyxdb.sqlite`). The first start on an existing PC store copies it to SQLite,
  checks every entry and keeps the old files as `<data>/sled-backup`; an interrupted upgrade
  resumes on the next start. The HTTP API, replication protocol and environment variables are
  unchanged and devices keep their checkpoints, so nothing syncs again from scratch.
  `fetch-nyxdb-win.ps1` pins the new tag and commit; both workflows' cache keys move to
  `nyxdb-win-v0.2.0-crtstatic`.
- Android: Capacitor 9.2, minSdk 26 (Android 8+; Android 7 stays on 7.3.0),
  target/compile SDK 37, R8 (APK 5.3 → 3.0 MB), AGP 9.5.3, Gradle 9.9.4.
  Android 17's local-network permission ("Nearby devices") is explained first
  and offered again on the Sync page.
- Fingerprint plugin: `@capgo/capacitor-native-biometric` replaces the
  unmaintained `capacitor-native-biometric`; same SharedPreferences file, keys
  and keystore alias. The sync password is stored alone under a fresh random
  IV; old fixed-IV entries still read and are repacked.
- Notes: a small home-made live Markdown editor replaces CodeMirror (editor
  chunk 169 → 6 KB gzip; desktop first start 366 → 203 KB).
- Unreachable PC reads as Offline, not an error: retry within 30 s, look for a
  moved PC, name a blocked one, quick sync on return; cut off mid-sync is not
  an error; Syncing until the PC first answers.
- Long lists draw as they scroll (3,000 tasks in 0.07 s, was 0.8); phone lists
  draw 60 rows at a time; search shows the first 100 results; the find index
  builds on idle and pouchdb-find loads lazily.
- Global shortcuts Ctrl+Alt+O and Ctrl+Alt+N start off on keyboards where
  AltGr+O/N types a letter.
- All components on Svelte 5 runes; SettingsPanel, CardDetail, App, Sidebar,
  KanbanBoard, ListView, `db/entities` and `lib.rs` split into focused files.
- Toolchain: TypeScript 7.1.2, Rust 1.100 / edition 2024, Tauri 2.13.1, wry
  0.58, Node 26 in CI, Vitest 5.
- Conflicts and History name files, priority and yes/no in plain words.

### Fixed
- Buttons that wait for a field (Add, More details, Create, Save, Add space,
  Add field, Add status, Save filter, recovery code) no longer sit dead with the
  field empty: they stay tappable, dimmed, and a tap puts the cursor in the field
  with the reason as its placeholder (`shared/needsInput.ts`), on both shells.
- Android: tags read as their names, as on desktop and on cards; the pickers,
  filters, Quick Add chip and Organize showed `#name`. Typing `#tag` in Quick Add
  still makes a tag.
- Android: the Add a step field's focus ring follows its card's rounded corners
  instead of being cut off at them.
- Android: the project header's Board/List switch sits beside ⋯ on the title row;
  under it, its tap area reached ⋯ and a third of taps meant for one hit the other.
  `TopBar`'s second-line slot (`subEnd`) is gone with its only user.
- Android: a new install's first day of the week and clock come from the
  phone's own settings (`RegionPlugin.java`, read before mount); the
  WebView's `Intl` missed Regional preferences and gave a Monday-first phone Sunday.
  Without a Regional preference the first day follows the time zone's country,
  not the language (English (US) in Armenia gave Sunday).
- Windows: the same defaults come from the Regional format (`region.rs`,
  `GetLocaleInfoEx`); WebView2's language is the display language, so an
  English (US) Windows with a Monday, 24-hour format got Sunday and 12-hour.
- Windows: Settings lists its topics on the left with the open one beside
  them, in one steady 880×640 window, and opens on Appearance (`SettingsHome`
  is the side column when wide). It was a home of tiles at 760×410 that jumped
  to 760×760 for every topic. A narrow window keeps the list-then-topic flow.
- Windows: Appearance and Sync settings put each explanation inside its row
  (`set-text`), so the control centers on name and line together; they sat
  under a 28px row, 9px off center with a wide gap. The phone keeps its rows.
- Open-source licenses scroll in one box (at most 400px) that hands the wheel
  on to the page at its ends and comes into view on open; an open license no
  longer scrolls in a second box inside it.
- Windows: in-app updates install quietly (updater `installMode: quiet`, NSIS
  `/S /R`) and Offlog restarts by itself; the passive progress window is gone.
  Takes effect from the update after 7.5.0, since the running app decides.
- Dependencies: @capacitor/local-notifications 9.0.1 (missed-reminder patch
  still applies), @capgo/capacitor-native-biometric 9.0.2, androidx.activity
  1.13.1, if-addrs 0.16, tokio 1.55 and other lockfile patches, four GitHub
  Actions pins (codeql-action 4.39.7, upload-pages-artifact 5.0.1,
  tauri-action). Held: Svelte at 5.61 (5.62 deprecates `class:`, `use:` and
  `{@const}`; roadmap), the `windows` crate at 0.62 (webview2-com needs it),
  jmdns at 3.5 (3.6 fails on Android).
- Android's default blue tap highlight is off app-wide (`html`); a phone switch's
  explanation flips it and shares its press shade (`rowTaps.ts`).
- Open tasks save on leaving, Quit and update, merged with synced changes;
  status, space, field, step and note edits survive a change from the other
  device; notes edited on two devices keep both texts.
- Repeating tasks: an old reminder or a double click no longer skips a turn;
  DST keeps the hour.
- Android: reminders wake a sleeping phone (`allowWhileIdle`); missed
  reminders ring after a restart; reminders reschedule only when the plan
  changed; no update loop behind the first-launch page.
- App Lock: locking answers an open question with No; overlays are inert while
  locked.
- Permanent deletes remove every version; a closed database says so with
  Restart; restore aligns newer tasks and keeps Focus and the PC pairing;
  card-order ties renumber.
- Board: a dragged card no longer stays faded; touch screens show card and
  status buttons.
- Windows: tray, update, page-crash and sync-server retries; Save works without
  a Documents folder; the Dashboard's column uses the app's scrollbar.
- Phone screens hold up at large text sizes; Back keeps the phone's place;
  Android brings back open screens after a restart.

### Security
- Sync refuses planted checkpoints; a relayed pairing can no longer receive the
  sync password; copying the recovery code warns about the clipboard.

## [7.3.0] — 2026-12-07

Moving tasks between projects (issue #76), project notes, Android sharing and
a Today widget, a Windows Quick Add window, a new phone look in both
orientations, and an audit of both shells. New data is additive
(`meta:focus`, `meta:note:*`, three optional task fields), so 7.2 and 7.3
devices sync and restore each other's backups; 7.2 just doesn't show it.

### Added
- Move to another project, both shells, with Undo. Status by name, else done
  stays done and the rest start first; repeating tasks never land done.
- Project notes: one `meta:note:<project>` doc each, searched and synced.
- Reminder action Tomorrow, at the reminder's own time; the due date stays.
- Focus syncs through `meta:focus`; the later pick wins a split.
- Agenda's Tomorrow group; plain web addresses in notes open.
- Android: ACTION_SEND text fills Quick Add (`com.offlog.app://share`).
- Android: Today widget (`TodayWidgetProvider`), numbers only under App Lock.
- Windows: Ctrl+Alt+N Quick Add window; the main window's page does the work.
- Windows: print or PDF of the open project; files dropped or pasted onto a
  task; steps edited and reordered; Archive and Delete in Select.
- Windows: Setup, our own installer and uninstaller window over Tauri's NSIS
  installer (`offlog-desktop/setup/`); older versions no longer install over
  newer ones.
- Phone: landscape layout for every screen (`--side`, `sideways.ts`), Board
  statuses side by side.

### Changed
- Phone: the tab bar is a floating glass pill (`.glass.pop.p-float`), shared
  by the +, toast and select bar; the + is neutral; Quick Add is frosted; one
  background gradient; project tools move into ⋯; tighter spacing; Focus is one card
  holding the day's three.
- Windows: one filter for Board and List; Related and Blocked by are one
  Linked tasks section; a frosted Quick Add.
- The phone task menu drops Move up/down (the Board's card menu keeps them).

### Fixed
- A task window replaced by another lost its unsaved edits.
- Quiet hours dropped Android reminders: alarms re-arm by when they ring, not
  by `reminder_at`.
- Repeating tasks lost same-save edits, their reminder (`snoozed_from`) and
  their month day (`repeat_day`).
- Windows: App Lock "Immediately" did not lock; Ctrl+Alt+O did not register at
  start; F5/Ctrl+R reloaded the page; a file dropped outside a task replaced
  the app; pages bounced past their end; title bar search overlapped.
- Android: the status bar icons reverted to their launch color on every
  rotation (Capacitor's SystemBars now hears theme changes).
- Windows: Enter on the lock screen also clicked whatever regained focus, the
  window's X after a close to the tray.
- Windows: a hovered card's menu painted under later cards; Settings' arrows
  were black in the dark; Maintenance results squeezed their labels.
- Automatic backups of a database without tasks rotated out real copies.

### Security
- Shared text is never parsed, is cut at 20,000 characters and waits behind
  App Lock; the Today widget gets no task names while App Lock is on.

## [7.2.0] — 2026-12-05

Four user-requested additions (Windows attachments that open in their own
app, Agenda dots by space, Overdue's bulk actions on both shells, Feedback
in Settings) and the 34th maintenance pass. No storage, sync or backup
format changed; 7.1 and 7.2 devices pair and sync with each other.

### Added
- Windows: clicking an attachment's name opens it in its default app
  (`open_attachment`: a copy under `<app cache>/open-attachments/`,
  ShellExecute, any type) after a one-time notice (`OpenFileNotice.svelte`,
  `askOpenFile()`, "Don't ask again" per PC); each row gets Save a copy;
  thumbnails and file icons are 36px. Issue #74.
- Settings → Appearance → Display → Calendar dots: Priority (default) or
  Space, per device, both shells (`shared/calendarDots.ts`).
- Overdue: Move all to today and Complete all with one Undo, on the phone's
  Overdue screen (behind the header's ⋯) and the desktop Agenda's Overdue
  group (`shared/overdueActions.ts`).
- Settings → Advanced → Feedback: opens GitHub's new-issue page or copies
  feedback@offlog.io; nothing is sent by the app.
- Windows Privacy page opens the full policy in the browser.

### Changed
- Phone month dots show priority colors by default, as on Windows.
- Overdue's bulk actions skip a task that changed since the list was read.

### Fixed
- Enter on a focused Cancel confirmed, in the Open notice and in the delete
  confirm (`ConfirmDialog.svelte`).
- Opened attachment copies piled up until a restart; copies older than an
  hour are cleared at each open, all at start-up, folder by folder; debug
  builds use their own folder.
- Thumbnail object URLs could leak when a task closed mid-load.

### Security
- Attachment names drop Unicode direction marks and every Windows device
  name form on both sides (`safe_attachment_name`, `safeFileName`).
- Dev tooling: `tar` ^8.0.5 override and cross-spawn 7.1.2 clear npm audit
  (Capacitor CLI only; nothing ships).
- Dependency updates: mdns-sd 0.22, Vite 8.4, `@capacitor/filesystem` 8.1.6,
  `@codemirror/view` 6.44.2, GitHub Actions minor and patch bumps.

## [7.1.0] — 2026-11-30

The Windows app gets its own title bar with snap layouts, both shells get a
restyling pass, and pairing moves to a 10-character code (protocol v3). The
33rd maintenance pass ships with it. No storage, sync or backup format
changed: an already-paired 7.0 phone keeps syncing, but pairing a phone with
a 7.1 PC needs the 7.1 phone app (an older one gets HTTP 426).

### Added
- Custom Windows title bar (`TitleBar.svelte`, frameless window in
  `tauri.conf.json`) with search in the middle and the snap-layout overlay
  on the maximize button (`snap_layout.rs`, `set_snap_overlay`).
- Debug builds only: `debug_capture.rs` renders the WebView's own page to a
  PNG on request, so test captures never include other windows.
- axe accessibility checks on six components in the tests.

### Changed
- Pairing code is 10 Crockford base32 characters shown as `K7P2-9XQM-R4`
  (`pairing.rs` `CODE_LEN`, `pairingCode.ts`); typing ignores case, spaces
  and dashes, and a 6-digit code from an older PC still pairs.
  `PAIRING_VERSION` 2 → 3.
- Desktop and phone screens restyled; the Board card's menu sits beside the
  card instead of inside its button; Board and List motion use shared
  presets that respect Reduce motion.
- Phone holds no Windows-only code; Settings helpers and the undo snapshot
  are shared between shells (`shared/settingsHelpers.ts`, `shared/mark.ts`).
- Release builds bundle NyxDB and no longer fall back to a build-machine path.

### Fixed
- Pairing again before any task deleted the host's default spaces and Draft;
  only this device's own seed is cleared now (`_local/offlog_seed`).
- Resolving a project or Fields conflict, and restoring a backup, dropped
  the other side's statuses or fields; both combine now (`mergeColumns`).
- A task on a status removed elsewhere vanished from both Boards until
  Repair; it shows under the first status.
- A task deleted while archived with its project came back hidden after the
  project was unarchived.
- Auto-backup closed the app's shared IndexedDB connection.
- The conflict scan ran after every push; now only after a pull.
- Recycle bin panel animated as 480px wide; it is 560px.
- Two unnamed dialogs; view clicks rewrote an unchanged `default_view`.

### Security
- A 6-digit code fell to one GPU in about a minute and a fake host never
  meets the PC's guess limit; the 10-character code closes both.
- The pairing listener turns requests away before spawning a handler when
  no code is on screen; a poisoned mutex no longer panics forever.
- The phone PIN pause can't be skipped with Backspace or a restart.
- An edited backup can no longer hard-delete tasks or bring in oversized
  attachments.

## [7.0.3] — 2026-11-26

The 32nd maintenance pass and a dependency round, released together with
7.0.2's fix, which was never tagged on its own. No storage, sync or backup
format changed.

### Fixed
- App Lock: the first input after the PC slept restarted the stalled
  countdown instead of locking (`App.svelte` reads the wall clock now).
- Desktop sync waited out PouchDB's minutes-long retry after NyxDB restarted
  or the PC woke: the supervisor emits `sync-host-restarted` and
  `store.ts` calls `syncNow()` on it and on wake.
- `reorderColumns` wrote the list read before the "becomes the last status"
  confirmation, deleting a status added or renamed meanwhile; it now applies
  the order to the project as it is.
- `repairDatabase` deferred missing-reference repairs only while
  `syncState.status === 'syncing'`; it also waits after a failed or offline
  sync and on a paired device that never finished one. `checkIntegrity` no
  longer reports a task whose status exists only on the losing side of a
  project conflict.
- Auto-backup leaked a PouchDB instance per run and retried a failure at
  every hourly housekeeping; it closes the instance and retries after 6 hours.
- The change feed restarted every 2 s forever while failing, reloading every
  subscriber each time; it backs off to a minute. A failing
  `retirePlainServer` backs off to 6 hours instead of running after every sync.
- Board filters kept the field list read at startup (App reloads it on the
  change feed); task history stayed on "Loading…" after a read error.
- `secure_storage.rs` flushes the encrypted sync login before its rename.
- Three messages reworded to "Could not … Please try again.".

### Changed
- npm and cargo minor/patch updates (Tauri 2.12.7, Capacitor 8.6.3, Svelte
  5.59.2, CodeMirror, zip 9.8.2, rustls-webpki 0.103.17), jsdom 31 for tests.
  The glob/minimatch `overrides` are gone: rimraf now requires the fixed
  versions itself. `vite.config.ts` sets `chunkSizeWarningLimit: 560` for
  CodeMirror's lazy 503 kB chunk.

## [7.0.2] — 2026-11-20

Not released on its own; ships in 7.0.3.

A Windows fix: the bundled NyxDB sync host now runs on PCs without the
Visual C++ Redistributable. No storage, sync or backup format changed.

### Fixed
- `nyxdb.exe` failed to start with "VCRUNTIME140.dll was not found" on a PC
  without the Visual C++ Redistributable, so sync never came up even though
  the app itself opened (the app already used `staticVCRuntime`).
  `fetch-nyxdb-win.ps1` now builds NyxDB with `-C target-feature=+crt-static`.
  `vendor/nyxdb-win/VERSION` records `v0.1.8-crtstatic`, and both workflows'
  cache keys moved to `nyxdb-win-v0.1.8-crtstatic`, so an existing folder or
  cache rebuilds rather than shipping the old binary.
- `edit-replication.js` failed intermittently ("after a restart, GET att:png
  returned 404"). NyxDB publishes a write to `_changes` before flushing it,
  so the test could kill the sidecar while the photos were still only in
  memory. It now waits for a flushed `_local` write first. Test only: the
  pushing replica re-sends anything unacknowledged.
- `modalStack.ts`: `restoreFocus()` checks that `HTMLElement` exists. The
  400 ms close fallback could fire after a test's jsdom was torn down, failing
  CI with an unhandled "HTMLElement is not defined". Test only.

## [7.0.1] — 2026-11-03

A dependency and security release: every shipped Rust and npm package past
its open advisories, the rest of the tree on its newest compatible version,
and release signing locked to tagged builds. No storage, sync or backup
format changed.

### Security
- Desktop TLS (the updater and the sync host's `ureq`): rustls 0.23.46
  (RUSTSEC-2026-0346 to 0349), rustls-webpki 0.103.16, webpki-roots and
  webpki-root-certs 1.0.11 (CVE-2026-111943, distrusted emSign
  intermediates).
- ctutils 0.4.7 under `aes-gcm`, `pbkdf2` and `sha2`, the sync key's crypto
  (RUSTSEC-2026-0385, non-constant-time comparisons).
- tauri-plugin-updater 2.14.1 brings zip 9 (RUSTSEC-2026-0367 to 0369,
  extraction through symlinks). Updates were already signature-checked before
  anything was unzipped.
- tokio 1.54.1 (RUSTSEC-2026-0386, Unix only).
- Build and test tooling only, nothing shipped: vite 8.3.5, vitest 5.1.0,
  undici 8.12.3 through jsdom, and glob 14 / minimatch 11 forced under
  `@capacitor/cli` with npm `overrides` (GHSA-3g3m-2fjr-6pw4,
  GHSA-g3hv-75wg-m249) until its rimraf moves on.

### Changed
- Tauri 2.12.5 with its plugins (autostart 2.7.0, updater 2.14.1),
  mdns-sd 0.21.7, ureq 3.5.0; Capacitor 8.6.0 with its plugins (filesystem
  8.1.5, app 8.1.2, share, status bar), Svelte 5.57.3, CodeMirror patches.
  `deepmerge` (GHSA-gcqx-w48m-w2h4, low, build-time config merge only) has no
  fixed version yet.
- `release.yml`: the two signing jobs read their keys from a `release`
  environment that only `v*` tags reach, and fail when a key is missing
  instead of shipping a debug-signed APK or an unsigned update.
- GitHub Actions pins bumped (checkout, setup-node, setup-java, artifacts,
  CodeQL 4.39.1).
- Repository: `ACCESSIBILITY.md`; the new-issue page offers Discussions and
  private security advisories; the funding link is gone.

### Fixed
- Two unused imports in `desktop/Sidebar.svelte` that svelte-check 4.7.7
  reports as errors. No runtime change.

## [7.0.0] — 2026-10-14

End-to-end encrypted sync between the PC and its phones, the fixes from a
two-platform audit and the 31st maintenance pass, and one visual language on
every screen. **Major** because an older install can no longer sync: the PC
moves to an encrypted database under a new password, and pairing turns away
an app too old to read the key. Each phone updates and pairs again, once.
Backups stay readable both ways.

### Added
- **End-to-end encrypted sync** with the PC: a sync key (AES-256-GCM) made on
  the PC and handed over in pairing; `db/encryptedFetch.ts` seals what leaves
  for the server and opens what comes back, so NyxDB stores only sealed
  documents, attachments and checkpoints. The readable `offlog` database is
  pulled in and deleted after the first settled sync (`retirePlainServer`).
  Pairing protocol `v: 2`; an older app gets 426 and the PC says so.
- Desktop recovers when NyxDB can't open its store: the folder is set aside
  (newest two kept), sync starts fresh and Settings → Sync says where it went.
- Saved List/Board filters sync, one `meta:filter:<project>:<name>` doc each
  (`shared/savedFilters.ts`; a deletion stays as `deleted: true`); each
  device's old localStorage copy moves in once.
- Search finds archived tasks (last, marked) and they restore from the task.
- Daily safety copies are listed in Backup settings and open in the restore
  preview (`listAutoBackups`, `readAutoBackup`; Tauri `fs:allow-read-text-file`
  scoped to auto-backups).
- App lock "Immediately". Phone: steps edit in place and reorder by
  hold-and-drag; List selection can archive or delete with one Undo; quick add
  reads day-first dates ("25 dec") and its reminder starts on the due day.
- Desktop: links in notes open in the browser (`open_web_link`, http(s) only).
- Phones show the PC by its Offlog name (`meta:sync-host`).
- Run maintenance refiles tasks left in their project's old space
  (`wrong_space`).

### Changed
- **One style on every desktop screen**, from the task window: every choice
  is the same pill (the chosen one lifted with the glow, no grey track);
  fields, selects and buttons are round outlines; lists are one glass panel of
  lined rows; labels in sentence case, never capitals or the code font; dates
  and counts as plain text, only overdue in colour. Applies to the task
  window, Board, List, Agenda (Month now fills the view until a day is
  open), Focus, menus (frosted `.glass.pop`), Settings and its panels,
  Recycle bin, History, Quick add, Search and the home screen. The phone's
  shared styles follow (`phone/phone.css`).
- Glass that nothing moves behind is `.glass.flat` (no blur): view headers
  and Board columns.
- Light mode's Medium and High priority colours read 4.5:1 on white.
- CSV export opens right in Excel, keeps formula-like titles as text and
  covers archived projects, space, reminder and notes.
- A PNG attachment stays PNG.

### Fixed
- Reminders: firing no longer clears `reminder_at`, so the phone still rings
  (a persistent per-device fired set instead).
- Saved filters were first stored on the project doc and could conflict with
  another device's status edit (caught before release).
- The Board's Filters menu opened off its button and under the Board (a
  blurred header became its containing block).
- Agenda's "This week" froze at the week it was opened.
- Undo: a phone Duplicate's Undo raised a second Deleted toast; a bulk change
  failing partway gave no Undo for the part done; a desktop Undo toast under
  the pointer never timed out once the window hid.
- The old readable server was deleted even after a pull with write failures.
- Restore: the preview claimed newer changes survive (restored items go back
  to the backup's version); it no longer calls History entries unrecognized;
  a finished restore says how much it restored.
- Scrollbars swelled into a wide slab on hover.
- Plus the PC and phone audit: links in phone notes, project archive/delete
  leaving its screen, conflict sheets naming statuses, `#tag` search, Select
  options stored once, Escape and Enter handling, focus returning to the
  opener, and the copy, plural and accessibility fixes listed in git.

### Security
- Tasks, notes and attachments on the PC's sync server are sealed with a key
  only paired devices hold (security.md section on encrypted sync, with its
  limits: plain HTTP, sizes and timing visible).
- `open_web_link` accepts only http(s) addresses under 2048 characters.
- npm audit 0.

## [6.12.2] — 2026-10-11

A sync fix: every edit synced through the desktop's NyxDB showed up as a
conflict on the other device. NyxDB v0.1.5 never returned `_revisions` on
its read paths, so a pulling PouchDB stored each edit as a sibling of its
copy (since v5.8.0). No storage, sync or backup format changed on Offlog's
side; NyxDB's own data directory upgrades itself on first start.

### Changed
- Bundled NyxDB v0.1.7 (tag + commit `fecc058` pinned in
  `fetch-nyxdb-win.ps1`; CI cache keys bumped). It also persists its server
  uuid (checkpoints survive restarts), flushes each write before
  acknowledging it, and creates a database only on `PUT /{db}`, which the
  sidecar's `ensure_database()` already does.

### Fixed
- Phantom conflicts after every edit. Existing ones are cleaned once per
  device by `removePhantomConflicts()` (`db/sync.ts`): a losing leaf goes
  only if the server's history of the shown version lists it; genuine
  conflicts stay. Marked done (`offlog_phantom_cleanup_v1`) only after every
  conflicting doc was checked.
- Tests: `phase0-repro/edit-replication.js` (edits and a delete after the
  first sync, over HTTP against the real binary; fails on v0.1.5) now runs
  in Desktop CI; `tests/phantomConflicts.test.ts` covers the cleanup rule.

## [6.12.1] — 2026-10-11

A phone polish release after v6.12.0: the status bar and the launch hand over
smoothly, plus a CodeQL fix in the release tooling and current screenshots.
No storage, sync or backup format changed.

### Changed
- **Launch cover**: `index.html` carries `#launch` (splash colour and mark,
  the mark injected at build time from `phone/mark.ts`), switched on by
  `public/theme-init.js` on a phone-sized native screen before the
  stylesheet loads, fixed over the status bar; `launch.ts` fades it out
  (`launchOutMs()`) once the first real screen is drawn. The hero status
  claim is released only after it has gone.
- README and offlog.io screenshots retaken in the Fluid look; site wording
  says App lock and Notifications, as the app does.

### Fixed
- The Android status-bar strip stayed flat `--bg` above glowing headers,
  reading as a white band: `body.statusbar-glow` gives it `--top-tint`,
  which every glowing header now starts with; each `TopBar` claims the strip
  (glow for a panel, plain otherwise) through `theme.ts`.
- The splash's purple stopped below the status bar and the page flashed its
  light background before the loading screen.

### Security
- CodeQL `js/incomplete-sanitization` in `scripts/release-docs.js`:
  history rows now escape backslashes before pipes.

---

[7.5.0]: https://github.com/hrach-gevorgyan/offlog/compare/v7.3.0...v7.5.0
[7.3.0]: https://github.com/hrach-gevorgyan/offlog/compare/v7.2.0...v7.3.0
[7.2.0]: https://github.com/hrach-gevorgyan/offlog/compare/v7.1.0...v7.2.0
[7.1.0]: https://github.com/hrach-gevorgyan/offlog/compare/v7.0.3...v7.1.0
[7.0.3]: https://github.com/hrach-gevorgyan/offlog/compare/v7.0.1...v7.0.3
[7.0.2]: https://github.com/hrach-gevorgyan/offlog/commit/6b585fd
[7.0.1]: https://github.com/hrach-gevorgyan/offlog/compare/v7.0.0...v7.0.1
[7.0.0]: https://github.com/hrach-gevorgyan/offlog/compare/v6.12.2...v7.0.0
[6.12.2]: https://github.com/hrach-gevorgyan/offlog/compare/v6.12.1...v6.12.2
[6.12.1]: https://github.com/hrach-gevorgyan/offlog/compare/v6.12.0...v6.12.1
