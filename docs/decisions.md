# Offlog — Manifesto & Architectural Decisions

## Manifesto

A task manager anyone can pick up with no knowledge of servers or
databases. Install the PC app from the website and the Android app from
Google Play; each works fully on its own. When someone has both, they sync
over home Wi-Fi with a PC as the host. A small, co-located group (a family,
a small team) can share one workspace through the same host: a shared
board, not accounts or permissions.

Free forever, no feature ever paywalled; open source, self-hostable,
forkable. Not part of the goal: integrations and automation, away-from-home
sync, per-user accounts. This section says *why* and *what*; *when* is
[roadmap.md](roadmap.md).

---

## About this document

Settled choices, so nobody reopens them. CLAUDE.md says *what the rules
are*; this file says *why*. Each entry: the decision as its heading, the
main reason below it, and "Reopen only if …" where one exists. History
lives in git and [archive/history.md](archive/history.md).

**A new question is decided the day it comes up.** It becomes roadmap work
(needed and doable now), a one-entry decision here, or it is dropped. There
is no Open Questions list and no "later" list, here or in roadmap.md.

**Sections:** [Storage & sync](#storage--sync) · [Distribution & business model](#distribution--business-model) ·
[UI](#ui) · [Data model](#data-model) · [Security](#security) · [Mobile / Android](#mobile--android) ·
[Process](#process). Closed choices most often reopened: PouchDB as a UMD global, the
CouchDB-protocol server, soft-delete only, positional "done", no F-Droid or iOS, no paywall ever.

---

## Storage & sync

### Desktop systems host sync; phones and tablets only connect
Windows, and Linux or macOS if they come, is always the sync server: it runs
NyxDB beside the app. Android, and iOS if it ever came, is always a client,
tablets included, whichever layout a tablet shows. A phone never hosts:
it sleeps, roams between networks and has no fixed address to pair with.

### Scale work waits for a threshold, not a schedule
`perfGuard.test.ts` covers 400 tasks across 8 projects (counting
round-trips), and Settings → Backup & restore shows live counts; optimizing
further would be guessing. Re-measure only past 400 active tasks, ~5,000
`log:` docs after the 6-month prune, or attachments past a few tens of MB.

### PouchDB as a UMD global, not ESM
`index.html` loads `public/pouchdb.js`; `db/core.ts` registers
`pouchdb-find` against the global. Switching would mean re-verifying all of
sync against a different bundling path for no functional gain. The code the
two share ships twice; accepted.

### CouchDB-protocol server, not Firebase/Supabase/custom
A CouchDB-protocol server speaks PouchDB's replication with zero adapter
code, the reason PouchDB was picked. A hosted backend would tie sync to a
vendor Offlog doesn't control. The point is the protocol: the desktop app
embeds NyxDB, and a manual sync target can be real CouchDB.

### NyxDB as the embedded sync host, not real CouchDB
[NyxDB](https://github.com/hrach-gevorgyan/nyxdb), the owner's Rust
implementation of the protocol, is a drop-in with no app changes and cuts
the installer from about 53 MB to 5 MB. It has grown since: 7.4 MB at
7.3.0 with its own Setup window, about 7.9 MB with NyxDB's SQLite storage
([sizes](archive/maintenance.md)). Requires NyxDB 0.1.7 or later: older
versions don't return `_revisions`, so every edit of a synced doc
becomes a phantom conflict (`phase0-repro/edit-replication.js` guards this
in Desktop CI). Keep NyxDB's release-build logging on.

### Away from the computer is normal; beside it and not syncing is a fault
A phone spends most of the day off the home Wi-Fi. That is offline mode: no
red, no warning, changes are kept and sync later. On the same Wi-Fi with the PC
on, sync must work within seconds and by itself; if it can't, the app says so
plainly and says what to do. Every sync state, retry and message is judged by
these two cases. Offlog syncs while it is open; nothing runs in the background.

### Mesh sync: closed for good
Peer-to-peer replication works; Android blocks it four ways: a phone can't
host in the background (service caps, permanent notification), only in the
foreground with the screen on; it gets SIGKILL with no clean-shutdown hook;
and a background job can't read the WebView's IndexedDB. So phone-to-phone
sync without a PC cannot work. Two desktops each holding everything is
possible but not built: it still needs some PC on.
Reopen only if all four blockers are gone, not one.

### Remote access over the user's own VPN: not pursued
A Tailscale or WireGuard address needs no relay of ours, but it is still
away-from-home sync, which the manifesto excludes, and asks every user to
run a VPN. Reopen only if daily use needs it.

### Conflicts: show every version and let the person pick
Conflicts are rare (a week of one-sided changes through the real
replicator produced zero), so the screen is a finished safety net: every
version, the fields that differ, which is newest, confirm before
discarding. No three-way merge (replication never transfers the common
ancestor, and History is user-clearable), no field-level "merge both", no
automatic resolution beyond identical seed defaults
(`autoResolvePristineDefaultConflicts()`). "Newest" trusts each device's
clock; the label says so.

### Delete is soft for tasks and permanent for projects
A deleted task goes to the Recycle bin for three months, attachments kept.
A deleted project is hard-removed with its tasks, and its confirm says so:
a soft-deleted project would leave a hidden tree of tasks. A restored task
whose status is gone lands on the project's first status, archived if its
project is. Ids of a permanently deleted task left in `related` /
`blocked_by` are ignored on read and cleaned by maintenance; accepted.

### Attachments live on the task doc, with no format allowlist
Bytes ride PouchDB's `_attachments` on the task, so they sync and back up
with no second database to fall out of step. Offlog never runs a file, and
any file can be renamed, so an extension allowlist protects nothing; only
HEIC/HEIF is refused, since the webview can't decode it for downscaling.
Caps: 10 MB per file, 10 per task, stated before you hit them.

### Opening an attachment is platform work
A blob `<a download>` works only in a browser: Android writes to cache and
offers the share sheet; desktop rows have Open and Save a copy. Binary data
never goes through `downloadBlob()`'s UTF-8 path. On desktop, Attachments,
Related and Blocked-by are batched into the card's Save like every other
field; the phone saves each change at once.

### Desktop Open hands any file to Windows, at the user's risk
Open writes a temp copy and lets Windows open it in its default app, every
type included: a personal app, the user's own files. The first Open shows a
notice with "Don't ask again" (per PC). No allowlist, read-only copy or
download mark: they would only get in the way. Edits made in the other app
stay in the temp copy, which is cleared later, and the notice says so; Save
a copy is for keeping one.

### Backups inline attachments
Every backup is a full snapshot with attachments as base64, so the backup
folder grows with file size, not task count. It sits outside IndexedDB, so
Settings shows it next to the database breakdown.

### Recurrence advances one occurrence per completion, never by wall clock
The next due date is a pure function of the document, so two devices
completing offline compute the same date. A task missed for five weeks
therefore comes back still overdue; edit the date or use Skip. Completion
resets the checklist and returns the card to the first status in place.

### Periodic work runs on an hourly timer, never only at start
The desktop app lives in the tray for weeks, so pruning and backups run
hourly with their own "is it due" check. `fullReload()` reads the change
sequence before the documents so the cache never silently misses a write.
Reminders past setTimeout's ~24.8-day ceiling are re-armed by later reloads
and housekeeping. Bulk writes (first-pair sync, restore) block the UI;
accepted, no worker.

---

## Distribution & business model

### PWA support dropped entirely
It caused stale icons and wasn't earning its complexity; `main.ts`
unregisters leftover service workers, and the PC app is Tauri. Consequence:
the web build needs the network to start, though its data works offline.

### No business model; never paywalled or ad-supported
A personal tool, free and open source permanently. If real outside need
appears, a donation link is the right scale; anything sold could only be a
separate convenience layer, never a gate on the app.

### Brand (name/icon/tagline) reserved separately from the MIT code license
MIT covers the code, not the name, icon or tagline
([brand.md](brand.md)), so a fork can't pass as official Offlog and the
brand isn't given away by implication. Forking, including commercially, is
fully allowed under a new name.

### Windows code signing: not pursued, paid or free
A yearly certificate fee to hand out free software is rejected. SignPath's
free program declined Offlog for low visibility; no reapplication. The free
route is winget (roadmap.md); until then Windows shows a first-install
warning. Desktop updates are signature-verified separately.

### The installer is a window of our own over Tauri's NSIS one
NSIS's pages can't be restyled past a 2000s wizard, and replacing NSIS
itself would risk updates and uninstalls that work, so Setup runs it
silently. Costs about 1 MB.

### Tauri, not Electron, for the PC app
Prototyped end to end: Tauri wraps the existing build unmodified, runs the
sync server as a child process, advertises over mDNS, and ships a far
smaller installer.

### Distribution: GitHub, a website, and Google Play; no F-Droid, no iOS
Nothing else is worth the process overhead. iOS needs a Mac and a
$99/year account, which contradicts the zero-cost stance, so it is
community-contribution only. Reopen iOS only by first testing the web build
on a real iPhone, not by building a native app.

### Linux gets the PC app, Ubuntu/GNOME first, as an AppImage
For other people; the owner doesn't run Linux. Tauri already supports it
and most of the PC app is shared, so only the Windows-only parts need a
Linux twin (roadmap.md). Unlike iOS it costs nothing and needs no new
hardware: CI tests it on Ubuntu, and the owner's own check runs in a
Hyper-V Ubuntu machine. AppImage because it is the only Linux format the
built-in updater keeps current; `.deb`, Flatpak and Snap only if real
users ask. It waits until 7.5.0 ships, so the release the owner restarts
on stays two-platform.

---

## UI

### List and Table are one view, Table-shaped
Table's grid and plain colored due-date text, with List's interactions.
Don't bring back a separate Table view or pill due badges in the desktop
grid. Focus is a different job, not a re-split.

### The phone gets its own shell; the desktop keeps its layout
Phone-sized screens get `src/lib/phone/` (Android navigation, full-screen
task screen, bottom sheets) over the same stores. Don't re-propose dotted
row lines or a task's facts under its title instead of form rows.

### How a visual change is decided
Whole-screen redesigns don't land, so: collect the owner's references
first; decide one element at a time from 4–6 small variations side by side;
build it in the real app with realistic data and judge it on the phone;
keep the structure, change the character (no navigation changes unless
asked); less text, never friendlier text; after two rejected rounds, stop
and ask.

### Both shells share one look: Fluid, almost no color
Glass chrome (`.glass`) that turns solid over a scrim, almost no color,
selection as a soft glow (`--sel-*`), neutral primary buttons, one icon set
(`shared/iconPaths.ts`). The desktop layout stays; only its look follows
the phone. Don't re-propose a sticky-note card, a narrower Board column, or
a close × on Settings. Tokens: tech.md.

### The phone's tab menu is a floating glass pill, bottom middle, both ways up
Sideways, the camera hole sits at the left or right end, so a side menu
either collides with it or leaves an empty strip; both, and icons in the
title line, were built and rejected. Bottom middle clears it on every phone
and matches upright.

### Status names scroll with a long PC Board
Names that stay at the top while the cards pass under them were built and
shown before/after; the owner rejected them. Don't re-propose.

### Some things are on one shell only, on purpose
- **PC only:** Dashboard, the Ctrl+K palette, tray, global shortcuts, Quick
  Add's own window, print, List columns, and List sorting by own fields,
  source or in reverse (the phone sorts by status, date, priority, title,
  newest or last change): they need a keyboard, a mouse or the width.
- **Windows text size** (Ctrl with + − 0, kept per device): the window's engine
  has its own zoom keys off; the phone follows Android's font size instead.
- **Dropping files on an open task** (PC layout only): it needs a mouse and a
  folder beside the window; the phone attaches through the file picker or by
  sharing into Offlog.
- **Phone only:** widgets, Focus on the lock screen, sharing into Offlog,
  scanning a pairing code, haptics: they are Android's own.
- **Hide Offlog in recent apps** (Android only, tablets too, offered once
  App Lock is on): it is Android's screen protection, which also blocks
  every screenshot, so it stays a separate switch, off by default.
- **PC Quick Add has no reminder or tag picker and no "Keep as text":**
  there you type, and what was understood lights up as you do. Quotes around
  the title, or a \\ before a word, keep it as text.
- **Tablets get the PC layout** without the lock-screen Focus switch or code
  scanning; the pairing code can be typed, and the Focus card has its own
  Stop. A tablet is a screen at least 600 wide on its shorter side, either
  way up, so turning it never swaps the layout; a narrow split-screen window
  gets the phone's. Reopen if someone uses Offlog on a tablet.

### "Home" on the phone, "Dashboard" on the PC
Two different screens: what is left today with every project, and the
projects that need attention first. Everything else has one name on both.

### A typed "tomorrow" means the day it was typed
Text typed before midnight and added after keeps the date it was read as.
Reading it again at Add would change what the person saw lit up and chose.

### A reminder that follows the due date keeps its own time
Changing the default reminder time moves no reminder already set, and a
repeating task keeps its time whichever device finishes it. The task shows
the time that will ring.

### Two devices editing one note: both texts are kept
Changes to different lines are combined; where both changed the same line,
this device's stands and the other's follows it (`mergeText`). A title keeps
the last save, and History has the other.

### Calendar sync (.ics), live-subscribe or one-shot export: declined
A live feed works only while the host PC is on and reachable, and Android
can't host it; a one-shot export serves too rare a case. Reopen only for a
real recurring use.

### Quick Add's natural-language parsing is local regex, not an LLM call
Sending every keystroke of a task title to a network service is a privacy
leak for a job regex does. Ambiguous phrasing stays plain text rather than
being guessed.

### Notes use a small home-made live editor, not CodeMirror
CodeMirror was about a third of a first start's download (503 KB raw,
175 KB gzip) for one text box; the home-made editor is about 13 KB. The
known `contenteditable` traps are kept out by design: the text is a plain
string and the box only shows it (`plaintext-only`, so pastes and drops
bring no markup; anything else the browser builds is read back as text);
the browser types natively, then changed lines are redrawn and the cursor
put back by text offset; nothing is redrawn during an IME composition
(Android keyboards compose every word); Enter, paste, copy and undo/redo
are handled by the editor, with its own undo history. Watch for: caret or
text loss with a new Android keyboard or WebView, typing lag in very long
notes (every line is in the DOM; 2,000 lines cost ~12 ms a key on a fast
PC), and Markdown beyond the documented subset. If it fails, the fallback
is Write/Preview tabs, not another editor library.

### Settings: per-tab controls apply live; Save is Advanced-only
Desktop Settings tabs write on click; only Advanced, while Sync is on,
buffers its fields behind Cancel and "Save & restart sync". Other tabs show
**Done**: keep it even though it saves nothing. Phone Settings has no
footer. Escape in PIN entry backs out of PIN entry only.

### Priority has Low, Medium and High, no "None"
A task without a priority is Low, so a "None" choice saved as Low and only
looked different. Quick Add offers the three; picking Low undoes a typed
`!high`.

### "Start Offlog with Windows" in three places
The tray menu, Settings → Advanced, and the installer's options (on by
default, in the Setup window and the plain NSIS fallback alike) all set the same per-user login entry. Offlog's reminders
ring only while it runs, so starting with Windows is the useful default;
updates skip that page and never change the choice.

### One wording for the same change on both apps
An undoable change reads `Verb "name"` on PC and phone alike (`Finished
"Buy milk"`, `Deleted "Buy milk"`, `Archived project "House"`). Projects
say "project" so the phone never counts them as tasks when it merges
messages. The automatic backup is **Daily backup**, "Keeps the last 7", on
both.

---

## Data model

### "Done" is positional (last status), not a boolean field
It is just "which status", which the Board already shows. A `done` boolean
would need a migration touching every view and adds a second truth that can
disagree after a sync.

### Soft-delete only for tasks, never `db.remove()` (except admin paths)
A hard delete that hasn't replicated yet comes back from an offline device
as a create; a soft delete replicates for free. The exceptions are closed:
`deleteProject`, `wipeAndReseed`, the Recycle bin's
`deleteForever`/`emptyTrash`, `pruneOldDeletedTasks` (three months after
deletion), and `clearLocalSeedBeforeFirstPair`. That last removes only this
device's own untouched seed (matched against `_local/offlog_seed`) right
before its first sync, so the pull takes the host's copies of the four
fixed seed ids instead of forking them; anything touched is left alone.

Other docs may be removed outright: a space (its projects move to Unsorted
first), a tag color (a display override), History (`clearLogs`,
`pruneOldLogs`; nothing refers to it), and a deleted project's saved
filters and note.

### Calendar events (items that never need completing): not built
Every item is a task and "done" is positional, so an item that can't be
done touches overdue, Dashboard, Focus, stats and the Board on both shells:
an "Event" flag means ~23 files that compute overdue and ~20 that compute
done, and splits the app's one idea (everything is a task) in two.
"Auto-complete at end of day" is rejected too: two devices completing the
same task on their own make sync conflicts. Reopen only if many users ask.

### Project notes: one per project, text only
Opened by a button (a side panel on Windows, a full screen from the
project's ⋯ menu on the phone), so it takes no room on the board. It is its
own doc, not a project field, so typing can't conflict with a status edit
on another device. No files and no list of notes: those belong to tasks.
The button's icon is dark once something is written and pale while empty;
not a dot.

### Sub-projects: not built
Nesting touches the data model, every project picker and the sidebar at
once. Reopen only if daily use demands it.

### Moving a task to another project: the status is a fixed guess
Statuses are per project, so a move guesses: same status name, else done
stays done and the rest go to the first status. A repeating task is never
left done, since reaching the last status is what advances it. Everything
else comes along, field values included. It lives in the task's ⋯ menu on
both shells, not as a row in the task window: moving is rare.

### Task linking: non-directional, forward-only, links survive delete
`related` is non-directional; dependency is the separate `blocked_by`.
Links are stored on one task and reversed at read time, since PouchDB can't
write two docs atomically. A link to a soft-deleted task shows "(deleted)"
until the task is purged.

---

## Security

### With App Lock on, nothing outside the app names a task
Reminders say "Task reminder", as widgets and Focus already hid names: a
reminder shows on the lock screen, in front of the PIN. Closing the Windows
window always locks, whatever the delay, since Settings says so.

### App Lock PIN gates the UI, not the data
It stops a passer-by; it doesn't encrypt the database, so filesystem access
still reads task data. At-rest encryption would need key management and a
lost-key story with permanent data loss. Recovery is a one-time code shown
when the PIN is set; a confirm-and-clear "Forgot PIN" would make the lock
meaningless.

### Biometric unlock sits alongside the PIN, never replaces it
Android-only, opt-in (`@capgo/capacitor-native-biometric`). Only the PIN
can set, change or remove the lock or drive recovery. Enabling requires a
real successful prompt; a failed attempt falls through to the PIN.

### Sync password is encrypted with each platform's real primitive
A key stored beside the ciphertext in localStorage is theater. Android uses
the plugin's Keystore-backed AES-GCM, desktop uses DPAPI, and plain web
stays in localStorage, accepted for a dev surface. Also accepted: the
embedded host's admin password and sync key sit in plain text in
`sync-host.json`, readable by that Windows user, as local servers usually
keep theirs. DPAPI-wrapping it wouldn't stop anyone who can read the tasks
beside it, and an older install would fail to read the file and force every
phone to pair again. The PC's login and disk encryption are the protection.

### Cleartext HTTP is allowed app-wide on Android, and LAN sync has no TLS
A certificate for a changing private address can only be self-signed, and
trusting it is more attack surface than the plaintext it replaces on the
user's own LAN. Cleartext is allowed globally because an allowlist breaks
silently when the host's IP changes. Reopen only if sync ever crosses a
network the user doesn't control.

### Pairing handshake is encrypted, not just the code
Pairing runs over HTTP, so `pairing.rs` and `discovery.ts` derive a proof
and response key from the code (PBKDF2 + AES-GCM). One captured proof
allows offline guessing, so the code's length is the whole defense: 10
Crockford base32 characters (50 bits). A PAKE would allow a short code but
means new crypto on both sides.

### Sync contents are end-to-end encrypted; the connection stays HTTP
Every document leaves the device sealed with AES-256-GCM under a key handed
over only in the encrypted pairing reply; always on, no passphrase to
forget. Ids are encrypted deterministically so replication still matches,
and bodies are bound to id, revision, deleted flag and attachments, so
forged or altered docs fail to open. It lives in `db/encryptedFetch.ts`, so
everything else sees plain docs. Accepted: the server still sees counts,
sizes, timing and revision trees, revision hashes can confirm a guessed
item (security.md §3), withholding can't be prevented, and switching cost
one re-pair per phone.

### CodeQL findings inside bundled Capacitor plugin source: dismiss manually
Under `build-mode: manual`, CodeQL indexes every plugin module javac
compiles, and `paths-ignore` can't stop it. Dismiss those findings as
**Won't fix**. Code that never ships is left out of the scan instead
(`codeql-config.yml`): `offlog-app/tests/`, `scripts/guide-shots.js`, and
`pairing_tests.rs`, where `pairing.rs`'s fixed test nonces live so they stop
reading as hard-coded keys. `credentials.ts`'s plain `localStorage` branch
is the browser-only fallback (security.md section 13): **Won't fix**.
The "overlay-base database" warning comes from the same build mode and is
harmless.

### Web/Android build gets a CSP; a few other small hardenings
The web CSP is added by a build-only Vite plugin (the dev server needs what
it would block); desktop's lives in `tauri.conf.json`. `file_paths.xml`
has no `<external-path>`, and `release.yml`'s `build-android` job is
`contents: read`.

### WebView2 crash reports stay on the PC; diagnostics only on request
Offlog makes its own WebView2 environment (`webview_env.rs`) with custom
crash reporting on, so WebView2's crash dumps stay in the profile instead of
going to Microsoft. It keeps "nothing leaves your PC" true for what Offlog
controls and costs nothing: Microsoft gets WebView2 crashes from every other
app. Windows' own diagnostic data follows the Windows setting; no app can
change it, so the privacy text says so. For problem reports there is no
automatic crash reporting, ever: **Copy diagnostics** builds text on request
(counts, versions, recent errors, the log's end, crash dates) with names,
addresses and the Windows account removed, and the person sends it.

---

## Mobile / Android

### `android:allowBackup="false"`
Auto Backup would silently copy app data to the user's Google account,
against "no implicit cloud", and break fresh reinstalls. Accepted: Android
12+ device-to-device transfer still copies tasks, the sync key and the PIN
hash; it needs the old phone unlocked.

### An official `@capacitor/*` plugin's mechanism beats a custom native bridge event
A hand-rolled bridge event fires before the WebView listens and is lost on
cold start; `@capacitor/app`'s launch-URL listener already handles that.
Check for an official plugin before writing bridge Java.

### Haptics use Android's own clicks, not `@capacitor/haptics`
`@capacitor/haptics` runs the motor for 43-100 ms, which feels like a buzz.
`HapticsPlugin.java` calls `View.performHapticFeedback` instead: the
maker-tuned clicks the keyboard and launcher use, following the phone's Touch
feedback setting. A plain method call, so the cold-start problem above does
not apply. Each vibration answers the person's own touch, one per action, and
the moving ones (wheel notches, drag places, a swipe's closing point) are
what make it feel physical; sync, reminders, typing and plain taps stay
silent. The kinds are listed in `haptics.ts`.

---

## Process

### BFG Repo-Cleaner over `git filter-branch`/`git filter-repo` for history rewrites
BFG is fast and needs no Python. Pass `--no-blob-protection` (the leak is
usually in the tip commit), verify by grepping every remaining blob, and
check `git config --list --local` afterwards.

### TypeScript 7 is allowed, with `cap sync android` as a required gate
TS 7 can pass every local check while breaking `cap sync android`. Verify
any Capacitor or TypeScript upgrade by diffing the generated
`android/app/src/main/assets/capacitor.config.json` against
`capacitor.config.ts`, including
`plugins.LocalNotifications.smallIcon`/`iconColor`. Correct values are the
bar, not an exit code.

### Versioning: MAJOR means a compatibility break, nothing else
MAJOR only when an older install can no longer read, sync or restore
(schema, storage, backup format, a required migration); a feature is never
MAJOR. MINOR is a user-visible capability, PATCH a fix. `versionCode` is
`MAJOR*10000 + MINOR*100 + PATCH`, fixed for good since Play rejects a
decrease; `scripts/version.js` enforces it.

### CLAUDE.md invariants are written in the same commit as the bug that caused them
So a one-time fix becomes memory every later session has. No exceptions.

### The roadmap is short on purpose: only real daily use adds work
Sprint pace ends in abandonment, not a finished product. roadmap.md holds
only what is needed and doable now; every other question is decided the
day it comes up or dropped. An empty roadmap is the mission succeeding.

### `reset-dev-env.ps1 -IncludeRelease` is a real data-loss risk, not routine
It wipes the installed app's real data. Only for confirmed-disposable data,
never a default cleanup step.

### Privacy policy states the mechanism, not a bare denial
A bare "nothing is collected" reads as evasive. [privacy.md](privacy.md)
explains each category a reviewer expects by pointing at the mechanism.
