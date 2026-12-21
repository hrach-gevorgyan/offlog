# Offlog — Escaped Bugs

Every bug the owner or a user hit, after it passed our checks. One row each, written in the same
commit as the fix. The point is the last column: what now catches that **kind** of bug, so it
cannot escape a second time. The deep audit ([maintenance.md](maintenance.md)) hunts every class
below across the whole app, not just where it was first seen.

## Classes

| class | what it looks like | what catches it now |
|---|---|---|
| **Touch only** | A control that only appears on hover, so a phone or touch screen can't reach it | Deep audit dimension 7; Kanban touch tests |
| **Layout edge** | Clipping, overlap, empty space, misalignment at one size, one theme or one text length | Scenario sweep with `scripts/audit-shots.js` (dimensions 5, 6) |
| **Stuck state** | An animation or drag leaves something faded, offset or open | Dimension 8; tests assert the state after drop and close |
| **Layer race** | Opening one thing while another closes, or close-reopen too fast | `closeOnBack()` `{#key}` rule in `rules.test.ts`; dimension 7 |
| **Time rollover** | Wrong once the app stays open past midnight or a week, or across DST | Dimension 4; tests with a faked clock |
| **Android lifecycle** | Rotation, sleep, font size, first launch or process death breaks a screen or a reminder | Dimension 14; owner's device round |
| **Wording** | Raw data, inconsistent names or unclear copy shown to a person | Dimension 10; wording rules in `rules.test.ts` |
| **Data path** | A merge, restore, conflict or retention path that loses or misfiles data | Dimensions 1 and 2; `db.test.ts`, `replication.test.ts`, `backupRestore.test.ts` |
| **Platform glue** | The Windows app behaving like a web page, scrollbars, title bar, packaging | Dimension 15; desktop CI release build |
| **Test blind spot** | A test environment that hides a real problem (warnings, leaked sync, a sweep setting that does nothing) | Vitest run must print no warnings; `audit-shots.js --self-test` (maintenance Phase 0) |
| **Typed text lost** | A way out of an open editor drops what was typed, or overwrites what synced in meanwhile | `CardDetail.test.ts` (every exit), `taskMerge.test.ts` |
| **No way back** | Something is moved, changed or removed with no Undo and no question, on one shell or both | Undo tests per surface; dimension 7 |
| **Acts twice** | A double click, a late tap or a retry does the same thing again | `finishOnce.test.ts`, `notificationsActions.test.ts` |
| **False status** | The app says something that isn't so: a count, a lock, a failure, a sync state | `DashboardView.test.ts` totals, `lockGate.test.ts`; sweep reports every error shown |
| **Silent to assistive tech** | Something looks selected, changed or gone, but a keyboard or screen reader user can't tell | `Toasts`, `CustomSelect` and `CalendarPicker` tests; dimension 9 |
| **Setting ignored** | A default or setting doesn't reach a screen, or start-up reads it in the wrong order | Start-up order test in `config.test.ts`; dimension 11 |
| **Wrong key target** | Enter, Escape or a click acts on something other than what the person is using | `keyIsFor()` for window-level dialog keys; `ConfirmDialog.test.ts`, `App.test.ts` |
| **Lost place** | Going back or finishing something drops the scroll position or keyboard place | `keepScroll.test.ts`; dimensions 6 and 9 |
| **Form ends early** | Moving inside a form (Tab, a color, an icon) closes or saves it | Forms save on leaving the whole form (`focusout` + `relatedTarget`); `NewProjectForm.test.ts`, `SpaceManager.test.ts` |
| **Drop lands elsewhere** | A drag ends somewhere other than where the marker showed | `indexAt()` in `boardDrag.svelte.ts`; `boardDrag.test.ts` |
| **Never retried** | Something fails or is used once and isn't tried again until a restart | Plugin stand-ins that follow the real plugin's rules (`discoveryWatch.test.ts`) |
| **Protection gap** | A lock, code or hidden name covers one way in or out but not all | `lockGate`, `discoveryWatch`, `layout` (window commands) tests, `lan_server.rs`; dimension 16 |

## Ledger

Newest first. "Missed because" is honest: which check should have seen it and why it didn't.

| date | what was seen | class | missed because | now caught by |
|---|---|---|---|---|
| 2026-12-20 | Quick Add's More details did nothing with no title typed, and said nothing | Silent control | Disabled buttons were judged by the rule, never tapped empty | `shared/needsInput.ts` on every field-gated button; `needsInput.test.ts` |
| 2026-12-20 | The Add a step field's focus ring was cut off at the card's corners | Layout edge | A square ring inside a rounded, clipping card; focus states never rendered | Ring takes the card's radius in `Steps.svelte` |
| 2026-12-20 | On the phone's project header, tapping ⋯ often hit the Board/List switch under it | Layout edge | The switch's enlarged tap area reached up toward ⋯; tap areas were never measured, only looked at | Switch moved beside ⋯ on the title row; `PhoneProject.test.ts` |
| 2026-12-20 | Tapping a phone settings row flashed Android's blue, and a two-line switch shaded only its first line | Layout edge | The tap color was turned off only for buttons; rows checked with a mouse, never a finger | `html` rule in `app.css`; `rowTaps.test.ts` |
| 2026-12-21 | PC Appearance and Sync switches sat above their row's middle, with a wide gap before each explanation | Layout edge | Hints were siblings under the row; alignment was judged by eye, never measured | Hints moved into `set-text`; every row measured centered within 1px |
| 2026-12-21 | The PC also started on Sunday with a 12-hour clock: Windows' format was Monday, 24-hour, its display language English (US) | Setting ignored | The Android fix was never checked on the PC, whose WebView also reads only the language | `region.rs` reads the Regional format; `deviceRegion.test.ts` |
| 2026-12-21 | Still Sunday after that fix: the phone's Monday was Samsung Calendar's own setting, and the language was English (US) | Setting ignored | The fix trusted the language's region; the owner's Monday lived in an app no one else can read | The time zone's country decides when no Regional preference is set (`RegionPlugin.java`) |
| 2026-12-20 | A phone set to Monday first showed weeks from Sunday on a fresh install | Setting ignored | The default came from the WebView's language, which never sees Android's Regional preferences; tests ran only in Node's locale | `RegionPlugin.java` reads the phone's setting; `deviceRegion.test.ts` |
| 2026-12-17 | The phone stayed Offline beside the PC after its address changed; "Look again" never found it | Never retried | The plugin stand-in in tests answered every search; the real plugin ignores a second one until closed | Stand-in follows the plugin's rule; `discoveryWatch.test.ts` searches twice; `pluginPatches.test.ts` |
| 2026-12-17 | Enter typed for something else (the PIN, Quick Add) answered Yes to an open delete question | Wrong key target | Each dialog's window-level Enter was tested alone, never with another layer over it | `keyIsFor()` in `focusTrap.ts`; `ConfirmDialog.test.ts`, `App.test.ts` |
| 2026-12-14 | Bottom sheets could throw an error on swipe start | Platform glue | Older jsdom never threw for an inactive pointer | Guard like its peers; jsdom 31.3 now throws in tests |
| 2026-12-14 | Many simultaneous task reads each opened a database feed | Test blind spot | Warning in the test output was accepted as noise | Test in `db.test.ts`; warning-free test run is a gate |
| 2026-12-11 | A dragged card stayed faded after the drop | Stuck state | Drag state held in a deep `$state` proxy; no test looked after drop | `KanbanBoard.test.ts` drop assertions |
| 2026-12-11 | Card and status buttons invisible on touch screens | Touch only | Hover rule order hid them; only checked with a mouse | CSS-order test in `KanbanBoard.test.ts` |
| 2026-12-09 | Reminders didn't wake a sleeping phone | Android lifecycle | Only tested with the screen on | Exact alarm path; owner's device round checks sleep |
| 2026-12-09 | First-launch page looped on an update check | Android lifecycle | Only tested on an existing install | `firstLaunch.test.ts`; fresh-install case in the device round |
| 2026-12-09 | A conflict showed raw field data | Wording | No check of conflict copy | Conflict view names fields in plain words |
| 2026-12-07 | Lock screen Enter, card menu, Settings and phone Focus issues in the 7.3.0 test round | Layout edge | Found only by hand on the device | Scenario sweep covers these screens |
| 2026-12-07 | The clock became unreadable when the phone turned | Android lifecycle | Landscape never checked | Landscape in the scenario matrix |
| 2026-12-07 | Title bar search overlapped its neighbors | Layout edge | One window width checked | Desktop widths in the scenario matrix |
| 2026-12-07 | The Windows app selected text and dragged like a web page | Platform glue | Checked in the browser, not the PC app | Dimension 15 |
| 2026-12-05 | The selected pill's ring clipped in scrolling chip rows | Layout edge | Clipping not measured | Sweep's clipped-content report |
| 2026-11-30 | Recycle bin animated at the wrong width | Stuck state | Animation read from a size before layout | Dimension 8 |
| 2026-10-14 | Agenda's "This week" didn't move on with the app left open | Time rollover | No test crossed a week boundary while open | Dimension 4 with a faked clock |
| 2026-10-14 | A layer opened while another closed shut itself | Layer race | Fast close-reopen not tested | `{#key}` rule in `rules.test.ts` |
| 2026-10-13 | Changing the system font size lost the open screen | Android lifecycle | Config changes never tried | Dimension 14 |
| 2026-10-13 | Home's weekly line hid behind the + button | Layout edge | One phone size checked | Phone sizes in the scenario matrix |
