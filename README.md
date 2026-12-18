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

Offlog is a free, open-source task manager for one person, on Windows and
Android. Your tasks stay on your own devices. No account, no cloud, no
telemetry, no subscription.

Sync is optional. The Windows app has a sync server built in: pair your
phone by scanning a code on the PC, and the two sync over your own Wi-Fi, end-to-end
encrypted. Everything works offline.

**Jump to:** [Get it](#get-it) · [Screenshots](#screenshots) ·
[What it does](#what-it-does) · [FAQ](#faq) ·
[Build from source](#build-from-source) · [Docs](#documentation) ·
[Contributing](#contributing)

## Get it

Download from [offlog.io](https://offlog.io) or
[GitHub Releases](https://github.com/hrach-gevorgyan/offlog/releases/latest),
not a mirror.

- **Windows** (64-bit): the main app. It installs for your user without
  admin rights, hosts sync for your phone, and updates itself after asking.
  Windows warns on first install because the installer isn't code-signed
  (paid certificates aren't a path this project will take). Updates are
  checked by cryptographic signature instead, so a tampered download is
  rejected.
- **Android** (8 or newer): the APK shows a side-loading warning until the
  Google Play listing is live, which is coming soon.
- No iOS or Mac version ([why](docs/decisions.md)).

## Screenshots

Real captures of the Windows app and the phone. On a phone the same data
gets its own layout, with Home, Today, Agenda and Search tabs.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-dashboard-desktop.png" alt="Dashboard view">
      <br><sub><b>Dashboard</b> — every project at a glance, pinned and overdue tasks up front</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-board-desktop.png" alt="Board view">
      <br><sub><b>Board</b> — drag tasks between statuses; due dates, tags and checklist progress</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-list-desktop.png" alt="List view">
      <br><sub><b>List</b> — saved filters that sync, and a sort on several fields</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-focus-desktop.png" alt="Focus view">
      <br><sub><b>Focus</b> — pick up to 3 tasks for today, ranked pinned → overdue → due soon</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-carddetail-desktop.png" alt="Task detail window over the Board">
      <br><sub><b>Task detail</b> — status, date, priority and tags in one window, the rest under More details</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/screenshot-search-desktop.png" alt="Global search / command palette">
      <br><sub><b>Search (Ctrl+K)</b> — one box for tasks, notes, checklist text and commands</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/screenshot-board-desktop-dark.png" alt="Board view in dark mode" width="640">
  <br><sub>Light or dark, on every screen</sub>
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

## What it does

**Organizing**
- Spaces hold projects. Each project has its own statuses.
- **Board** and **List** views per project, with saved filters, sorting
  and bulk changes.
- **Agenda**: deadlines across every project, as a list or a month
  calendar. Overdue tasks move to today, or all get finished, with one Undo.
- **Focus**: up to 3 tasks for today, with suggestions (pinned, then
  overdue, then due soon). **Today** on the phone shows what's due.
- **Dashboard** on Windows: the projects that need you first, and what you
  finished this week.
- **Notes** for each project, saved as you type.
- Project templates, pinning, and archive (a task, a project or a whole
  status).

**Tasks**
- Markdown notes, priority, due date, checklists, tags, your own
  **Fields**, and attachments up to 10 MB.
- **Reminders** with Done and Snooze in the notification, quiet hours and
  a default reminder time. Snooze is an hour, or the same time the next day.
- Related tasks, dependencies ("blocked by"), and **Duplicate**.
- **Recurring tasks** reset in place instead of piling up copies. Skip one
  time when needed.
- Every change is recorded in **History**.

**Finding things**
- **Ctrl+K** searches titles, notes, tags, checklist text and attachment
  names.
- **Ctrl+N** opens Quick Add from anywhere. It reads dates, `#tags`,
  `!priority` and `@project` from what you type. On Windows,
  **Ctrl+Alt+N** opens it over any other app.

**Not losing things**
- Undo for almost any change on both apps, plus a **Recycle bin**.
- Backup and restore, with attachments. A daily backup on each device
  (the last 7 are kept) and CSV export.
- **Check and repair** for damaged data.
- Optional **App Lock**: a PIN, fingerprint or face on Android, and a
  one-time recovery code. Lose both the PIN and the code and there is no
  way in, because there is no server to prove who you are to.

**Sync**

The Windows app bundles [NyxDB](https://github.com/hrach-gevorgyan/nyxdb),
a small CouchDB-protocol server, and sets it up on first launch.

- Pair by **scanning the QR code** on the PC, or typing its short code. No
  IP address to type. The phone checks the PC holds your data before it
  saves anything. If the
  PC's address changes, the phone finds it again.
- Synced tasks are **end-to-end encrypted** (AES-256-GCM). The key comes
  with the pairing, so there is nothing to remember.
- If two devices change the same task, you pick the version to keep.
- The Wi-Fi connection itself is plain HTTP. A server you run yourself
  (Own server) gets your tasks readable. Details in
  [docs/security.md](docs/security.md).

**Everywhere else**
- Light, dark, high contrast, reduce transparency and reduce motion. Weeks
  start Monday or Sunday, 12h or 24h clock.
- Keyboard-operable with WCAG AA contrast. Known gaps are in
  [ACCESSIBILITY.md](ACCESSIBILITY.md).
- **Android**: phone layout in portrait and landscape, a Quick actions
  widget (Focus, Quick Add, Home) and a Today widget, sharing text into
  Offlog from any app, the phone's own haptic clicks, today's Focus on the
  lock screen (if you turn it on), and a privacy screen for App Lock.
- **Windows**: lives in the tray, opens with `Ctrl+Alt+O` from anywhere,
  can start with Windows, uses native notifications, prints a project, takes
  files dropped on a task, and sizes its text with `Ctrl +` and `Ctrl -`.

## Who it's for

One person who wants a task manager without signing up for anything. A
small trusted group on one network (a family, a small office) can share
it. It is **not** built for teams: no accounts, no per-user permissions,
and sync with the PC app happens only on your local network.

Offlog is actively maintained. Every release passes a zero-warning build,
a clean type check and **<!--DYN:test_count-->2574<!--/DYN--> tests** in
CI, and the code has been through
<!--DYN:maintenance_passes-->36<!--/DYN--> structured maintenance audits
([what each one found](docs/archive/maintenance.md)). Open work is in
[docs/roadmap.md](docs/roadmap.md).

## FAQ

**Is any of my data sent anywhere?**
No. No account, no telemetry, no server run by this project. The only
traffic is sync with a server you chose (normally your own PC), a desktop
update check you can turn off, and the GitHub or offlog.io pages you open
yourself from Settings.

**Do I have to use sync?**
No. One device with sync off needs no setup.

**Can two phones sync without a PC?**
No. Only the PC app can host sync; phones and tablets only connect. Android blocks every route to a
phone doing it ([why](docs/decisions.md)). Use Backup and Restore to move
data between phones.

**Can I sync away from home?**
Not with the PC app, which syncs only on your local network. You can
point the app at your own CouchDB-compatible server under Own server. That
server gets your tasks readable (encryption needs a paired PC), and
keeping it safe is up to you.

**How do I move to a new computer?**
Before opening Offlog on the new PC, copy `%APPDATA%\com.offlog.app\` to
it. That folder holds the PC's sync identity and its server's copy of your
data, so paired phones reconnect on their own. A reinstall on the same PC
doesn't need this.

## Build from source

Needs [Node.js](https://nodejs.org/) 24 or newer:

```bash
cd offlog-app
npm ci
npm run dev              # http://localhost:5173
```

New to the code? Start with [docs/start-here.md](docs/start-here.md). The
Android and Windows builds are in [CONTRIBUTING.md](CONTRIBUTING.md#setup).

## Support

- **How do I…?** Step-by-step answers for both apps, with pictures:
  [offlog.io/guide](https://offlog.io/guide) (also in the app: Settings →
  Advanced → Feedback → How-to guide).
- **Bug or question**: open an
  [issue](https://github.com/hrach-gevorgyan/offlog/issues), or email
  feedback@offlog.io (also in the app: Settings → Advanced → Feedback).
- **Security**: don't open a public issue. See [SECURITY.md](SECURITY.md).
- **Like it?** A star helps other people find it.

## Documentation

| Document | What's in it |
|---|---|
| [docs/start-here.md](docs/start-here.md) | Your first hour in the code |
| [docs/decisions.md](docs/decisions.md) | Manifesto, and why non-obvious choices were made |
| [docs/tech.md](docs/tech.md) | Architecture, data model, sync internals, theme tokens |
| [docs/roadmap.md](docs/roadmap.md) | Open work, and what is waiting on someone else |
| [docs/changelog.md](docs/changelog.md) | Version history, maintainer-level detail |
| [docs/release-notes.md](docs/release-notes.md) | The same releases in plain language |
| [docs/maintenance.md](docs/maintenance.md) | The deep audit: standards, scenario matrix, checklists |
| [docs/escaped-bugs.md](docs/escaped-bugs.md) | Bugs that got past our checks, and what catches each kind now |
| [docs/security.md](docs/security.md) | What is protected, how, and what is not |
| [docs/privacy.md](docs/privacy.md) | Privacy policy, short because the app collects nothing |
| [docs/motion.md](docs/motion.md) | Which motion an element gets, and why |
| [docs/brand.md](docs/brand.md) | Voice, visual identity, and trademark/fork terms |
| [docs/archive/](docs/archive/) | Older releases and every maintenance audit's findings |
| [CLAUDE.md](CLAUDE.md) | Every contributor rule, for humans and AI assistants |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Setup and sending a change |
| [SECURITY.md](SECURITY.md) | Reporting a vulnerability |
| [ACCESSIBILITY.md](ACCESSIBILITY.md) | What works for keyboard, screen reader and reduced motion, and known gaps |

## Contributing

Built by one person, with an AI doing most of the hands-on engineering.
`CLAUDE.md` and `docs/` are written so a human or an assistant can pick it
up the same way, for a fork too.

Most wanted: **bug reports from real use**, then **fixes, simplifications
and code review**. An **iOS build** is open to anyone who wants it
([why it isn't planned](docs/decisions.md)). Open an issue before writing
a feature to get a straight yes or no first. Details in
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

The code is MIT ([LICENSE](LICENSE)). The **name, icon and tagline are
not** ([TRADEMARK.md](TRADEMARK.md)). Forks are welcome under their own
name ([docs/brand.md](docs/brand.md)'s trademark section).
