<script lang="ts">
  import { watch } from '../watch.svelte';
  import { ICON } from '../shared/iconPaths';
  import { soften } from '../tagColors';
  import { spaces, projects, activeSpaceId, activeProjectId } from '../store';
  // An older version kept which spaces were expanded here; nothing reads it now.
  try { localStorage.removeItem('offlog_sidebar_expanded_spaces'); } catch { /* storage unavailable */ }
  import type { ProjectDoc } from '../types';
  import { getSpaceIconSvg } from '../spaceIcons';
  import { prefersReducedMotion } from '../theme';
  import { portal } from './portal';
  import { LazyModal } from './settings/lazyModal.svelte';
  import ProjectTree from './sidebar/ProjectTree.svelte';
  import SidebarFooter from './sidebar/SidebarFooter.svelte';
  import { projectsForSpace } from './sidebar/projectOrder';

  import { onMount, onDestroy, tick, untrack } from 'svelte';

  interface Props {
    showAgenda?: boolean;
    showDashboard?: boolean;
    showFocus?: boolean;
    open?: boolean;
    // Set in the Windows app: the logo row and the footer buttons move into
    // the title bar (TitleBar.svelte).
    titleBarLeft?: HTMLElement | null;
    titleBarRight?: HTMLElement | null;
    onnavigate?: () => void;
  }

  let {
    showAgenda = $bindable(false),
    showDashboard = $bindable(false),
    showFocus = $bindable(false),
    open = $bindable(false),
    titleBarLeft = null,
    titleBarRight = null,
    onnavigate
  }: Props = $props();
  let inBar = $derived(!!titleBarRight);
  // A project is current only on its own page; Dashboard, Focus and Agenda
  // keep the last project id for coming back to it.
  let onProject = $derived((id: string) => $activeProjectId === id && !showDashboard && !showFocus && !showAgenda);

  // ── Collapsible + resizable sidebar ─────────────────────────────────────
  // Per-device (localStorage), same reasoning as every other sidebar/list
  // preference in this app (List view's saved columns, etc.) — not synced,
  // since a phone and a PC may reasonably want different widths/collapse
  // state.
  const WIDTH_KEY = 'offlog_sidebar_width';
  const COLLAPSED_KEY = 'offlog_sidebar_collapsed';
  const DEFAULT_WIDTH = 248;
  const MIN_WIDTH = 180;
  const MAX_WIDTH = 420;
  const COLLAPSED_WIDTH = 60;

  function loadWidth(): number {
    const raw = Number(localStorage.getItem(WIDTH_KEY));
    return raw >= MIN_WIDTH && raw <= MAX_WIDTH ? raw : DEFAULT_WIDTH;
  }
  let sidebarWidth = $state.raw(loadWidth());
  let collapsed = $state.raw(localStorage.getItem(COLLAPSED_KEY) === 'true');

  // The rail and the full tree are different markup, so the swap cannot be
  // tweened -- but flipping it in the same frame the width starts moving is
  // what made collapsing feel violent: the box slid for 200ms while every
  // label, the logo and the tree teleported instantly.
  //
  // Instead the content fades out, swaps while it is invisible, and fades
  // back in, all inside one width transition. SWAP_AT must match
  // --dur-small-out, the content fade below: that instant is the only one
  // where the swap cannot be seen, and drifting the two apart exposes it.
  const SWAP_AT = 113;
  let swapping = $state(false);
  // Drives the width only, so the box starts moving on the click rather
  // than once the fade-out finishes; `collapsed` still gates the content.
  let pendingCollapsed = $state.raw(untrack(() => collapsed));
  let swapTimers: ReturnType<typeof setTimeout>[] = [];

  function toggleCollapsed() {
    swapTimers.forEach(clearTimeout);
    swapTimers = [];
    // Off pendingCollapsed, never `collapsed` -- a second click inside the
    // fade-out window clears the timer that would have updated `collapsed`, so
    // reading it there computes the same `next` twice and the toggle sticks.
    const next = !pendingCollapsed;
    localStorage.setItem(COLLAPSED_KEY, String(next));

    // Reduce Motion has no fade to hide the swap behind, so don't stall it.
    pendingCollapsed = next;
    if (prefersReducedMotion()) { collapsed = next; return; }

    swapping = true;
    swapTimers.push(setTimeout(async () => {
      collapsed = next;
      // await tick() first: Svelte flushes the DOM asynchronously, so
      // without it the frame callbacks below can run before the swapped-in
      // element exists. Then two frames, so that element paints at least
      // once at opacity 0 -- with nothing to transition from it would just
      // appear, which is the snap this whole dance exists to avoid.
      await tick();
      requestAnimationFrame(() => requestAnimationFrame(() => { swapping = false; }));
    }, SWAP_AT));
  }

  // Collapse-to-rail only makes sense for the desktop persistent sidebar --
  // on mobile the sidebar is already a temporary full-width overlay drawer
  // (see the mobile media query in <style>), so shrinking it to an icon rail
  // just produces a tiny floating rail over the page with no way to reach
  // the full nav short of the same toggle. `collapsed` itself (the desktop
  // preference) stays untouched by viewport size -- only what's actually
  // rendered/toggleable is gated, so resizing back to desktop restores
  // whatever the user last chose there.
  let isMobile = $state(false);
  function checkMobile() { isMobile = window.innerWidth <= 768; }
  onMount(() => {
    checkMobile();
    window.addEventListener('resize', checkMobile);
  });
  onDestroy(() => {
    window.removeEventListener('resize', checkMobile);
    swapTimers.forEach(clearTimeout);
  });
  let effectiveCollapsed = $derived(collapsed && !isMobile);
  let effectiveWidthCollapsed = $derived(pendingCollapsed && !isMobile);

  // Collapsed rail's icons are meant for quick glancing/switching, not full
  // project browsing — clicking a space icon there expands back to the
  // full sidebar, opens that space, and jumps straight to its first
  // project rather than expanding to an empty space header the user then
  // has to click into again.
  //
  // `expanding` holds the rail's icons in a fading/lifting state (see
  // .sidebar.expanding in <style>) for one width-transition's worth of
  // time before the collapsed→expanded content swap, so the rail visibly
  // opens instead of teleporting. Flipping `collapsed` directly snaps the
  // width with no transition at all.
  let expanding = $state(false);
  function expandToSpace(spaceId: string) {
    expanding = !prefersReducedMotion();
    window.setTimeout(() => {
      collapsed = false;
      pendingCollapsed = false;
      localStorage.setItem(COLLAPSED_KEY, 'false');
      if (!expandedSpaces.has(spaceId)) toggleSpaceExpand(spaceId);
      const firstProject = projectsForSpace(spaceId, $projects)[0];
      if (firstProject) goToProject(firstProject);
      expanding = false;
    }, expanding ? 200 : 0);
  }

  // Drag-to-resize the width itself. mousemove/mouseup listen on the
  // window (not just the handle) so the drag keeps tracking even if the
  // cursor briefly leaves the thin handle strip mid-drag — a plain
  // A mousemove listener on the handle alone would drop the drag the instant the
  // pointer moves off that 4px-wide element.
  let resizing = $state(false);
  function onResizeStart(e: MouseEvent) {
    resizing = true;
    e.preventDefault();
  }
  function onResizeMove(e: MouseEvent) {
    if (!resizing) return;
    sidebarWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, e.clientX));
  }
  function onResizeEnd() {
    if (!resizing) return;
    resizing = false;
    localStorage.setItem(WIDTH_KEY, String(sidebarWidth));
  }

  // Settings' own Escape handling (including its mobile back-vs-close
  // distinction) lives in SettingsPanel.svelte. The mobile drawer's Escape
  // handling lives in App.svelte's onKeydown, alongside its back-button
  // routing (closeSidebar) — the drawer's `open` state is bound two-way
  // from there, and closing it needs to go through that same routing
  // (see modalStack.ts), not set `open = false` directly
  // here, which would desync the pushed history entry from what's visible.

  // History, Recycle bin and Settings are full separate screens only opened
  // from the footer (or App.svelte's shortcuts), loaded on first open to keep
  // them out of the main bundle. LazyModal opens a second one only
  // after the first instance has fully closed: two overlapping instances would each
  // pop history, and the one left waiting on a popstate that never comes is
  // stuck open with no working close control.
  const timeTravel = new LazyModal(async () => (await import('./TimeTravelView.svelte')).default, 'Could not open History. Please try again.');
  const trash = new LazyModal(async () => (await import('./TrashView.svelte')).default, 'Could not open the Recycle bin. Please try again.');
  const settings = new LazyModal(async () => (await import('./SettingsPanel.svelte')).default, 'Could not open Settings. Please try again.');
  let settingsInitialCategory = $state.raw<'sync' | null>(null);
  // export, not just a plain top-level function: App.svelte calls these
  // via sidebarRef.openTimeTravel()/openTrash()/openSettings() (bound
  // through bind:this for the keyboard-shortcut/command-palette paths,
  // not the on-screen buttons below which call them directly). Svelte 5
  // does not expose a component's plain top-level functions through
  // bind:this the way Svelte 3/4 did -- without export, sidebarRef.
  // openTimeTravel is undefined and calling it throws, caught nowhere,
  // so Ctrl+K's "Open History"/"Open Settings"/"Open Recycle bin" would
  // silently do nothing.
  export function openTimeTravel() { return timeTravel.open(); }
  export function openTrash() { return trash.open(); }
  export async function openSettings(initialCategory: 'sync' | null = null) {
    if (settings.staying) return;
    settingsInitialCategory = initialCategory;
    await settings.open();
  }

  // Spaces + Projects are one collapsible tree, not two flat lists.
  // It starts calm: only the active space is open. Moving to another space
  // opens that one and closes the one navigation opened before, but never a
  // space the user opened by hand -- those stay open until closed.
  let expandedSpaces = $state.raw(new Set<string>());
  // The space navigation opened, if the user hasn't touched it since.
  let autoOpened: string | null = null;
  // Fires only on an actual navigation, never as a standing constraint --
  // otherwise collapsing the active space would snap straight back open.
  let lastForceExpanded = $state<string | null>(null);
  function openForNavigation(spaceId: string) {
    lastForceExpanded = spaceId;
    const next = new Set(expandedSpaces);
    if (autoOpened && autoOpened !== spaceId) next.delete(autoOpened);
    if (next.has(spaceId)) { autoOpened = null; } else { next.add(spaceId); autoOpened = spaceId; }
    expandedSpaces = next;
  }
  watch(() => [$activeSpaceId, lastForceExpanded], () => { if ($activeSpaceId && $activeSpaceId !== lastForceExpanded) openForNavigation($activeSpaceId); });

  function toggleSpaceExpand(spaceId: string) {
    const next = new Set(expandedSpaces);
    if (next.has(spaceId)) next.delete(spaceId); else next.add(spaceId);
    if (spaceId === autoOpened) autoOpened = null;
    expandedSpaces = next;
  }

  function goToProject(project: ProjectDoc) {
    showAgenda = false; showDashboard = false; showFocus = false;
    activeSpaceId.set(project.space_id);
    activeProjectId.set(project._id);
    onnavigate?.();
  }
</script>

<svelte:window onmousemove={onResizeMove} onmouseup={onResizeEnd} />

<aside
  class="sidebar glass"
  class:mobile-open={open}
  class:collapsed={effectiveCollapsed}
  class:resizing
  class:expanding
  class:swapping
  class:under-bar={inBar}
  style="--sidebar-w: {(!effectiveWidthCollapsed || expanding) ? sidebarWidth : COLLAPSED_WIDTH}px"
>
  <div class="sidebar-top" class:in-bar={inBar} class:rail={inBar && effectiveCollapsed} class:resizing
    style={inBar ? `width: ${(!effectiveWidthCollapsed || expanding) ? sidebarWidth : COLLAPSED_WIDTH}px` : undefined}
    use:portal={titleBarLeft}>
    {#if !effectiveCollapsed}<div class="logo">Offlog</div>{/if}
    {#if !isMobile}
    <button class="collapse-toggle" class:in-bar={inBar} onclick={toggleCollapsed} title={effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-label={effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
      <!-- Two literal icon variants, not one icon rotated: the panel
           glyph's chevron has to flip sides, not just point the other
           way. -->
      {#if effectiveCollapsed}
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="2" y="2.5" width="12" height="11" rx="2"/>
          <line x1="6.5" y1="2.5" x2="6.5" y2="13.5"/>
          <polyline points="3.7,6.3 5.3,8 3.7,9.7"/>
        </svg>
      {:else}
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="2" y="2.5" width="12" height="11" rx="2"/>
          <line x1="6.5" y1="2.5" x2="6.5" y2="13.5"/>
          <polyline points="5.3,6.3 3.7,8 5.3,9.7"/>
        </svg>
      {/if}
    </button>
    {/if}
  </div>

  <!-- Each of these three buttons must also clear activeProjectId: none
       of these views is "inside" a project, and leaving it set keeps
       .project-row.active (below) highlighting a stale project as
       "current". -->
  <nav class="primary-nav" aria-label="Main">
    <button
      class="nav-btn"
      class:active={showDashboard} class:is-selected={showDashboard} aria-current={showDashboard ? 'page' : undefined}
      title="Dashboard"
      aria-label="Dashboard"
      onclick={() => { showDashboard = true; showAgenda = false; showFocus = false; activeProjectId.set(''); onnavigate?.(); }}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15">{@html ICON.dashboard}</svg>
      {#if !effectiveCollapsed}Dashboard{/if}
    </button>

    <button
      class="nav-btn"
      class:active={showFocus} class:is-selected={showFocus} aria-current={showFocus ? 'page' : undefined}
      title="Focus"
      aria-label="Focus"
      onclick={() => { showFocus = true; showDashboard = false; showAgenda = false; activeProjectId.set(''); onnavigate?.(); }}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15">{@html ICON.focus}</svg>
      {#if !effectiveCollapsed}Focus{/if}
    </button>

    <button
      class="nav-btn"
      class:active={showAgenda} class:is-selected={showAgenda} aria-current={showAgenda ? 'page' : undefined}
      title="Agenda"
      aria-label="Agenda"
      onclick={() => { showAgenda = true; showDashboard = false; showFocus = false; activeProjectId.set(''); onnavigate?.(); }}
    >
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.agenda}</svg>
      {#if !effectiveCollapsed}Agenda{/if}
    </button>
  </nav>
  <div class="spaces-divider"></div>

  {#if effectiveCollapsed}
    <!-- Collapsed rail: space icons only, no project tree -- it is for
         quick glancing/switching, not full browsing. Clicking a space
         expands back to the full sidebar (expandToSpace() above) rather
         than trying to cram a project flyout into 60px. -->
    <div class="tree-section-collapsed">
      {#each $spaces as space (space._id)}
        <button
          class="space-icon-only"
          class:active={$activeSpaceId === space._id}
          style="color:color-mix(in srgb, {soften(space.color)} 60%, var(--muted)); background:color-mix(in srgb, var(--text) 6%, transparent)"
          title={space.name}
          aria-label={space.name}
          onclick={() => expandToSpace(space._id)}
        >
          {@html getSpaceIconSvg(space)}
        </button>
      {/each}
    </div>
  {:else}
  <ProjectTree {expandedSpaces} isCurrent={onProject} ontoggle={toggleSpaceExpand} onopen={goToProject} />
  {/if}

  <SidebarFooter {inBar} collapsed={effectiveCollapsed} target={titleBarRight}
    onhistory={() => { openTimeTravel(); onnavigate?.(); }}
    ontrash={() => { openTrash(); onnavigate?.(); }}
    onsettings={(category) => { openSettings(category); onnavigate?.(); }} />

  {#if !effectiveCollapsed}
    <!-- Drag-to-resize. Hidden entirely on mobile via the media query
         below -- the mobile drawer is a fixed-width overlay, not a
         resizable column. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="resize-handle" onmousedown={onResizeStart}></div>
  {/if}
</aside>

{#if timeTravel.show && timeTravel.comp}
  <!-- {#key}, not just the show flag: without it, a fast
       close-then-reopen can land while Svelte's outro transition for the
       previous show is still in flight, and Svelte *reverses* that outro
       into a fresh intro on the SAME component instance instead of
       destroying and recreating it. LazyModal's active flag doesn't cover
       this: it only stops a second *attempt* from starting, not Svelte
       reviving the still-alive instance. A revived instance never
       re-runs its own closeOnBack() call (that only happens once, at
       component setup) -- its `requestClose` is the original, already
       spent one, and no new stack entry exists for it either: nothing
       can ever close it again. session increments on every
       real open, forcing Svelte to always fully tear down and remount
       rather than ever reuse a mid-transition instance. -->
  {#key timeTravel.session}
    <timeTravel.comp onclose={timeTravel.closed} />
  {/key}
{/if}

{#if trash.show && trash.comp}
  {#key trash.session}
    <trash.comp onclose={trash.closed} />
  {/key}
{/if}

{#if settings.show && settings.comp}
  {#key settings.session}
    <settings.comp initialCategory={settingsInitialCategory} onclose={settings.closed} />
  {/key}
{/if}

<style>
  /* width driven by --sidebar-w (set inline from sidebarWidth/
     COLLAPSED_WIDTH in script) rather than a literal value here, so the
     collapse/resize feature can vary it -- the mobile media query below
     still overrides it back to a literal 280px when it matches, since a
     same-specificity rule declared later in the stylesheet wins the
     cascade regardless of which side uses a var(). */
  .sidebar {
    width: var(--sidebar-w, 224px); flex-shrink: 0; position: relative;
    display: flex; flex-direction: column;
    padding: 1.1rem .75rem; gap: .35rem; overflow: hidden;
    /* A floating .glass panel over the page's ambient light; its fill,
       edge and the solid fallbacks come from .glass in app.css. */
    /* 14px: the same top as a view's header panel (.fluid-stage). */
    margin: 14px 0 14px 14px; border-radius: var(--r-xl);
    /* Width transition animates collapse/expand. Suppressed during an
       actual drag (.resizing) so live resizing stays 1:1 with the cursor
       instead of lagging behind it. */
    transition: width var(--dur-medium) var(--ease-standard);
  }
  .sidebar.resizing { transition: none; }
  .sidebar.collapsed { padding-left: .4rem; padding-right: .4rem; }

  /* Second condition covers a phone rotated to landscape -- its width
     alone often exceeds 768px (e.g. ~915px on a Pixel-class phone), and
     the "desktop" always-visible sidebar would eat a big chunk of the
     already-short landscape height with no way to hide it. max-height catches "phone in
     landscape" without also matching a genuinely short desktop window. */
  @media (max-width: 768px), (max-height: 500px) and (orientation: landscape) {
    .sidebar {
      position: fixed; top: 0; left: 0; bottom: 0; z-index: 200;
      width: 280px;
      margin: 0; border-radius: 0 var(--r-xl) var(--r-xl) 0;
      padding-top: calc(1.1rem + env(safe-area-inset-top, 0px));
      transform: translateX(-100%);
      /* The base rule is the CLOSED state, so it carries the LEAVING curve
         and duration; .mobile-open below carries the entering pair. A single
         CSS transition cannot differ by direction, and closing on the
         decelerate curve made the drawer drift out instead of clearing.

         box-shadow is in both lists on purpose: without it a 40px black
         shadow appeared at full strength while the panel was still entirely
         off screen. visibility is in both too -- it steps discretely, so it
         flips at t=0+ going in and t=1 coming out, which is what keeps a
         closed drawer out of the tab order. Neither is decorative; don't
         tidy them out. */
      transition: transform var(--dur-large-out) var(--ease-accelerate),
                  visibility var(--dur-large-out),
                  box-shadow var(--dur-large-out) var(--ease-accelerate);
      will-change: transform;
      box-shadow: none;
      visibility: hidden;
    }
    .sidebar.under-bar { top: var(--titlebar-h); padding-top: 1.1rem; }
    .sidebar.mobile-open {
      transform: translateX(0);
      box-shadow: var(--elev-3-side);
      visibility: visible;
      transition: transform var(--dur-large) var(--ease-decelerate),
                  visibility var(--dur-large),
                  box-shadow var(--dur-large) var(--ease-decelerate);
    }
  }
  /* Keep this padding symmetric: a lopsided bottom value shifts the box's
     own vertical center down, and align-items:center on .sidebar-top then
     renders the logo lower than the collapse toggle beside it. The
     breathing room before the nav lives on .sidebar-top's padding-bottom
     instead. */
  .logo {
    font-family: var(--mono); font-weight: 600; font-size: var(--fs-xs); text-transform: uppercase;
    letter-spacing: .14em; padding: .1rem .35rem; color: var(--faint);
  }

  .sidebar-top { display: flex; align-items: center; justify-content: space-between; padding-bottom: .6rem; }
  /* In the title bar the row is exactly as wide as the sidebar below it
     (inline width, same transition), so the name lines up with the nav
     labels and the toggle rides the sidebar's right edge. */
  .sidebar-top.in-bar {
    height: 100%; padding: 0 .3rem 0 calc(.75rem + .55rem - .35rem);
    flex-shrink: 0; box-sizing: border-box;
    transition: width var(--dur-medium) var(--ease-standard);
  }
  .sidebar-top.in-bar.resizing { transition: none; }
  .sidebar-top.in-bar.rail { justify-content: center; padding: 0; }
  .sidebar-top.in-bar .logo { line-height: 1; padding-top: 0; padding-bottom: 0; }
  .collapse-toggle.in-bar { width: 30px; height: 30px; border-radius: 999px; border-color: transparent; }
  .collapse-toggle.in-bar:hover { background: color-mix(in srgb, var(--text) 6%, transparent); border-color: transparent; }
  .collapse-toggle.in-bar svg { width: 15px; height: 15px; }
  .sidebar.collapsed .sidebar-top { justify-content: center; }
  /* Ghost-until-hover in expanded mode, since it sits next to plain text
     (the logo) rather than the boxed icons the collapsed rail has. */
  .collapse-toggle {
    display: flex; align-items: center; justify-content: center;
    width: 26px; height: 26px; flex-shrink: 0;
    background: none; border: 1px solid transparent; cursor: pointer;
    color: var(--faint); border-radius: var(--radius-sm);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .collapse-toggle:hover { background: var(--hover); color: var(--text); border-color: var(--border-strong); }
  /* Collapsed mode gives this the same box treatment and 32px size as
     .nav-btn/.icon-btn -- a differently-sized ghost button reads as a
     fourth visual language next to the uniform boxes below it. */
  .sidebar.collapsed .collapse-toggle {
    width: 32px; height: 32px;
    background: var(--hover); border: 1px solid transparent; border-radius: 8px;
  }
  .sidebar.collapsed .collapse-toggle:hover {
    background: var(--surface); border-color: var(--border-strong);
  }

  /* Every icon in the rail carries an always-visible box, matching the
     always-boxed space icons below; transparent-until-hover leaves the
     rail reading as several competing visual languages. This background
     stays a low layer so each control's own active/status color (accent
     tint, sync-error red) layers on top rather than competing on
     specificity. Only .nav-btn needs a collapsed-only override, since it
     shows full text when expanded and is icon-only only here. */
  .sidebar.collapsed .nav-btn {
    width: 32px; height: 32px; padding: 0;
    border-radius: 8px; justify-content: center;
    background: var(--hover); border: 1px solid transparent;
  }
  .sidebar.collapsed .nav-btn:hover {
    background: var(--surface); border-color: var(--border-strong);
  }
  /* .nav-btn.active's background (var(--hover)) is identical to every
     collapsed icon's resting background above, and labels are hidden when
     collapsed, so icon color is the only signal left in a 32px icon-only
     box -- hence the accent tint here specifically. Expanded mode still
     relies on background + bold text. */
  .sidebar.collapsed .nav-btn.active { color: var(--text); }

  /* flex:1 + justify-content:center puts the spaces column in the
     vertical middle of the rail, with the footer landing at the true
     bottom. Sizing to content (flex: 0 1 auto) instead leaves the
     leftover rail height as dead space above the footer. */
  .tree-section-collapsed {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .4rem;
    padding-top: .5rem; flex: 1 1 auto; min-height: 0; overflow-y: auto;
    transition: opacity var(--dur-small) var(--ease-standard), transform var(--dur-small) var(--ease-standard);
  }
  /* Clicking a space icon holds the rail in this lifted/faded state (see
     expandToSpace()'s `expanding` flag) for one width-transition's worth
     of time before swapping to the full tree, so the two states stay
     visually connected instead of teleporting. */
  .sidebar.expanding .tree-section-collapsed { opacity: 0; transform: translateY(-14px); }
  /* Content crossfade for collapse/expand -- see toggleCollapsed().
     A transition, NOT a keyframe animation: the rail and the tree are
     different elements, so the incoming one mounts halfway through the
     swap. A keyframe restarts from its own 0% frame on that fresh node --
     it flashed fully opaque, faded back out, then snapped in. Under
     .swapping it mounts at opacity 0 instead and fades up when the class
     comes off. */
  .sidebar-top, .primary-nav {
    transition: opacity var(--dur-small-out) var(--ease-standard);
  }
  .sidebar.swapping .sidebar-top,
  .sidebar.swapping .primary-nav,
  .sidebar.swapping :global(.tree-section),
  .sidebar.swapping .tree-section-collapsed { opacity: 0; }
  .space-icon-only {
    width: 32px; height: 32px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    border-radius: 8px; cursor: pointer;
    /* A real border, not just a tinted background: with only a
       translucent fill a light/neutral space color (the default gray)
       nearly vanishes against the sidebar background. */
    border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
    opacity: .8; transition: opacity var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
  }
  .space-icon-only :global(svg) { width: 15px; height: 15px; }
  .space-icon-only:hover, .space-icon-only.active { opacity: 1; box-shadow: var(--elev-1); }

  /* Thin drag strip along the sidebar's own right edge -- absolutely
     positioned so it doesn't take up any layout space of its own (the
     border-right the sidebar already has is purely visual, 1px, so this
     needs a slightly wider invisible hit target overlapping it). The grip
     mark appears while the pointer is anywhere over the sidebar, not only
     the 6px strip, so it stays discoverable; the handle is mouse-only and
     hidden on touch layouts by the media query below. */
  .resize-handle {
    position: absolute; top: 0; right: -3px; bottom: 0; width: 6px;
    cursor: col-resize; z-index: 5;
    display: flex; align-items: center; justify-content: center;
  }
  .resize-handle::before {
    content: ''; width: 3px; height: 28px; border-radius: 3px;
    background: var(--border-strong); opacity: 0;
    transition: opacity var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .sidebar:hover .resize-handle::before { opacity: .6; }
  .resize-handle:hover, .resize-handle:active { background: color-mix(in srgb, var(--text) 8%, transparent); }
  .sidebar .resize-handle:hover::before, .sidebar .resize-handle:active::before { opacity: 1; background: var(--muted); }
  @media (max-width: 768px), (max-height: 500px) and (orientation: landscape) {
    .resize-handle { display: none; }
  }

  /* Primary nav (Dashboard/Focus/Agenda) — same light, border-free visual
     language as .space-header below rather than 3 separately-bordered pills;
     unifying the two reduces both height per row and competing visual
     weight at the top of the sidebar. */
  .primary-nav { display: flex; flex-direction: column; gap: .1rem; }
  /* .nav-btn is width:100% by default, so align-items:center is a no-op
     there -- but once collapsed mode fixes it to a fixed size (below), a
     flex column's default cross-axis alignment is flex-start, leaving the
     fixed-width boxes stuck against the left edge instead of centered
     under the (centered) collapse toggle above them. */
  /* The three collapsed icon groups (nav/spaces/footer) share one .4rem
     gap -- keep them in step if any one of them changes. */
  .sidebar.collapsed .primary-nav { align-items: center; gap: .4rem; }
  .nav-btn {
    display: flex; align-items: center; gap: .6rem;
    width: 100%; border: none; cursor: pointer; text-align: left;
    padding: .42rem .55rem; border-radius: var(--radius-sm);
    background: none; color: var(--muted);
    font-weight: 500; font-size: var(--fs-m); letter-spacing: -.01em;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
  }
  .nav-btn svg { flex-shrink: 0; opacity: .85; }
  /* Subtle hover shadow, not just a flat background swap -- same
     treatment on .space-header and .project-row below. */
  .nav-btn:hover { background: var(--hover); color: var(--text); box-shadow: var(--elev-1); }
  /* .is-selected (app.css) draws the glow; the pill is restated because
     the scoped :hover rule above would otherwise outrank it. */
  .nav-btn.active, .nav-btn.active:hover { background: var(--sel-fill); color: var(--text); font-weight: 600; box-shadow: none; }
  .nav-btn.active svg { opacity: 1; }

  .spaces-divider { height: 0; margin: .6rem 0; }
  /* A full-width line reads heavier in the narrow 60px rail than in the
     full sidebar, so the collapsed divider is a short centered tick. */
  .sidebar.collapsed .spaces-divider { width: 20px; margin: .5rem auto; }

  /* Same "make dividers bit small" fix as .spaces-divider above, applied
     to the footer's separator -- a full-width border-top is swapped for
     a short centered tick (via ::before, since a <border> itself can't be
     shortened without cutting the flex item's own width). */
  .sidebar.collapsed :global(.bottom) {
    border-top: none; position: relative;
  }
  .sidebar.collapsed :global(.bottom::before) {
    content: ''; position: absolute; top: 0; left: 50%; transform: translateX(-50%);
    width: 20px; height: 1px; background: var(--border);
  }

  /* Short viewports (landscape phone) — tighten spacing so the project
     tree (the primary navigation surface) gets more room in a squeezed
     landscape window, where it is otherwise unreadable. */
  @media (max-height: 480px) {
    .sidebar { padding-top: .7rem; padding-bottom: .7rem; gap: .2rem; }
  }
</style>
