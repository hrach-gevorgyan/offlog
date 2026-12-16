export const meta = {
  name: 'deep-audit',
  description: 'Offlog deep audit: gates, scenario sweep of both shells, 21 dimensions, adversarial verify, ranked report',
  whenToUse: 'The owner asks to run the deep audit or a maintenance pass (docs/maintenance.md). Read-only; stops at the report.',
  phases: [
    { title: 'Baseline', detail: 'gates, sizes, demo build, base screenshots' },
    { title: 'Find', detail: 'one finder per dimension' },
    { title: 'Verify', detail: 'a skeptic per dimension tries to refute each finding' },
    { title: 'Gaps', detail: 'completeness critic, then one more round' },
    { title: 'Report', detail: 'merge, rank, propose ledger rows and new checks' },
  ],
}

// args: { date: 'YYYY-MM-DD', since: '<git ref of the last pass>', scratch: '<absolute dir>', head: '<commit sha being audited>' }
const A = args || {}
const DATE = A.date || 'undated'
const SINCE = A.since || 'the last maintenance pass (see docs/archive/maintenance.md)'
const SCRATCH = A.scratch || 'a new folder under your system temp directory (write its absolute path in your output)'
const REPO = 'C:/Users/hrach/Documents/Offlog'
const HEAD = A.head || 'HEAD of the main checkout at '+REPO

const GROUND = `You are one agent in Offlog's deep audit (${DATE}). Repo: ${REPO}. Read docs/maintenance.md
(the audit spec, standards table, scenario matrix) and docs/escaped-bugs.md (the bug classes that already
escaped once) before anything else.

Hard rules:
- READ-ONLY on the repo. Never edit, commit, stash, checkout or reset. Write scratch files only under ${SCRATCH}.
- Never run Gradle or an APK build. Never touch the owner's real data (C:/Users/hrach/AppData/Local/Offlog,
  com.offlog.app) or any running Offlog/NyxDB process. Kill only processes you started.
- No pictures of the screen. Visual evidence comes only from offlog-app/scripts/audit-shots.js (page-only PNGs
  of the demo build, sync off, outside requests blocked).
- No Python. Use Node, PowerShell or bash.
- Every finding needs evidence a skeptic can re-check: file:line, a command and its output, or a PNG path
  plus the layout-report entry. No evidence, no finding. Do not report things docs/decisions.md says were
  chosen on purpose, unless the choice itself now breaks a standard in maintenance.md.
- Plain words in titles and "user_impact": what a person using the app would see.`

const FINDINGS = {
  type: 'object',
  properties: {
    covered: { type: 'string', description: 'What you actually checked: screens, files, scenarios. Be specific.' },
    not_covered: { type: 'string', description: 'What you could not check and why.' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          user_impact: { type: 'string' },
          severity: { type: 'string', enum: ['blocker', 'major', 'minor', 'polish'] },
          rank: { type: 'string', enum: ['SAFE', 'REVIEW', 'RISKY'] },
          where: { type: 'string', description: 'file:line, or shell + screen + scenario' },
          evidence: { type: 'string' },
          standard: { type: 'string', description: 'Rule or standard broken, e.g. WCAG 2.5.8, CLAUDE.md Style, MASVS-STORAGE' },
          bug_class: { type: 'string', description: 'A class from escaped-bugs.md, or "new: <name>"' },
          fix_hint: { type: 'string' },
        },
        required: ['title', 'user_impact', 'severity', 'rank', 'where', 'evidence', 'standard', 'bug_class'],
      },
    },
  },
  required: ['covered', 'findings'],
}

const VERDICTS = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'number' },
          real: { type: 'boolean' },
          severity: { type: 'string', enum: ['blocker', 'major', 'minor', 'polish'] },
          reason: { type: 'string', description: 'What you re-checked and what you saw' },
        },
        required: ['index', 'real', 'reason'],
      },
    },
  },
  required: ['verdicts'],
}

const GAPS = {
  type: 'object',
  properties: {
    gaps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          brief: { type: 'string', description: 'A complete brief for a finder: what to check, where, how' },
        },
        required: ['title', 'brief'],
      },
    },
  },
  required: ['gaps'],
}

const SWEEP = `Driving the app: build once per agent is not needed; Baseline built the demo app at ${SCRATCH}/demo-dist.
Run: cd ${REPO}/offlog-app && node scripts/audit-shots.js --dist ${SCRATCH}/demo-dist --plan <your plan.json> --out <your dir> --port <PORT>
Read the script's header for the plan format (viewport, theme, mobile, fontScale, reducedMotion, titleBar for the PC
app's own title bar; steps: click, tap, hold, press, type, scroll, resize, eval, wait, shot). Use the port you were
given; several sweeps can run at once. If it can't do what you need, say so in your findings: don't write your own driver. Then open the PNGs with the Read tool and read report.json. The demo data
resets for each journey. Treat a layout-report entry as a lead, not a finding, until you have looked at the picture.`

const D = [
  { key: 'data', title: 'Data integrity', brief: 'Dimension 1. Adversarial data-loss hunt across src/lib/db/** and every caller: soft delete only, positional "done", column_id as status id, conflicts read from row.doc._conflicts, backup/restore round trip, CSV/JSON import, retention prunes, invalidateTaskCache() and logChange() on every write path, try/catch + showError() on every mutation call site. Try to construct a sequence of user actions that loses or misfiles data.' },
  { key: 'sync', title: 'Sync', brief: 'Dimension 2. Pairing (pairing.rs, ConnectDeviceModal, phone Sync page), first sync, encrypted sync only through encryptedFetch, offline then online, conflicts, retirePlainServer, syncOnResume, the sync status shown to the person. Run tests/encryptedSync.e2e.test.ts and tests/replication.test.ts. Look for races between a sync change and an open editor.' },
  { key: 'stability', title: 'Long-running stability', brief: 'Dimension 3. What degrades over weeks open on the PC or days on the phone: listeners, intervals and timeouts never removed, subscriptions, growing maps/arrays/caches, the hourly timer, change-feed restarts, Tauri event listeners, Rust threads. Read every addEventListener/setInterval/subscribe and its teardown.' },
  { key: 'time', title: 'Time and dates', brief: 'Dimension 4. Date-only logic via localDateStr(); grep toISOString().slice, getUTC*, new Date(string), string-built dates. Recurrence, reminders across DST (Europe and US dates), month and year end, week start Monday/Sunday, anything computed once at load that goes stale when the app stays open past midnight or a week. Prove each finding with a tiny vitest using vi.setSystemTime written to your scratch folder and run with npx vitest run <file> --root offlog-app (do not add it to the repo).' },
  { key: 'desktop-ui', title: 'Desktop UI sweep', sweep: true, port: 4500, brief: 'Dimension 5. With titleBar on, visit every desktop screen and dialog (Board, List, Agenda, Focus, Dashboard, Search, Quick Add, task detail, Settings and each of its tabs and modals, History, Recycle bin, Notes, Filters, Fields) at 800x600 (the default window), 1024x700 and 1920x1080, light and dark, plus the demo data and a long-title case. Look for overlap, clipping, misalignment, uneven spacing, scrollbars, empty states, low contrast, anything that looks broken or unfinished.' },
  { key: 'phone-ui', title: 'Phone UI sweep', sweep: true, port: 4520, brief: 'Dimension 6. Visit every phone screen and sheet (Home, Today, Agenda, Search, project Board and List, task screen, quick add, every Settings page, Organize pages, filters, conflicts) at 360x800, 412x915 and landscape 915x412, light and dark, text 130% and 200%, using tap and hold, and resize to turn the phone while a screen is scrolled. Look for clipping, content under the tab pill or + button, safe-area problems, tiny targets, broken landscape.' },
  { key: 'interaction', title: 'Interaction and state', sweep: true, port: 4540, brief: 'Dimension 7. Hover-only controls without a touch fallback; every modal and sheet closes on Escape (and Back on the phone); the closeOnBack() {#key} rule; double submits; focus returns where it was after a close; open-while-closing and fast close-reopen; Undo after every destructive action on both shells; drag on both shells. Use the sweep for keyboard and quick-sequence journeys, and read the components.' },
  { key: 'motion', title: 'Motion', sweep: true, port: 4560, brief: 'Dimension 8. docs/motion.md tokens only; nothing left faded, offset, scaled or half-open after an animation, drag or interrupted transition; prefers-reduced-motion honored everywhere (sweep with reducedMotion on and compare); no layout animation per keystroke; intro/outro pairs symmetrical.' },
  { key: 'a11y', title: 'Accessibility', sweep: true, port: 4580, brief: 'Dimension 9. WCAG 2.2 AA on both shells: accessible names on icon buttons, correct roles, keyboard reachability and visible focus, focus order, contrast of text and UI parts in both themes (compute from the CSS tokens in src/app.css), target size 2.5.8 (24px, or spacing exception), aria-live for toasts and errors, screen-reader-only text correct, reflow at 320 CSS px.' },
  { key: 'copy', title: 'Copy and wording', brief: 'Dimension 10. Every user-visible string in src/**: CLAUDE.md wording rules (Status not Column, Board, History, Recycle bin, Fields, Add task, American spelling, "Could not … Please try again."), the same thing named the same on both shells, dates through fmtDay, no raw ids or field names, plain language, consistent capitalization and punctuation, empty states that say what to do.' },
  { key: 'settings', title: 'Settings', brief: 'Dimension 11. Every setting on both shells (desktop/settings/**, phone/settings/**, src/config.ts): applies live, survives a restart, syncs or stays local exactly as docs/tech.md says, has a sane default on a fresh install, can be reset, and the PC and phone versions behave the same.' },
  { key: 'parity', title: 'Shell parity', brief: 'Dimension 12. List every capability of the desktop shell and of the phone shell and diff them. Each one present on only one shell must be explained in docs/decisions.md; otherwise it is a finding.' },
  { key: 'perf', title: 'Performance at scale', brief: 'Dimension 13. Startup and the main screens at 400 and 3,000 tasks (scripts/seed-full.js and tests/perfGuard.test.ts, tests/*.bench.ts via npm run bench); redundant db round-trips; db.find without limit; reactive work recomputed on every change; heavy modules kept lazy (nothing in the phone startup path statically imports phone/noteEditor.ts); bundle sizes against the last pass.' },
  { key: 'android', title: 'Android platform', brief: 'Dimension 14. Against Google\'s Android core app quality guidelines, from code (offlog-app/android/**, notifications.ts, phone/**, capacitor.config.ts): rotation, process death and state restore, system font and display size, dark-mode switch while open, Doze and exact alarms, notification permission refused, edge-to-edge and .status-bar-fill, the widget, deep links, back gesture and predictive back, first launch on a fresh install. Run npx cap sync android and diff the generated config. Never run Gradle.' },
  { key: 'desktop-platform', title: 'Desktop platform', brief: 'Dimension 15. offlog-desktop/src-tauri/** and desktop/**: tray, single instance, window state, Quick Add window, sidecar start/stop with the app (and after a crash), updater, autostart, notifications, Quit versus close, the app never behaving like a web page (selection, drag, context menu, zoom). cargo test in src-tauri.' },
  { key: 'security', title: 'Security', brief: 'Dimension 16. The Security checklist in docs/maintenance.md, plus OWASP MASVS v2 for the Android app and ASVS 5.0 level 1 for the PC sync server and pairing. Check docs/security.md claims against the code.' },
  { key: 'privacy', title: 'Privacy and compliance', brief: 'Dimension 17. Everything that can leave the device versus docs/privacy.md; permissions in AndroidManifest.xml and tauri capabilities versus docs/security.md and the Play Data safety answers in docs/roadmap.md; target API level versus Google Play\'s current requirement (look it up); licenses of bundled code and fonts; docs/brand.md rules.' },
  { key: 'supply', title: 'Supply chain, build and CI', brief: 'Dimension 18. The Supply chain and build checklist in docs/maintenance.md (OpenSSF Scorecard items, packaging paths, script exit paths, config and permission drift, docs links), plus npm audit and cargo tree -d, and whether every dependency is on its newest version (npm outdated, cargo update --dry-run).' },
  { key: 'code', title: 'Code health', brief: 'Dimension 19. The Routine sweep checklist in docs/maintenance.md over offlog-app/src/** and offlog-desktop/src-tauri/src/**.' },
  { key: 'tests', title: 'Tests', worktree: true, brief: 'Dimension 20. Every row in docs/escaped-bugs.md has a test or a checklist line that would catch it again. Mutation checks on the five riskiest code paths (data writes, sync, reminders, restore, pairing): in YOUR OWN worktree only, break one line at a time, run the matching tests, record whether any failed, and revert. Flag mutations no test catches, tests that assert nothing, flaky tests, and any warning in npx vitest run output.' },
  { key: 'docs', title: 'Docs', brief: 'Dimension 21. docs/tech.md (file map, data model, tokens), start-here.md, decisions.md, roadmap.md, README.md and CLAUDE.md against the code: stale names, removed files, wrong numbers, broken relative links.' },
]

phase('Baseline')
const baseline = await agent(`${GROUND}

Your job: Phase 0 of docs/maintenance.md. Run every gate by exit code (npm run check, npm run build, npx vitest run,
npm audit in offlog-app; cargo build and cargo test in offlog-desktop/src-tauri) and note any warning text.
Record the size ledger. List commits since ${SINCE} (git log --oneline) and the areas they touched.
Build the demo app: cd offlog-app && npx vite build --mode demo --outDir ${SCRATCH}/demo-dist --emptyOutDir
Run node scripts/audit-shots.js --self-test in offlog-app; a failure there is the first finding.
Then run scripts/audit-shots.js once (port 4400) with a short plan that opens the first screen of each shell
(desktop 1280x800, phone 412x915 mobile) in light and dark, to prove the sweep works; report its output path.
Return a short plain summary: each gate pass/fail with the failing lines, sizes, changed areas, and whether
the sweep works. If the sweep cannot run, say exactly why.`, { label: 'baseline', phase: 'Baseline', effort: 'medium' })
log('Baseline done')

const finderPrompt = (d, extra) => `${GROUND}

Baseline summary (gates, sizes, recently changed areas):
${baseline}

Your dimension: ${d.title}.
${d.brief}
${d.sweep ? `\n${SWEEP.replace('<PORT>', String(d.port))}\nUse ports ${d.port}-${d.port + 9} only.` : 'You may also use the sweep if a finding needs visual proof: ' + SWEEP.replace('<PORT>', String(4600 + D.indexOf(d) * 4))}
Also hunt, inside your dimension, every class listed in docs/escaped-bugs.md: where else could the same kind of
bug be hiding right now?
${extra || ''}
Be thorough; this audit runs every one to two months and is meant to find what daily use would otherwise find.
Return every finding with evidence, plus what you covered and did not cover.`

const verifyPrompt = (d, findings) => `${GROUND}

You are the skeptic for dimension "${d.title}". Try to REFUTE each finding below: re-check its evidence yourself
(open the file and line, rerun the command, open the PNG, read docs/decisions.md for a deliberate choice).
A finding is real only if you saw the problem yourself. Adjust severity if it is overstated.
Return one verdict per index.

${findings.map((f, i) => `[${i}] ${f.title}\n  where: ${f.where}\n  evidence: ${f.evidence}\n  standard: ${f.standard}\n  severity: ${f.severity}`).join('\n\n')}`

const WORKTREE_NOTE = `
You run in your own temporary git worktree, not in ${REPO}. First run: git reset --hard ${HEAD} and confirm git log -1 matches; it may start from an older commit. Link node_modules: cmd /c mklink /J offlog-app\\node_modules ${REPO.replace(/\//g, '\\')}\\offlog-app\\node_modules (remove it later with rmdir, never rm -rf). Inside this worktree only, you may edit files to test mutations; revert each one. Never commit or push.`
const runDimension = (d, extra, phaseName) => agent(finderPrompt(d, (d.worktree ? WORKTREE_NOTE : '') + (extra || '')), { label: `find:${d.key}`, phase: phaseName || 'Find', schema: FINDINGS, ...(d.worktree ? { isolation: 'worktree' } : {}) })

const verify = (d, res, phaseName) => {
  if (!res) return { dim: d.title, covered: 'agent failed', not_covered: 'everything', confirmed: [], rejected: [] }
  const fs = res.findings || []
  if (!fs.length) return { dim: d.title, covered: res.covered, not_covered: res.not_covered, confirmed: [], rejected: [] }
  return agent(verifyPrompt(d, fs), { label: `verify:${d.key}`, phase: phaseName || 'Verify', schema: VERDICTS })
    .then(v => {
      const by = new Map(((v && v.verdicts) || []).map(x => [x.index, x]))
      const confirmed = [], rejected = []
      fs.forEach((f, i) => {
        const x = by.get(i)
        if (!x) confirmed.push({ ...f, dim: d.title, verified: 'unverified' })
        else if (x.real) confirmed.push({ ...f, dim: d.title, severity: x.severity || f.severity, verified: x.reason })
        else rejected.push({ title: f.title, reason: x.reason })
      })
      return { dim: d.title, covered: res.covered, not_covered: res.not_covered, confirmed, rejected }
    })
}

phase('Find')
const results = (await pipeline(D, d => runDimension(d), (res, d) => verify(d, res))).filter(Boolean)
const total = results.reduce((n, r) => n + r.confirmed.length, 0)
log(`${total} findings survived verification across ${results.length} dimensions`)

phase('Gaps')
const coverage = results.map(r => `## ${r.dim}\ncovered: ${r.covered}\nnot covered: ${r.not_covered || '-'}\nconfirmed: ${r.confirmed.length}, rejected: ${r.rejected.length}`).join('\n\n')
const critic = await agent(`${GROUND}

You are the completeness critic. Below is what each dimension says it covered. Compare it with the scenario
matrix and the 21 dimensions in docs/maintenance.md and with the app's real screens and settings (list them from
src/lib/desktop/**, src/lib/phone/**, src/config.ts). What important area was not really checked: a screen never
visited, a setting never toggled, a scenario row skipped, a dimension with thin evidence? Return at most 6 gaps,
the most likely to hide a user-visible bug first, each with a complete brief a fresh finder can follow.

${coverage}`, { label: 'critic', phase: 'Gaps', schema: GAPS })
const gaps = ((critic && critic.gaps) || []).slice(0, 6)
if (critic && critic.gaps && critic.gaps.length > 6) log(`Critic named ${critic.gaps.length} gaps; the first 6 were followed`)
const gapDims = gaps.map((g, i) => ({ key: `gap${i + 1}`, title: `Gap: ${g.title}`, brief: g.brief, sweep: true, port: 4700 + i * 10 }))
const gapResults = (await pipeline(gapDims, d => runDimension(d, '', 'Gaps'), (res, d) => verify(d, res, 'Gaps'))).filter(Boolean)
const all = [...results, ...gapResults]

phase('Report')
const confirmed = all.flatMap(r => r.confirmed)
const rejected = all.flatMap(r => r.rejected.map(x => ({ ...x, dim: r.dim })))
const report = await agent(`${GROUND}

Write the deep-audit report to ${SCRATCH}/deep-audit-${DATE}.md and return its full text.

Merge duplicates across dimensions (same root cause = one item listing every place). Order: blockers, majors,
minors, polish; inside each, RISKY last. For each item: plain-words title, what a person would see, where,
evidence, standard, rank, fix hint. Then:
- "Proposed escaped-bugs.md classes": any bug_class starting "new:" that deserves a class row.
- "Proposed new checks": for each recurring class, the test or rules.test.ts rule that would catch it for good.
- "Coverage": one line per dimension (covered / not covered), then the gaps the critic found.
- "Rejected by verification": one line each, so the owner can see what was thrown out and why.
Start with a 5-line summary in plain words: how many findings per severity, the three that matter most, and
whether 7.x is safe to release as is. No fixes; this report goes to the owner for approval.

Confirmed findings (JSON):
${JSON.stringify(confirmed)}

Rejected (JSON):
${JSON.stringify(rejected)}

Coverage:
${coverage}
${gapResults.map(r => `## ${r.dim}\ncovered: ${r.covered}`).join('\n')}`, { label: 'report', phase: 'Report', effort: 'high' })

return { report, confirmed: confirmed.length, rejected: rejected.length, dimensions: all.length }
