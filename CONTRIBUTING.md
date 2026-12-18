# Contributing to Offlog

New here? Read [docs/start-here.md](docs/start-here.md) first: a one-hour
map of the code. [CLAUDE.md](CLAUDE.md) holds every rule (layers, database
invariants, theming, accessibility, wording), for humans and AI assistants
alike. This file covers setup and sending a change.

Accounts, a hosted backend, iOS and a paywall are closed questions, with
reasons, in [docs/decisions.md](docs/decisions.md).

## What to send

The only planned work is what [docs/roadmap.md](docs/roadmap.md) lists.

- **Bug reports from real use**: the most valuable thing, and the main way
  the app changes.
- **Feature ideas**: open an issue before writing code. The bar is "does
  daily use actually demand this", and you'll get a yes or no first.
- **Fixes, simplifications and code review**: welcome, no issue needed.

## Setup

Node.js 24 or newer (CI uses 26).

```bash
cd offlog-app
npm ci
npm run dev             # http://localhost:5173
```

The app works fully offline. To test sync against a server in dev, create
`offlog-app/.env.local` (git-ignored, read only by `npm run dev`):

```
VITE_SYNC_URL=http://192.168.x.x:5984/offlog
VITE_SYNC_USER=youruser
VITE_SYNC_PASS=yourpass
```

**Android** needs [Android Studio](https://developer.android.com/studio).
Run `npm run build`, then `npx cap sync android`, and build in Android
Studio. Never run a Gradle or APK build from the command line.

**Windows** needs [Rust](https://rustup.rs/),
[Tauri's prerequisites](https://tauri.app/start/prerequisites/) and
`cargo install tauri-cli`. `offlog-desktop/` wraps `offlog-app/dist`
unchanged:

```bash
cd offlog-app && npm run build
cd ../offlog-desktop
powershell -ExecutionPolicy Bypass -File scripts/fetch-nyxdb-win.ps1   # once
cargo tauri dev
```

More in [docs/tech.md](docs/tech.md#desktop-tauri).

## Before opening a PR

```bash
cd offlog-app
npm run build            # zero Svelte warnings
npm run check            # svelte-check + tsc, clean
npm test                 # vitest, passing
```

Judge each by its exit code: vitest can print "passed" and still exit 1 on
an unhandled rejection. If the change touches UI, check it in light **and**
dark mode, on the desktop layout and at phone width.

If it touches build tooling (TypeScript, Vite, Capacitor, Tauri), also run
`npx cap sync android` after the build. `ci.yml` covers only the version
check, type-check, build and tests.

If it touches `offlog-desktop/`, from `offlog-desktop/src-tauri/`:

```bash
cargo test
cargo clippy --all-targets   # zero warnings
```

A good PR:

- follows CLAUDE.md's rules (most returned PRs break one);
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

Forks are welcome under MIT, but the Offlog name, icon and tagline are
reserved: read [docs/brand.md](docs/brand.md) §10 before naming yours.
