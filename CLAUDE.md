# Offlog — Contributor Guide

A **single-user, local-first** task manager: no backend, no accounts, no
telemetry. Everything works offline; the only network call is optional sync
replication to a self-hosted NyxDB (or any CouchDB-protocol server).

Svelte 5 + TypeScript + PouchDB, wrapped by Tauri (Windows) and Capacitor
(Android). `offlog-desktop/` sits beside `offlog-app/`, not inside it, and
wraps `offlog-app/dist` unmodified. On phone-sized screens (never the Tauri
window) `App.svelte` renders the phone shell in `src/lib/phone/` instead of
the desktop views in `src/lib/desktop/`; both read the same `store.ts`.
Screen pieces both use live in `src/lib/shared/`, the engine (db, store,
utils, theme …) at the `src/lib/` root. The phone never imports from
`desktop/` — move a piece to `shared/` instead.

## Docs

Read the one your change touches, and update it in the same session — a
change not reflected in the doc it affects isn't finished.

| file | read before |
|---|---|
| [docs/tech.md](docs/tech.md) | architecture, data model, sync internals, Android platform behaviour |
| [docs/decisions.md](docs/decisions.md) | any "why not X instead" or scope/direction question |
| [docs/roadmap.md](docs/roadmap.md) | starting planned work or sequencing it |
| [docs/motion.md](docs/motion.md) | adding or changing any animation, transition or hover state |
| [docs/brand.md](docs/brand.md) | any public-facing copy; also forks, name/icon reuse, trademark questions |
| [docs/security.md](docs/security.md) | touching crypto, credentials, permissions, CSP, or anything else with a security claim attached |
| [docs/privacy.md](docs/privacy.md) | anything that changes what data leaves the device |
| [docs/redesign/plan.md](docs/redesign/plan.md), [docs/redesign-minimal-lessons.md](docs/redesign-minimal-lessons.md) | any phone-shell (`src/lib/phone/`) screen or visual change |
| [docs/changelog.md](docs/changelog.md), [docs/release-notes.md](docs/release-notes.md) | release time only |
| [docs/maintenance.md](docs/maintenance.md) | running a maintenance pass |

Roadmap holds only work that's both needed and doable. Something that turns
out not to be doable moves to decisions.md with the reasoning; an unresolved
question goes to decisions.md's Open Questions. Don't let roadmap accumulate
maybes.

Several choices are already closed with recorded reasons — PouchDB as a UMD
global, a self-hosted CouchDB-protocol backend, soft-delete-only, positional
"done", no F-Droid or iOS, no paywall ever. Check decisions.md before
reopening one.

## Commands

From `offlog-app/` (Node 22+):

```bash
npm run dev      # localhost:5173
npm run build    # → dist/, must be warning-free
npm run check    # svelte-check + tsc
npm test         # vitest
npx cap sync android   # after build; run freely
```

Dev environment is Windows — prefer POSIX-safe scripts, and ignore git's
LF→CRLF warnings.

**Never run a Gradle or APK build, even when asked to verify Android
changes.** The owner builds in Android Studio; CI builds releases. Run
`cap sync`, confirm the code reads right, and say a Studio rebuild is needed.

## Layer rules

```
UI components (.svelte) → store.ts → db.ts → PouchDB
                        ↘ db.ts directly is OK, but reload via store after
notifications.ts → db.ts   (one direction; db.ts must never import it)
```

- `store.ts` is the only reactive layer for app data. Navigation/overlay
  stores (`modalStack.ts`, `phone/nav.ts`) hold no task data. Components hold
  no task lists beyond derived/local view state.
- After a mutation from a component, call `reloadTasks()` — or rely on the
  live `subscribe()` feed if the write goes through sync.
- Every task-mutating call site is wrapped in `try/catch` + `showError()`.
  No silent failures; this is an audited invariant.

**Any component calling `closeOnBack()` (see `modalStack.ts`) must be mounted
behind a `{#key}` that changes on every real open** — not just gated by
`{#if showX}`. A fast close-then-reopen can flip `showX` back to true while
the outro is still animating; Svelte reverses the outro into a fresh intro on
the *same instance* instead of recreating it. `closeOnBack()` only runs at
setup, so the revived instance holds an already-spent `requestClose` and has
no history entry: permanently stuck open, with a working-looking Escape and
scrim that silently do nothing. Bump a counter per open and fold it in —
`{#key detailTask._id + ':' + detailOpenSession}`, as in
`desktop/KanbanBoard.svelte`; Sidebar's panels (`{#key settingsSession}`) and
the phone's sheets (`{#key newSession}` in `phone/Home.svelte`) key on a bare
per-open counter.

**Splitting a component's markup into children**: move the parent's CLASS
rules to `:global()` under a parent-owned wrapper, but keep bare ELEMENT
rules (`button`, `label`, `textarea`) scoped and copy them into each child.
A `:global(button)` also matches nested components' internal buttons
(CustomSelect, CalendarPicker) and silently restyles them. Verify by
fingerprinting computed styles of every rendered element before and after —
matching element counts prove nothing; that regression had identical DOM.

**A pure type change must emit byte-identical JavaScript.** Hash the build
assets before and after, normalising the content-hash out of the filename.
No `as unknown as X`, no `@ts-expect-error`, no runtime guards added to
satisfy the compiler.

## Database invariants (db.ts)

`db.ts` is a barrel over `src/lib/db/` — `core.ts` (instance, indexes, task
cache, `logChange`, `subscribe`), `entities.ts` (spaces, projects, tasks,
blocked-by, attachments, undo, trash), `sync.ts`, `encryptedFetch.ts`,
`tags.ts`, `stats.ts`, `maintenance.ts`. **Always import from `./db`**, never
a `db/` module directly; the one exception is a test needing an internal the
barrel deliberately keeps private (`getAllTasksRaw`, `encryptedFetch`). Dependencies run one way: `core` ← `entities` ←
{`sync`, `tags`, `stats`}, `sync` ← `maintenance`, and `encryptedFetch` ←
`sync` (it needs only `lib/syncCrypto.ts`). Projects and tasks share a module deliberately —
`updateTask` needs a project's columns while `deleteProject` cascades into
tasks, so splitting them would be a cycle.

- **PouchDB is a UMD global** from `index.html` (`public/pouchdb.js`),
  core-only. Plugins like `pouchdb-find` need an explicit
  `PouchDB.plugin(...)`; importing is not enough.
- `db.find()` **silently defaults to 25 results** — always pass `limit`.
- **Soft delete only** for tasks (`deleted: true`). Hard deletes break sync;
  the only exceptions are `deleteProject`, `wipeAndReseed`, the Recycle
  bin's `deleteForever`/`emptyTrash`, `pruneOldDeletedTasks` and
  `clearLocalSeedBeforeFirstPair` (decisions.md). Never add another. Non-task
  docs (spaces, tag colours, logs, saved filters) may be removed; decisions.md
  lists each and why it is safe.
- **`_taskCache` must be invalidated** (`invalidateTaskCache()`) inside every
  function that writes a task doc, on top of the central invalidation in
  `subscribe()`. New write path → add the invalidation.
- **"Done" is positional**: a task is complete when its `column_id` equals the
  **last** column of its project (`columns.at(-1)`). There is no `done`
  boolean. Agenda, overdue counts and reminders all rely on this.
- **Ordering** uses fractional positions (`posBetween`) — insert between
  neighbours without renumbering.
- Every mutation writes a `log:` doc via `logChange()` (action ∈
  create/update/move/delete). The deliberate exceptions: tag rename/delete
  (`tags.ts`, one admin action across hundreds of tasks), a project's tasks
  following it to another space (the project's own move is logged), position
  and space reordering (display order only), and the retention prunes.
- Document `_id` prefixes are the type system: `space:` / `project:` /
  `task:` / `log:`, plus `meta:` and `tag:` (tech.md's Data Model). Range
  scans depend on them — never change them.
- **`column_id` is a string id, not the column object.** Assigning
  `p.columns[i]` instead of `p.columns[i].id` makes tasks vanish from the
  Board while remaining valid, queryable docs.
- **Sync with a key goes only through `encryptedFetch`** (`remote()` in
  `sync.ts`). Never open another remote PouchDB, or write to the server any
  other way, while `getSyncKey()` is set: it would store readable documents,
  or ones no device can open. `encryptedFetch` refuses anything but the
  replicator's own requests; extend it, don't route around it. The one
  exception is `retirePlainServer()` (`sync.ts`): it pulls the old readable
  database in once and destroys it, never writing to it.
- **Conflict info lives on `row.doc._conflicts`, never
  `row.value.conflicts`** — the latter has never existed in PouchDB.
  `db.allDocs({conflicts:true})` also needs `include_docs: true`. When
  resolving, every revision in `_conflicts` needs its own
  `db.remove(id, rev)` — including the one whose content you adopted, since
  writing a new revision doesn't remove its old leaf.

## Testing

`tests/db.test.ts` covers `db.ts` against `pouchdb-adapter-memory`. Every
component with real logic has a test file using `@testing-library/svelte`
against mocked `db`/`store`/`config`: mock the module, render, `fireEvent`,
assert the write's exact arguments. Purely presentational children
(`desktop/settings/*`, `desktop/carddetail/*`, `PinStar`, and the
phone sub-pages and sheets, through the `Phone*.test.ts` suites) are covered
through their parents; `phone/PhoneApp.svelte` has none of its own.
`tests/App.test.ts` renders `App.svelte` against the real in-memory database
for the App Lock gate and the Undo toast; `tests/AppShell.test.ts` checks the
desktop chunk stays unloaded on a phone; `tests/layout.test.ts` fails if
anything in `phone/` or `shared/` imports from `desktop/`, or if `phone/`
holds Windows-only code (`isTauri`, `invokeTauri`, `@tauri-apps/`) outside
`nav.ts`'s gate.

In order of how often they save you:

1. **Judge a run by its exit code, not its summary.** Vitest can report
   every test passed and still exit 1 on an unhandled rejection.
   `npx vitest run; echo $?`
2. **A test that survives a mutation asserts nothing.** Break the source,
   confirm THAT test fails, revert. If it still passes, rewrite or delete it.
3. **Cover the failure path** — every mutating call site must surface
   `showError()`.
4. **Assert invariance, not absolute numbers.** `perfGuard.test.ts` counts
   database round-trips, never wall-clock time. Growth is the regression.
5. **Test the real thing where the risk is real.** `replication.test.ts` runs
   PouchDB's actual replicator between two databases; `backupRestore.test.ts`
   takes a real database through export → wipe → restore.

Gotchas: a deleted doc's tombstone outranks an incoming rev-1 for the same
id, so replication tests need ids nothing has deleted; `vi.mock` factories
are hoisted above every `const`, so a factory needing a store must create it
inside and import it back.

## Theming

- **All colors are CSS custom properties** in `src/app.css` (`:root` light,
  `body.dark` dark). The colour token table is in tech.md, the only copy;
  motion tokens are in motion.md.
- **Never hardcode a hex/rgba in a component**; the one exception is
  pure-black shadows and scrims. Derived tints use
  `color-mix(in srgb, var(--token) X%, transparent)`.
- A new semantic color gets a token in **both** blocks plus the tech.md table.
- Brand (accent/hero) colour changes must also reach `capacitor.config.ts`'s
  `iconColor` and `android.backgroundColor`, `android/.../res/values/colors.xml` (`colorPrimary`,
  `colorAccent`, `splashBg` = `--hero-base`, the `colorWidget*` set) +
  `values-night/colors.xml` (`splashBg` and `colorWidget*` only), `index.html`'s launch cover
  (`#launch`, light and dark = `splashBg`) and `resources/generate-icons.cjs`'s `BRAND` (then
  regenerate the launcher icons). `<meta theme-color>` is not a brand colour:
  it follows the background (`--statusbar-fill`), set in `index.html`,
  `public/theme-init.js` and `theme.ts`; change all three together.

## Accessibility (build must stay warning-free)

- `npm run build` emits zero Svelte compiler warnings. Fix warnings properly
  rather than adding `svelte-ignore`.
- Anything clickable is a real `<button>` (with `aria-label` if icon-only), or
  `role="button" tabindex="0"` + Enter/Space when a button element genuinely
  can't be used.
- Never `outline: none` on `:focus` without a replacement — the global
  `:focus-visible` rule in app.css handles keyboard rings.
- Every modal closes on Escape. Hover-only controls need a visible touch
  fallback.
- Remaining `svelte-ignore` uses are load-bearing, in five categories:
  scrim click-to-close, intentional `a11y-autofocus` on inline editors and
  dialog primary fields,
  pointer/touch drag handlers (Kanban columns and board, the sidebar resize
  handle) and event-containment wrappers (`.card-menu`), and `role="option"`
  rows whose key handling lives on the owning input.

## Android gotchas

- **Status bar**: targetSdk 36 is edge-to-edge; `StatusBar.setBackgroundColor()`
  is a hard no-op. Use the `.status-bar-fill` strip in App.svelte plus
  `env(safe-area-inset-top)` padding.
- **Notification icons** must be white silhouettes with transparency, or
  Android substitutes a generic triangle.
- `position: fixed` full-screen elements bypass `.layout` and need their own
  `padding-top: env(safe-area-inset-top)`.
- Launcher icon changes need an uninstall plus Clean Project — the launcher
  caches icons aggressively.
- **Home-screen widget `PendingIntent`/flag changes need the widget removed
  and re-added**, not just the app reinstalled. `offlog_widget_info.xml` sets
  `updatePeriodMillis="0"`, so `OffologWidgetProvider.onUpdate()` — where the
  PendingIntents are built — only runs when an instance is first placed. A
  widget already on the home screen keeps stale PendingIntents until re-added
  or the device reboots.
- **Prefer an official `@capacitor/*` plugin's own mechanism over a custom
  native bridge event** when one exists (decisions.md, "An official
  `@capacitor/*` plugin's mechanism beats a custom native bridge event").

## Style

- Match existing code: compact CSS, Svelte 5 `on:` event syntax, TypeScript
  everywhere, no CSS framework.
- Statuses are called **"Status"** in user-facing wording, never "Column" —
  `column_id` is a frozen internal name. Dates in docs are absolute.
- One vocabulary on phone and desktop: **Board** (not Kanban), **History**
  (not Time Travel), **Recycle bin**, **Fields**, **Add task**; American
  spelling (Color, Canceled). Errors read "Could not … Please try again.",
  never "Failed to". Dates in the UI go through `fmtDay` in `utils.ts`.
  Internal names (`KanbanBoard`, `TimeTravelView`, `TrashView`) stay.
- **Max 3 font families project-wide; currently 1**, Hanken Grotesk,
  self-hosted from `public/fonts/` (never a CDN). `--mono` still
  exists as a token for uppercase/letter-spaced labels but points at the same
  face; don't add a second `@font-face`.
- Comments state **the rule, not the story.** A comment earns its place by
  telling a future editor something that stops them breaking the code: a
  non-obvious constraint, a surprising API behaviour, or why a line that looks
  wrong is deliberate.

  Do not write dates, owner attributions or quotes, ticket ids, version
  archaeology, or an account of what was tried and reverted. That history
  already lives in git; a comment describing a decision's history gets read as
  its current rationale.
  - Bad: `// redesign/v6: was bare floating text (owner feedback: "awful")`
  - Good: *(nothing — the code shows a pill; there is no rule here)*
  - Good: `// column.id, never the column object — a task whose column_id`
    `// doesn't match any column vanishes from Kanban while staying a`
    `// valid, queryable doc.`

## Working style

- **Batch edits, then verify once.** Don't rebuild and restart the preview
  after every individual change.
- **Reserve live browser checks for real visual questions** — a logic fix
  doesn't need a round-trip to prove itself.
- Read narrowly (`Grep`, or `Read` with offset/limit) and use a subagent for
  open-ended exploration.
- Keep responses terse; commit messages are 2–4 lines.
- **Surface assumptions instead of picking one silently.** If a request has
  more than one reasonable reading, name the readings and ask rather than
  guessing and building the wrong one.
- **A diff should trace to the request.** Touch what the task needs, not
  adjacent code/comments/formatting you'd have done differently. If your
  own change makes an import/variable/function unused, remove it; if you
  notice *pre-existing* dead code while you're in there, leave it and say
  so rather than deleting it unasked.

## Release

1. `npm run release:prepare X.Y.Z` — writes all three version sources and
   `package-lock.json`'s copy, derives `versionCode` (never edit them by
   hand), adds TODO entries to
   `docs/changelog.md` and `docs/release-notes.md`, moves changelog entries
   past the newest ten into `docs/archive/history.md`, adds the compare
   link, and prints the maintenance due date and the commits since the last
   tag. **MAJOR only when an older install can no longer read, sync or
   restore** (schema, storage, backup format, or a required migration);
   MINOR for a user-visible capability; PATCH for a fix. A feature is never
   MAJOR, however large — see decisions.md.
2. Replace every TODO: the changelog entry (Keep a Changelog, maintainer
   detail) **and** the release-notes entry (plain language, **In short**
   under 500 characters for Google Play). Both, always — they're written
   for different readers. Nothing user-visible still gets a one-line entry.
   Read the archive row once. If maintenance is due, say so and wait for
   confirmation — don't start a pass.
3. `npm run version:check` — must exit 0; it refuses a leftover TODO or an
   over-long In short. No local build, check or test run: `release.yml`'s
   first job runs all three and stops before anything is built.
4. Commit (`feat:`/`fix:`, version in the subject), tag `vX.Y.Z`, and push
   both at once: `git push --atomic origin main vX.Y.Z`. CI builds a
   **draft** release in about 11 minutes.
5. Install the draft's APK on a phone, check light **and** dark mode, then
   Publish. Publishing updates offlog.io's download section by itself
   (`release-published.yml` runs the Website workflow).
6. After a real test round, reset to a fresh state —
   `offlog-desktop/scripts/reset-dev-env.ps1` plus the browser/Android steps
   in tech.md. Dev state accumulates silently otherwise.

**Never push, build the APK, or commit palette/visual changes without the
owner's explicit request.** The Android `release` build signs with the real
key when `app/keystore.properties` is present (CI's `release.yml` writes it
from the `release` environment's secrets, which only `v*` tags can reach)
and falls back to AGP's public debug keystore when it is absent, so Studio's
Run button works locally. CI refuses to build a release without the keys; a
local release build without them is debug-signed, so check before any Play
Store upload.
