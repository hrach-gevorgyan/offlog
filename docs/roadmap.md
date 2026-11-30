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

## Ours to do

- **Windows without the SmartScreen warning, at no cost, via winget**
  (`winget install Offlog`; decisions.md, "Windows code signing"). Check
  winget's current terms first. Installers it downloads carry no download
  mark, so SmartScreen doesn't step in, and unsigned installers are
  accepted. Each release is a pull request to `microsoft/winget-pkgs`,
  which `release.yml` can open with `wingetcreate`.
- **Automatic backups also keep one weekly copy**, so a permanent delete
  noticed after more than a week can still be recovered. Today
  `offlog-app/src/lib/autoBackup.ts` keeps only the 7 newest daily files
  (`KEEP_COUNT`, `filesToDelete()`, shared by Android and desktop). Make
  the rotation spare one older copy, replaced by a newer one only once it
  is over 14 days old, so recovery reaches back one to two weeks; extend
  `tests/autoBackup.test.ts`. Cost: one more full copy on disk, since
  attachments are inlined.
