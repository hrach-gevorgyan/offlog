# Offlog — Contributor Guide

A **single-user, local-first** task manager: no backend, accounts or telemetry. The only network
calls are optional sync to a self-hosted NyxDB (or any CouchDB-protocol server) and, in the
Windows app, the update check against GitHub Releases.

Svelte 5 + TypeScript + PouchDB, wrapped by Tauri (Windows) and Capacitor (Android).
`offlog-desktop/` sits beside `offlog-app/` and wraps `offlog-app/dist` unmodified. On phone-sized
screens (never the Tauri window) `App.svelte` renders `src/lib/phone/` instead of
`src/lib/desktop/`; both read `store.ts`. Shared screen pieces live in `src/lib/shared/`, the
engine (db, store, utils, theme …) at `src/lib/`. Nothing in `phone/` or `shared/` imports from
`desktop/`; move the piece to `shared/` instead.

## Docs

Read the one your change touches and update it in the same session.

| file | read before |
|---|---|
| [docs/start-here.md](docs/start-here.md) | first day on the project |
| [docs/tech.md](docs/tech.md) | architecture, data model, sync internals, Android behavior |
| [docs/decisions.md](docs/decisions.md) | any "why not X" or scope/direction question |
| [docs/decisions.md](docs/decisions.md) ("How a visual change is decided", "Both shells share one look") | any screen or visual change |
| [docs/roadmap.md](docs/roadmap.md) | starting or sequencing planned work |
| [docs/motion.md](docs/motion.md) | any animation, transition or hover state |
| [docs/brand.md](docs/brand.md) | public-facing copy; forks, name/icon reuse, trademark |
| [docs/security.md](docs/security.md) | crypto, credentials, permissions, CSP, any security claim |
| [docs/privacy.md](docs/privacy.md) | anything changing what data leaves the device |
| [docs/changelog.md](docs/changelog.md), [docs/release-notes.md](docs/release-notes.md) | release time only |
| [docs/maintenance.md](docs/maintenance.md) | a maintenance pass (the deep audit) |
| [docs/escaped-bugs.md](docs/escaped-bugs.md) | fixing any bug a user hit: add its row in the same commit |

A question is decided the day it comes up: roadmap work (needed and doable), a decisions.md entry
with the reasoning, or dropped. Never a backlog of maybes. Closed choices (PouchDB as a UMD global,
self-hosted CouchDB-protocol backend, soft-delete-only, positional "done", no F-Droid or iOS, no
paywall ever) are in decisions.md — check it before reopening one.

## Commands

From `offlog-app/` (Node 24+; CI uses 26): `npm run dev` (localhost:5173), `npm run build` (→ dist/,
warning-free), `npm run check` (svelte-check + tsc), `npm test` (vitest), `npm run coverage`,
`npx cap sync android` (after build; run freely). Windows dev box: POSIX-safe scripts; ignore LF→CRLF warnings.

**Never run a Gradle or APK build, even to verify Android changes.** Run `cap sync`, check the
code, and say a Studio rebuild is needed.

## Layer rules

```
UI components (.svelte) → store.ts → db.ts → PouchDB
                        ↘ db.ts directly is OK, but reload via store after
notifications.ts → db.ts   (one way; db.ts never imports it)
```

- `store.ts` is the only reactive layer for app data. `modalStack.ts` and `phone/nav.ts` hold no
  task data; components hold only derived/local view state.
- After a component mutation call `reloadTasks()`, or rely on `subscribe()` for sync writes.
- Every task-mutating call site is wrapped in `try/catch` + `showError()`. Audited invariant.

**A component calling `closeOnBack()` must sit behind a `{#key}` that changes on every open**, not
just `{#if showX}`: a fast close-reopen revives the outroing instance, whose spent `requestClose`
leaves it stuck open. Fold in a per-open counter: `{#key detailTask._id + ':' + detailOpenSession}`.

**Splitting markup into children**: move the parent's CLASS rules to `:global()` under a
parent-owned wrapper; keep bare ELEMENT rules (`button`, `label`, `textarea`) scoped and copied
into each child — `:global(button)` restyles nested components' buttons. Verify by fingerprinting
every element's computed styles before and after; identical DOM proves nothing.

**A pure type change must emit byte-identical JavaScript.** Hash build assets before and after
(content-hash stripped from filenames). No `as unknown as X`, `@ts-expect-error`, `@ts-ignore` or
runtime guards to satisfy tsc.

## Database invariants (db.ts)

`db.ts` is a barrel over `src/lib/db/` (`entities/` is a folder with its own `index.ts`; layout in
tech.md). **Always import from `./db`**; only a test needing a private internal (`getAllTasksRaw`,
`encryptedFetch`) imports a module directly. Dependencies run one way: `core` ← `entities` ←
{`sync`, `tags`, `stats`}, `sync` ← `maintenance`, `encryptedFetch` ← `sync`.

- **PouchDB is a UMD global** (`public/pouchdb.js`), core-only; plugins need `PouchDB.plugin(...)`.
- `db.find()` **silently defaults to 25 results**; always pass `limit`.
- **Soft delete only** for tasks (`deleted: true`). The only hard deletes: `deleteProject`,
  `wipeAndReseed`, `deleteForever`/`emptyTrash`, `pruneOldDeletedTasks`,
  `clearLocalSeedBeforeFirstPair`. Never add another. Removable non-task docs: see decisions.md.
- **Call `invalidateTaskCache()`** in every function that writes a task doc, besides
  `subscribe()`'s central one.
- **"Done" is positional**: `column_id` equals the project's `columns.at(-1)`. No `done` boolean.
- **Ordering** uses fractional positions (`posBetween`).
- Every mutation writes a `log:` doc via `logChange()` (create/update/move/delete). Exceptions: tag
  rename/delete, a project's tasks following it to another space, position and space reordering,
  the retention prunes, restoring a backup, Focus picks, saved filters.
- `_id` prefixes are the type system (`space:` `project:` `task:` `log:` `meta:` `tag:`); range
  scans depend on them. Never change them.
- **`column_id` is a string id** — `p.columns[i].id`, never `p.columns[i]`, or the task vanishes
  from the Board while staying a valid doc.
- **With a sync key, the server is reached only through `encryptedFetch`** (`remote()` in
  `db/sync.ts`) — extend it, never route around it. Sole exception: `retirePlainServer()` pulls the
  old readable db once and destroys it, never writing to it.
- **Conflicts live on `row.doc._conflicts`**, never `row.value.conflicts`;
  `allDocs({conflicts:true})` needs `include_docs: true`. Resolve with `db.remove(id, rev)` for
  every rev in `_conflicts`, including the adopted one.

## Testing

Tests live in `offlog-app/tests/`. `db.test.ts` covers `db.ts` on `pouchdb-adapter-memory`.
Components with real logic get a `@testing-library/svelte` test against mocked `db`/`store`/`config`:
render, `fireEvent`, assert the write's exact arguments; presentational children are covered
through their parents. `layout.test.ts` enforces the `desktop/` import rule and no Windows-only
code in `phone/`; `rules.test.ts` enforces this file's color, `db.find`, `:focus`, `svelte-ignore`,
wording, comment, tsc-escape-hatch and `closeOnBack()` rules.

1. **Judge a run by exit code, not summary** — `npx vitest run; echo $?`.
2. **A test that survives a mutation asserts nothing.** Break the source, see it fail, revert.
3. **Cover the failure path** — every mutating call site surfaces `showError()`.
4. **Assert invariance, not absolute numbers** (`perfGuard.test.ts` counts round-trips, not time).
5. **Test the real thing where the risk is real** (`replication.test.ts`, `backupRestore.test.ts`).

Gotchas: a deleted doc's tombstone outranks an incoming rev-1 of the same id, so replication tests
need never-deleted ids; `vi.mock` factories are hoisted above every `const`, so create a needed
store inside the factory and import it back.

## Theming

- **All colors are CSS custom properties** in `src/app.css` (`:root` light, `body.dark` dark);
  token table in tech.md, motion tokens in motion.md. A new semantic color gets a token in **both**
  blocks plus the tech.md table.
- **Never hardcode hex/rgba in a component**, except pure-black shadows and scrims. Tints:
  `color-mix(in srgb, var(--token) X%, transparent)`.
- Brand (accent/hero) color changes also reach: `capacitor.config.ts` (`iconColor`,
  `android.backgroundColor`); `android/.../res/values/colors.xml` (`colorPrimary`, `colorAccent`,
  `splashBg` = `--hero-base`, `colorWidget*`) and `values-night/colors.xml` (`splashBg`,
  `colorWidget*`); `index.html`'s `#launch` (light and dark = `splashBg`);
  `resources/generate-icons.cjs` `BRAND`, then regenerate launcher icons.
- `<meta theme-color>` follows the background (`--statusbar-fill`), not the brand: change
  `index.html`, `public/theme-init.js` and `theme.ts` together.

## Accessibility

- `npm run build` has zero Svelte warnings; fix them, don't `svelte-ignore`.
- Clickable = real `<button>` (`aria-label` if icon-only), or `role="button" tabindex="0"` +
  Enter/Space when a button can't be used.
- Never `outline: none` on `:focus` without a replacement (app.css's `:focus-visible` rule).
- Every modal closes on Escape. Hover-only controls need a touch fallback.
- `svelte-ignore` only in five categories: scrim click-to-close; intentional autofocus on inline
  editors and dialog primary fields; pointer/touch drag handlers (Kanban, sidebar resize);
  event-containment wrappers (`.card-menu`); `role="option"` rows keyed from their input.

## Android gotchas

- **Status bar**: targetSdk 36+ is edge-to-edge; `StatusBar.setBackgroundColor()` is a no-op. Use
  `.status-bar-fill` in App.svelte + `env(safe-area-inset-top)`. `position: fixed` full-screen
  elements need their own `padding-top: env(safe-area-inset-top)`.
- **Notification icons** must be white silhouettes on transparency.
- Launcher icon changes need an uninstall plus Clean Project.
- **Widget `PendingIntent`/flag changes need the widget removed and re-added**
  (`updatePeriodMillis="0"`: `onUpdate()` runs only on placement).
- Prefer an official `@capacitor/*` plugin's mechanism over a custom native bridge event.

## Style

- Match existing code: compact CSS, Svelte 5 runes, TypeScript, no CSS framework.
- **Runes**: an object or array is `$state.raw`, replaced and never changed in place; deep `$state`
  only where something mutates it, and never holding a document bound for `db.ts`. A value read
  once at open is `untrack(() => prop)`. To react to listed inputs use `watch(() => deps, body)`,
  not a bare `$effect`. `memo()` stays a plain const. Components talk up through callback props
  (`onclose`, `onchange(value)`).
- Wording: **Status**, never "Column"; **Board**, **History**, **Recycle bin**, **Fields**, **Add
  task** on both shells; American spelling (Color, Canceled). Errors read "Could not … Please try
  again.", never "Failed to". UI dates go through `fmtDay` (`utils.ts`); doc dates are absolute.
  Internal names (`column_id`, `KanbanBoard`, `TimeTravelView`, `TrashView`) stay.
- One font family, Hanken Grotesk, self-hosted in `public/fonts/` (max 3, never a CDN). `--mono`
  points at the same face; no second `@font-face`.
- **Comments state the rule, not the story**: a non-obvious constraint, surprising API behavior,
  or why odd-looking code is deliberate. No dates, attributions, ticket ids or history (git holds
  it). Bad: `// redesign/v6: was bare floating text (owner feedback)`.

## Working style

- Batch edits, then verify once. Live browser checks only for real visual questions.
- Read narrowly (`Grep`, `Read` with offset/limit); subagents for open-ended exploration.
- Terse responses; commit messages 2–4 lines. Several reasonable readings? Name them and ask.
- A diff traces to the request. Remove what your change makes unused; report pre-existing dead
  code instead of deleting it.

## Release

1. `npm run release:prepare X.Y.Z` — writes every version source and `versionCode` (never by
   hand), adds TODOs to changelog.md and release-notes.md, archives changelog entries past the
   newest ten, prints the maintenance due date and commits since the last tag. **MAJOR only when
   an older install can no longer read, sync or restore**; MINOR for a user-visible capability
   (never MAJOR, however large); PATCH for a fix.
2. Replace every TODO in **both** the changelog (Keep a Changelog, maintainer detail) and release
   notes (plain language, **In short** under 500 characters for Google Play). Nothing
   user-visible still gets one line. Read the archive row once. Maintenance due? Say so and wait.
3. `npm run version:check` must exit 0. No local build/check/test — `release.yml` runs them.
4. Commit (`feat:`/`fix:`, version in subject), tag `vX.Y.Z`,
   `git push --atomic origin main vX.Y.Z`. CI builds a **draft** (~11 min).
5. Install the draft APK, check light **and** dark, then Publish (updates offlog.io by itself).
6. After a real test round, reset: `offlog-desktop/scripts/reset-dev-env.ps1` plus tech.md's
   browser/Android steps.

**Never push, build the APK, or commit palette/visual changes without the owner's explicit
request.** Without `app/keystore.properties` a local release build is debug-signed — check before
any Play Store upload.
