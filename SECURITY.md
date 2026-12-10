# Security Policy

Offlog is a single-maintainer, local-first personal project (context in
[docs/decisions.md](docs/decisions.md)). There is no security team, but
real vulnerabilities are taken seriously and fixed promptly. Security
review is part of a recurring maintenance pass
([docs/maintenance.md](docs/maintenance.md)).

**In short:** report privately through GitHub's Security tab, only the
latest release is supported, and the known, deliberate limits are listed
in [docs/security.md §13](docs/security.md#13-what-offlog-does-not-protect-against).

## Supported versions

Only the **latest release** is supported; fixes are not backported. The
Windows app offers updates itself; on Android, install the new APK (or
update through the Play Store once the listing is live). If you're on an
older version, update first.

## Reporting a vulnerability

**Please don't open a public issue for a security vulnerability.** Use
GitHub's private reporting:

1. Go to the [Security tab](https://github.com/hrach-gevorgyan/offlog/security) of this repository.
2. Click **"Report a vulnerability"** to open a private advisory.

The report stays between you and the maintainer until a fix is ready. If
private reporting isn't available, open a regular issue saying only
"possible security issue, please contact me", and wait for a reply before
sharing details.

## Scope

In scope: anything that lets someone read or write a user's data without
authorization, including:

- **Credential handling**: the sync username, password and sync key, how
  each platform stores them, and the pairing exchange that hands them over.
- **End-to-end encrypted sync**: anything that lets the sync server, or
  someone holding only the sync password, read, forge or alter tasks.
- **The embedded sync server**: the Windows app bundles
  [NyxDB](https://github.com/hrach-gevorgyan/nyxdb), a self-written
  CouchDB-*protocol* server, and runs it as a managed child process.
- **Pairing and discovery**: the mDNS announcement (`_offlog._tcp`), the
  pairing QR code and the one-time-code pairing endpoint.
- **App Lock**: the PIN, fingerprint/face unlock and recovery code.
- **Outside links into the Android app** (`com.offlog.app://...`, widgets,
  text shared from other apps).
- **The desktop updater**: signature checks on downloaded updates.

Out of scope: the plain web build (`npm run dev`), a development surface,
not something that ships.

**Known, deliberate tradeoffs are not vulnerabilities.** Plain HTTP on the
local network, App Lock guarding the screen rather than the data, the PC's
plain-text `sync-host.json`, what the sync server can still see, and the
rest are listed with their reasons in
[docs/security.md §13](docs/security.md#13-what-offlog-does-not-protect-against).
Please check it before reporting.

## What is protected

[docs/security.md](docs/security.md) explains every protection in plain
language and what each doesn't cover; its "At a glance" table is the short
version.

## Dependency advisories

`npm audit` and `cargo audit` are rechecked at every maintenance pass.
Accepted standing warnings:

- **`glib` iterator unsoundness** (moderate, `offlog-desktop/src-tauri/Cargo.lock`),
  pulled in by Tauri's Linux-only GTK stack (`gtk`/`libappindicator` →
  `atk` → `glib`). Cargo lists it because it resolves every platform Tauri
  *could* target, but it is **not compiled into the Windows build that
  ships**: `cargo tree -i glib --target x86_64-pc-windows-msvc` returns
  nothing. No newer compatible version exists upstream.
- **Unmaintained crates**: the `unic-*` crates come through Tauri's own
  `tauri-utils`, so only a Tauri release can drop them; `proc-macro-error`
  is not compiled into the Windows build.

The maintenance checklist also scans the **built output** for secrets,
because a source-only scan can miss credentials compiled into a build.

## Response

There is no formal response-time guarantee; this is a personal project,
not a company. Expect a first reply within a few days.
