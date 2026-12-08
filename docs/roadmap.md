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
  and review. Before submitting, redo the listing screenshots (git-ignored
  `brand kit/`, 2:1 for Play): the current set predates the Fluid look.
  Then in the Play Console: a closed test with 12 testers for 14 days (new
  personal accounts), Data safety ("no data collected", matching
  privacy.md), the content-rating questionnaire, and trader status. The
  app itself passed a Play policy check on 2026-12-01; nothing to change.

## Ours to do

- **Finish a task on the Today widget.** A tick beside each task; today a
  tap only opens it. The widget can't reach the database: note it and let
  the app finish it, as the Focus card does (`FocusCard.java`).
- **Share photos to Offlog.** A picture shared from any app becomes a task
  with it attached; today only text is accepted.
- **Themed app icon.** A monochrome launcher layer, so Android 13+ can give
  the icon the wallpaper's colors.
- **Pair by QR code (7.5).** The PC shows a QR beside the pairing code,
  holding the code and the PC's address, so it also works where the phone
  can't find the PC by itself. The phone gets a Scan button inside pairing;
  typing the code stays. Same handshake, nothing new in the crypto. Scanned
  in the app, not through a link, so no web page can start a pairing.
  Pictures first. Adds the camera permission, asked only on Scan: update
  security.md, privacy.md and the Play Data safety answers with it.
- **Windows without the SmartScreen warning, at no cost, via winget**
  (`winget install Offlog`; decisions.md, "Windows code signing"). Check
  winget's current terms first. Installers it downloads carry no download
  mark, so SmartScreen doesn't step in, and unsigned installers are
  accepted. Each release is a pull request to `microsoft/winget-pkgs`,
  which `release.yml` can open with `wingetcreate`.
