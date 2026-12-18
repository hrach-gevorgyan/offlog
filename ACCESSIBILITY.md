# Accessibility

Offlog should work with a keyboard, a screen reader, larger text or less
motion. This page lists what works, what doesn't yet, and how to report a
barrier. It covers the Windows app, the Android app, and the web version
you build yourself.

## What works today

**Seeing**
- High contrast, under Settings → Appearance on both apps.
- Dark mode, or follow the system's light/dark setting.
- On Android, the app follows the system font size.

**Motion and transparency** (Settings → Appearance)
- Reduce motion turns animations off. The system's "reduce motion" setting
  does the same, with or without the switch.
- Reduce transparency makes see-through glass panels solid.

**Keyboard**
- Everything clickable is a real button, so Tab reaches it.
- Keyboard focus always shows a visible ring.
- Escape closes every window, panel and menu.
- On the Board, a task's menu has "Move to" for changing status without
  dragging.
- Statuses reorder without dragging: on Windows, a status's pen button
  shows Move left and Move right; on Android, its menu has Move up and
  Move down.
- A task's menu has Move up and Move down within its status, on both
  apps; spaces have the same in their settings.
- A task's steps move up and down with Alt+↑/↓ on both apps.

**Screen readers**
- Icon-only buttons have a spoken label.
- Undo messages ("Deleted …", "Finished …") and errors are announced.

**How it's kept that way**
- Automated checks (axe) run in the test suite on the lock screens,
  dialogs, Quick Add, the Board and the phone's Focus. They can't judge
  color contrast or touch-target size (the test browser draws nothing), so
  those are checked by hand in both themes.
- The CI build fails on any accessibility warning.

## Known limitations

- **Not yet tested end to end with a screen reader** (NVDA, Narrator or
  TalkBack). The labels are there, but real use may show gaps.

## Tell me about a barrier

Open an [issue](https://github.com/hrach-gevorgyan/offlog/issues/new?template=bug_report.md)
starting the title with **Accessibility:**. Say what you were trying to do,
which app and version, and any assistive technology you use. Barriers are
treated as bugs, not feature requests.
