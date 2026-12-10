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
  questionnaire, and trader status. The app itself passes Play policy as is.

## Ours to do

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
