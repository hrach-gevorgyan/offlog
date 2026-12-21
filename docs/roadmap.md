# Offlog — Roadmap

**Only work that is both needed and doable now.** Anything else is decided
the day it comes up, as a one-entry decision in [decisions.md](decisions.md),
or dropped. No "later" list, no open questions, no maybes.

| what | where |
|---|---|
| Why a choice was made or refused | [decisions.md](decisions.md) |
| Old item ids (B39, C4…) and past work | [archive/history.md](archive/history.md) |
| What shipped | [changelog.md](changelog.md) |
| When the next maintenance pass is due | [maintenance.md](maintenance.md) |

An item leaves when it ships or stops being actionable. An empty section
stays empty until real use puts something there.

---

## Waiting on someone else

- **C3, Play Store listing.** Release signing is in CI; the privacy policy
  is [privacy.md](privacy.md). Waiting on Google's identity verification
  and review. Before submitting, redo the listing screenshots in the Fluid
  look (git-ignored `brand kit/`, 2:1 for Play). Then in the Play Console:
  a closed test with 12 testers for 14 days (new personal accounts), Data
  safety ("no data collected", matching privacy.md), the content-rating
  questionnaire, trader status, and the local network access declaration
  for `ACCESS_LOCAL_NETWORK` (pairing with the PC; required from 25
  August 2027). The app itself passes Play policy as is.

## Ours to do

- **Svelte 5.62+ (7.5.1).** It marks `class:` (244 uses), `use:` actions (62)
  and runes-mode `{@const}` (48) deprecated, and the build must stay
  warning-free, so Svelte stays on 5.61 until they move to `class={{…}}`,
  `{@attach …}` and declarations (`npx sv migrate const` covers the last).
  Every moved component keeps its computed styles (the fingerprint check in
  CLAUDE.md), and Dependabot's grouped npm bump waits for this.
- **Finish a task on the Today widget.** A tick beside each task; a tap now
  only opens it. The widget can't reach the database: note it and let
  the app finish it, as the Focus card does (`FocusCard.java`).
- **Share photos to Offlog.** A picture shared from any app becomes a task
  with it attached; only text is accepted now.
- **Themed app icon.** A monochrome launcher layer, so Android 13+ can give
  the icon the wallpaper's colors.
- **Windows without the SmartScreen warning, at no cost, via winget**
  (`winget install Offlog`; decisions.md, "Windows code signing"). Check
  winget's current terms first. Installers it downloads carry no download
  mark, so SmartScreen doesn't step in, and unsigned installers are
  accepted. Each release is a pull request to `microsoft/winget-pkgs`,
  which `release.yml` can open with `wingetcreate`.
- **Linux PC app (7.6.0, after 7.5.0 ships).** Ubuntu/GNOME first, shipped
  as an AppImage (the one Linux format Tauri's updater handles) on the same
  GitHub release. Linux replacements for the Windows-only parts: the sync
  password goes to the Secret Service keyring instead of DPAPI (security.md
  updated in the same change), a Linux NyxDB build as the sidecar, the
  sidecar stopping with the app instead of `win32job`, desktop
  notifications instead of `tauri-winrt-notification`. Known limits to
  state in the release notes: the global Quick Add shortcut needs X11 (not
  Wayland), and GNOME shows the tray icon only with an extension.
  Checked twice per release: a `release.yml` Ubuntu job builds it and runs
  a `tauri-driver` smoke test under a virtual display (open, add, move,
  sync), and the owner installs the draft AppImage in a Hyper-V Quick
  Create Ubuntu machine and checks light and dark, tray and phone pairing,
  as with the draft APK.
