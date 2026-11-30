# Offlog — Manifesto & Architectural Decisions

## Manifesto

A task manager any non-technical person can pick up and use, with zero
knowledge of backends, servers, or databases required. Install the PC app
from a website, install the Android app from Google Play, use either one
completely on its own. When someone has both, they sync automatically over
home Wi-Fi — private, not public, secure enough on its own. A PC acting as
the host is how that works, and stays that way — removing the need for one
machine to be the host was investigated as mesh sync and closed for good
(see "Mesh sync: reopened, investigated, closed for good" below). A small,
trusted, co-located group (family, a small team, one office) can also share
one local workspace by connecting their own devices to the same host — a
shared board, not individual accounts or permissions.

The core app stays free, always, with no feature ever paywalled — open
source, self-hostable, forkable. Integrations and automation are
deliberately not part of the free core. Remote or away-from-home sync and
per-user accounts or permissions are explicitly not part of this goal; sync
stays on the local network, between devices their owner controls. This
section states *why* and *what*, not *when* — that's
[roadmap.md](roadmap.md). For anything this implies but doesn't resolve, see
"Open Questions" below.

---

## About this document

Below: a log of settled choices, so future sessions (AI or human) don't
re-litigate them. CLAUDE.md says *what the rules are*; this file says
*why*. Add an entry when a real "why not X instead" question gets
settled — not for routine feature work, only for decisions that would
otherwise get re-asked. Keep entries compact: the goal is a fast "has
this already been settled" check, not a full retelling. Full narrative
detail for anything summarized here lives in git history.

---

## Open Questions

- **Can one sync batch outgrow the server's request limit?** PouchDB batches
  100 docs whatever their size, and Offlog allows 10 attachments of 10 MB
  per task, so a run of attachment-heavy tasks could exceed NyxDB's 256 MB
  body limit; the replication would then retry forever. v0.1.5 refused a
  ~90 MB batch in testing (2026-10-13); v0.1.8 accepted it. Unanswered:
  whether real data gets near it, and whether a smaller `batch_size` is
  worth its cost for small docs.
- **Should card positions be respaced?** `posBetween` halves the gap on
  every drop and nothing widens it again: about 50 drops into exactly the
  same spot give two cards an equal position, and the drop stops sticking.
  No data is lost. Respacing a status's cards fixes it but writes, and
  replicates, every card in that status. Unanswered: whether real use ever
  gets there.
- **Should automatic backups keep an older copy too?** Only the 7 newest
  daily copies are kept, so a permanent delete noticed after a week is gone
  from all of them. A weekly or monthly copy would cover that, at the cost
  of disk space (attachments are inlined in every copy).
- **Is NyxDB's flush a real flush to disk?** Each write is acknowledged
  after a flush. If that flush only reaches the OS cache, a PC losing power
  can roll back pushes it already acknowledged, and the pushing device
  never re-sends them. Killing the process is safe either way (Offlog
  also asks NyxDB to stop before it kills it). Answered in NyxDB's
  source, not here.
- **Two costs that grow with data, waiting for the scale threshold below:**
  the conflict scan reads every non-log doc (`scanConflicts`; now only after
  a sync that pulled something, so no longer after each local edit's push),
  and pruning leaves tombstones that every range scan
  still walks (`pruneOldLogs` scans all log tombstones weekly). Both are
  slight today; an incremental scan, and a "pruned up to" mark for the log
  prune, are the cheap fixes when measurements say so.
- **Does local-network sync attract extra Play review friction?** Android's
  local-network permission prompts, or general policy scrutiny of an app that
  talks to LAN addresses over cleartext HTTP. Answered only by the C3 review
  itself (roadmap.md).

Genuinely unresolved questions live here — shareable as-is for outside
input, and distinct from both the decisions log below and roadmap.md's
planned work. When one is answered, fold the answer into the relevant
section below, or move it to roadmap.md if it became work, and remove it
from here.

---

## Storage & sync

### Scale work waits for a threshold, not a schedule

Whether one person's task manager ever accumulates enough data for scale
to matter is still unanswered, and cannot be answered from an empty
database. The measuring tool exists —
`offlog-desktop/scripts/db-metrics/` reports counts, size percentiles,
attachment bytes and revision depth from any host — so the question is not
"can we measure" but "is there anything to measure yet".

Existing coverage is already ahead of real use. `perfGuard.test.ts`
exercises 400 tasks across 8 projects and asserts round-trip counts rather
than wall-clock timings, so it catches the regressions that matter at a
size daily use has not reached. Optimising further would be guessing.

It is not work, it is a condition. Re-measure and revisit only when one of
these is true, never on a schedule:

- more than 400 active tasks, so `perfGuard.test.ts` stops representing
  reality
- more than ~5,000 `log:` docs surviving the 6-month prune
- attachments past a few tens of MB, where sync time starts to show

### File attachments: one database, not two
Attachment bytes live in PouchDB's native `_attachments` map on the task
doc, riding the existing sync with no new code. A separate
`offlog_attachments` database would mean a second, independent sync
lifecycle, a second backup/restore path and a second place for a task and
its files to fall out of step — all to keep bytes out of the main
database, which buys nothing here. Backups do inline the bytes; what that
costs is covered under "Backups carry the bytes" below.

### File attachments: no format allowlist beyond HEIC/HEIF
An extension allowlist protects nothing here: Offlog never executes an
attachment, only stores and downloads it, and the check is bypassed by
renaming a file. Most formats it would have allowed (docx/xlsx/pdf) get
no in-app preview anyway. HEIC/HEIF stays rejected on technical merit —
canvas-based downscaling can't decode it in a browser/webview. That's a
compression-pipeline limit, not a security call.

### PouchDB as a UMD global, not ESM
`index.html` loads PouchDB via a `<script>` tag (`public/pouchdb.js`,
PouchDB's own minified dist build), and `src/lib/db/core.ts`
registers `pouchdb-find` separately against the resulting global
(`PouchDB.plugin(PouchDBFind)`). Intentional, not an oversight —
switching would mean re-verifying every corner of sync behavior against a
different bundling path for no functional gain. The code `pouchdb-find`
shares with PouchDB ends up shipped twice; that is an accepted cost.

### CouchDB-protocol server, not Firebase/Supabase/custom
A CouchDB-protocol server speaks PouchDB's native replication with zero
adapter code — the entire reason PouchDB was picked as the local
database. Any hosted-only backend would make sync quietly depend on a
vendor Offlog doesn't control, contradicting the no-vendor-lock-in
mission even with a free tier. This reasoning is about the *protocol*,
not literally CouchDB: `offlog-desktop` embeds
[NyxDB](https://github.com/hrach-gevorgyan/nyxdb), and a manually
configured sync target can point at real CouchDB too.

### Mesh sync: reopened, investigated, closed for good
**Closed.** Declined originally, reopened as the primary direction, then
closed again after a design pass that measured instead of argued. The
evidence — a spike against two real NyxDB instances, plus a 47-row
scenario matrix — is kept out of the repo, like the build narrative: what a
reader needs is the decision and the reasoning below, not a closed
investigation's scaffolding.

**What the spike proved works.** Three-way convergence, a client paired
with one host receiving another host's data, concurrent writers losing
nothing, and a cross-peer conflict surviving with both peers agreeing on
the winner. All client-driven, over HTTP, against real servers. So the
protocol, PouchDB and NyxDB are *not* the obstacle, and NyxDB needs no
change — it has no `_replicate` and cannot initiate replication, and does
not need to.

**What killed it is Android, specifically:**
- **A phone cannot host in the background.** Already known: Android 15 caps
  that service class at 6h/24h and it needs a permanent notification plus a
  manual battery-optimisation exemption.
- **A phone cannot host in the foreground either, usefully.** `onPause`
  fires on screen-off, so "serves while the app is open" really means
  "while the screen is on" — minutes a day, and only if the other person
  happens to be looking at their phone at the same moment.
- **Android sends SIGKILL, not SIGTERM.** There is no clean-shutdown hook,
  so an embedded database on a phone cannot guarantee its own integrity
  across a normal app kill.
- **Background sync is impossible, not merely expensive.** The app's data
  lives in the WebView origin's IndexedDB (`core.ts`'s
  `new PouchDB('offlog')`). A WorkManager job runs in a different context
  and cannot read it. So no background job can carry data, however cheap it
  would have been.

Together those mean phone-to-phone sync with no PC present cannot work.
Not "not yet" — the platform forbids each available route.

**What remains possible and was deliberately not built.** Two desktops each
holding everything, with phones using whichever is reachable. That is real,
needs no NyxDB change, and was verified by the spike. It was not built
because its value still depends on some PC being switched on, which is the
same dependency mesh was meant to remove — a smaller version of the problem
rather than a fix for it. Revisit only if daily use makes "one specific PC
is off" a recurring annoyance.

Do not reopen on the strength of a new Android API without first checking
all four blockers above — they are independent, and closing one changes
nothing.

### Remote access over the user's own VPN: not pursued
Pointing the sync URL at a Tailscale or WireGuard address instead of a LAN
address would let a phone reach the home host from outside. It needs no
Offlog-operated relay and no account, so it does not breach the "no server
we run" line — but it is still away-from-home sync, which the manifesto
excludes, and it asks every user to run a VPN. Closed unless a real need
appears in daily use.

### NyxDB as the embedded sync host, not real CouchDB
[NyxDB](https://github.com/hrach-gevorgyan/nyxdb) is a from-scratch Rust
reimplementation of CouchDB's replication protocol, by the same owner.
`offlog-desktop` embeds it instead of bundling real CouchDB: the protocol
layer is a drop-in (zero `offlog-app` code changes) and the size win is
large — **installer 52.7MB → 4.98MB (~10.6x), installed footprint 164MB →
20.4MB (~8.0x)**, measured when NyxDB replaced CouchDB in v5.8.0;
maintenance.md tracks current sizes. Requires NyxDB ≥ v0.1.7. Before it, NyxDB's
read paths never returned `_revisions` (`_bulk_get?revs=true`, `open_revs`,
`?revs`), so a pulling PouchDB stored every edit of an already-synced doc as
a sibling of its copy: a phantom conflict on the other device after every
edit, from v5.8.0 on. The in-memory test suite's conflict parity said nothing
about this; only HTTP replication of a second edit shows it, which
`phase0-repro/edit-replication.js` now runs in Desktop CI. v0.1.7 also
persists the server uuid (checkpoints survive restarts), acknowledges a
write only once flushed, and creates a database only on `PUT /{db}`, which
the sidecar's `ensure_database()` already does. v0.1.4 fixed `_bulk_get`
misreporting a tombstoned/losing-conflict revision as `"deleted"` for a
live document (hit on every first-time device pairing, since both devices
independently create the same fixed default-seed IDs before syncing), and
v0.1.5 fixed a fresh database's first document getting `seq=0`, invisible
to `since=0` — what every first sync starts with. Keep NyxDB's
release-build logging enabled; debug-only logging makes diagnosis slow.

### Automatic 3-way conflict merge: explored, declined
Diffing both conflicting revisions against their common ancestor doesn't
fit Offlog's conflict shape: CouchDB/PouchDB replication only transfers
leaf revisions, never the ancestor they diverged from, and Offlog's
conflicts come from two devices editing offline and syncing later — so no
local ancestor ever exists. Offlog's own `log:` docs can't substitute for
one either: History is user-clearable and auto-pruned, so a merge
subsystem would depend on data the user is invited to delete. Instead the
conflict modal shows every competing version and what differs between
them, and the person picks one — see the entry below. Revisit only if the
conflict *source* changes fundamentally.

### Conflict resolution stops at "show both clearly and let them pick"

Settled by the first feature audit (v6.8.0, see changelog.md), which walked the screen
with real two-device conflicts rather than reading the code.

**What conflicts actually are here.** They need the *same document* changed
on both sides while apart. A week away making a hundred one-sided changes
produces none: measured through the real replicator, a week of completing,
deleting, archiving, creating spaces and projects and attaching files
replicated with **zero** conflicts. Volume is irrelevant; concurrency on one
document is the only trigger. For one person, who is on one device at a
time, that is rare. The one guaranteed case is first pairing of two
installs that each already minted the fixed seed ids, and
`autoResolvePristineDefaultConflicts()` settles that silently.

The exception is the shared-workspace case the manifesto allows — a family
or small team on one host, where two people genuinely do touch the same
task. That is where the screen earns its keep.

**So it is a safety net, not a daily surface**, and it is finished. The
audit's fixes were the right level of investment: show every version, name
the fields that differ, mark which is newest, and confirm before discarding.
A screen someone meets twice a year has to be readable cold.

**Not building further**, specifically:
- no field-level or "merge both" UI. Merging wrongly is worse than choosing
  wrongly, because a wrong choice is at least visible in the result
- no three-way diff view. The ancestor does not exist locally — see the
  entry above
- no automatic resolution beyond the pristine-defaults case. Keeping
  PouchDB's winner is arbitrary rather than newest, so it would silently
  discard one device's edit

One limit worth stating rather than solving: "newest" comes from each
device's own clock. Timezones are handled — every timestamp is UTC — but a
device set to the wrong time will claim an edit it made earlier. The label
says so, and the screen shows the content so the reader never has to trust
it.


### Delete is soft for tasks and permanent for projects, on purpose

Settled by the second feature audit (v6.8.0, see changelog.md), which walked the whole
lifecycle — delete, undo toast, Recycle bin, delete forever, empty, and the
automatic prune — rather than reading the four functions separately.

**The asymmetry is deliberate and is stated at the point of action.**
Deleting a task is `deleted: true`: it lands in the Recycle bin, is restorable for
three months, and its attachment bytes are kept that whole time because it
might come back. Deleting a *project* hard-removes it and every task in it,
and its confirm says so — "and all its tasks? This can't be undone." Soft
deletes on a project would mean a hidden tree of tasks belonging to
something the user believes is gone.

**Undo has two ranges and both are needed.** For the misclick: on desktop
the toast covers the last three deletions for five seconds each; on the
phone one Undo snackbar covers the latest action for six seconds. The
Recycle bin covers
everything else, shows what project each task came from, and says
"auto-removed after 3 months" on its own header — so the prune is not a
surprise.

**Restoring must land somewhere the user can see.** `removeColumn()` moves
the tasks it can see, and one sitting in the Recycle bin is not among them, so a
restore can point at a status that no longer exists. Restore lands it on the
project's first status, and if its project has since been archived it comes
back archived alongside it, so it reappears when the project does rather
than sitting as an inconsistency until a maintenance run.

**What is accepted rather than fixed.** Permanently deleting a task leaves
its id in the `related` / `blocked_by` arrays of tasks that pointed at it.
Reads already ignore ids that do not resolve, so nothing breaks; the ids are
cleaned by a maintenance run. Scanning every task on each delete to strip
them would make the common case pay for the rare one.


### Attachments: stored simply, handed over per platform

Settled by the third feature audit (v6.8.0, see changelog.md), which attached, opened,
removed and backed up real files rather than reading the code.

**Opening a file is platform work.** A blob URL on an `<a download>` works
in a browser and nowhere else — Capacitor's Android WebView has no download
manager to receive it, and neither does Tauri's WebView2. So the opener
writes to cache and offers the share sheet on Android, opens a save dialog
on desktop, and keeps the blob download in a browser — written for binary,
since `downloadBlob()`'s UTF-8 path would corrupt every image and PDF.

**On desktop, Attachments, Related and Blocked-by are batched into Save.**
Every field on the card then persists the same way, and Cancel/Escape
protects all of them. The diff against the loaded state is replayed as real
link/unlink/attach/delete calls inside `save()`. A blocked-by cycle is
caught at Save time (no live check while picking), surfaced alongside any
other save error, with the invalid pick rolled back out of the list. The
phone's task screen saves every field as it changes, so there each of these
writes at once.

**Backups carry the bytes, and that is the expensive part.** Every backup is
a full snapshot with attachments inlined as base64, and seven are kept — so
the folder grows with file size, not task count: 5.7 MB of attachments
measured at 6.2 MB per file and 43 MB across the seven. That storage sits
outside IndexedDB, so the estimate Settings reads does not count it; the
figure is shown next to the database breakdown. Collecting the JSON is
not a cost worth optimising — 762 docs with 5.7 MB of attachments took
55 ms.

**Left as they are, deliberately.** No format allowlist beyond HEIC/HEIF
(see the entry above). The 10 MB per file and 10 per task caps are stated
before you hit them — the button disables and says so. Images are downscaled
on the way in, so the caps bite on documents rather than photos.

### Recurrence advances one occurrence per completion, never by wall clock

Settled by the fourth feature audit (v6.8.0, see changelog.md), which found
nothing to change.

A recurring task missed for five weeks comes back still weeks overdue: one
completion advances one occurrence, so catching up means ticking it once per
missed cycle. That reads like a defect and is not one. Advancing once makes
the next due date **a pure function of the document** — base date, cadence,
interval — with no dependency on when the completion happens to be
processed. Two devices completing the same task offline compute the same
next date. A wall-clock catch-up loop would make the result depend on "now",
so the same completion on a phone and a laptop would produce different due
dates and a conflict over which is right. For a local-first app that is the
wrong trade, and the sharp edge has an ordinary escape: edit the due date,
or use Skip.

It also keeps the tests honest. Because the reset never reads the clock,
recurrence tests assert fixed dates and stay true as the calendar moves.

**Everything else held up.** Month-end clamps rather than overflowing (Jan 31
monthly lands on Feb 28, or Feb 29 in a leap year); a reminder keeps its
local wall-clock time across a DST boundary; "every N" and weekdays-only
compose; a missing interval means 1, so documents written before the field
existed behave unchanged; completion resets the checklist and returns the
card to the first status in place, never spawning a second card; and the
card summarises itself in words — "Repeats every 3 days" — before anything
is expanded.

**The interval control stays.** It is one number beside the cadence, already
explained by that summary line, and covered by tests. There is no evidence
from use that it confuses anyone, and removing a working control on a
suspicion is not an improvement.

### What survives weeks of running, and how it is kept that way

Settled by the fifth feature audit (v6.8.0, see changelog.md), aimed at the class that
breaks only after a while — nothing here shows on a fresh install.

**The one real defect was in the task cache.** `fullReload()` read the change
sequence and the documents concurrently. That sequence is where the next
catch-up resumes, so it has to be a lower bound on what the cache holds:
read together, a write landing in between is counted by the sequence but
missing from the rows, and the catch-up resumes past it. The cache then
serves a stale copy of that task until something forces another full reload,
which normally never happens — a wrong title or due date that simply sticks.
So the sequence is read first; the worst case is replaying a change the rows
already have.

**Anything periodic runs on a timer, never on app start.** The desktop app
is tray-resident, so a session can last weeks and "next launch" may never
come. Retention
pruning and the backup all run hourly, each with its own "is it due" check.

**Reminders past setTimeout's ~24.8-day ceiling are skipped and re-armed
later**, by the `rescheduleAll()` that follows every store reload and the
hourly housekeeping pass, so one comes into range without needing a write.
The residual case is a web tab (no housekeeping timer survives a closed tab)
that is never opened again until after the reminder is due.

**Log growth is not a problem at the volume the roadmap worried about.**
Measured at 5,240 entries: recent-logs 34 ms, a task's own history 8 ms
(indexed), integrity check 26 ms and no longer reading logs at all,
retention pruning 1 ms when nothing is due — it range-scans to the cutoff
rather than reading every entry. Retention was exercised with 1,200
genuinely expired entries and removed exactly those.

Bulk writes do block the UI while they run — 5,000 inserts or 1,200 deletes
make the app unresponsive for tens of seconds. That is inherent to one
thread over IndexedDB, only reachable by a first-pair sync or a restore, and
not worth a worker for a single-user app.

---

## Distribution & business model

### PWA support dropped entirely, not patched further
The installable-web path kept causing stale-icon-after-update problems and
wasn't earning its complexity, since real use is a plain browser tab plus
the Android app. Removed outright; `main.ts` actively unregisters any
leftover service worker from a previous PWA-enabled build. The PC
standalone app is the Tauri app, explicitly not a second PWA attempt.

Consequence worth knowing: with no service worker, the web build cannot
load while offline. Its data is local (IndexedDB) and works offline once
loaded, but the page itself needs the network to start.

### No business model at all, not even an optional paid layer
Offlog is a personal tool built for its owner's own use, not a product
being grown toward revenue — the realistic paying audience for one
person's niche task manager is close to zero without a userbase, and
building one isn't a goal. Stays free and open-source permanently. If
real outside usage and a genuine support need ever emerge, a donation
link is the appropriate scale of response, not a product line.

### Never paywalled or ad-supported, even if the above changes
A standing floor under any future reconsideration of the entry above:
monetization, if any, would have to be a separately-sold convenience
layer, never a gate on the app's own functionality.

### Brand (name/icon/tagline) reserved separately from the MIT code license
MIT covers the source code only, not the name, icon, or tagline. The
reservation (see [brand.md](brand.md)) exists so a fork can't present
itself as official Offlog or as an endorsement by its owner, and so the
option to someday sell/license/hand off the brand isn't given away by
implication. Forking, modifying, and redistributing under MIT —
including commercially — remains fully allowed; a fork just needs its own
name.

### Windows code signing: not pursued, paid or free
The installer triggers a SmartScreen "unverified publisher" warning
without a code-signing certificate (~$100-400/year). Paying is rejected
outright — putting a yearly fee between a person and the right to hand
out software they wrote runs against the reason this is open source at
all. SignPath Foundation's free open-source program was applied to and
declined for insufficient public-visibility signals, and reapplying is
not planned: a free-for-open-source programme that asks for popularity
first inverts its own purpose, since the projects that most need help
being trusted are precisely the ones it turns away, and by the time a
project qualifies the favour is worth far less — so the search is for a
genuinely free way to distribute the desktop app instead. Until one
exists, the accepted position is that Windows shows a first-install
warning. Desktop updates are signature-verified regardless — a separate
mechanism, already in place. Android's equivalent warning is solved by
the Play Store listing, not by code signing.

### Tauri, not Electron, for the PC standalone app
Decided by prototyping the riskiest parts — a Tauri shell wrapping the
existing build unmodified, a bundled sync server as a managed child
process, mDNS advertising — all proven working end-to-end. Tauri reuses
the existing Svelte/Vite build as-is and produces a far smaller installer
than Electron, which matters for "someone with no technical background
just downloads and runs it."

### Distribution: GitHub, a website, and Google Play
Source from GitHub, builds from a website, Android from Google Play.
Nothing else, F-Droid included, is worth the process overhead for a
project this size.

### iOS: community contribution only
A native iOS app needs a Mac, Xcode, and Apple's $99/year developer
account — the fee alone contradicts the zero-cost stance, so this is
community-contribution only, never planned work. The nearest zero-cost route onto
an iPhone is Safari's Add to Home Screen, which is a shortcut, not an
installed app — and since PWA support was deliberately removed (see that
entry), it will not load without a network connection. Expect no widgets, no
lock-screen notification actions, and untested LAN sync. If it ever matters, the
first step is testing the current web build on a real iPhone, not
building a native app.

---

## UI

### List and Table merged into one view, Table-shaped
The two views duplicated most of their code and differed only in
interactions. Merged into one with **Table as the design baseline** (real
data grid, plain colored text for due dates instead of pill badges, which
kept clipping) and List's interactions layered on top. Don't reintroduce
a separate Table view or bring back pill-style due badges in the desktop
grid; the phone's cards show the date as text in a footer, a different layout. Focus (a
separate view) is "what should I do right now," not a re-split of this
merge.

### The phone gets its own shell; the desktop keeps main's design
A full redesign of both screens in a minimal direction was built and judged
against `main`, and lost: `main`'s depth, colour and contrast were what made
it look good ([redesign-minimal-lessons.md](redesign-minimal-lessons.md)).
The real problem was the phone, where `main` read as a desktop site squeezed
onto a small screen. So phone-sized screens get their own shell
(`src/lib/phone/`: Android navigation, full-screen task screen, bottom
sheets) in `main`'s visual identity, and the desktop layout stays as it is.
Both read the same stores and `db.ts`; nothing in the data model differs.
Every decision and the owner's verdicts are in
[redesign/plan.md](redesign/plan.md). Owner decisions there that override
an earlier rule: phone Settings opens with an Offlog header card holding the
version and three tiles (Sync, Notifications, App lock), while its rows keep plain
grey line icons; the + is a plain
rounded square; the Home hero shifts slightly by season and evening. Rejected
there and not to be re-proposed without new evidence: dotted row lines, and
showing a task's facts under its title instead of form rows.

### Both shells share one look: Fluid, almost no colour
After the phone shell shipped (v6.11.0), both shells were restyled together
in v6.12.0, element by element with the owner approving each: glass chrome
(`.glass`) that turns solid over a scrim, almost no colour, selection shown
by a soft glow (`--sel-*`), neutral primary buttons, and one icon set
(`shared/iconPaths.ts`) where no shape means two things. The desktop
*layout* still stays as it was; only its look follows the phone. Rejected in
that round and not to be re-proposed: a sticky-note card style, a narrower
Board column, and a close × on Settings. Rules and tokens are in tech.md's
Fluid paragraph and token table.

### Calendar sync (.ics), live-subscribe or one-shot export: declined
A live-subscribe feed (OS calendar polls a local URL) doesn't work well
enough: the desktop app can sit in the tray and start at login, but the
feed is still only reachable while that PC is on and on the same network,
so a sleeping laptop or a phone away from home misses the polls — and
reaching it from outside is away-from-home sync, which the manifesto
excludes. Android can't host the feed at all (no server on that platform, and standing one
up isn't worth the background-service surface). A plain one-shot ".ics
export" fallback only serves rare cases (a weekly planning glance,
sharing one deadline, a one-time migration) and doesn't justify the UI
and code. Declined in both forms — don't re-propose without a real
recurring use case.

### Quick Add's NLP parsing is local regex, not an LLM call
Quick Add parses free-typed text ("tomorrow 5pm !high #errand") into
structured fields as the user types. It stays a small, enumerable regex
set, never an external LLM call — a network call on every keystroke of a
task title (often the most sensitive text in the app) is a real privacy
leak and dependency for a job regex already does. Ambiguous phrasing is
left as plain text rather than guessed at, a promise a rule-based parser
can make and a phrasing-sensitive LLM can't.

### Notes use CodeMirror 6, not a home-made editor or Write/Preview tabs
Task notes render Markdown live, in the one box you type in: `**bold**`
turns bold and `# Heading` becomes a heading as you type. That replaced a
Write/Preview tab toggle on 27 Aug 2026. A plain `<textarea>` can't style
its own text, and a home-made `contenteditable` editor is where cursor
jumps, broken undo, IME and non-Latin keyboard input (Armenian included),
and paste bugs come from. CodeMirror handles all of those; Offlog only adds
the live-rendering decorations (`shared/markdownLiveView.ts`, ~230 lines with
the wrapper). It is the largest dependency at about 485 KB, so it loads only
when a note is opened (`phone/noteEditor.ts` on the phone), never at
start-up. Not rewritten in Rust or WASM either: an editor is UI inside the
WebView, where neither helps. The fallback, if it ever has to go, is the old
Write/Preview tabs with the existing renderer, not another editor library.

---

## Data model

### "Done" is positional (last status), not a boolean field
Enforced invariant, repeated here because a multi-device conflict
scenario could tempt someone to "fix" this with a simpler `done: boolean`.
Don't — the positional model is just "which status," already what
the Board shows; changing it needs a data migration touching every view.

### Soft-delete only, never `db.remove()` for tasks (except admin paths)
Also an enforced invariant. Multi-device replication makes hard deletes
more dangerous, not less: a hard delete that hasn't yet replicated to an
offline device resurrects the doc as a new create when that device
reconnects, unless the delete itself is a replicated tombstone — which
soft-delete produces for free.

The hard-delete exceptions are closed and listed: `deleteProject` (see
"Delete is soft for tasks and permanent for projects" above),
`wipeAndReseed`, the Recycle bin's `deleteForever`/`emptyTrash`,
`pruneOldDeletedTasks` (3 months after deletion), and
`clearLocalSeedBeforeFirstPair`. The last removes only this device's own
seed, matched by the revisions `seedIfEmpty()` recorded in the local-only
`_local/offlog_seed` doc: defaults pulled from the host look just as
pristine, and removing them on a second pairing would delete the host's
spaces and Draft. A seed from before that marker is cleared only on a
device that has never synced. It runs from `pairWithHost()`
just before a device's first sync: every install seeds the same 4 fixed
ids, so an untouched seed (no tasks, no user-created space or project, no
seed doc edited) is removed so the pull takes the host's copies instead of
forking a divergent revision history. Anything less than fully untouched
is left alone, because setting up spaces and projects before adding a task
is a normal way to start.

The rule's reason (a deleted doc returning through sync) is about tasks.
Other docs are removed outright, each safe for its own reason:
- **A space** (`deleteSpace`): its projects move to Unsorted first, so
  nothing points at it; a device that brings it back shows an empty space
  the user can delete again.
- **A tag colour** (`tag:` docs, on reset, rename or delete): only a
  display override; if it returns, the tag shows that colour again.
- **History** (`clearLogs`, `pruneOldLogs`): append-only records nothing
  else refers to.
- **Saved filters** of a project being deleted, which goes itself.

### Sub-projects and rethinking positional "done": both parked
Nested project hierarchy touches the data model, every project-picker, and
sidebar/Dashboard nesting at once — the kind of architecture experiment
that stops a project finishing. Revisiting the positional-"done" rule is
the same shape. Both are parked rather than declined: revisit only if real
daily use demands it, not because either is a good idea in the abstract.
Full context in [archive/history.md](archive/history.md)
(B28, B33).

### The auto-seeded "Draft" project is archivable like any other
Nothing special-cases it — no hardcoded fallback, no assumption it stays
active. Its only special handling anywhere is as one of the 4 fixed
default-seed ids (`SEED_IDS`, `PRISTINE_DEFAULTS`) — clearing an
untouched seed before a device's first pairing, and auto-resolving a
pristine-default conflict after sync — which works
identically whether the project is archived or not.

### No "Move task to another project"
Offered and declined (2026-10-14). Statuses are per project, so a move has
to guess where the task lands, and its blockers, related links and field
values may not mean the same thing there. Adding the task again in the other
project covers the rare case. Revisit only if real daily use asks for it.

---

## Security

### App Lock PIN gates the UI, not the data
The PIN blocks the app but does not encrypt the local database — someone
with direct filesystem access can still read task data without it. A
deliberate scope choice: at-rest encryption needs key management, sync
implications (every device agreeing on how ciphertext moves through the
protocol), and a "forgot my key" story with permanent-data-loss stakes —
bigger than this feature's job, which is stopping a passer-by from
casually opening the app, the same scope as Things'/Todoist's app locks.

Recovery is a one-time code shown when the PIN is first set, which the
user must save themselves — the disk-encryption/2FA backup-code pattern.
A plain confirm-and-clear "Forgot PIN" is not acceptable; it makes the
lock meaningless. With no server to verify identity against, this is the
strongest recovery achievable.

### Biometric unlock sits alongside the PIN, never replaces it
Uses `capacitor-native-biometric`, Android-only, opt-in. The PIN remains
the only thing that can set/change/remove the lock or drive recovery —
biometric is only ever a faster unlock path on top of it. Enabling the
toggle requires a real successful unlock prompt, not just flipping a
flag, so a device with nothing enrolled can't end up "enabled" with no
way to unlock. A cancelled/failed biometric attempt falls through
silently to the PIN screen.

### TypeScript 7 is allowed, with `cap sync android` as a required gate
TS 7 passes build/tsc/tests but broke `cap sync android` through a
Capacitor CLI config-loader bug none of the local checks exercise; fixed
from `@capacitor/cli` 8.5.0 onward. The `typescript` dependency is still
on 6, while `npm run check` already runs TS 7's native compiler
(`@typescript/native`); the rule applies to moving the dependency to 7
and any upgrade after it. Standing rule: a Capacitor or
TypeScript upgrade must be verified by diffing the generated
`android/app/src/main/assets/capacitor.config.json` against
`capacitor.config.ts` — every value must survive, including the nested
`plugins.LocalNotifications.smallIcon`/`iconColor` pair, which a silent
loader fallback to defaults would drop. A config that parses to the right
values is the bar, not a command that exits 0.

### Sync password is encrypted with each platform's real primitive
The stored sync password must not sit in plain `localStorage`. An
app-level "encrypt with a key that's also in localStorage" scheme is
security theater — the same access that reads localStorage reads the key.
Each platform uses its own primitive instead:
- **Android**: `capacitor-native-biometric`'s Keystore-backed credential
  storage (AES/GCM with a non-exportable Keystore key, usable only while the
  device is unlocked; no prompt at sync time). The plugin uses a fixed IV,
  which is a real weakness of GCM, bounded here because the key never leaves
  the Keystore and encrypts only this one credential. See security.md §2.
- **Desktop**: the `windows` crate's DPAPI, tying ciphertext to the
  current Windows user account, transparent and useless if copied
  elsewhere. The embedded host's own admin password is a separate matter:
  `sync-host.json` in the app-data folder stores it in plain text, readable
  by anything running as that Windows user.
- **Plain web**: left as `localStorage` — no browser-level secure storage
  exists, and this build is a dev/test surface, not primary use. An
  accepted, documented limitation.

Existing installs migrate silently from the old plaintext keys, no
re-pairing needed.

### Versioning: MAJOR means a compatibility break, nothing else
Offlog has no public API, so SemVer's "breaking change" has to be defined
against the interfaces it does expose: the document schema, the storage
format, the backup/export format, and replication compatibility. MAJOR is
reserved for a change where an older install can no longer read, sync or
restore without a migration. A feature is never MAJOR, however large.
MINOR is a user-visible capability; PATCH is a fix or maintenance work.

A number chosen by how significant a release felt tells a user nothing
about upgrade risk, which is the only thing a version number is for.
Versions through v6.5.0 were assigned that way.

The rules are enforced by `offlog-app/scripts/version.js`, not by memory: `version:set` writes all
three version sources at once, `version:check` fails if they disagree or
if either doc lacks an entry, CI runs it on every push, and `release.yml`
refuses to publish a tag that does not match.

`versionCode` is derived, never typed: `MAJOR*10000 + MINOR*100 + PATCH`.
Play rejects a decreasing code permanently, so the formula is fixed for
good; it clears every hand-assigned code already published (highest 117)
and caps MINOR/PATCH at 99. Retrofitted onto 6.5.0 as 60500 -- higher than
the 117 its published APK carries, so upgrades are unaffected.

### Cleartext HTTP is allowed app-wide on Android, and LAN sync has no TLS
Sync targets a self-hosted server on the local network, addressed by IP.
A certificate for a rotating private address can only be self-signed,
which means shipping a trust-store exception — more attack surface than
the plaintext it replaces, for a link that never leaves the user's own
LAN. Accepted tradeoff, consistent with the no-accounts/no-cloud model;
revisit only if sync ever crosses a network the user doesn't control.

`network_security_config.xml` therefore sets base-config cleartext rather
than allowlisting addresses. An allowlist is not a smaller permission
here, it is a broken one: Android enforces this at the OS level, so any
host not on the list fails with no error reaching the app, and the sync
host's LAN IP changes on any DHCP renewal or network switch.

**Still true after the pairing-handshake hardening below** — ongoing sync
traffic stays plain HTTP. Real TLS was scoped and declined: the Android
WebView's `fetch()` can't accept a self-signed cert without a native
plugin, and installing a trusted CA is worse UX than the status quo.

### Pairing handshake is encrypted, not just the code
Pairing runs over plain HTTP, so the code and credentials must not cross it
as text. Both `pairing.rs` and `discovery.ts` derive a challenge proof and a response key from the
code via PBKDF2 + AES-GCM, so a capture requires offline-brute-forcing
the code instead of just reading it. That makes the code's length the
whole defence: one proof, captured on the Wi-Fi or collected by a fake
host the phone was tricked into pairing with, lets anyone test codes
without meeting the PC's expiry or guess limit, and six digits fall in
about a minute on one GPU. So the code is 10 Crockford base32 characters
(50 bits, centuries of GPU time). A password-authenticated key exchange
(PAKE) would keep a 6-digit code safe, but means new crypto code on both
sides and a new library; one longer code typed once per pairing was the
smaller risk.

### Sync contents are end-to-end encrypted; the connection stays HTTP
Every document leaves a device sealed with AES-256-GCM under one key the PC
creates and hands over only inside the encrypted pairing reply, so neither
the server's data nor the Wi-Fi traffic carries readable tasks; their
shape (counts, sizes, id lengths, revision trees, timing) still shows, and
revision ids, being content hashes, let someone confirm a guess about an
easily guessed item (security.md §3). Always on, no
setting and nothing for the user to remember: a passphrase was rejected
because a forgotten one is unrecoverable and the pairing code already
proves physical access to both devices. Ids are encrypted deterministically
so the replicator still matches revisions; each body is bound to its id,
revision, deleted flag and attachment set and carries its history, and
checkpoints are sealed, which makes forged, altered, stripped and
unsealed-delete documents fail to open. Withholding can't be prevented. It lives in the remote's `fetch`
(`db/encryptedFetch.ts`), so the local database, the replicator and every
screen see plain documents; transform-pouch was rejected for not covering
ids or attachments. Encrypted data goes to a new database (`offlog-e-` plus a hash of the key)
rather than rewriting `offlog` in place, and the key arrives with a
rotated password, and pairing turns away an app too old to read the key,
so a device without it fails loudly instead of mixing readable and sealed
documents. Costs:
one re-pair per phone after the update, and the server still sees sizes,
timing and that an (unknown) item changed. The connection itself stays
plain HTTP for the reasons above.

### CodeQL findings inside bundled Capacitor plugin source: dismiss manually
`paths-ignore` only filters which files get *extracted*
for interpreted languages. Under `build-mode: manual`, Gradle/javac
compiles every plugin module the app depends on and CodeQL indexes
whatever the compiler touches, and no config lever stops that without
breaking the classpath manual build-mode exists to provide. Dismiss these
vendored-third-party findings individually in the Code Scanning UI
(**Won't fix**) rather than reworking the workflow.

The same build-mode tradeoff also explains the job's "Cannot build an
overlay-base database... falling back to a normal full database" warning
— that optimization needs `build-mode: none`/`autobuild`; this job needs
`manual` for a real classpath. Harmless, not fixable without losing the
classpath the entry above exists to keep.

`pairing.rs`'s test module also trips 4 "hard-coded cryptographic value"
alerts — fixed nonces used only so a test's derived key is reproducible,
never a real key (the real request path always randomizes). Dismissed as
**"Used in tests."**

### Web/Android build gets a CSP; a few other small hardenings
`index.html`'s Content-Security-Policy (desktop's lives in
`tauri.conf.json`) is added by a build-only Vite plugin, because the dev
server needs things a strict CSP would break. Also: trimmed
`file_paths.xml`'s unused `<external-path>` (mapped FileProvider to the
whole external-storage root; nothing in the app writes there), and
scoped `release.yml`'s `build-android` job to `contents: read` (it only
uploads an artifact, never touches the Release API).

---

## Mobile / Android

### `android:allowBackup="false"`
Android's Auto Backup silently uploads local app data (including
PouchDB's WebView storage) to the user's Google account and restores it
on reinstall — a real product conflict with "no accounts, no telemetry,
no implicit cloud dependency," and it also makes "uninstall and
reinstall" not produce a fresh install. Sync (self-hosted, explicit,
user-controlled) is this app's own backup mechanism.

The flag doesn't stop Android 12+'s device-to-device transfer, so a
phone-to-phone copy carries tasks, the sync key and the PIN hash (not the
Keystore-bound sync password, so sync needs re-pairing). Left as is: it
takes the old phone unlocked, where Offlog is already open to the holder,
and some makers' transfer tools ignore `dataExtractionRules` anyway.

### An official `@capacitor/*` plugin's mechanism beats a custom native bridge event
A hand-rolled bridge call for the Quick Add widget's launch intent fires
before the WebView has a listener attached, silently losing the event on
every cold start; `@capacitor/app`'s own launch-URL listener handles that
timing/replay problem already. General rule: check whether an official
plugin exposes a native capability directly before writing custom bridge
Java.

---

## Public release

### BFG Repo-Cleaner over `git filter-branch`/`git filter-repo` for history rewrites
For scrubbing leaked credentials from every commit, BFG (Java) rewrites a repo of this size
across all commits and tags in under a second. `git filter-repo` needs
Python; `git filter-branch` is both far slower (`--tree-filter`) and
error-prone (`--index-filter` resolves paths against the wrong tree).
Notes for any future rewrite: pass `--no-blob-protection` (BFG skips the latest commit on each
ref by default, and a leak usually still sits in the tip commit); verify
by exhaustively grepping every remaining blob in the object
database, not by spot-checking; and check `git config --list --local`
afterwards, since a bundle-based clone doesn't preserve repo-local config
and adds its own `remote.origin`.

---

## Process

### CLAUDE.md invariants get written in the same commit as the bug that caused them
The highest-leverage habit in this project's AI-collaboration workflow —
an invariant is added the moment the bug is fixed, not retroactively.
Turns a one-time fix into institutional memory that survives across
sessions with no persistent AI memory of their own. Keep doing this
without exception.

### The roadmap is finite, and a finished plan can be followed by another
Offlog isn't competing for attention in a market giants own, and sprint
pace would end in abandonment rather than a finished product. So roadmap.md
is a finite plan with a defined end, then maintenance mode — and *being
finished* is the mission succeeding, not stalling.

Only real daily use reopens planned work — not a backlog, not an idea. A
new plan is still finite, with an end: the phone redesign
([redesign/plan.md](redesign/plan.md)) is the current one, built on
`redesign/full` and merging to `main` on the owner's sign-off. Mesh sync was
reopened the same way and closed again (see its entry).

### `reset-dev-env.ps1 -IncludeRelease` is a real data-loss risk, not routine
It wipes the real installed app's own data, not just the dev build's.
Only for a deliberately confirmed "this data is disposable" case — never
a default cleanup step, even right after testing.

### Privacy policy states the mechanism, not a bare denial
A policy with nothing to disclose reads as suspiciously sparse if it just
says "nothing is collected." [privacy.md](privacy.md) states that plainly
and then explains *why* for each category a reviewer expects (accounts,
analytics, sync, permissions) by pointing at the actual mechanism. Serves
the Play Store listing.

### Task linking: non-directional, forward-only, links survive delete
**Scope** — `related` is non-directional by design. Directional
dependency is a separate field (`blocked_by`), added later once daily use
demanded it; don't fold the two together.
**Storage** — forward-only on whichever task the link was added from,
reverse direction computed at read time by scanning for it, since PouchDB
can't write two docs atomically and a mirrored write risks landing
one-sided. **Deletion** — a link to a soft-deleted task stays, shown as
"(deleted)", until the task is permanently purged; only a hard purge
drops the link. Links are click-through, with a link-icon badge on
cards/rows so a task's links are visible without opening it.

### Settings: per-tab controls apply live; the footer Save is Advanced-only
In the desktop Settings panel, every tab writes straight to its store on
click — the one exception is Advanced while Sync is on, which buffers its
connection fields for "Save & restart sync" — there's nothing buffered for
Cancel to discard. Save is still shown on every tab (routed through
`saveSettings()`, a no-op when nothing's buffered), because a missing Save
button reads as "did my change even take?" — worse than the button being a
no-op. Cancel appears only where Advanced genuinely has something to
discard. Don't re-remove Save over the "but it doesn't cancel anything"
observation — it's true, and was already tried.

The phone's Settings pages have no footer: every control applies live, and
a typed value (such as the device name) saves from its own sheet.

Escape inside PIN entry backs out of PIN entry, not all of Settings:
`onWindowKeydown` checks `showPinForm`/`pinGateMode`, and `ConfirmPinGate`
calls `stopPropagation()` so one keystroke can't do both.
