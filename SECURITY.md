# Security Policy

Offlog is a single-maintainer, local-first personal project (context in
[docs/decisions.md](docs/decisions.md)). There's no dedicated security
team, but real vulnerabilities are taken seriously and fixed promptly.
Security review is part of a recurring maintenance pass
([docs/maintenance.md](docs/maintenance.md)).

## Supported versions

Only the **latest release** is supported; security fixes are not
backported. The Windows app updates itself; on Android, install the new
APK (Play Store once the listing is live). If you're running something
older, update first.

## Reporting a vulnerability

**Please don't open a public issue for a security vulnerability.** Use
GitHub's private reporting instead:

1. Go to the [Security tab](https://github.com/hrach-gevorgyan/offlog/security) of this repository.
2. Click **"Report a vulnerability"** to open a private advisory.

The report stays private between you and the maintainer until a fix is
ready.

If private reporting isn't available, open a regular issue with as little
detail as possible ("possible security issue, please contact me") and wait
for a response before sharing specifics.

## Scope

In scope: anything that could let one device read or write another
user's data without authorization, plus:

- **Credential handling**: the sync username/password and the sync key,
  how each platform stores them, and the pairing exchange that hands
  them over.
- **End-to-end encrypted sync**: anything that lets the sync server, or
  someone holding only the sync password, read, forge or alter tasks.
- **The embedded sync host.** The Windows desktop app bundles
  [NyxDB](https://github.com/hrach-gevorgyan/nyxdb), a self-authored
  CouchDB-*protocol* server, and runs it as a managed child process.
- **Pairing and discovery**: the mDNS advertisement (`_offlog._tcp`)
  and the one-time-code pairing endpoint.
- **App Lock**: the PIN, fingerprint/face unlock and recovery code.
- **The widget/deep-link URL handling** in the Android app
  (`com.offlog.app://...`).
- **The desktop updater**: signature verification on downloaded
  updates.

Out of scope: the plain web build (`npm run dev`), a documented
development and testing surface, not a distribution target.

**Known, deliberate tradeoffs are not vulnerabilities.** Plain HTTP on the
local network, App Lock guarding the screen rather than the data, the PC's
plain-text `sync-host.json`, what the sync server can still see, and the
rest are listed with their reasons in
[docs/security.md §13](docs/security.md#13-what-offlog-does-not-protect-against).
Please check it before reporting.

## What is protected

[docs/security.md](docs/security.md) explains every protection in plain
language and what each deliberately doesn't cover. Its "At a glance" table
is the short version.

## Dependency advisories

`npm audit` and `cargo audit` are re-checked at every maintenance pass.
Standing warnings, accepted:

- **`glib` iterator unsoundness** (moderate, `offlog-desktop/src-tauri/Cargo.lock`),
  pulled in transitively by Tauri's Linux-only GTK stack
  (`gtk`/`libappindicator` → `atk` → `glib`). Cargo lists it because it
  resolves every platform Tauri *could* target, but it is **not compiled
  into the Windows build that actually ships**:
  `cargo tree -i glib --target x86_64-pc-windows-msvc` returns nothing.
  No newer compatible version exists upstream.
- **Unmaintained crates**: the `unic-*` crates arrive through Tauri's own
  `tauri-utils`, so only an upstream Tauri release can drop them;
  `proc-macro-error` is not compiled into the Windows build at all.

The maintenance checklist also includes a **build-output** secret scan,
because a source-only scan can miss credentials compiled into a shipped
build.

## Response

Offlog has no SLA; it's a personal project, not a company. Genuine reports
get looked at promptly; expect an initial response within a few days.
