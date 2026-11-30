# Contributing to Offlog

Offlog is a single-maintainer, local-first task manager. Before proposing
anything about accounts, a hosted backend, iOS or a paywall, read
[docs/decisions.md](docs/decisions.md): those questions are closed, with
reasons.

**[CLAUDE.md](CLAUDE.md) is the real contributor guide** (architecture,
database invariants, theming, accessibility, release), written for humans
and AI assistants alike. This file covers only sending a change.

## What to send

The only planned work is what [docs/roadmap.md](docs/roadmap.md) lists.

- **Bug reports from real use**: the most valuable thing, and the main way
  the app changes.
- **Feature ideas**: open an issue before writing code. The bar is "does
  daily use actually demand this", and you'll get a yes or no before
  spending time on it.
- **Fixes, simplifications and code review**: welcome, no issue needed.

## Setup

Node.js 22+ (CI uses 22).

```bash
cd offlog-app
npm ci
npm run dev             # http://localhost:5173
```

Sync is optional. The `.env.local` sync config and the desktop
(`offlog-desktop/`, Tauri) steps are in the
[README](README.md#build-from-source).

All app code is in `offlog-app/src/`: the engine (`db.ts`, `store.ts`,
`utils.ts` …) at the `src/lib/` root, desktop UI in `src/lib/desktop/`, the
phone shell in `src/lib/phone/`, shared pieces in `src/lib/shared/`.
`phone/` and `shared/` never import from `desktop/` (`tests/layout.test.ts`
enforces it).

## Before opening a PR

```bash
cd offlog-app
npm run build            # zero Svelte warnings
npm run check            # svelte-check + tsc, clean
npm test                 # vitest, passing
```

Judge each by its exit code: vitest can print "passed" and still exit 1 on
an unhandled rejection. If the change touches UI, check it in the browser
in light **and** dark mode.

If it touches build tooling (TypeScript, Vite, Capacitor, Tauri), also run
`npx cap sync android` after the build. `ci.yml` covers only build,
type-check and tests; CodeQL runs `cap sync` only when the lockfile or
`android/` changes, and the release workflow only at release.

If it touches `offlog-desktop/`:

```bash
cd offlog-desktop
cargo build --manifest-path src-tauri/Cargo.toml   # zero warnings
cargo clippy --manifest-path src-tauri/Cargo.toml  # zero warnings
```

A good PR:

- follows CLAUDE.md's layer rules, database invariants, theming,
  accessibility and Style sections (most returned PRs break one of these);
- ships new logic with a test you proved works by breaking the code,
  seeing *that* test fail, and reverting;
- updates any doc in `docs/` it affects, in the same PR.

## Issues and discussions

Use the issue templates. Not sure if something is a bug or a choice? Check
[docs/decisions.md](docs/decisions.md) first. Questions, ideas and "how I
use it" go in
[Discussions](https://github.com/hrach-gevorgyan/offlog/discussions).
Security issues: **no public issue**, see [SECURITY.md](SECURITY.md).

## Forking

Forking is a supported outcome if your needs differ from this app's narrow
scope. Point an AI coding assistant at the repo, have it read `CLAUDE.md`
and `docs/`, and describe what you want; that's how this project was built.

The MIT license covers the **code only**. The Offlog name, icon, wordmark
and tagline are reserved; see [docs/brand.md](docs/brand.md) §10 before
naming your fork.
