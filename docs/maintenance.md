# Offlog — Maintenance Pass

A scheduled audit. **Not a feature session:** external behavior stays identical. Read this whole
file first; CLAUDE.md's rules apply throughout.

**Current pointer** — last pass: **34th** (2026-12-05, on `main`). Next pass due:
**2027-03-05 at the latest; the owner sets the date and often runs a pass sooner, or on the next
bug hit in daily use.** Past passes: [archive/maintenance.md](archive/maintenance.md).

Run Phase 1 three times, each aimed differently: (1) the checklist below, (2) an adversarial
data-loss/integrity audit, (3) a stability audit of what degrades over weeks of continuous use.

## Phase 0 — Orientation (no changes)

1. Read CLAUDE.md and docs/tech.md. Structure drift from tech.md is a finding.
2. Confirm the baseline is green by exit code. From `offlog-app/`:
   ```bash
   npm run check  ; echo "check  $?"
   npm run build  ; echo "build  $?"    # also zero Svelte warnings (the lint gate)
   npx vitest run ; echo "vitest $?"
   ```
3. From `offlog-desktop/`: `cargo build --manifest-path src-tauri/Cargo.toml` (zero warnings).
4. If any gate fails, report and stop.

## Phase 1 — Analysis (no changes)

Produce a findings report, each finding ranked `[SAFE]` / `[REVIEW]` / `[RISKY]` (see Ranking).

### Routine sweep

- [ ] **Dead code** — files, functions, exports, components, CSS; in `src-tauri/`, unused
  `pub fn`s and modules, and any `#[tauri::command]` in `invoke_handler!` the frontend never
  calls (unless dev-only, like `reset_sync_data`).
- [ ] **Duplicated logic** — share it only if used twice or more.
- [ ] **Dependencies** — unused/redundant in `package.json` and `Cargo.toml`; `npm audit`;
  `cargo tree` for oversized graphs.
- [ ] **Oversized files/functions** (>~300 / >~50 lines) — flag only where splitting helps.
- [ ] **Naming, layout and wording** against CLAUDE.md (folder split, Style).
- [ ] **Performance** — redundant db round-trips, `db.find()` without `limit`, duplicate sync
  triggers, unthrottled listeners, needless `$derived`/`$effect` recomputation, missed
  `invalidateTaskCache()`.
- [ ] **Error handling** — task mutations lacking `try/catch` + `showError()`.
- [ ] **Hygiene** — stale TODOs, debug `console.log`, secrets.

### Recurring blind spots

Add an entry only for a bug class this project shipped or nearly shipped, or a named standard.

- [ ] **Floating promises** — async `db.ts`/`notifications.ts` calls not awaited, returned or
  chained; each bare `.catch(() => {})` must be a deliberate swallow.
- [ ] **Date locality** — date-only logic goes through `utils.ts`'s `localDateStr()`; grep for
  `toISOString().slice`, `getUTC*`, string-built dates. Month-end and DST expose it.
- [ ] **Packaging paths** — after a TypeScript, Vite, Capacitor or Tauri bump, run
  `npx cap sync android` and diff the generated config; `desktop-ci`'s release build covers Tauri.
- [ ] **Replication over HTTP** — `tests/encryptedSync.e2e.test.ts` and
  `offlog-desktop/scripts/phase0-repro/edit-replication.js` (real NyxDB, Desktop CI) must still
  edit and delete after the first sync.
- [ ] **Script exit paths** — read every `.ps1`/`.sh`: failures fail loudly, success exits 0
  (watch stale `$LASTEXITCODE`, e.g. robocopy).
- [ ] **Config and permission drift** — diff `tauri.conf.json`'s CSP and `AndroidManifest.xml`'s
  `<uses-permission>` against the last pass; any widening is `[REVIEW]`.
- [ ] **Supply chain** ([OpenSSF Scorecard](https://github.com/ossf/scorecard/blob/main/docs/checks.md)):
  every `uses:` pinned to a full commit SHA with the version as a comment; only `release.yml`, the
  two CodeQL workflows, `pages.yml` and `release-published.yml` widen beyond `contents: read`,
  each saying why inline; no `pull_request_target`, no `github.event.*` interpolated into `run:`;
  no committed executables beyond `gradle-wrapper.jar`.
- [ ] **Docs links** — resolve relative links against each file's own directory; GitHub-relative
  forms like `../../security` are valid on github.com.
- [ ] **Size ledger** — record `du -sh offlog-app/dist`, installer and APK sizes. Unexplained
  growth >~10% over the previous pass's figures (archive) is a finding.
- [ ] **Optional** — `npx knip`, `cargo machete` when drift is suspected; candidates, not findings.

Not covered here: clean-checkout builds (CI) and incremental Android builds (owner's Studio).

### Security and robustness

- [ ] **Secrets in `dist/`** — after building, grep `dist/` for every value in `.env.local`; must
  be empty. Confirm `src/config.ts` still gates env reads on `import.meta.env.DEV`.
- [ ] **XSS** — every `{@html}` value is a fixed internal constant. Grep `eval(`,
  `new Function(`, `innerHTML =` elsewhere.
- [ ] **`npm audit`** — per advisory: reachable from the shipped bundle, or build-only?
- [ ] **Deep links / widget URLs** — a hostile `com.offlog.app://` URL can't reach `eval`,
  `Function` or an unguarded property lookup.
- [ ] **`localStorage`** — nothing sensitive beyond documented tradeoffs.
- [ ] **`src-tauri/` unsafe** — exactly five kinds (count kinds, not occurrences):
  `TerminateJobObject` FFI in `sidecar.rs`; console calls in `sync_host.rs`'s `stop_gracefully`;
  DPAPI in `secure_storage.rs`; `ShellExecuteW` in `open_web_link` (only `is_web_link`-checked
  http(s)) and `open_attachment` (only the temp copy it just wrote, name through
  `safe_attachment_name`; any file type by design, decisions.md); the overlay window in
  `snap_layout.rs`. `debug_capture.rs` is debug-only. A sixth kind is a finding; none may take
  attacker-controlled input. `pairing.rs` logs outcomes, never codes or credentials.
- [ ] **Sync requests** — credentials never interpolated into anything executed, logged in full,
  or thrown into the UI.

### Ranking

- `[SAFE]` — trivial, no behavior change possible.
- `[REVIEW]` — needs owner approval.
- `[RISKY]` — touches schema (`_id` prefixes, field names), replication, soft-delete, positional
  "done", or storage format. **Propose only.**

**Stop after the report** and wait for go-ahead.

## Phase 2 — Cleanup (after approval)

1. Fix approved `[SAFE]`/`[REVIEW]` items only, one area at a time. Commits:
   `maint: <what> (<why>)`, 2–4 lines.
2. Behavior would change? Stop and ask.
3. Delete rather than comment out; don't reformat untouched code.

## Phase 3 — Optimization (evidence only)

1. Only where Phase 1 found evidence: fewer db round-trips, batched writes, debounced sync
   triggers, no redundant reactive work, heavy modules kept lazy (nothing in the phone's startup
   path statically imports `phone/noteEditor.ts`).
2. No new dependencies or caching layers without approval.

## Phase 4 — Verification

1. Re-run the Phase 0 gates by exit code (`cargo build` only if `offlog-desktop/` changed).
2. Trace in code: create task → edit in `desktop/CardDetail.svelte` and `phone/TaskScreen.svelte`
   → move statuses → mark done → delete/undo. Add sync and reminders if touched; for
   `offlog-desktop/`, sidecar spawn → pairing code → `/pair` → credentials returned.
3. Justify every modified test. Summarize each changed file in one line.

## Phase 5 — Documentation and handoff

1. Update tech.md / CLAUDE.md if structure or a convention changed; shrink stale content.
2. Anything fixed: PATCH release via `npm run release:prepare X.Y.Z`, then CLAUDE.md's Release
   steps 2–4. Nothing fixed: no version bump.
3. Update the **Current pointer** (the owner sets the next due date); append the narrative
   and size figures to [archive/maintenance.md](archive/maintenance.md).
4. Final report: done / deferred / `[RISKY]` untouched / next-pass recommendations.

## Hard constraints

- Never change external behavior, or touch schema, replication, soft-delete, positional "done" or
  storage format, without approval.
- Never run a Gradle or APK build; never push, tag or publish without approval.
