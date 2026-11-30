# Motion

Every animation in this project comes from one of two places: a preset in
`src/lib/motion.ts` (Svelte `in:`/`out:` directives, mount and unmount) or a
`--dur-*`/`--ease-*` token in `src/app.css` (CSS `transition`, state changes on
an element that stays mounted). There is no third place. A component-local
`@keyframes` or a literal `220ms` in a rule is a bug — it escapes Reduce Motion
and it drifts. Existing exceptions: the spinner (`spin`, in app.css and
`desktop/SettingsPanel.svelte`), the lock screens' `shake`
(`desktop/AppLock.svelte`, `phone/PhoneLock.svelte`) and CardDetail's
`check-pop`.

The system is Material 3's easing and duration scale.
https://m3.material.io/styles/motion/easing-and-duration

## Should this animate at all?

Animate when the motion carries information the static frame does not:

- **Where it came from.** A panel from the right edge, a menu from its button,
  a toast from below. The path is the explanation.
- **That one thing became another.** A crossfade says "this replaced that".
  A hard cut says "the screen was repainted".
- **That the app registered a press.** On touch there is no hover, so a
  `:active` scale is the only feedback before the result lands.
- **That something is still working.** A spinner.

Do not animate:

- **Anything the user is dragging.** `.card.dragging` and `.sidebar.resizing`
  both set `transition: none` deliberately; a transition here lags the cursor.
- **Anything that must stay in lockstep with something un-animatable.**
  `.status-bar-fill`'s background is switched by `theme.ts` in the same tick as
  the Android native icon style and `<meta theme-color>`. Animating the one
  that can animate desynchronises all three.
- **Decoration.** Motion on an element that changes on nearly every
  interaction (a filter chip, a count badge) adds up to visual noise, not polish.
  Frequency is an argument *against*, not for.

When in doubt the default is no motion. An un-animated element is plain; a
badly-animated one is broken.

## The three rules

1. **Entering decelerates, leaving accelerates.** `--ease-decelerate` arrives
   and settles; `--ease-accelerate` gets out of the way. Anything moving
   *within* the screen (a pill sliding, a chevron rotating) uses
   `--ease-standard`. One curve for both directions is what makes motion read
   as mechanical.
2. **Exits are 0.75x the entrance.** An arrival is worth watching; a dismissal
   is something the user already decided on. `motion.ts` computes this with
   `OUT()`; CSS gets it from the `--dur-*-out` tokens.
3. **Duration scales with distance, at constant velocity.** A 560px panel at
   300ms moves 33% faster than a 420px panel at 300ms — that is the rule being
   broken, not followed. `panelIn` takes the panel's width for exactly
   this reason.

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
| `--dur-small-out` / `--dur-medium-out` / `--dur-large-out` | `113ms` / `150ms` / `225ms` | the CSS mirror of `OUT()` — see *Asymmetry* below |

`--dur` (`.26s`) and `--ease` are legacy aliases. Do not use them in new code.
Remaining users: KanbanBoard's `.card`, and SettingsPanel's height animation (a
literal `.28s` set from JavaScript, which escapes Reduce Motion).

A new duration or curve is almost never the answer. If nothing in the table
fits, the element probably belongs to a family that already exists.

## What each thing gets

### Selection glow
`.is-selected` (app.css) draws its accent glow once on `::after`; only that
layer's opacity may animate (`--dur-small`), never `box-shadow` itself, which
repaints every frame. No idle pulsing or breathing. Under Reduce Motion the glow
simply appears.

### Dialogs and modals
`dialogIn`/`dialogOut` when the dialog centres itself with
`top:50%; left:50%; transform: translate(-50%,-50%)` — the offset is baked into
every frame, because Svelte's built-in `scale` would overwrite it mid-animation.
`centredIn`/`centredOut` when a flex wrapper does the centring, so no
correction is needed. 200ms in / 150ms out, decelerate / accelerate, scale
0.94→1.

The scrim behind it: `scrimIn`/`scrimOut`, 200/150ms, `easeStandard` **both
ways** — a dim is a change of state, not an arrival from somewhere. Its
background is pure-black rgba (`.scrim` in app.css, `.45`; phone sheets
`.38`), the one sanctioned literal colour.

Every modal closes on Escape (accessibility rule, not a motion one), and every
component calling `closeOnBack()` must be mounted behind a `{#key}` that
changes on each real open. See `modalStack.ts` — a close-then-reopen inside the
outro revives the same instance with a spent `requestClose`, and it is
permanently stuck open.

### Edge-docked panels
The desktop's History (560px), Recycle bin (480px), and the Spaces, Tags,
Archived Projects and Fields managers (420px), all in `src/lib/desktop/`. All are
`position: fixed; top:0; right:0; bottom:0; width: min(Npx, 100vw)` with a
`-8px 0 32px` shadow, at `z-index: 402` above the shared `.scrim`'s 400.

Use `panelIn(w)`/`panelOut(w)` with `fly`, and `panelScrimIn(w)`/
`panelScrimOut(w)` with `fade`, passing the panel's own width:

```svelte
<div class="scrim" in:fade={panelScrimIn(560)} out:fade={panelScrimOut(560)} …>
<div class="panel" use:trapFocus in:fly={panelIn(560)} out:fly={panelOut(560)}>
```

Two rules with teeth:

- **The `w` you pass must equal the `width: min(Npx, …)` in that component's
  own `.panel` rule.** Travel is a percentage of the element, so a mismatch
  cannot leave the panel half on screen — but the *duration* is derived from
  `w`, so a stale value silently changes velocity. The same number also feeds
  `exitMs.panel(w)` in the component's close handler; change all three
  together.
- **A panel never fades.** An opaque `--surface` slab cross-dissolving over a
  scrim is a brightening flash, worst in light theme. `panelIn` passes
  `opacity: 1`, because `fly` defaults `opacity: 0` when you omit the key.

The scrim uses the panel's duration, not the generic 200/150. One arrival, one
departure — a scrim that finishes 100ms early visibly detaches from the surface
it belongs to.

The mobile sidebar drawer is the odd one out: it is a CSS `transform` on
`.sidebar` / `.sidebar.mobile-open`, not a Svelte transition, because it must
survive being permanently mounted. It follows the same rules through the split
described under *Asymmetry*.

### Board cards, columns and inline forms
`itemIn`/`itemOut`: a card or column arriving scales up from 0.92 over
150ms (decelerate); leaving fades over 113ms (accelerate). `reflow` is the
`animate:flip` that slides the rest into place, 200ms standard; the List
view's rows use it too. `formIn`/`formOut` grow an inline form (add a task,
add a status, the "+" between statuses) from 0.95 in place, 150/113ms. All
are presets with duration getters, so Reduce motion zeroes them.

### Popovers, menus, dropdowns
`popIn`/`popOut` — `y: 4`, 150/113ms. Short travel, short duration; they appear
next to the control that opened them and the origin is already obvious from
position. Used by `CustomSelect`, `CalendarPicker`, `FilterBar`, `CardDetail`,
`KanbanBoard`, `SpaceManager`, and the phone's `project/ListPane.svelte`.
Inside a menu, a ticked checkbox's check scales in over `--dur-small`
(`--ease-standard`); the box's fill and edge use the hover pair.

### Toasts and transient feedback
`toastIn`/`toastOut` rise 12px in and drop 8px out, 200/150ms; they are centred with
`left:50%; transform: translateX(-50%)`, so the offset is baked into each frame
like the dialogs. `quickAddIn`/`quickAddOut` are the same shape with 24px of
travel at 300ms, for the bottom-docked Quick Add bar. `searchIn`/`searchOut`
are GlobalSearch's: centred horizontally only, scale 0.94→1, 200/150ms.

The phone snackbar and bottom sheets are covered under *Phone* below.

Reflow within a stack (`animate:flip`) is legal only on a keyed `{#each}` and
only when two or more items are realistically on screen at once. Today they are
not; do not add it speculatively.

### View and tab switching
Material's *fade through*: the outgoing view leaves at 90ms on accelerate
(`viewOut`), the incoming one enters at 150ms after a 90ms delay (`viewIn`), so
the two are never both at full opacity. Not a cross-dissolve.

**Both views are mounted together for that overlap, so they must share one CSS
grid cell.** `.main` is `display: grid; grid-template-rows: 1fr;
grid-template-columns: 1fr` and each `.view-fade` takes `grid-row: 1;
grid-column: 1`. As flex children they split the height and the survivor snaps
to full size when the other unmounts (sveltejs/svelte#6642).

This is the single most common way to get view motion wrong. Any new
crossfading region needs **its own** grid wrapper — `grid-row`/`grid-column`
are inert inside a flex column, so "put it in `.view-fade`" is not stacking, it
is height-splitting with extra steps.

Do not key a region wider than the thing that actually changed. Keying a whole
branch on the active project id remounts every child in it: `KanbanBoard` alone
runs four `onMount` DB loads, on the app's most frequent navigation, and the
search button and view toggle blink for no reason. Key the title, or the body —
not the header that contains controls whose state did not change.

### Phone (`src/lib/phone/`)
Material 3 motion, from the same presets and tokens as everything else. One
row per family; a new phone animation joins one of these or does not exist.

| family | preset / token | rule it follows |
|---|---|---|
| Screen push / back | `screenIn` + `screenOut`, `{ kind: $arrival }`, 300ms standard | Shared axis X. Both screens move as one pair, so the exit is *not* 0.75x here: push slides the new screen in from the right edge (with an edge shadow) while the old drifts to −24% and dims to 0.4; back is the mirror, the leaving screen on top (`z-index: 1` in its frames). Both stay mounted for the overlap; `.screen` is `position: absolute; inset: 0`, so they stack without a grid. No frame shows empty background. |
| Tab switch | `screenIn`/`screenOut` `kind: 'tab'` | Fade through, the desktop `viewIn`/`viewOut` timings: old out in 90ms accelerate, new in 150ms decelerate after a 90ms hold, scale .98→1. |
| Nav bar indicator | `pillIn` (200ms standard); label/icon colour `--dur-medium --ease-standard` | Grows from its centre only on a real tab switch (`$arrival === 'tab'`), never on a re-render. |
| Bottom sheet | `sheetIn` / `sheetOut({ from })`, scrim `scrimIn`/`scrimOut` | Travels its own height + 40px (shadow), never fades (an opaque slab dissolving over the scrim flashes). Duration from travel like an edge panel, bounded 200–400ms; out is 0.75x on accelerate. |
| Sheet drag | `.psheet` `transition: transform --dur-medium --ease-standard`, `.psheet.dragging { transition: none }` | Follows the finger 1:1 while held. Let go short of 90px: glides back. Past it: the exit starts from the dragged offset (`from: dragY`), no jump back to the top. |
| Soft keyboard | sheets: `.psheet.kbjump` (no transition) then back to `--dur-large --ease-standard`; nav bar `keyboardBarIn`, + button `keyboardFabIn` | Android resizes the window in one step while the keyboard slides (~250ms). A sheet is put back where it was and glides to its new place, so it rides up and down with the keyboard (resizes under 80px are ignored). The nav bar and + leave at once (the keyboard covers them) and rise back in as it goes down. |
| Snackbar | `snackIn`/`snackOut` (16px rise, 200/150ms); `snackSwapIn`/`snackSwapOut` when one replaces another | A keyed `{#each}`, not `{#if}{#key}` — a key block inside an `{#if}` loses its outro when the `{#if}` closes. A replacement does not rise from the edge again: the old fades in place (113ms), the new settles with a 6px lift (150ms). `showError` toasts drop 16px from the top with the snack timings. |
| FAB lift | `translate` `--dur-medium --ease-decelerate` up, `--dur-medium-out --ease-accelerate` down | Moves with the snackbar's own timings. Lift is `translate`, press is `scale` — separate properties, so a press is never slowed to the lift's pace. |
| FAB on scroll | `.fab.away`: `transform` (96px down, scale .6) + `opacity`, `--dur-medium-out --ease-accelerate` out, `--dur-medium --ease-decelerate` back | After more than 120px of downward scroll in any vertical scroller of the current screen (`fabScroll.ts`, one capturing listener in PhoneApp), back on any upward scroll, at the end of the list, or on a new screen. The nav bar never hides. |
| Tab reselect | `scrollTo({ top: 0, behavior: 'smooth' })`, `'auto'` under Reduce Motion | Tapping the current tab at its root returns that screen to its top. |
| Month change (Agenda) | `axisIn({ dir })` — 40px + fade, 200ms standard | Content enters from the side of travel (forward = from the right); the old content is replaced at once, so the fade completes in the first third (a full-length fade reads as a blank frame). The container clips (`.month` has `overflow: hidden`). |
| Status switch (Board) | drag: `.pane` follows the finger (no transition while `.dragging`), springs back on `--dur-medium --ease-standard`; page: `paneIn`/`paneOut({ dir, from, gap })`, standard curve | A pager. The axis is decided after 10px (vertical is left to the page scroll via `touch-action: pan-y`); touches starting within 24px of either screen edge belong to the Android back gesture. Past the first or last status the pane gives a third of the finger's travel. Let go past 35% of the width, or a ≥60px flick under 600ms, and both panes move as one pair from where the finger left them (`from`): the old one out toward the side of travel, the new one beside it, sharing one cell of a grid — no blank frame. Duration is `--dur-large` scaled to the travel still to go (at least `--dur-small`). A pill tap is the same page from 0. No page dots: the selected pill shows position. |
| Status pills, chips, switches | `--dur-small --ease-standard` (pills, `.p-sw`); `--dur-hover --ease-hover` (chips: background, colour, box-shadow) | A selection tint is a state change, not travel. |
| Segmented control | `.p-seg::before`, `transform` at `--dur-medium --ease-standard` | One indicator slides between segments. Set `--n` (count) and `--i` (selected index) on every `.p-seg`. |
| Checkboxes (cards, rows, steps, Focus, task screen) | base rule `--dur-small-out --ease-accelerate`, `.on` rule `--dur-small --ease-decelerate` | Fill and tick pop in (tick scale .4→1 with opacity), leave faster. On task finish circles (cards, list rows, task screen) a loop stroke (`.p-loop` in phone.css, `--dur-large --ease-standard`) first draws the circle closed, overlapping its start like a pen, and the fill and tick follow after a `--dur-large` delay; unticking erases it at `--dur-small-out`. Steps and Focus keep the plain fill. Cards and list rows fill on the tap, before the write lands; a failed write or the next data puts it back. |
| Finished task leaving a list | `collapseOut` / `collapseIn` with `{ on }` from `phone/rowMotion.ts` | Height + fade collapse after a `--dur-large` + `--dur-small` hold (the loop and then the fill are seen first); Undo grows it back. On a wrapper inside the list's keyed `{#each}`; only rows marked by a finish/undo animate, so filters, search and sync still remove rows at once. A group (Agenda) or heading (Today) that empties with it collapses as one. |
| Disclosure (quick-add help, new project's statuses) | `slide` with `revealIn`/`revealOut` | Opens in place. |
| Quick-add panel | `fade` with `revealIn` | It replaces the keyboard, so the layout already jumps; a fade hides the swap, travel would fight it. |
| Press feedback | `:active` — `scale(.98)` on cards and tiles, a `--col-bg` tint on rows and buttons — at `--dur-hover --ease-hover` | Touch has no hover. Every tappable has one. |
| Progress segments (Home track, Focus bar) | `background` at `--dur-medium --ease-standard` | |
| Board pills scrolling into view | `scrollIntoView({ behavior })`, `'auto'` under Reduce Motion | Smooth scrolling is motion the tokens cannot reach. |

Home's logo mark sits in the hero, partly under its glass panel, and enters
once per app launch (a module flag in Home.svelte; later Home mounts show it
at rest) with `markIn` — a 1.2s decelerating rise from below-left with a 16°
turn and a 0.84→1 scale, the one deliberately long animation, decorative only.
It then scrolls at 0.6x the page.

Home's top bar is **scroll-linked, not timed**: `--t` (0..1, smoothstepped
across the hero's last 40px) mixes the bar from `--hero` to `--bg`, and two
copies of the title crossfade so it never passes through grey. It follows the
finger; stop halfway and it stays halfway. Under Reduce Motion the watermark
scrolls 1:1 instead of at 0.6x.

The task screen's top bar is sticky and **state-switched, not scroll-linked**:
an IntersectionObserver flips `.stuck` once the title field is under the bar,
which fills it with `--surface` plus a `--border` hairline and fades the
one-line title in (`--dur-small --ease-decelerate`; back out at
`--dur-small-out --ease-accelerate`). Tokens only, so Reduce Motion makes it
a cut.

### List items appearing and disappearing
`revealIn`/`revealOut` with `transition:slide` for a disclosure section opening
in place (`slide` measures its own height, so the preset carries only timing).

Never spread a preset to vary one field: `{...revealIn, axis: 'x'}` evaluates
the `duration` getter and copies the value, which is exactly the freeze the
getter exists to prevent. Add a named export instead.

Rows inside an already-visible list (a task appearing on the Board, a project in
the sidebar) get **no** mount transition. Twenty rows each running their own
intro is a shimmer, not an arrival. The one exception is the phone's
finish/undo collapse (`collapseOut`/`collapseIn`, see *Phone*), gated per row
by `phone/rowMotion.ts`: a mark set by the finish or Undo is consumed by the
first read and lapses after 2s, so only that row animates.

### Forms and inputs
Focus rings do not animate — `:focus-visible` in `app.css` is instant on
purpose, because a delayed ring reads as lag. Border and background on focus
may use `--dur-hover var(--ease-hover)`. Validation and error text appears
instantly; a message that fades in has already been missed. Inline editors that
autofocus are exempt from the a11y-autofocus warning and get no motion of their
own.

### Hover and focus
`var(--dur-hover) var(--ease-hover)` on `background`, `color`, `box-shadow`,
`opacity`, `border-color`, `transform`. That is the whole vocabulary; over 200
rules use it, and consistency across them matters far more than any individual
value.

Three things to check when you add one:

- **List every property you change on `:hover`/`:active`.** A `box-shadow` that
  appears on hover but is missing from the transition list snaps while the
  background fades.
- **A state class that adds a border needs `border-color` in the list and a
  `border: 1px solid transparent` at rest**, or the element's geometry jumps
  1px while its colours fade.
- **A trailing extra keyword kills the whole declaration.**
  `transform 160ms cubic-bezier(…) ease` is two easing functions where the
  grammar allows one; CSS drops the entire comma-separated value, every item in
  it, and falls back to `all 0s`. It looks like a typo and behaves like a
  deleted rule.

Touch has no hover. On the phone shell every tappable gets `:active` feedback
(`scale(.98)` on cards and tiles, a tint on rows and buttons, see *Phone*);
otherwise the app gives zero feedback until the result lands.

### Drag and drop
Suppress motion outright while a drag is live: `.card.dragging` and
`.sidebar.resizing` both set `transition: none`. The dragged element must track
the pointer 1:1; anything else reads as lag, and the drop indicator must appear
in the frame the pointer crosses the threshold. Drop *targets* may tint at
`--dur-hover`. Nothing animates its way back into place afterwards.

### Loading and progress
`.spinner` in `app.css` is `animation: spin .7s linear infinite`, a literal
rather than a token, **deliberately** — a frozen spinner reads as a hang, so
Reduce Motion must not zero it. It is one of the sanctioned exceptions listed at
the top of this file; drop `<span class="spinner"></span>` into any loading-text
container as-is.

The cold-start `{#if ready}` swap is a hard cut and stays one: the loading
screen and the layout are both `100dvh` top-level siblings with no shared
stacking container, so overlapping them gives a 200dvh document and a
scrollbar for the duration. On desktop this is invisible anyway — the Tauri
window is held hidden until `revealTauriWindow()`.

On Android the cut is hidden by the **launch cover** (`index.html`'s
`#launch`, switched on by `public/theme-init.js` before the stylesheet
loads): the splash's colour and mark at the splash icon's size, fixed over
the whole screen including the status bar. Once the first real screen is
drawn, `launch.ts` fades it out (`launchOutMs()`, the large step, accelerate
easing) while the mark shrinks to 92%, so the splash flows into the app
instead of cutting. Reduce Motion ends it at once.

## Transitions do not run on a component's own root elements

Svelte does not play an intro transition on an element when the element's own
component is the thing being created. A modal mounted by a parent's
`{#if showThing}` therefore animates **nothing**, no matter how its preset is
written. This is not a tuning problem and no duration or easing change will
reveal it -- the transition simply never starts. `.view-fade` in `App.svelte`
is unaffected because its `{#if}` lives in the same component as the element.

The fix, in every conditionally-mounted component:

```svelte
<script>
  import { onMount } from 'svelte';
  let __introReady = false;
  onMount(() => { __introReady = true; });
</script>

{#if __introReady}
  <div class="scrim" in:fade={scrimIn} out:fade={scrimOut}></div>
  <div class="panel" in:fly={panelIn(560)} out:fly={panelOut(560)}>…</div>
{/if}
```

The element is now created by an update *inside* the component, which Svelte
does animate.

A component that is always mounted and guards its own markup with an internal
`{#if}` -- `ConfirmDialog`, `UpdateModal` -- already satisfies this and must
not be given the flag.

**How to check, rather than trusting the preset.** Open the thing and sample
the element for a few frames:

```js
const el = document.querySelector('.panel');
getComputedStyle(el).transform            // must change frame to frame
el.getAnimations()[0].effect.getTiming()  // .duration must match the preset
```

A static `transform` with zero animations means the transition is not running.

**Do not read `getComputedStyle(el).animationDuration`.** Svelte drives these
through the Web Animations API (`element.animate()`), not a CSS `animation:`
property, so that field reads `0s` on a transition that is running perfectly --
the entry in `getAnimations()` is an `Animation`, not a `CSSAnimation`. Sample
the transform, or read the timing off the animation object as above.

**Exits are a separate problem**, with its own fix -- when the parent sets its
flag false the component is destroyed immediately, so an internal `{#if}`
cannot hold the element long enough to play an outro. The component has to
delay its own `close` dispatch instead: see
*A parent's `{#if}` destroys the outro* below.

## Reduce Motion

Two independent sources, and both must be handled:

- **The OS setting**, `(prefers-reduced-motion: reduce)`.
- **The in-app override**, the Reduce motion switch (Settings → Appearance
  on both shells, rendered by
  `shared/AppearanceSettings.svelte`), which the OS query cannot see.

`prefersReducedMotion()` in `theme.ts` ORs them, and `motion.ts`'s
`d(base)` returns `0` when it is true. Zeroed, not skipped — opacity and
position still land on their final values in one frame, so nothing is left
half-animated.

**`duration` is a getter on every object preset, never a plain field.**

```ts
export const popIn = { y: 4, get duration() { return d(DUR.small); }, easing: easeDecelerate };
```

Evaluating `d()` once at module load freezes Reduce Motion at whatever it was
when the app started; toggling the setting then does nothing until a reload,
and the accessibility feature is silently dead. Function-shaped transitions
(`dialogIn`, `panelIn`, …) are safe for the same reason — they call `d()`
when the transition starts. A spread of a preset is **not** safe: it reads the
getter and copies the number.

The CSS half is covered by tokens, not by `d()`: a
`@media (prefers-reduced-motion: reduce)` block on `:root` handles the OS
setting with no JavaScript at all, and `body.reduce-motion` handles the
in-app override: `applyTheme()` in `theme.ts` toggles that class from
`getReduceMotion()`, and `setReduceMotion()` calls it. Both zero every
`--dur-*`. Because every animated rule already reads a token, this
reaches all of them without touching a single rule.

**A duration written as a literal escapes all of this.** That includes
`setTimeout` — a hold that waits for an animation must be
`prefersReducedMotion() ? 0 : N`, or the setting makes the interaction *worse*:
N milliseconds of nothing happening, then a snap. It also includes any
`element.style.transition = '…'` set from JavaScript, where the token override
cannot reach.

## Asymmetry: `in:` and `out:`, and the CSS equivalent

Svelte cannot give one `transition:` directive different parameters per
direction. Rule 1 and rule 2 both require asymmetry, so **every animated
surface uses separate `in:` and `out:` directives**, never `transition:`.

CSS has the same limitation and no equivalent syntax. Split the rule instead:
the **base rule holds the leaving values** (it is the resting/closed state) and
the **state class holds the entering values**.

```css
.sidebar          { transition: transform var(--dur-large-out) var(--ease-accelerate), …; }
.sidebar.mobile-open { transition: transform var(--dur-large)     var(--ease-decelerate), …; }
```

List every animating property in **both** rules — a property present in one and
absent from the other snaps in that direction only, which is how a 40px shadow
ends up appearing at full strength while the panel is still off screen.

Watch specificity when you do this. `.sidebar.mobile-open` is `(0,2,0)`, the
same as `.sidebar.resizing`, and declared later — so adding a transition to the
open state now outranks the resize suppression. Comment the reason it is
harmless (here: `.resize-handle` is `display: none` at mobile widths) rather
than leaving a trap.

`visibility` belongs in these lists and is not decoration: it steps discretely,
flipping at t=0+ on the way in and t=1 on the way out, which is what keeps a
closed drawer out of the tab order for the whole of its exit. Do not tidy it
away.

## What adding an out transition does to the tests

Under jsdom, `Element.animate` is stubbed, so **an outro leaves the element
mounted**. A test that asserts "closed" by the element's absence from the DOM
passes today and starts failing — or worse, keeps passing while asserting
nothing — the moment you add `out:`.

`tests/CustomSelect.test.ts` documents the pattern: read closed-ness off the
trigger's `aria-expanded`, not off the panel's presence.

```ts
const isOpen = (c: HTMLElement) => trigger(c).getAttribute('aria-expanded') === 'true';
```

So: **adding an `out:` transition and adding its test guard are one commit.**
Grep for `querySelectorAll` against the classes inside the element you are
animating — including un-scoped `document.querySelectorAll` calls in unrelated
tests — and move them onto an ARIA attribute or a state hook first. The
disclosure you are animating almost certainly already has `aria-expanded` on
its header.

Two related facts, both worth knowing before you assume green means correct:

- **`App.svelte` is barely covered.** `tests/App.test.ts` checks only the App
  Lock gate and the Undo toast, and `tests/AppShell.test.ts` only that the
  desktop views load lazily. The top bar, the view switch, the FAB and the
  banner are untested, and `phone/PhoneApp.svelte` (screen motion, FAB,
  snackbar) has no test file.
- **No test asserts on transition parameters.** A width argument that no longer
  matches its panel, a preset passed where params were expected, a transition
  wired to the wrong element — all of it renders and passes. Motion changes are
  verified by eye, in **light and dark**, per the release checklist.

## Swapping markup that can't be tweened

Some state changes replace one piece of markup with a different piece —
the sidebar's icon rail versus its full project tree. There is nothing to
interpolate between them, so the swap is always instantaneous.

Doing that swap in the same frame the container starts resizing is what
reads as "aggressive": the box slides for 200ms while every label inside
it teleports. The fix is to **hide the swap rather than animate it** —
fade the content out, change it while it is invisible, fade it back in,
all inside the container's own transition:

```css
.sidebar-top, .primary-nav { transition: opacity var(--dur-small-out) var(--ease-standard); }
.sidebar.swapping .primary-nav, .sidebar.swapping .tree-section { opacity: 0; }
```

with the state flip scheduled at the start of that invisible window. Use a
transition, not `@keyframes`: the incoming content is a fresh node, and a
keyframe restarts from its own 0% on it.

Two rules go with it:

- **The container's own geometry must not wait.** Drive the width (or
  height) from a value that flips on the click, and only the *content*
  from the delayed one. If both lag, the whole interaction feels slow —
  the opposite of the problem you set out to fix.
- **Skip the stall under Reduce Motion.** With no fade to hide the swap
  behind, a delay is just latency. Flip everything at once instead.

`desktop/Sidebar.svelte`'s `toggleCollapsed()` is the reference implementation.

## A parent's `{#if}` destroys the outro

An overlay that dispatches `close` and lets its parent unmount it has no
outro, however carefully the preset is written. The parent's `{#if}` goes
false in the same tick, the node is gone, and there is nothing left to
animate out. This is the mirror of the intro problem above.

The overlay has to outlive its own close. It clears its intro flag —
starting the outro — and delays only the dispatch that tells the parent:

```js
const requestClose = closeOnBack(() => {
  __introReady = false;
  setTimeout(() => dispatch('close'), exitMs.panel(480));
});
```

- **`modalStack` is deliberately left alone.** `history.back()` and the
  stack unwind still run immediately, so the back button, Escape and
  scrim clicks keep their existing semantics. Only the parent is told
  late.
- **The delay must come from `exitMs`, never a literal.** `exitMs.small`
  / `.medium` / `.large` / `.panel(width)` mirror the matching `*Out`
  preset, and they are getters, so Reduce Motion (which makes them `0`)
  is read at close time. A hardcoded `225` silently desynchronises the
  moment a duration changes, and ignores Reduce Motion entirely.
- **The width passed to `exitMs.panel()` must be the panel's real width** —
  the same one its `panelOut()`/`panelScrimOut()` use. Panel duration
  scales with travel, so a wrong width cuts the outro off mid-flight or
  leaves the panel sitting on an empty screen.
- `closeOnBack()` already guards against firing twice, so this schedules
  at most one timer per open.

The phone's `Sheet.svelte` gets the same result without a timer:
`requestClose` flips its internal `open` flag, which starts `sheetOut`, and
the sheet dispatches `close` from `on:outroend`, so the parent unmounts it
only after the exit has played.

## Checklist for a new animated element

1. Does it need motion at all? (§ *Should this animate*)
2. Which family is it — dialog, edge panel, popover, toast, view, reveal,
   hover? Use that family's existing preset or token. Do not invent a duration.
3. Entering decelerates, leaving accelerates, exit ≈ 0.75x.
4. Separate `in:`/`out:` — or a split base/state rule in CSS, with every
   property in both lists.
5. `duration` is a getter, or the transition is a function. Nothing spread.
   Any `setTimeout` waiting on a transition reads `exitMs`, never a literal.
6. If two elements are briefly mounted together, they share a grid cell.
7. If a parent unmounts it, it delays its own `close` dispatch by `exitMs`
   (§ *A parent's `{#if}` destroys the outro*).
8. If you added an `out:`, fix the DOM-presence assertions in the same commit.
9. New colour token → `:root`, `body.dark` and tech.md's table. New motion
   token → `:root`, both Reduce Motion blocks in app.css, and the table above.
10. `npm run build` warning-free, `npm run check`, `npm test` — judged by exit
   code. Then look at it, in both themes.
