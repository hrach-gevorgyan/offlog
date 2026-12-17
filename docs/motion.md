# Motion

Every animation comes from one of two places:

- a preset in `src/lib/motion.ts` (Svelte `in:`/`out:`, on mount and unmount), or
- a `--dur-*`/`--ease-*` token in `src/app.css` (CSS `transition` on an element that stays
  mounted).

There is no third place. A component-local `@keyframes` or a literal `220ms` is a bug: it escapes
Reduce Motion and drifts. Sanctioned exceptions: the spinner (`spin`, in app.css and
`desktop/settings/MaintenanceModal.svelte`), the lock screens' `shake` (`desktop/AppLock.svelte`,
`phone/PhoneLock.svelte`) and `check-pop` (`desktop/carddetail/ExtrasSection.svelte`).

The scale is Material 3's: https://m3.material.io/styles/motion/easing-and-duration

## Principles

Animate only when motion tells the user something: where a thing came from (panel from the edge,
menu from its button), that one thing replaced another (crossfade), that a press registered (touch
`:active`), or that work is ongoing (spinner). Default is no motion.

1. **Entering decelerates, leaving accelerates.** Movement within the screen (a pill sliding, a
   chevron rotating) uses `--ease-standard`.
2. **Exits are 0.75x the entrance.** `OUT()` in `motion.ts`; the `--dur-*-out` tokens in CSS.
3. **Duration scales with distance, at constant velocity.** That is why `panelIn` takes the
   panel's width.
4. **A new duration or curve is almost never right**; the element belongs to an existing family.

Never animate:

- **Anything being dragged.** `.card.dragging` (kanban/CardList), `.sidebar.resizing` and
  `.psheet.dragging` set `transition: none`.
- **Anything in lockstep with something un-animatable.** `.status-bar-fill`'s background switches
  in the same tick as the Android icon style and `<meta theme-color>` (`theme.ts`).
- **Decoration** on elements that change on nearly every interaction (filter chips, count badges).
- **Focus rings** (`:focus-visible` is instant), validation and error text, or autofocusing inline
  editors.

## Tokens (`src/app.css`, `:root`)

| token | value | for |
|---|---|---|
| `--ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | movement within the screen |
| `--ease-decelerate` | `cubic-bezier(0.05, 0.7, 0.1, 1)` | entering |
| `--ease-accelerate` | `cubic-bezier(0.3, 0, 0.8, 0.15)` | leaving |
| `--ease-hover` | `cubic-bezier(0, 0, 0.2, 1)` | hover/focus tint (no travel) |
| `--dur-hover` | `160ms` | hover, focus, press |
| `--dur-small` | `150ms` | popovers, menus, inline reveals |
| `--dur-medium` | `200ms` | dialogs, toasts |
| `--dur-large` | `300ms` | edge-docked panels |
| `--dur-small-out` / `-medium-out` / `-large-out` | `113ms` / `150ms` / `225ms` | CSS mirror of `OUT()` |

`motion.ts` mirrors the curves as `easeStandard`, `easeDecelerate`, `easeAccelerate`.

`--dur` (`.26s`) and `--ease` are legacy aliases; don't use them in new code. Remaining users:
the Board's `.card` and `.card-menu-wrap` (kanban/BoardCard, kanban/CardMenu), and SettingsPanel's
height animation (a literal `.28s` set from JavaScript, so it checks `prefersReducedMotion()` itself and
skips the animation under Reduce Motion).

## Enter and exit

### Directives and CSS rules

Every animated surface uses separate `in:` and `out:` directives, never `transition:` (it can't
take per-direction parameters).

In CSS, the **base rule holds the leaving values** (resting state) and the **state class holds the
entering values**:

```css
.sidebar             { transition: transform var(--dur-large-out) var(--ease-accelerate), …; }
.sidebar.mobile-open { transition: transform var(--dur-large)     var(--ease-decelerate), …; }
```

- List every animating property in **both** rules, or it snaps in one direction.
- Watch specificity: `.sidebar.mobile-open` `(0,2,0)` equals `.sidebar.resizing` and comes later,
  so it outranks the resize suppression. Comment why it is harmless (`.resize-handle` is
  `display: none` at mobile widths).
- Keep `visibility` in the lists: it flips at t=0+ in and t=1 out, keeping a closed drawer out of
  the tab order during its exit.

### Desktop presets

| element | preset / token | notes |
|---|---|---|
| Dialog, self-centered (`top/left:50%` + `translate(-50%,-50%)`) | `dialogIn`/`dialogOut` | Offset baked into every frame (Svelte's `scale` would overwrite it). 200/150ms, decelerate/accelerate, scale 0.94→1 in, 1→0.96 out. |
| Dialog centered by a flex wrapper | `centredIn`/`centredOut` | Same timings, no offset correction. |
| Scrim | `scrimIn`/`scrimOut`, 200/150ms, `easeStandard` **both ways** | A dim is a state change. Pure-black rgba (`.scrim` `.45`, phone sheets `.38`), the one sanctioned literal color. |
| Popover, menu, dropdown | `popIn`/`popOut` | `y: 4`, 150/113ms. Used by `CustomSelect`, `CalendarPicker`, `FilterBar`, `carddetail/ActionsMenu`, `kanban/CardMenu`, `SpaceManager`, phone `project/ListPane.svelte`. A ticked checkbox's check scales in at `--dur-small --ease-standard`; box fill and edge use the hover pair. |
| Inline form (add task, add status, "+" between statuses) | `formIn`/`formOut` | Grows from 0.95 in place, 150/113ms. |
| Disclosure opening in place | `transition:slide` with `revealIn`/`revealOut` | `slide` measures height; the preset carries only timing. |
| Toast | `toastIn`/`toastOut` | Rise 12px in, drop 8px out, 200/150ms. Centered with `left:50%; translateX(-50%)`, offset baked in. A toast inside the Undo stack (itself the centered, always-mounted element) uses `stackedToastIn`/`stackedToastOut`: the same rise with no offset. |
| Quick Add bar (bottom-docked) | `quickAddIn`/`quickAddOut` | Toast shape, 24px travel, 300ms. |
| GlobalSearch | `searchIn`/`searchOut` | Centered horizontally only, scale 0.94→1, 200/150ms. |
| Selection glow | `.is-selected` `::after` opacity, `--dur-small` | Never animate `box-shadow` itself. No idle pulsing. |

### Edge-docked panels

History and Recycle bin (560px); Spaces, Tags, Archived Projects and Fields managers (420px); all
in `src/lib/desktop/`. Each is
`position: fixed; top: var(--chrome-top); right: 0; bottom: 0; width: min(Npx, 100vw)`,
`box-shadow: var(--elev-3-side)`, `z-index: 402` above `.scrim`'s 400.

```svelte
<div class="scrim" in:fade={panelScrimIn(560)} out:fade={panelScrimOut(560)} …>
<div class="panel" use:trapFocus in:fly={panelIn(560)} out:fly={panelOut(560)}>
```

- **The `w` passed must equal the component's own `width: min(Npx, …)`.** Duration derives from
  `w`, so a stale value silently changes velocity. The same number feeds `exitMs.panel(w)` in the
  close handler; change all three together.
- **A panel never fades.** An opaque slab dissolving over a scrim flashes. `panelIn` passes
  `opacity: 1` (`fly` defaults to `0`).
- **The scrim uses the panel's duration**, not 200/150, so they arrive and leave as one.

The mobile sidebar drawer is a CSS `transform` on `.sidebar` / `.sidebar.mobile-open` (it stays
mounted), split into base and state rules as above.

### View and tab switching

Material *fade through*: outgoing `viewOut` 90ms accelerate; incoming `viewIn` 150ms after a 90ms
delay. Never both at full opacity.

- **Two elements mounted together share one grid cell.** `.main` is
  `display: grid; grid-template-rows: 1fr; grid-template-columns: 1fr`; each `.view-fade` takes
  `grid-row: 1; grid-column: 1`. As flex children they split the height and the survivor snaps
  (sveltejs/svelte#6642). Any new crossfading region needs **its own** grid wrapper;
  `grid-row`/`grid-column` are inert in a flex column.
- **Key only what changed.** Keying a whole branch on the project id remounts every child
  (`KanbanBoard` runs three `onMount` DB loads) and blinks unchanged controls. Key the title or the
  body, not the header.

### Swapping markup that can't be tweened

When content is replaced (the sidebar's icon rail vs its full tree), fade out, swap while
invisible, fade in, inside the container's own transition:

```css
.sidebar-top, .primary-nav { transition: opacity var(--dur-small-out) var(--ease-standard); }
.sidebar.swapping .primary-nav, .sidebar.swapping .tree-section { opacity: 0; }
```

- Use a transition, not `@keyframes` (a fresh node restarts keyframes from 0%).
- The container's geometry doesn't wait: width flips on the click, only the content is delayed.
- Under Reduce Motion, flip everything at once.

Reference: `desktop/Sidebar.svelte`'s `toggleCollapsed()`.

### Intros on a component's own root

Svelte plays no intro on an element whose own component is being created. A modal mounted by a
parent's `{#if showThing}` animates **nothing**, whatever its preset. (`.view-fade` in
`App.svelte` is fine: its `{#if}` is in the same component.) Every conditionally mounted component
gates its markup on a flag set in `onMount`:

```svelte
<script lang="ts">
  import { onMount } from 'svelte';
  // $state, or setting it never re-renders and the dialog stays hidden.
  let __introReady = $state(false);
  onMount(() => { __introReady = true; });
</script>

{#if __introReady}
  <div class="scrim" in:fade={scrimIn} out:fade={scrimOut}></div>
  <div class="panel" in:fly={panelIn(560)} out:fly={panelOut(560)}>…</div>
{/if}
```

Always-mounted components with an internal `{#if}` (`ConfirmDialog`, `UpdateModal`) already
satisfy this; don't add the flag.

To check, sample the element over a few frames. Svelte uses the Web Animations API, so
`getComputedStyle(el).animationDuration` reads `0s` even while running:

```js
const el = document.querySelector('.panel');
getComputedStyle(el).transform            // must change frame to frame
el.getAnimations()[0].effect.getTiming()  // .duration must match the preset
```

### Outros when the parent unmounts

An overlay that calls `onclose` and lets its parent unmount it has no outro: the node is gone in
the same tick. The overlay clears its intro flag (starting the outro) and delays only the call:

```js
const requestClose = closeOnBack(() => {
  __introReady = false;
  setTimeout(() => onclose?.(), exitMs.panel(560));
});
```

- `modalStack` is untouched: `history.back()` and the stack unwind run immediately, so back,
  Escape and scrim keep their semantics.
- **The delay comes from `exitMs`, never a literal.** `exitMs.small` / `.medium` / `.large` /
  `.panel(width)` mirror the `*Out` presets and are getters, so Reduce Motion (→ `0`) is read at
  close time. `exitMs.panel()` gets the panel's real width, the same as its `panelOut()`.
- `closeOnBack()` guards against double firing: at most one timer per open.
- The component must be mounted behind a per-open `{#key}` (CLAUDE.md's Layer rules), or a
  reversed outro leaves it stuck open.

The phone's `Sheet.svelte` needs no timer: `requestClose` flips its `open` flag (starting
`sheetOut`) and it calls `onclose` from `onoutroend`.

## Lists

| element | preset / token | notes |
|---|---|---|
| Board card or column | `itemIn`/`itemOut` | In: scale from 0.92, 150ms decelerate. Out: fade, 113ms accelerate. |
| Reflow (Board, List rows) | `reflow` (`animate:flip`) | 200ms standard. |
| Phone: finished task leaving a list | `collapseOut`/`collapseIn` with `{ on }` from `phone/rowMotion.ts` | Height + fade after a `--dur-large` + `--dur-small` hold; Undo grows it back. On a wrapper inside the keyed `{#each}`. Only rows marked by finish/undo animate (mark consumed on first read, lapses after 2s), so filters, search and sync remove rows at once. An emptied group (Agenda) or heading (Today) collapses with it. |

- **Rows in an already-visible list get no mount transition** (a task on the Board, a project in
  the sidebar). The only exception is the phone's finish/undo collapse.
- `animate:flip` in a toast stack is allowed only on a keyed `{#each}` with two or more items
  realistically on screen. No toast stack has that; don't add it.
- **Drag**: the dragged element tracks 1:1 with no transition; the drop indicator appears the frame
  the threshold is crossed. Drop targets may tint at `--dur-hover`. Nothing animates back into
  place.

## Phone (`src/lib/phone/`)

Same presets and tokens. A new phone animation joins a row below or doesn't exist.

### Screens and sheets

| family | preset / token | rule |
|---|---|---|
| Screen push / back | `screenIn`/`screenOut`, `{ kind: $arrival }`, 300ms standard | Shared axis X; both screens move as a pair, so no 0.75x exit. Push: new slides in from the right (edge shadow), old drifts to −24% and dims to 0.4. Back mirrors it, leaving screen on top (`z-index: 1`). `.screen` is `position: absolute; inset: 0`. No frame shows empty background. |
| Tab switch | `screenIn`/`screenOut` `kind: 'tab'` | Fade through with desktop timings: out 90ms accelerate, in 150ms decelerate after 90ms, scale .98→1. |
| Bottom sheet | `sheetIn` / `sheetOut({ from })`, scrim `scrimIn`/`scrimOut` | Travels its height + 40px, never fades. Duration from travel, bounded 200–400ms; out 0.75x accelerate. |
| Sheet drag | `.psheet` `transform --dur-medium --ease-standard`; `.psheet.dragging { transition: none }` | 1:1 while held. Released under 90px: glides back. Past it: exit starts from `from: dragY`. |
| Soft keyboard | sheets `.psheet.kbjump` (no transition), then `--dur-medium --ease-standard`; nav bar `keyboardBarIn`, + button `keyboardFabIn` | Android resizes in one step (~250ms slide). The sheet is put back and glides to its new place (resizes under 80px ignored). Nav bar and + leave at once, rise back as the keyboard goes. |
| Snackbar | `snackIn`/`snackOut` (16px rise, 200/150ms); `snackSwapIn`/`snackSwapOut` on replace | Keyed `{#each}`, not `{#if}{#key}` (a key block in an `{#if}` loses its outro). Replace: old fades in place (113ms), new settles with a 6px lift (150ms). `showError` toasts drop 16px from the top, snack timings. |
| Month change (Agenda) | `axisIn({ dir })`, 40px + fade, 200ms standard | Enters from the side of travel (forward = right); old content replaced at once; fade completes in the first third. `.month` has `overflow: hidden`. |
| Status switch (Board) | drag: `.pane` follows finger (no transition while `.dragging`), springs back `--dur-medium --ease-standard`; page: `paneIn`/`paneOut({ dir, from, gap })`, standard | Axis decided after 10px (vertical goes to page scroll, `touch-action: pan-y`); touches within 24px of a screen edge belong to Android back. Past first/last status: a third of finger travel. Release past 35% width or a ≥60px flick under 600ms: both panes move as a pair from `from`, sharing one grid cell. Duration `--dur-large` scaled to remaining travel (min `--dur-small`). Pill tap = same page from 0. No page dots. |
| Disclosure (quick-add help, new project's statuses) | `slide` with `revealIn`/`revealOut` | Opens in place. |
| Quick-add panel | `fade` with `revealIn` | Replaces the keyboard; a fade hides the jump. |

### Controls

| family | preset / token | rule |
|---|---|---|
| Tab menu | `.sel` `transform --dur-large --ease-standard`; label/icon color `--dur-medium --ease-standard`; press `scale` hover tokens | One capsule slides to the chosen tab. |
| FAB lift | `translate` `--dur-medium --ease-decelerate` up, `--dur-medium-out --ease-accelerate` down | Snackbar timings. Lift is `translate`, press is `scale`, so a press is never slowed. |
| FAB on scroll | `.fab.away`: `transform` (96px down, scale .6) + `opacity`; out `--dur-medium-out --ease-accelerate`, back `--dur-medium --ease-decelerate` | After >120px downward scroll in any vertical scroller of the screen (`fabScroll.ts`, one capturing listener in PhoneApp); back on upward scroll, list end, or new screen. Nav bar never hides. |
| Status pills, chips, switches | pills, `.p-sw`: `--dur-small --ease-standard`; chips (background, color, box-shadow): `--dur-hover --ease-hover` | A selection tint is a state change. |
| Segmented control | `.p-seg::before` `transform`, `--dur-medium --ease-standard` | One sliding indicator. Set `--n` (count) and `--i` (index) on every `.p-seg`. |
| Checkboxes (cards, rows, steps, Focus, task screen) | base `--dur-small-out --ease-accelerate`; `.on` `--dur-small --ease-decelerate` | Fill and tick pop in (tick scale .4→1 + opacity). Task finish circles (cards, list rows, task screen): `.p-loop` (phone.css, `--dur-large --ease-standard`) draws the circle closed like a pen, then fill and tick after a `--dur-large` delay; untick erases at `--dur-small-out`. Steps and Focus: plain fill. Cards and rows fill on tap, before the write; a failed write or new data reverts it. |
| Press feedback | `:active`: `scale(.98)` on cards and tiles, `--col-bg` tint on rows and buttons, `--dur-hover --ease-hover` | Every tappable has one. |
| Progress segments (Home track, Focus bar) | `background`, `--dur-medium --ease-standard` | |
| Tab reselect | `scrollTo({ top: 0, behavior: 'smooth' })`, `'auto'` under Reduce Motion | Tapping the current tab at its root scrolls to top. |
| Board pills scrolling into view | `scrollIntoView({ behavior })`, `'auto'` under Reduce Motion | |

### Home and task screen

- **Home logo mark**: in the hero, partly under its glass panel. `markIn` once per launch (module
  flag in Home.svelte): 1.2s decelerating rise from below-left, 16° turn, scale 0.84→1. The one
  deliberately long animation. Then scrolls at 0.6x the page (1:1 under Reduce Motion).
- **Home top bar** is scroll-linked: `--t` (0..1, smoothstepped over the hero's last 40px) mixes
  `--hero` to `--bg`; two title copies crossfade so it never passes through gray.
- **Task screen top bar** is sticky and state-switched: an IntersectionObserver sets `.stuck` once
  the title field is under the bar (`--surface` fill, `--border` hairline, one-line title in at
  `--dur-small --ease-decelerate`, out at `--dur-small-out --ease-accelerate`).

## Hover, focus and press

- `var(--dur-hover) var(--ease-hover)` on `background`, `color`, `box-shadow`, `opacity`,
  `border-color`, `transform`. That is the whole vocabulary. Border and background on focus may
  use the same pair. When adding one:
  - list every property changed on `:hover`/`:active`, or the missing one snaps;
  - a state class adding a border needs `border-color` in the list and
    `border: 1px solid transparent` at rest, or geometry jumps 1px;
  - a trailing extra keyword (`transform 160ms cubic-bezier(…) ease`) drops the whole declaration
    to `all 0s`.
- **Touch has no hover**: every phone tappable gets `:active` feedback.

## Loading

- **Spinner**: `.spinner` is `animation: spin .7s linear infinite`, a literal on purpose so Reduce
  Motion never freezes it. Drop `<span class="spinner"></span>` into any loading text.
- **Cold start** `{#if ready}` is a hard cut: loading screen and layout are both `100dvh`
  top-level siblings, so overlapping them makes a 200dvh document. Desktop hides it (window held
  until `revealTauriWindow()`). Android hides it with the **launch cover** (`index.html`'s
  `#launch`, enabled by `public/theme-init.js` before the stylesheet): splash color and mark,
  covering the whole screen including the status bar. After the first screen draws, `launch.ts`
  fades it (`launchOutMs()`, large step, accelerate) while the mark shrinks to 92%. Reduce Motion
  ends it at once.

## Reduce Motion

Two sources: the OS `(prefers-reduced-motion: reduce)` and the in-app Reduce motion switch
(Settings → Appearance on both shells, `shared/AppearanceSettings.svelte`).
`prefersReducedMotion()` in `theme.ts` ORs them; `motion.ts`'s `d(base)` returns `0` when true.
Zeroed, not skipped, so everything lands on its final value in one frame.

**`duration` is a getter on every object preset, never a plain field:**

```ts
export const popIn = { y: 4, get duration() { return d(DUR.small); }, easing: easeDecelerate };
```

A plain field freezes the setting at app start. Function presets (`dialogIn`, `panelIn`, …) are
safe. **Never spread a preset**: `{...revealIn, axis: 'x'}` reads the getter once and freezes it.
Add a named export instead.

CSS: a `@media (prefers-reduced-motion: reduce)` block on `:root` (OS) and `body.reduce-motion`
(in-app; `applyTheme()` in `theme.ts` toggles it from `getReduceMotion()`, `setReduceMotion()`
calls it) both zero every `--dur-*` and `--dur`.

**A literal duration escapes all of this**, including `setTimeout` (a hold waiting on an animation
must be `prefersReducedMotion() ? 0 : N`) and any `element.style.transition = '…'` set from
JavaScript.

## Tests

Under jsdom `Element.animate` is stubbed, so **an outro leaves the element mounted**. Assert
closed-ness through ARIA, as `tests/CustomSelect.test.ts` does:

```ts
const isOpen = (c: HTMLElement) => trigger(c).getAttribute('aria-expanded') === 'true';
```

Adding an `out:` and its test guard is one commit. Grep for `querySelectorAll` on classes inside
the animated element (including unscoped `document.querySelectorAll` in unrelated tests) and move
them to an ARIA attribute or state hook.

No test asserts transition parameters. Motion changes are verified by eye, in **light and dark**,
per the release checklist.

## Checklist for a new animated element

1. Does it need motion at all?
2. Which family? Use its preset or token; don't invent a duration.
3. Enter decelerates, leave accelerates, exit ≈ 0.75x.
4. Separate `in:`/`out:`, or split base/state CSS rules with every property in both.
5. `duration` is a getter or the transition is a function; nothing spread; any `setTimeout` on a
   transition reads `exitMs`.
6. Two elements briefly mounted together share a grid cell.
7. If a parent unmounts it, gate it on `__introReady` and delay its `onclose` call by `exitMs`.
8. Added an `out:`? Fix DOM-presence assertions in the same commit.
9. New motion token → `:root`, both Reduce Motion blocks in app.css, and the table above.
10. `npm run build` warning-free, `npm run check`, `npm test`, judged by exit code. Then look at it
    in both themes.
