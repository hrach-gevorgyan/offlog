# Offlog — Release Notes

**This is not [changelog.md](changelog.md).** That file is the maintainer
record — implementation detail, file names, root causes. This file is what
users read.

Each entry has two parts, because they have two destinations:

| part | goes to | limit |
|---|---|---|
| **In short** | Google Play's "What's new" box | **500 characters, hard** |
| **New / Fixed** | The GitHub Release body | none |

`.github/scripts/extract-release-notes.js` pulls the entry matching the
current tag into the GitHub Release body. Google Play rejects anything over
500 characters per language — whitespace and newlines included — so
**In short** must stay under it. Check with:

```bash
node -e "const s=require('fs').readFileSync('docs/release-notes.md','utf8');
for (const m of s.matchAll(/## (v[\d.]+)\n+### In short\n([\s\S]*?)\n\n/g))
  console.log(m[1], m[2].length, m[2].length>500?'OVER':'ok')"
```

**Writing rules**
- No file names, no function names, no root causes.
- Say what the user gets, not how it works.
- One line per item.
- A release with nothing user-visible gets a one-line "No visible changes"
  entry, not padding — the extraction script needs *some* entry per tag.

---

## v7.5.0

> **Update Offlog on your computer first, then your phone.** A 7.5.0 phone cannot connect to a computer still on 7.3.0 (it tells you so). Phones and computers already connected keep syncing while you update.

### In short

Update Offlog on your computer first, then your phone. Pair your phone by scanning a QR code. Put today's Focus on your lock screen. Reminders now ring even when the phone is asleep, and the phone answers with its own short clicks. On Windows, Undo works for almost any change. Away from home the phone stays calmly offline and catches up when you're back. Big lists open fast, and many fixes from two full checks of the app. Needs Android 8 or newer.

### New
- Pair your phone with the computer by scanning a QR code, or type the code.
- Android: today's Focus on the lock screen, with Done and Stop (turn it on in Settings → Notifications).
- Android: the phone's own short clicks when you finish, drag or swipe.
- Windows: Undo for almost any change.
- Windows: move tasks and spaces up or down without dragging.
- Windows: a Sync page that lists this PC and your phones.
- Windows: Start with Windows can be chosen in Setup, Settings or the tray menu.
- Windows: Setup can install quietly, with no window, for scripts and IT tools (`/S`).
- Copy diagnostics, to paste into a bug report: versions and recent errors, never your tasks, passwords or addresses.
- New installs use your region's first day of the week and 12- or 24-hour clock.
- A how-to guide at offlog.io/guide, opened from Settings → Advanced.

### Changed
- Away from the computer's Wi-Fi the phone shows Offline, calmly, and syncs by itself when you're back.
- Long lists, big projects and search open much faster; notes load lighter.
- Calmer settings pages on Windows; conflicts and History read in plain words.
- The option you picked is clearly filled everywhere (types, statuses, dates, switches); some small faint text is easier to read.
- Open-source licenses are an A–Z list you can search; tap one to read it.
- Android 17: Offlog explains the "Nearby devices" permission before asking for it.

### Fixed
- What you type in an open task is kept when you leave, quit or update, even if the other device changed it.
- Notes edited on two devices keep both texts.
- Repeating tasks no longer skip a turn, and keep their hour across clock changes.
- Android: reminders wake a sleeping phone, and missed ones ring after a restart.
- App Lock covers everything while locked.
- A dragged card no longer stays faded; touch screens show the card and status buttons.
- Phone screens hold up with large text.
- Android: a new install starts the week the way your phone or your country does (Monday in most of the world), and follows its 24-hour setting.
- Windows: a new install starts the week and shows the time the way your Windows region format does.
- Windows: Settings lists its topics on the left, with the one you pick beside them, and no longer changes size as you move between them.
- Windows: in Settings, every switch and button sits level with its setting, and each explanation sits right under its name.
- The open-source licenses list scrolls smoothly with the rest of the page.
- Windows: after this version, updating shows no installer window: Offlog closes and comes back updated by itself.
- A new install's first project is called Inbox instead of Draft.
- Android: calmer, even spacing everywhere; every screen has the same header, and rows and text sizes match across the app.
- Buttons like Add, Create and Save no longer do nothing when a field is empty: they show what to fill in.
- Android: Quick Add has **More details**, which adds the task and opens it for steps, files and notes.
- Android: tags show just their name everywhere, without a #.
- Android: the outline around the step you're typing is no longer cut off.
- Android: the ⋯ button on a project is easy to tap; Board/List now sits beside it.
- Android: no blue flash when tapping a settings row; a switch's explanation is part of its row.

### Good to know
- Android 7 phones stay on 7.3.0; 7.5.0 needs Android 8 or newer.
- Update Offlog on your computer first: a 7.5.0 phone cannot pair with a 7.3.0 computer and will tell you so.
- A 7.3.0 phone can't scan the QR code; type the code instead.
- On keyboards where AltGr+O or AltGr+N types a letter, the Ctrl+Alt+O and Quick Add shortcuts start off; turn them on in Settings → Advanced.

## v7.3.0

### In short

A fresh look on the phone: a floating glass menu, and every screen now works sideways. Move tasks to another project, keep notes on a project, and put a reminder off until tomorrow. On Android, share text into Offlog from any app and add the new Today widget. On Windows, add a task from any app with Ctrl+Alt+N, print a project, and drop files onto a task. Plus many fixes for reminders and repeating tasks.

### New
- Move a task to another project, with Undo.
- Project notes: one note per project, found by search and synced.
- Reminders: put one off until tomorrow, beside Done and Snooze.
- Today's Focus picks are shared between your devices.
- Agenda has a Tomorrow group, and web addresses in notes can be tapped.
- Phone: a floating glass menu, a new Quick Add, cleaner project and Focus screens, and less empty space.
- Phone: every screen has a sideways layout; the Board shows its statuses side by side.
- Android: share text or a link from any app into Quick Add.
- Android: a Today widget with what's left today and what's overdue.
- Windows: a new installer and uninstaller, with your choices on one page.
- Windows: Ctrl+Alt+N opens Quick Add over any app.
- Windows: print a project or save it as a PDF (Ctrl+P).
- Windows: drop or paste files onto an open task.
- Windows: edit and reorder a task's steps.
- Windows: one filter for Board and List, and Archive or Delete for several tasks at once.
- Windows: Related and Blocked by are now one Linked tasks section.

### Fixed
- Opening another task no longer loses what you were typing in the first.
- Android: quiet hours no longer swallow reminders.
- Repeating tasks keep their reminder, their day of the month and edits made while completing them.
- Windows: App Lock set to Immediately now locks, and F5 can't reload the app over an unsaved edit.
- Android: the clock stays readable when you turn the phone in dark mode.
- Windows: the title bar search no longer overlaps its neighbors, and pages no longer scroll past their end.
- Windows: a card's menu no longer slips under the cards below it, and Settings is taller with arrows you can see in the dark.
- Automatic backups skip an empty app, so they can't push out your real copies.

## v7.2.0

### In short

Color the calendar by space: Settings → Display → Calendar dots. Overdue can now move everything to today or complete it all at once, with Undo. A new Feedback section in Settings reaches the developer. On Windows, attachments open straight in their own app. Plus small fixes for a smoother app.

### New
- Calendar dots can show each space's color instead of priority (Settings → Display).
- Overdue: Move all to today and Complete all, with one Undo, on phone and Windows.
- Feedback in Settings: report a bug or idea on GitHub, or copy feedback@offlog.io.
- Windows: click an attachment to open it in its own app, or save a copy.
- Windows: open the full privacy policy straight from Settings.

### Fixed
- Pressing Enter on Cancel in a dialog no longer confirms.
- Opened attachments no longer pile up on Windows while the app runs.
- File names can no longer hide their real type behind invisible characters.

## v7.1.0

### In short

A fresher look on phone and PC, and safer pairing: the PC now shows a 10-character code instead of 6 digits. To pair a phone with an updated PC, update the phone too; phones already paired keep syncing. On Windows, Offlog has its own title bar with snap layouts. Fixes for conflicts, restores and archived tasks. Your tasks stay exactly as they are.

### New
- Windows: Offlog's own title bar, with search in the middle and snap layouts on the maximize button.
- Pairing uses a 10-character code, much harder to guess. Upper or lower case, spaces and dashes don't matter.
- A restyled look on phone and PC.
- Reduce motion now also calms the Board and List.

### Fixed
- Pairing a device again no longer removes the PC's starting spaces.
- Picking a version after a sync conflict, or restoring a backup, no longer loses statuses or fields from the other side.
- A task on a status deleted on another device no longer disappears; it shows under the first status.
- A deleted task no longer comes back hidden when its archived project is restored.
- The phone's PIN pause after wrong tries can't be skipped anymore.
- A changed backup file can no longer delete tasks or bring in oversized files.
- The Recycle bin panel slides in smoothly on Windows.

## v7.0.3

### In short

Fixes and updates. On the PC, sync now starts without Microsoft's Visual C++ runtime installed, App Lock locks after the PC wakes from sleep, and sync reconnects right away after a restart or sleep. Reordering statuses no longer undoes a change made on another device. Nothing changes in how Offlog looks, and your tasks stay exactly as they are.

### Fixed
- On the PC, sync starts without needing Microsoft's Visual C++ runtime installed.
- App Lock locks when the PC wakes from sleep after the lock time has passed.
- On the PC, sync reconnects right away after waking from sleep or after its sync server restarts.
- Reordering statuses keeps a status that was just added or renamed on another device.
- Run maintenance waits for sync to finish before it moves anything.
- The Board's Filters menu shows fields added after the app started.
- Task history no longer stays on "Loading…" when it can't be read.
- The automatic daily backup uses less memory over long sessions.

## v7.0.2

### In short

A fix for the PC app: sync now starts on computers that don't have Microsoft's Visual C++ runtime installed. Before, those PCs showed a "VCRUNTIME140.dll was not found" message and sync never started. Nothing changes on the phone, and your tasks stay exactly as they are.

### Fixed
- On the PC, sync starts without needing Microsoft's Visual C++ runtime installed.

## v7.0.1

### In short

Security and stability updates. The parts that keep your connections and your sync key safe are on their newest versions, along with the libraries the app is built on. Nothing changes in how Offlog looks or works, and your tasks stay exactly as they are.

### Fixed
- Security updates for secure connections, app updates and the encryption behind sync.
- The app and its building blocks are on their newest versions, with their bug fixes.

## v7.0.0

### In short

Sync between your phone and PC is now end-to-end encrypted. Update the PC app and every phone, then pair each phone again once. A cleaner, calmer look on every screen, saved filters that sync, archived tasks in search, and many fixes.

### New
- Sync with your PC is end-to-end encrypted: only your own devices can read your tasks. After updating, pair each phone again once.
- Saved filters sync between your devices.
- Search also finds archived tasks, and you can restore them from the task.
- Daily safety copies are listed in Backup settings and can be restored.
- App lock can lock immediately when you leave the app.
- Steps can be edited in place and reordered by holding and dragging.
- Select several tasks in List and archive or delete them at once, with Undo.
- Quick add understands dates like "25 dec".
- Links in notes open in your browser.
- On the PC, one calm style on every screen: the same round buttons and choices, plain lists and soft glass.

### Fixed
- Reminders ring on the phone even when the PC is on.
- The Agenda's "This week" stays right when the app stays open into a new week.
- Undo works after duplicating a task and after a bulk change that stopped partway.
- The Filters menu opens under its button.
- The restore warning now says plainly that restored items go back to the backup's version.
- Many smaller fixes to wording, keyboard use and accessibility.

## v6.12.2

### In short

Fixes sync between your phone and PC: editing a task no longer shows up as a conflict on the other device. Conflicts left over from before are cleaned up automatically, and real conflicts still wait for you to choose. Update both the phone and the PC app.

### New
- Leftover fake conflicts are cleaned up automatically the first time each device syncs.

### Fixed
- Editing a task on one device no longer shows a sync conflict on the other.
- Sync picks up where it left off after the PC app restarts, instead of checking everything again.
- A change saved just before closing the PC app is no longer lost.

## v6.12.1

### In short

A smoother start: the purple launch screen now covers the whole screen, including the status bar, and fades gently into the app. The strip under the clock matches the soft header color instead of showing a white band.

### New
- The app opens with a smooth fade from the launch screen instead of a sudden cut.

### Fixed
- The status bar strip matches the header below it instead of showing a white band.
- The purple launch screen now covers the status bar too, with no light flash before the app appears.

## v6.12.0

### In short

A calmer new look on phone and desktop: soft glass bars, almost no color, and one set of icons. A redesigned task card and task editor, clearer Settings, and a new Privacy page that says plainly what stays private and what the limits are. Plus Undo after archiving, opening a project from Ctrl+K on desktop, and fixes to sync, reminders, Undo and contrast.

### New
- A new look on phone and desktop: soft glass bars and menus, almost no color, and a gentle glow on what's selected.
- One set of icons on both apps, so each icon always means the same thing.
- A redesigned task card: title, tags, then the date and priority in one line.
- The desktop task editor matches the phone's task screen, with a small Low / Medium / High switch.
- Clearer Settings: each setting in one place, with short plain wording.
- A Privacy page in Settings: what stays private, and the limits you should know.
- Desktop: open a project by name from Ctrl+K, and Undo after archiving a task or a whole status.
- Desktop: add a task to today's Focus, or remove it, without starting over.
- A Reduce transparency switch in Appearance.
- Phone: a one-time tip that holding a task opens its menu.

### Fixed
- Tag colors now update everywhere as soon as you change them.
- Undo never quietly reverts a change you made after it.
- A quick double tap on Undo no longer runs it twice.
- Selected options stay visible in high contrast mode, and small grey text is easier to read in dark mode.
- Sync no longer runs twice at once, and the PC's sync server restarts after a crash.
- Reminders on the PC come back after sleep and never arrive twice.
- A task restored on one device can no longer be deleted forever from another.

## v6.11.0

### In short

The phone app is rebuilt for one hand: Home, Today, Agenda and Search tabs, a full-screen task, one easy date and time picker, a keypad lock screen and landscape support. You can now rename a project or move it to another space, and each device names itself. Plus dozens of fixes, clearer wording, better contrast and a faster start on Android.

### New
- A phone app made for one hand: four tabs, a + button always in reach, and a Home screen that shows what's left today.
- Every task opens full screen. Tap any row to change it.
- One date and time picker everywhere: quick choices, a full month and scroll wheels for the time. The Windows app's date pop-up now matches it.
- A keypad lock screen, a welcome page on first launch, and a simple way to set up reminders.
- Rename a project or move it to another space.
- Each device names itself, so History shows where a change came from.
- Works in landscape on the phone.
- Android's back gesture shows where it will go, and the home-screen widget is calmer.

### Changed
- Calmer colors across the app.
- The same words on phone and Windows: Board, History, Recycle bin, Fields, Overdue.
- New reminders default to 10:00.

### Fixed
- Finished tasks no longer show as overdue.
- "Today", "Tomorrow" and "Overdue" now change at midnight while the app is open.
- Quick Add keeps words like "Tomorrow's plan" in the title.
- Escape and Back close only the top window.
- Many rare cases where a change, a restore or a sync could be lost or reported wrongly.
- Text and switches are easier to read, in light and dark mode.
- The phone app starts faster.

## v6.10.5

### In short

Housekeeping: everything Offlog is built on moved to its latest version, including a security fix in the part of the desktop app that downloads its own updates. Nothing changes in how the app looks or works — but it's worth installing, and it clears a problem that would have blocked future Android releases.

### Security
- Fixed a flaw in the code the Windows app uses to download its own updates, and replaced a random-number component its makers had withdrawn.

### Changed
- Updated every part Offlog is built on to its latest version. No change to how the app looks or behaves.

### Fixed
- Our release system could no longer build the Android app, after an outside tool it depends on broke. Fixed before it blocked a release.

## v6.10.4

### In short

A maintenance pass triggered by the last crash fix: swept the app for other spots with the same kind of bug and fixed five of them before they became a problem. Also fixed the phone's "Find my computer" button briefly flashing a "not found" warning before it actually starts searching.

### Fixed
- The Android/desktop device-search button showed a brief "not found" flash right when you tapped it, before the search had even started.
- Five other spots in the app that could have crashed or frozen the same way the last Settings bug did, found and fixed before they caused a real problem.

## v6.10.3

### In short

Found and fixed the actual bug behind the Settings → Sync crash some of you hit — v6.10.1 and v6.10.2 were partial fixes. Also: an instant success message when a phone finishes pairing, first-time setup no longer skips your preferences if you choose to set up sync, and a couple of small fixes.

### Fixed
- The real cause of the Settings → Sync crash, after two earlier releases only partly fixed it.
- Auto backups on desktop were silently failing to save.
- A console warning on every app load, and some spacing in the device list.

### Changed
- First-time setup no longer skips your preferences if you choose to set up sync — that step now comes last.
- The desktop app shows an instant confirmation when a phone finishes pairing.

## v6.10.2

### In short

Another hotfix: v6.10.1 fixed one cause of the Settings freeze, but not all of them. A full sweep found and fixed three more spots with the same bug. Opening Settings should now be reliable.

### Fixed
- Three more places where a failed background check could freeze the app instead of just showing an error, all in Settings — the same class of bug v6.10.1 partly fixed.

## v6.10.1

### In short

A hotfix for a real bug found within hours of v6.10.0: opening Settings could, in rare cases, trigger a runaway loop that froze the app and forced a restart. Fixed. Desktop crashes are now also written to the log file so future issues are easier to track down.

### Fixed
- A rare freeze when opening Settings → Sync, caused by a failed background check retrying itself forever instead of giving up and showing an error.
- Desktop crash details now get written to a log file, not just the on-screen error, so problems like this are easier to diagnose.

## v6.10.0

### In short

A big usability sweep across the whole app. Attachments and linked tasks on a card now wait for Save like everything else, instead of saving the instant you touch them. Fixed a search box that could hang forever, a delete confirmation that quietly lied about what it would erase, and a notifications setting that said "Enabled" even when Windows had blocked it. Plus a long list of smaller fixes and accessibility improvements.

### New
- Nothing new-feature — this release is fixes and polish.

### Fixed
- Attachments and linked tasks on a card now only save when you tap Save — closing the card any other way discards them, same as every other field.
- A search that failed used to leave the spinner spinning forever with no error; it now tells you and lets you try again.
- Deleting a custom field said your data would be "kept but hidden" — it was actually erased. The warning now says so.
- Desktop notifications could silently stop working if Windows blocked them, while Settings still said "Enabled." It now checks the real setting.
- Archiving the project you had open no longer leaves the screen blank.
- Renaming a tag onto an existing tag's name now asks first, since it merges the two.
- The pairing code for connecting a device now visibly expires instead of sitting there looking valid after it's dead.
- Android's Back button now closes the sidebar menu instead of exiting the app.
- Kanban's "+ Add card" and "+ Status" no longer close themselves if you submit with nothing typed.
- A corrupt or wrong backup file now gets a plain explanation instead of a technical error.
- "Choose backup file" no longer stays clickable while a restore is already running.
- Several screen-reader and keyboard-navigation fixes across Search, Settings, and Kanban.

## v6.9.0

### In short

Notes now render markdown live as you type, in one pane, instead of a separate preview tab. The repeat-task controls are simpler for the everyday case. A Settings review fixed a bug where pressing Escape while entering a PIN closed the whole Settings screen and lost what you had typed, made the destructive test-data-reset button warn like the risky action it is, and cleaned up rough edges across Sync, Notifications, App Lock, and Backup & Restore.

### New
- Notes shows bold, italic, headings, code, lists, links and more as you type — no more switching to a separate preview to see how it looks.
- Tags get a wider range of colors, and a brand-new tag no longer gets assigned a color that's already heavily used.
- Setting a task to repeat reads as a plain sentence ("every week") for the common case, with a preview of when it'll come due next, instead of always showing a number to fill in.
- The long summary line on a collapsed task card now splits evenly across two lines instead of wrapping wherever it runs out of room.
- Settings: the "Reset test data" button (developer builds only) now asks with the same clearly-marked warning every other permanent-delete action in the app uses.
- Settings: a working sync connection now looks different from "nothing set up yet."
- Settings: restoring from a backup shows you which file you picked before you commit to it.
- Settings: connecting a device gives clearer feedback — a real message when the other computer can't be reached, and a "nothing found" message instead of silence when a scan turns up empty.
- Settings: your own device is now labeled in the device list and when resolving a sync conflict.
- Settings: entering a PIN rejects letters as you type instead of only after you try to save, and tells you right away if the two PINs you typed don't match.

### Fixed
- Pressing Escape while setting or changing your PIN closed all of Settings and threw away what you'd typed, instead of just backing out of that one step.
- Some Settings toggles (like Theme or High Contrast) took effect immediately but the Save/Cancel buttons made it look like you still needed to save — or that Cancel would undo them. Save now works consistently everywhere.

---

## v6.8.0

### In short

Files attached to a task could not be opened on Android or Windows at all — they can now, through the share sheet or a save dialog. The resolve-conflicts screen finally shows what actually differs between the two versions, and offers every version rather than just one. Archiving a project and restoring it no longer hands it back empty, restoring from Recycle can no longer produce a task you cannot see, and Settings now counts the space your backups take.

### New
- The resolve-conflicts screen lists what actually differs between the versions, instead of just a device name and a time.
- It offers every version, not only one, and asks before you discard the others.
- The most recent version is marked, with a note that it relies on both devices' clocks being right.
- Settings shows how much space your automatic backups are using.
- Deleting a file from a task now asks first — it is the one thing on a card that cannot be undone.

### Fixed
- Files attached to a task could not be opened on Android or Windows. They open now — through the share sheet on Android, a save dialog on the desktop.
- Restoring an archived project gave it back with none of its tasks.
- A task restored from Recycle could come back onto a status that no longer existed, leaving it invisible everywhere.
- Restoring everything from Recycle stopped at the first task it could not restore, and said only that "some" had failed.
- Picking several files at once could attach some and never tell you the others were rejected.
- The small x that removes a checklist item, a link or a file was too small to hit reliably.
- An edit arriving from another device could occasionally be ignored, leaving an old title or date showing until the app was restarted.

---

## v6.7.0

### In short

Animations across the app were rewritten — panels, dialogs and page changes now open and close smoothly instead of snapping. Maintenance is far quicker, tells you what it found before repairing anything, and can be cancelled. It also no longer picks a winner when the same task was edited on two devices — that choice is yours.

### New
- Maintenance now shows what it found before repairing, in plain language, and asks first.
- Maintenance can be cancelled while it runs.
- It checks for four more kinds of problem, including leftovers from a deleted custom field.
- It tells you how much space it actually freed.

### Fixed
- Panels, dialogs and page changes now animate. Previously they simply appeared and disappeared.
- Closing a panel animates too, instead of vanishing instantly.
- Hovering a card on a board in light mode now shows a visible highlight.
- Collapsing the sidebar no longer makes its contents jump or flicker.
- Small buttons — the tag remove ×, the status and card menus — are easier to tap.
- Views no longer overlap for a moment when you switch between them.
- Maintenance no longer throws away one version when the same task was edited on two devices. It now points you to Resolve conflicts so you choose.
- Deleting a custom field now clears the values it leaves behind.
- Repairing a task that lost its project now actually works instead of reporting success each time.
- "Freeing up unused space" no longer takes minutes on every run.

---

## v6.6.0

### In short

Editing a task is much faster on a large workspace — up to 26x — and the
first-time setup no longer risks losing spaces and projects you created
before adding any tasks. Also fixes a confusing "check your network" message
that appeared when your network was fine and the other computer was simply
switched off.

### Changed
- Editing a task no longer slows down the next screen. On a large workspace
  this is up to 26x faster.

### Fixed
- Setting up spaces and projects before adding any tasks no longer risks
  losing them when you first connect a second device.
- "Cannot reach sync server" no longer blames your network when the other
  computer is just switched off.
- The status bar at the top of the screen matches the page behind it.

## v6.5.2

### In short

The status bar at the top of the screen now follows your light or dark
theme instead of always being dark. Also fixes the update dialog, which
showed release notes broken into fragments mid-sentence instead of as
readable paragraphs.

### Changed
- The status bar matches your theme — light in light mode, dark in dark.

### Fixed
- Release notes in the update dialog no longer split sentences across lines.
- Even spacing in Settings' Software updates block.

## v6.5.1

### In short

No visible changes to the app itself. The Android widget picker no longer
claims the widget shows an agenda brief — it has always been three buttons:
Focus, Quick Add and Dashboard. Everything else in this release is
behind-the-scenes work on documentation, release tooling and build checks.

### Fixed
- The widget picker described a feature the widget does not have.

## v6.5.0

### In short
Kanban cards now have a "Move to" menu, so you can change a card's status
without dragging — useful on a phone or with a keyboard. Also fixes backups
that could fail when your database still held deleted records, and a
restore preview that undercounted what it was about to bring back.

### New
- On a Kanban board, a card's "..." menu now has a **Move to** section
  listing the other statuses. Tap one and the card moves there. Until now
  the only way to change a card's status from the board was to drag it,
  which is awkward on a phone and impossible with a keyboard.

### Fixed
- Opening Settings could fail silently on a device where the saved sync
  password could not be read back (a rare storage hiccup). Settings now
  opens normally with the fields blank instead.
- Backing up could fail outright if the database still held a record of
  something you had deleted. Backups now skip those and complete normally.
- Restoring a backup now previews the right number of items. Custom field
  definitions and tag colours were listed as "skipped" and then restored
  anyway.

Most of this release is under the hood: a large amount of new automated
testing and internal tidying, so future changes are less likely to break
something you rely on. Nothing you use day to day should look or behave
differently.

## v6.3.0

### In short
The Windows app now lives in your system tray, and Ctrl+Alt+O brings it
back from anywhere. Tasks can block other tasks. Important: backups made
before this version cannot be restored if they contain an attachment —
please make a fresh backup now. Reminders missed while closed now reach you
for up to a day, and changing a status column warns you first.

### New
- The Windows app now lives in your system tray. Closing the window tucks
  it away instead of quitting, so reminders and phone sync keep working.
  Press Ctrl+Alt+O from anywhere — even when Offlog isn't the app you're
  looking at — to bring it straight back. Right-click the tray icon for
  Quick Add, Settings, a "Start on login" switch, and Quit.
- Tasks can now block other tasks. Set "Blocked by" on a task and it
  won't show up in Focus until the thing it's waiting on is done. Its
  card shows a small lock while it's still blocked, and Offlog won't let
  you create a loop where two tasks wait on each other forever.

### Fixed
- **Please read this one if you have ever attached a file to a task:**
  backups made before this version cannot be restored. A backup
  containing any attachment would fail to import completely — not just
  the file, the whole backup — and only said "Import failed. Please try
  again." Backups made from this version on include your attachments and
  restore properly. If you keep old backup files, make a fresh one now.
- Restoring a backup also brings back your custom field setup and tag
  colours, which used to be dropped — leaving restored tasks with custom
  values that existed but showed up nowhere.
- Automatic backups kept running on a computer that stays on for weeks.
  Previously they only happened when the app started up, so leaving
  Offlog open meant no new backups were being made, even though it still
  showed a recent backup time.
- A reminder that came due while the app was closed used to be thrown
  away if it was more than an hour old. It now still reaches you for up
  to a day.
- Removing or dragging a status column changes which column counts as
  "done" — that could silently mark a whole project's worth of tasks
  complete, or bring finished ones back as overdue. Offlog now tells you
  what will happen and asks first.
- Clearing your history now asks for confirmation.
- Offlog no longer starts a second copy of itself if you click its icon
  while it's already running in the tray.
- Deleting an attachment now actually frees up the space it was using.
- Agenda notices when the day changes while the app is left open, so
  "Overdue" and "Today" stay correct overnight.
- Sync catching up after your phone was offline for a while is much
  faster, and the app recovers on its own if it loses touch with the
  database after the computer sleeps.

## v6.2.1

### In short
No visible changes — a routine maintenance pass (internal cleanup only).

## v6.2.0

### In short
Recurring tasks can now repeat every N days, weeks or months, and daily
repeats can skip weekends. You can filter by several custom fields at once
and sort by them in List view. Search now finds tasks by an attached file's
name too.

### New
- Recurring tasks can repeat every N days/weeks/months now, not just
  every 1 — and daily repeats can be set to weekdays only, skipping
  weekends automatically.
- Filtering by a custom field now supports more than one at once — add
  as many field filters as you like and they narrow the list together.
- Custom fields can now be sorted by, not just filtered — click a
  custom field's column header in List view.
- Search now also finds tasks by an attached file's name, not just the
  task's own title, tags, notes, or checklist.

### Fixed
- The Repeat section in a task's editor was reworked for clarity and to
  fit properly on phone screens — same features, cleaner layout.
- Month view: calendar rows no longer change height as you browse
  between weeks; the "Today" button and the day-priority dots are
  positioned more consistently.

## v6.1.0

### In short
Agenda has a real Month view — see the whole month, tap any day to see
what's due and add a task straight onto it. Replaces the old Week view. You
can also skip a single occurrence of a recurring task without marking it
done.

### New
- Agenda has a real Month view now — see the whole month at a glance,
  tap any day to see what's due and add a new task straight onto that
  day. Replaces the old Week view.
- Recurring tasks can now be skipped just once — jump straight to the
  next occurrence (from the task's Repeat & reminder section) without
  marking today's as done, for the day you're not doing this one.

### Fixed
- The Month view's "Today" button moved after feedback — now on the
  right, and only shows up once you've actually navigated to a
  different month.

## v6.0.1

### In short
No visible changes — a routine maintenance pass (internal cleanup only).

## v6.0.0

### In short
You can now attach files to tasks — photos, PDFs, spreadsheets — up to 10MB
each and 10 per task, with photos shrunk automatically. Search looks inside
checklists too, and you can pick your own colour for any tag. Fixes
recurring tasks skipping past shorter months.

### New
- You can now attach files to any task — photos, PDFs, spreadsheets, and
  more. Photos are automatically shrunk down before saving so they don't
  take up much space. Each file can be up to 10MB, and a task can hold
  up to 10 attachments. (Note: HEIC photos, the default format on newer
  iPhones, aren't supported yet — please share as JPEG instead.)
- Search now also looks inside your checklists, not just task titles and
  notes — and shows you where a match was found when it isn't obvious.
- Tags already got an automatic color so the same tag always looks the
  same — you can now pick your own color for any tag instead, from
  Settings → Organize → Manage Tags.

### Fixed
- Recurring tasks due on the 29th, 30th, or 31st of the month could
  skip straight past a shorter month instead of landing on its last day.
- The sidebar could accidentally be collapsed down to a tiny icon strip
  on a phone, where that mode isn't meant to be available.

## v5.9.0

### In short
The sidebar can be collapsed to a slim icon rail and resized by dragging.
The task editor is cleaner — less-used fields now live under one "Extras"
section. The sync icon shows its status by colour, and tapping it opens
Sync settings.

### New
- The sidebar can now be collapsed to a slim icon-only rail, and resized
  by dragging its edge.
- The task detail view is cleaner: less-often-used fields (repeat,
  reminder, checklist, custom fields, related tasks, notes) are now
  tucked under one "Extras" section you open when you need it, instead
  of always taking up space.
- The sidebar's sync icon now shows its status (synced, syncing, error,
  or conflicts) through its own color — tap it to jump straight to Sync
  settings.

### Fixed
- The calendar/date picker could get visually cut off when opened
  inside the task detail view.
- The sidebar could keep a project highlighted as "current" even after
  you'd navigated away to Dashboard, Focus, or Agenda.

## v5.8.3

### In short
Fixes task history occasionally showing a "Checklist updated" note for an
edit that didn't change anything.

### Fixed
- Task history could occasionally show a confusing "Checklist updated"
  or "Custom fields updated" note for an edit that didn't actually
  change anything.

## v5.8.2

### In short
No visible changes — routine dependency updates only.

## v5.8.1

### In short
Your sync password is now stored encrypted on your device instead of in
plain text. This happens automatically — you won't need to reconnect
anything. Also fixes update notifications showing raw text, and a few small
visual issues around sync.

### New
- Your sync password is now stored encrypted on your device (Windows
  and Android), instead of in plain text. Nothing to do — this happens
  automatically and you won't need to reconnect your devices.

### Fixed
- Update notifications now show properly formatted release notes
  instead of raw text.
- The "Connect a device" screen on the PC app now explains what it
  does instead of showing a bare button.
- A couple of small visual polish fixes: the sync status badges no
  longer look stretched, and the sync button in the sidebar is less
  cluttered.

## v5.8.0

### In short
The Windows app's built-in sync engine was replaced with a much smaller,
faster one. The installer and installed app are roughly 10x smaller and
sync starts up noticeably faster. Nothing about how sync works has changed.

### New
- The Windows app's built-in sync engine has been replaced with a much
  smaller, faster one. The installer and installed app are now roughly
  10x smaller, and sync starts up noticeably faster. No change to how
  sync works or looks — pairing, syncing, and conflict resolution all
  behave the same as before.

## v5.7.10

### In short
No visible changes — internal cleanup only.

## v5.7.9

### In short
Fixes overnight reminders arriving all at once, mobile drag-and-drop
occasionally sticking, a brief flash when opening the desktop app, and an
off-screen menu in Settings.

### Fixed
- A backlog of overnight reminders could all arrive at once instead of
  spreading out.
- Dragging a task between columns on mobile could occasionally get
  stuck until the app was restarted.
- A brief flash when opening the desktop app on Windows.
- The custom field type menu in Settings could open off-screen.
- Smaller polish to the desktop installer's appearance.

## v5.7.8

### In short
No visible changes — test release only.

## v5.7.7

### In short
You can see the app's version in Settings, and updates now show a download
progress bar and let you choose when to restart — no more restarting
without asking.

### New
- See the app's current version in Settings.
- Get notified when an update is ready, with a real download progress
  bar, and choose when to restart and install it — updates no longer
  restart the app without asking.

## v5.7.6

### In short
Quiet hours: reminders due overnight now wait until morning instead of
interrupting you. Also fixes reminder times showing in the wrong
12-hour/24-hour format.

### New
- Quiet hours: reminders due overnight now wait until morning instead of
  interrupting you.

### Fixed
- Reminder times could show in the wrong 12-hour/24-hour format.

## v5.7.5

### In short
Automatic local backups, so your data has a safety copy even if something
goes wrong on your device. Changing or removing your App Lock PIN now asks
for your current PIN first.

### New
- Automatic local backups, so your data has a safety copy even if
  something goes wrong on your device.

### Fixed
- Changing or removing your App Lock PIN now asks for your current PIN
  first.
