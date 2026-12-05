<p align="center">
  <img src="docs/images/readme-banner.png" alt="Offlog — off the cloud, still logged." width="700">
</p>

<p align="center"><a href="https://offlog.io"><b>offlog.io</b></a></p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-575FCA?style=flat-square"></a>
  <a href="https://github.com/hrach-gevorgyan/offlog/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/hrach-gevorgyan/offlog?style=flat-square&color=575FCA"></a>
  <a href="https://github.com/hrach-gevorgyan/offlog/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/hrach-gevorgyan/offlog/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/hrach-gevorgyan/offlog/commits/main"><img alt="Last commit" src="https://img.shields.io/github/last-commit/hrach-gevorgyan/offlog?style=flat-square&color=575FCA"></a>
  <img alt="Commit activity" src="https://img.shields.io/github/commit-activity/m/hrach-gevorgyan/offlog?style=flat-square&color=575FCA">
  <a href="https://github.com/hrach-gevorgyan/offlog/releases"><img alt="Downloads" src="https://img.shields.io/endpoint?url=https%3A%2F%2Fofflog.io%2Fdownloads.json&style=flat-square"></a>
</p>

<p align="center">
  <img alt="Svelte" src="https://img.shields.io/badge/Svelte-FF3E00?style=flat-square&logo=svelte&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri-FFC131?style=flat-square&logo=tauri&logoColor=white">
  <img alt="Capacitor" src="https://img.shields.io/badge/Capacitor-119EFF?style=flat-square&logo=capacitor&logoColor=white">
  <img alt="PouchDB" src="https://img.shields.io/badge/PouchDB-E2041B?style=flat-square&logo=apachecouchdb&logoColor=white">
</p>

# Offlog

**Your tasks. Your devices. Nobody else's.**
*Off the cloud, still logged.*

A free, open-source, local-first task manager. No account, no telemetry,
no subscription, ever. A Windows desktop app and a native Android app,
built from one codebase (plus a web build for development), that sync
with each other over your own network.

**Jump to:** [Screenshots](#screenshots) · [Why](#why-this-exists) ·
[What it does](#what-it-does) · [Status](#status) · [Install](#install) ·
[Build from source](#build-from-source) · [FAQ](#faq) ·
[Docs](#documentation) · [Contributing](#contributing)

## Screenshots

Real captures of the Windows app and the phone — no mockups, no Lorem Ipsum. On a phone
the same data gets its own layout, with Home, Today, Agenda and Search tabs.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-dashboard-desktop.png" alt="Dashboard view">
      <br><sub><b>Dashboard</b> — every project at a glance, pinned and overdue tasks up front</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-board-desktop.png" alt="Board view">
      <br><sub><b>Board</b> — drag-and-drop statuses, per-task due dates, tags, and checklist progress</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-list-desktop.png" alt="List view">
      <br><sub><b>List</b> — saved filters that sync, and a sort on several columns</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-focus-desktop.png" alt="Focus view">
      <br><sub><b>Focus</b> — pick up to 3 tasks for today, ranked pinned → overdue → due-soon</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-carddetail-desktop.png" alt="Task detail window over the Board">
      <br><sub><b>Task detail</b> — status, date, priority and tags in one window, the rest under More details</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-search-desktop.png" alt="Global search / command palette">
      <br><sub><b>Search (Ctrl+K)</b> — one box for tasks, notes, checklist text, and commands</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/screenshot-board-desktop-dark.png" alt="Board view in dark mode" width="640">
  <br><sub>Light or dark — every screen, not just a toggle that half-works</sub>
</p>

<table>
  <tr>
    <td width="33%" align="center">
      <img src="docs/images/screenshot-home-phone.png" alt="The phone's Home tab">
      <br><sub><b>Home</b> — what's left today, and every project</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/images/screenshot-today-phone.png" alt="The phone's Today tab">
      <br><sub><b>Today</b> — what's due, with overdue one tap away</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/images/screenshot-task-phone.png" alt="A task on the phone">
      <br><sub><b>Task</b> — status, date, priority, tags and steps on one screen</sub>
    </td>
  </tr>
</table>

## Why this exists

Every task manager I tried either charged a subscription for basics like a
due date or a reminder, or was buried under features built for a growth
chart. And all of them wanted my data on their servers. A task list is a
fairly complete map of a person's life; I didn't want mine one
business-model change away from becoming someone's asset.

Offlog is free, keeps its feature list small on purpose, and keeps your
data on the machines you own. Your phone and PC talk directly over your
own Wi-Fi, and everything works offline.

It's a personal tool, given away as-is. A small trusted group on one
network (a family, a small office) can share it, but it is **not** a
multi-tenant product: no accounts, no per-user permissions, and sync with
the PC app happens only on your local network.

## What it does

**Organizing**
- Spaces hold projects; each project has its own statuses
- **Board** and **List** views per project, with saved filters and
  multi-column sort
- **Agenda**: deadlines across every project, as a list or a month calendar
  whose dots show priority or each space's color; Overdue moves everything
  to today or completes it all, with one Undo
- **Focus**: pick up to 3 tasks for today (on the phone, the Focus tile on
  Home), with suggestions: pinned, then overdue, then due soon
- **Dashboard**: the projects that need you first and what you finished
  this week
- Project templates, pinned projects and tasks, archive (a task, a
  project or a whole status), and bulk changes in List

**Tasks**
- Markdown notes, priority, due date, a separate reminder, checklists,
  tags, your own fields, and attachments up to 10 MB
- **Related tasks** across projects, and **Duplicate** with everything
  attached
- Reminders with Done and Snooze in the notification, quiet hours and a
  default reminder time
- **Dependencies**: mark a task as blocked by another; circular chains are
  refused
- **Recurring tasks** reset in place instead of spawning duplicates, and
  handle month-end and DST correctly; skip one time when needed
- Every change is recorded in **History**

**Finding things**
- **Ctrl+K** searches titles, notes, tags, checklist text and attachment
  names, and shows where it matched
- **Ctrl+N** adds a task from anywhere, reading dates, `#tags`,
  `!priority` and `@project` from what you type

**Not losing things**
- Undo everywhere, plus a **Recycle bin**
- Backup and restore that includes attachments, fields and tag colors
- Automatic local backups, last 7 kept, and CSV export
- A check-and-repair tool for orphaned tasks and invalid states
- Optional **App Lock**: a PIN (fingerprint or face on Android) plus a
  one-time recovery code. Lose both and there is no way in, because there
  is no server to prove who you are to

**Sync**

The Windows app **is** the sync server. It bundles
[NyxDB](https://github.com/hrach-gevorgyan/nyxdb), a small
CouchDB-protocol server written for this project, sets itself up on first
launch, and your phone finds it on the network.

- Pair with a **short code** shown on the PC. No IP addresses, no
  credentials sent before pairing. If the PC's address changes, the phone
  finds it again.
- Synced tasks are **end-to-end encrypted** (AES-256-GCM). The key comes
  from your PC inside the pairing, so there is nothing to remember, and
  the server stores only scrambled data.
- If two devices change the same task, you pick the version to keep, and
  each device names itself so History shows where a change came from.
- The Wi-Fi connection itself is plain HTTP, and a server you run yourself
  gets readable data. Details in [docs/security.md](docs/security.md) §3.

**Everywhere else**
- Light, dark, high contrast, reduce transparency, and a reduce-motion
  setting every animation respects; weeks starting Monday or Sunday, 12h
  or 24h
- Keyboard-operable with WCAG AA contrast; the few gaps are in
  [ACCESSIBILITY.md](ACCESSIBILITY.md)
- **Android**: a phone layout in portrait and landscape, a home-screen
  widget (Focus, Quick Add, Home), notification actions, the back button,
  haptics, and a privacy screen for App Lock
- **Windows**: lives in the tray and can start with Windows, `Ctrl+Alt+O`
  from anywhere, its own title bar with snap layouts, native notifications,
  attachments that open in their own app, and updates that install only
  when you say so

## Status

**In daily use since 1 August 2026, and actively maintained.** The plan it
was built to is complete. Bugs get fixed, dependencies get updated,
security reports get answered.

Every release runs a zero-warning build, a clean type check and
**<!--DYN:test_count-->1588<!--/DYN--> tests** through CI. It has been
through <!--DYN:maintenance_passes-->34<!--/DYN--> structured
maintenance audits against a checklist built from real shipped bugs
([what each one found](docs/archive/maintenance.md)).

**Next:** the Play Store listing is waiting on Google's review.

New features aren't planned ahead but aren't refused either. The bar is
"does daily use actually demand this". Open an issue before building one.

## Install

Download the Windows installer and Android APK from
[GitHub Releases](https://github.com/hrach-gevorgyan/offlog/releases), not
a mirror.

- **Windows** is the main app. It bundles its own sync server, needs
  nothing else, and updates itself after asking you to restart. Windows
  warns on first install because the installer isn't code-signed (paid
  certificates aren't a path this project will take). Updates are checked
  by cryptographic signature instead, so a tampered download is rejected.
- **Android** shows a side-loading warning until the Play Store listing is
  live.
- The **web build** is for development only.

## Build from source

| Target | Needs |
|---|---|
| Web | [Node.js](https://nodejs.org/) 22+ |
| Android | above, plus [Android Studio](https://developer.android.com/studio) |
| Windows desktop | above, plus [Rust](https://rustup.rs/) and [Tauri's prerequisites](https://tauri.app/start/prerequisites/) |

```bash
cd offlog-app
npm ci
npm run dev              # http://localhost:5173
```

The app works fully offline with no sync set up. To point it at a sync
server, create `offlog-app/.env.local`:

```
VITE_SYNC_URL=http://192.168.x.x:5984/offlog
VITE_SYNC_USER=youruser
VITE_SYNC_PASS=yourpass
```

Build for web with `npm run build`, or for Android with
`npx cap sync android` and then Android Studio. The Windows app is a
sibling project that wraps the same web build and embeds its own sync
host:

```bash
cd offlog-desktop
cargo tauri dev
```

Architecture, discovery and pairing are in [docs/tech.md](docs/tech.md).

## FAQ

**Is any of my data sent anywhere?**
No. No account, no telemetry, no server run by this project. The only
traffic is sync with a server you chose (normally your own PC) and a
desktop update check you can turn off.

**Do I have to use sync?**
No. One device with sync off needs no setup at all.

**Can two phones sync without a PC?**
No. Only the Windows app can host sync; Android blocks every route to a
phone doing it ([why](docs/decisions.md)). Use Backup and Restore to move
data between phones.

**Can I sync away from home?**
Not with the PC app, which syncs only on your local network; a hosted
service is out of scope. You can point the app at your own
CouchDB-compatible server under Own server, but that server gets your
tasks readable (encryption needs a paired PC) and keeping it safe is up to
you.

**How do I move to a new computer?**
Before opening Offlog on the new PC, copy `%APPDATA%\com.offlog.app\` to
it. That folder holds the PC's sync identity and its server's copy of your
data, so paired phones reconnect on their own. A reinstall on the same PC
doesn't need this.

## Support

- **Bug or question**: open an
  [issue](https://github.com/hrach-gevorgyan/offlog/issues), or email
  feedback@offlog.io (also in the app: Settings → Advanced → Feedback).
- **Security**: don't open a public issue; see [SECURITY.md](SECURITY.md).
- **Like it?** A star helps other people find it.

## Documentation

| Document | What's in it |
|---|---|
| [docs/decisions.md](docs/decisions.md) | Manifesto, and why non-obvious choices were made |
| [docs/tech.md](docs/tech.md) | Architecture, data model, sync internals, theme tokens |
| [docs/roadmap.md](docs/roadmap.md) | Open work, and what is waiting on someone else |
| [docs/changelog.md](docs/changelog.md) | Version history, maintainer-level detail |
| [docs/release-notes.md](docs/release-notes.md) | The same releases in plain language |
| [docs/maintenance.md](docs/maintenance.md) | The audit checklist, including blind spots earned from real bugs |
| [docs/security.md](docs/security.md) | What is protected, how, and what is not |
| [docs/privacy.md](docs/privacy.md) | Privacy policy — short, because the app collects nothing |
| [docs/motion.md](docs/motion.md) | How animation works here — which motion an element gets, and why |
| [docs/brand.md](docs/brand.md) | Voice, visual identity, and trademark/fork terms |
| [docs/archive/history.md](docs/archive/history.md) | Older releases and the roadmap items behind them |
| [docs/archive/maintenance.md](docs/archive/maintenance.md) | What every maintenance audit found |
| [CLAUDE.md](CLAUDE.md) | Contributor guide for humans and AI assistants |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Setup and sending a change |
| [SECURITY.md](SECURITY.md) | Reporting a vulnerability |
| [ACCESSIBILITY.md](ACCESSIBILITY.md) | What works for keyboard, screen reader and reduced motion, and known gaps |

## Contributing

Built solo: an AI did most of the hands-on engineering, while one person
made every product and UI decision and did the testing. `CLAUDE.md` and
`docs/` are written so an assistant or a human can pick it up the same
way for a fork.

Most wanted: **bug reports from real use**, then **fixes, simplifications
and code review**. An **iOS build** is open to anyone who wants it
([why it isn't planned](docs/decisions.md)).

Open an issue before writing a feature to get a straight yes or no first.
Setup and PR steps are in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT — see [LICENSE](LICENSE). The code is MIT; the **name, icon and
tagline are not** ([TRADEMARK.md](TRADEMARK.md)). Forks are welcome under
their own name ([docs/brand.md](docs/brand.md)'s trademark section).
