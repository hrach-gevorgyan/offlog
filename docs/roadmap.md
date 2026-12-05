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

- **Move a task to another project (and so another space)**, for 7.3.0.
  Asked for in daily use on 2026-12-05. Status by name if the new project
  has it; otherwise done stays done (last status) and the rest go to the
  first status. Notes, steps, tags, attachments, dates, reminders, links and
  history come along; field values the new project lacks are kept, not
  deleted, so moving back restores them. Phone: the task's ⋯ menu; Windows:
  the task window. Undo, a 'move' log entry, both shells. Mockups first.

- **Windows without the SmartScreen warning, at no cost, via winget**
  (`winget install Offlog`; decisions.md, "Windows code signing"). Check
  winget's current terms first. Installers it downloads carry no download
  mark, so SmartScreen doesn't step in, and unsigned installers are
  accepted. Each release is a pull request to `microsoft/winget-pkgs`,
  which `release.yml` can open with `wingetcreate`.
