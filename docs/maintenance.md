# Offlog — Deep Audit (maintenance pass)

A scheduled audit of the whole app: code, behavior on both shells, looks, motion, settings,
background work, security and compliance. **Not a feature session:** external behavior stays
identical unless the owner approves a fix. Read this whole file first; CLAUDE.md's rules apply.

**Current pointer** — last pass: **36th** (2026-12-17, on `next-7.5`). Next pass due:
**2027-03-05 at the latest; the owner sets the date and often runs a pass sooner, or on the next
bug hit in daily use.** Aim for one every one to two months. Past passes:
[archive/maintenance.md](archive/maintenance.md).

**How to run it:** ask Claude to "run the deep audit". It runs the saved workflow
`.claude/workflows/deep-audit.js` (about 45–60 agents: 21 finders, a skeptic for each, a completeness critic and up to six gap finders; a few hours and a large token cost), which does
Phases 0–1 below and stops with a ranked report. Phases 2–5 follow only after the owner approves.

## Why it is shaped this way

Most bugs that reached the owner were not visible in code review: they showed up only when the app
was **used** in a particular situation (touch instead of mouse, phone rotated or asleep, a week
rolling over with the app open, opening one thing while another closed, a long name, one theme).
So every pass both reads the code and **drives the app** through a scenario matrix, and every bug
that escapes anyway becomes a row in [escaped-bugs.md](escaped-bugs.md) plus a check that would
have caught it. A class of bug may escape once, never twice.

## Standards each dimension is held to

| dimension | standard |
|---|---|
| Overall quality frame | ISO/IEC 25010:2023 product quality model |
| Accessibility | WCAG 2.2 level AA (target size 2.5.8, focus visible 2.4.7, contrast 1.4.3/1.4.11, reflow 1.4.10) |
| Usability | Nielsen's 10 usability heuristics; CLAUDE.md wording rules |
| Android behavior | Google's Android core app quality guidelines; Play target-API requirement |
| Mobile security | OWASP MASVS v2 (storage, crypto, auth, network, platform, code, privacy) |
| PC sync server and pairing | OWASP ASVS 5.0, level 1 |
| Supply chain and CI | OpenSSF Scorecard checks |
| Store compliance | Google Play Developer Policy, Data safety form matching [privacy.md](privacy.md) |
| Motion | [motion.md](motion.md); `prefers-reduced-motion` honored |
| Release hygiene | Keep a Changelog, CLAUDE.md's versioning rule |

## Phase 0 — Baseline (no changes)

1. Read CLAUDE.md, docs/tech.md and [escaped-bugs.md](escaped-bugs.md). Structure drift from
   tech.md is a finding.
2. Gates by exit code. From `offlog-app/`: `npm run check`, `npm run build` (zero Svelte
   warnings), `npx vitest run` (also zero warnings in its output), `npm audit`. From
   `offlog-desktop/`: `cargo build` and `cargo test` in `src-tauri/` (zero warnings).
3. Record the size ledger: `du -sh offlog-app/dist`, installer and APK sizes; unexplained growth
   over ~10% since the last pass (archive) is a finding.
4. List commits since the last pass; areas they touched get extra attention.
5. Build the demo app for the scenario sweep: `npx vite build --mode demo --outDir <scratch>`.
   `scripts/audit-shots.js` drives it in headless Edge from a JSON plan and saves page-only PNGs
   plus a layout report (clipped, covered or overlapping text, targets under 24px, rings with no
   room, sideways scrolling) and every error, shown or logged. It switches sync off and blocks
   every request outside the preview page. Run `node scripts/audit-shots.js --self-test` first:
   a sweep by a tool that misses its own planted faults proves nothing.
6. A failing gate is reported first; the audit continues so the report is complete.

## Phase 1 — Analysis (no changes)

Findings are ranked by **severity** (blocker / major / minor / polish) and by **risk of the fix**
(see Ranking). Every finding names its evidence: a file and line, or a screenshot from the sweep.
Each finding is then challenged by a second agent that tries to disprove it; only survivors reach
the report.

### Scenario matrix (the behavior sweep)

Every screen of both shells is visited under:

- **Data**: empty workspace, the demo seed, 400 active tasks, 3,000 tasks; a 200-character
  title, emoji, Cyrillic, a title of only spaces.
- **Look**: light and dark; phone 360×800 and 412×915, phone landscape, desktop 1024×700 and
  1920×1080; text at 130% and 200%.
- **Input**: mouse, touch (no hover), keyboard only (Tab, Enter, Space, Escape, arrows).
- **Motion**: normal and reduced.
- **Time** (code review plus a faked clock in tests): DST change, month end, year end, week start
  Monday and Sunday, the app left open across midnight and across a week.
- **Interruptions**: open while another layer closes, double tap, Escape or Back mid-animation,
  quick close and reopen, a sync change arriving while a task is being edited.

### Dimensions

Each is one finder in the workflow. Every finder also hunts the classes in
[escaped-bugs.md](escaped-bugs.md) inside its own dimension.

1. **Data integrity** — adversarial data-loss hunt: soft delete only, positional "done",
   `column_id` as string id, conflicts on `row.doc._conflicts`, backup/restore round trip,
   import, retention prunes, every write path calls `invalidateTaskCache()` and `logChange()`.
2. **Sync** — pairing, first sync, encrypted sync through `encryptedFetch` only, offline then
   online, conflict resolution, the old-server retirement, `tests/encryptedSync.e2e.test.ts` and
   `offlog-desktop/scripts/phase0-repro/edit-replication.js` still edit and delete after the
   first sync.
3. **Long-running stability** — what degrades over weeks open: listeners and timers added
   without removal, growing arrays/maps, the hourly timer, change-feed restarts, memory.
4. **Time and dates** — date-only logic through `localDateStr()`; grep `toISOString().slice`,
   `getUTC*`, string-built dates; recurrence; reminders across DST; week rollover with the app open.
5. **Desktop UI sweep** — every desktop screen and dialog through the matrix: overlap, clipping,
   spacing, alignment, scrollbars, empty states, dark-theme contrast, the title bar.
6. **Phone UI sweep** — every phone screen and sheet through the matrix, including landscape,
   large text, safe areas, the tab pill, the + button covering content.
7. **Interaction and state** — touch fallbacks for hover-only controls, every modal closes on
   Escape and Back, the `closeOnBack()` `{#key}` rule, double submits, focus return after close,
   drag on both shells, Undo everywhere a destructive action happens.
   Text selection: only in text fields and notes, never over the app like a web page.
8. **Motion** — motion.md tokens only, no state left behind after an animation (faded, offset,
   stuck open), reduced motion honored, nothing animates layout on every keystroke.
9. **Accessibility** — WCAG 2.2 AA: names on icon buttons, roles, focus order and visibility,
   contrast in both themes, target size, `aria-live` for toasts, screen-reader text not leaking.
10. **Copy and wording** — CLAUDE.md wording rules, "Could not … Please try again.", American
    spelling, the same thing named the same on both shells, dates through `fmtDay`, plain language.
11. **Settings** — every setting on both shells: applies live, survives restart, syncs or stays
    local as documented, a sane default on a fresh install, reset paths.
12. **Shell parity** — every capability on one shell exists on the other or is a documented
    choice in decisions.md.
13. **Performance at scale** — startup and the main screens at 400 and 3,000 tasks;
    `perfGuard.test.ts`; redundant db round-trips; `db.find()` without `limit`; heavy modules kept
    lazy (nothing in the phone's startup path statically imports `phone/noteEditor.ts`).
14. **Android platform** — core app quality: rotation, process death and restore, system font
    and display size, dark mode switch, sleep and Doze (reminders fire), notification permission
    refused, edge-to-edge and the status bar fill, the widget, deep links, back gesture.
15. **Desktop platform** — tray, single instance, window state, Quick Add window, the sidecar
    starting and stopping with the app, updater, autostart, notifications, Quit versus close.
16. **Security** — the checklist below.
17. **Privacy and compliance** — what leaves the device matches privacy.md; permissions match
    security.md and the Play Data safety answers; target API current; licenses of bundled code;
    brand rules (brand.md).
18. **Supply chain, build and CI** — the checklist below plus packaging paths.
19. **Code health** — the routine sweep below.
20. **Tests** — each escaped-bug row has a test or a checklist line; mutation spot checks on the
    riskiest paths (break the source, see a test fail, revert); flaky or warning-producing tests.
21. **Docs** — tech.md, start-here.md, decisions.md and roadmap.md match the code; links resolve.

A final **completeness critic** asks what was not covered (a screen never visited, a setting
never toggled, a dimension with thin evidence) and sends one more round of finders after it.

### Routine sweep (code health)

- [ ] **Dead code** — files, functions, exports, components, CSS; in `src-tauri/`, unused
  `pub fn`s and modules, and any `#[tauri::command]` in `invoke_handler!` the frontend never
  calls (unless dev-only, like `reset_sync_data`).
- [ ] **Duplicated logic** — share it only if used twice or more.
- [ ] **Dependencies** — unused/redundant in `package.json` and `Cargo.toml`; `cargo tree` for
  oversized graphs and duplicate versions.
- [ ] **Oversized files/functions** (>~300 / >~50 lines) — flag only where splitting helps.
- [ ] **Naming, layout and wording** against CLAUDE.md (folder split, Style).
- [ ] **Error handling** — task mutations lacking `try/catch` + `showError()`.
- [ ] **Floating promises** — async `db.ts`/`notifications.ts` calls not awaited, returned or
  chained; each bare `.catch(() => {})` must be a deliberate swallow.
- [ ] **Hygiene** — stale TODOs, debug `console.log`, secrets.
- [ ] **Optional** — `npx knip`, `cargo machete` when drift is suspected; candidates, not findings.

### Supply chain and build

- [ ] **Packaging paths** — after a TypeScript, Vite, Capacitor or Tauri bump, run
  `npx cap sync android` and diff the generated `capacitor.config.json` against
  `capacitor.config.ts`; `desktop-ci`'s release build covers Tauri.
- [ ] **Script exit paths** — read every `.ps1`/`.sh`: failures fail loudly, success exits 0
  (watch stale `$LASTEXITCODE`, e.g. robocopy).
- [ ] **Config and permission drift** — diff `tauri.conf.json`'s CSP and `AndroidManifest.xml`'s
  `<uses-permission>` against the last pass; any widening is `[REVIEW]`.
- [ ] **OpenSSF Scorecard** — every `uses:` pinned to a full commit SHA with the version as a
  comment; only `release.yml`, the two CodeQL workflows, `pages.yml` and
  `release-published.yml` widen beyond `contents: read`, each saying why inline; no
  `pull_request_target`, no `github.event.*` interpolated into `run:`; no committed executables
  beyond `gradle-wrapper.jar`.
- [ ] **Docs links** — resolve relative links against each file's own directory; GitHub-relative
  forms like `../../security` are valid on github.com.

Not covered here: clean-checkout builds (CI) and incremental Android builds (owner's Studio).

### Security

- [ ] **Secrets in `dist/`** — after building, grep `dist/` for every value in `.env.local`; must
  be empty. Confirm `src/config/env.ts` still gates env reads on `import.meta.env.DEV`.
- [ ] **XSS** — every `{@html}` value is a fixed internal constant or escaped
  (`shared/markdownLive.ts`); grep `eval(`, `new Function(`, `innerHTML =` elsewhere.
- [ ] **`npm audit`** — per advisory: reachable from the shipped bundle, or build-only?
- [ ] **Deep links / widget URLs** — a hostile `com.offlog.app://` URL can't reach `eval`,
  `Function` or an unguarded property lookup.
- [ ] **`localStorage`** — nothing sensitive beyond documented tradeoffs.
- [ ] **`src-tauri/` unsafe** — exactly seven kinds (count kinds, not occurrences):
  `TerminateJobObject` FFI in `sidecar.rs`; console calls in `sync_host.rs`'s `stop_gracefully`;
  DPAPI in `secure_storage.rs`; `ShellExecuteW` in `open_web_link` (only `is_web_link`-checked
  http(s)) and `open_attachment` (only the temp copy it just wrote, name through
  `safe_attachment_name`; any file type by design, decisions.md); the overlay window in
  `snap_layout.rs`; `DwmSetWindowAttribute` in `quick_add.rs`; the keyboard-layout question in
  `shortcuts.rs`. `debug_capture.rs` is debug-only; the installer (`setup/src/engine.rs`) has one
  of its own. Another kind is a finding; none may take
  attacker-controlled input. `pairing.rs` logs outcomes, never codes or credentials.
- [ ] **Sync requests** — credentials never interpolated into anything executed, logged in full,
  or thrown into the UI.

### Ranking

- `[SAFE]` — trivial, no behavior change possible.
- `[REVIEW]` — needs owner approval.
- `[RISKY]` — touches schema (`_id` prefixes, field names), replication, soft-delete, positional
  "done", or storage format. **Propose only.**

**Stop after the report** and wait for go-ahead.

## Phase 2 — Fixes (after approval)

1. Fix approved items only, one area at a time, blockers and majors first. Commits:
   `maint: <what> (<why>)`, 2–4 lines.
2. Each fix that a user could have hit gets a row in [escaped-bugs.md](escaped-bugs.md) and a test
   (or, where a test can't reach it, a line in this file's checklists).
3. Behavior would change beyond the approval? Stop and ask. Delete rather than comment out;
   don't reformat untouched code.

## Phase 3 — Optimization (evidence only)

Only where Phase 1 found evidence: fewer db round-trips, batched writes, debounced sync triggers,
no redundant reactive work, heavy modules kept lazy. No new dependencies or caching layers
without approval.

## Phase 4 — Verification

1. Re-run the Phase 0 gates by exit code (`cargo` only if `offlog-desktop/` changed).
2. Re-run the scenario sweep on the screens that changed and compare against the Phase 1 shots.
3. Trace in code: create task → edit in `desktop/CardDetail.svelte` and `phone/TaskScreen.svelte`
   → move statuses → mark done → delete/undo. Add sync and reminders if touched; for
   `offlog-desktop/`, sidecar spawn → pairing code → `/pair` → credentials returned.
4. Justify every modified test. Summarize each changed file in one line.
5. The owner's device round: the draft APK on the phone and the installer on the PC, light and
   dark, using the report's list of what changed. Once over a fresh install too: the first-launch
   page must open once and end. Every round: a reminder due while the phone is off rings after
   it starts and is unlocked; the phone finds the PC again after the PC's address changes.

## Phase 5 — Documentation and handoff

1. Update tech.md / CLAUDE.md if structure or a convention changed; shrink stale content.
   Check the user guide (`site/guide.html`) against the app: every answer's button names and
   places, on both shells, and its pictures; retake any picture whose screen changed
   (`scripts/guide-shots.js`, steps in tech.md's Website section).
2. Anything fixed: PATCH release via `npm run release:prepare X.Y.Z`, then CLAUDE.md's Release
   steps 2–4. Nothing fixed: no version bump.
3. Update the **Current pointer** (the owner sets the next due date); append the narrative,
   finding counts per dimension and size figures to [archive/maintenance.md](archive/maintenance.md).
4. A dimension whose findings keep coming back gets a stronger check (a test or a rule in
   `rules.test.ts`), not just another fix.
5. Final report: done / deferred / `[RISKY]` untouched / next-pass recommendations.

## Hard constraints

- Never change external behavior, or touch schema, replication, soft-delete, positional "done" or
  storage format, without approval.
- Never run a Gradle or APK build; never push, tag or publish without approval.
- Never touch the owner's real data or real sync server; the sweep runs only on the demo build.
