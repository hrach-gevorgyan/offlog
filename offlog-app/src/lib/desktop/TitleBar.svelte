<script lang="ts">
  import { onMount } from 'svelte';
  import { openLayers } from '../modalStack';
  import { showError } from '../store';
  import { invokeTauri } from '../../config';
  import { storedZoom } from './textSize';

  interface Props {
    // Sidebar portals its logo row into `left` and its footer buttons into
    // `right` (see portal.ts).
    left?: HTMLElement | null;
    right?: HTMLElement | null;
    // The bar sits above the lock screen so the window can still be moved and
    // closed, so the app's own buttons must go inert with it.
    locked?: boolean;
    // Before the app is up (or when it could not start) there is nothing to search.
    ready?: boolean;
    onsearch?: () => void;
  }

  let { left = $bindable(null), right = $bindable(null), locked = false, ready = true, onsearch }: Props = $props();

  type Win = import('@tauri-apps/api/window').Window;
  let win: Win | null = null;
  let maximized = $state(false);
  let maxBtn = $state<HTMLButtonElement>()!;
  // A native window over this button owns the mouse there (snap_layout.rs),
  // so its hover arrives as an event instead of :hover.
  let maxHover = $state(false);

  function placeSnapOverlay() {
    if (!maxBtn) return;
    const r = maxBtn.getBoundingClientRect();
    // The window's scale does not know the page's own zoom.
    const z = storedZoom();
    invokeTauri('set_snap_overlay', { x: r.left * z, y: r.top * z, width: r.width * z, height: r.height * z }).catch(() => {});
  }

  onMount(() => {
    let unlisten: (() => void) | undefined;
    let unlistenHover: (() => void) | undefined;
    let unlistenScale: (() => void) | undefined;
    let gone = false;
    placeSnapOverlay();
    window.addEventListener('resize', placeSnapOverlay);
    import('@tauri-apps/api/event').then(async ({ listen }) => {
      const off = await listen<boolean>('snap-max-hover', e => { maxHover = e.payload; });
      if (gone) off(); else unlistenHover = off;
    }).catch(() => {});
    import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      if (gone) return;
      win = getCurrentWindow();
      const sync = () => win?.isMaximized().then(m => { maximized = m; }, () => {});
      sync();
      const off = await win.onResized(sync);
      if (gone) { off(); return; }
      unlisten = off;
      // The overlay is placed in physical pixels; a move to a monitor with
      // another scale changes those without firing the page's resize.
      const offScale = await win.onScaleChanged(() => placeSnapOverlay());
      if (gone) offScale(); else unlistenScale = offScale;
    }).catch(() => {});
    return () => { gone = true; unlisten?.(); unlistenHover?.(); unlistenScale?.(); window.removeEventListener('resize', placeSnapOverlay); };
  });

  function run(action: (w: Win) => Promise<void>) {
    if (!win) return;
    action(win).catch(() => showError('Could not change the window. Please try again.'));
  }

  let appInert = $derived(locked || $openLayers > 0);

  // Search is centred on the whole window, so it stays put when the sidebar
  // is resized or collapsed, but never closer than GAP to the items on
  // either side. In a narrow window it shrinks to the room between them.
  const PAD_L = 14, PAD_R = 10, GAP = 12;
  let barW = $state(0), leftW = $state(0), rightW = $state(0), capW = $state(0), searchW = $state(0);
  let searchX = $derived(Math.max(
    PAD_L + leftW + GAP + searchW / 2,
    Math.min(barW / 2, barW - capW - PAD_R - rightW - GAP - searchW / 2),
  ));
  let room = $derived(barW - PAD_L - leftW - rightW - PAD_R - capW - 2 * GAP);
  // With no room for even its icon it steps aside rather than cover History;
  // Ctrl+K still opens it.
  let searchRoom = $derived(Math.max(28, room));
  let searchFits = $derived(!barW || room >= 28);
</script>

<header class="titlebar" data-tauri-drag-region bind:clientWidth={barW}>
  <div class="slot slot-left" class:dim={appInert} inert={appInert} bind:this={left} bind:clientWidth={leftW}></div>
  <div class="spacer" data-tauri-drag-region></div>
  <button class="search" class:gone={!searchFits || !ready} class:dim={appInert} inert={appInert} bind:clientWidth={searchW} style:left={barW ? `${searchX}px` : null} style:max-width={barW ? `${searchRoom}px` : null} onclick={() => onsearch?.()} title="Commands and search (Ctrl+K)" aria-label="Commands and search (Ctrl+K)">
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.5"/><line x1="10.5" y1="10.5" x2="14" y2="14"/></svg>
    <span>Search</span>
    <span class="keys" aria-hidden="true"><kbd>Ctrl</kbd><kbd>K</kbd></span>
  </button>
  <div class="slot slot-right" class:dim={appInert} inert={appInert} bind:this={right} bind:clientWidth={rightW}></div>
  <!-- A click leaves focus where it was, as in any window's own buttons. -->
  <div class="caption" role="presentation" bind:clientWidth={capW} onmousedown={(e) => e.preventDefault()}>
    <button class="cap-btn" onclick={() => run(w => w.minimize())} title="Minimize" aria-label="Minimize">
      <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><line x1="0" y1="5" x2="10" y2="5"/></svg>
    </button>
    <button class="cap-btn cap-max" class:hover={maxHover} bind:this={maxBtn} onclick={() => run(w => w.toggleMaximize())} title={maximized ? 'Restore' : 'Maximize'} aria-label={maximized ? 'Restore' : 'Maximize'}>
      {#if maximized}
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect x="0.5" y="2.5" width="7" height="7" rx="1"/><path d="M2.5 2.5V1.5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1"/></svg>
      {:else}
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" rx="1"/></svg>
      {/if}
    </button>
    <button class="cap-btn cap-close" onclick={() => run(w => w.close())} title="Close" aria-label="Close">
      <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><line x1="0.5" y1="0.5" x2="9.5" y2="9.5"/><line x1="9.5" y1="0.5" x2="0.5" y2="9.5"/></svg>
    </button>
  </div>
</header>

<style>
  /* Above the lock screen (10001) and every modal scrim: the window must stay
     movable and closable whatever covers the page. */
  .titlebar {
    position: fixed; top: 0; left: 0; right: 0; z-index: 10002;
    height: var(--titlebar-h); display: flex; align-items: center;
    padding-left: 14px; user-select: none;
  }
  .spacer { flex: 1; align-self: stretch; }
  /* Every item is centred on the bar's own middle line. */
  /* The window buttons never give way: in a narrow window or with larger text
     the slots shrink and clip instead, leaving room for focus rings. */
  .slot { display: flex; align-items: center; align-self: stretch; min-width: 0; overflow: clip; overflow-clip-margin: 4px; transition: opacity var(--dur-hover) var(--ease-hover); }
  .slot.dim, .search.dim { opacity: .35; }
  /* Centred by searchX in the script (50% only until measured). A hairline
     field with no fill, so it reads as part of the bar. */
  .search {
    position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
    width: clamp(250px, 28vw, 400px); height: 28px; padding: 0 6px 0 11px;
    display: flex; align-items: center; gap: 8px; box-sizing: border-box;
    /* Half the strength of --field-bg: the bar is chrome, so its field stays
       quieter than the inputs in the page. */
    border: 1px solid transparent; border-radius: var(--r-s); cursor: pointer;
    background: color-mix(in srgb, var(--text) 2.5%, transparent); color: var(--faint); font: inherit; font-size: var(--fs-s); line-height: 1;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  .search:hover { background: color-mix(in srgb, var(--text) 8%, transparent); color: var(--muted); }
  .search { container-type: inline-size; overflow: hidden; }
  .search svg { flex-shrink: 0; }
  .keys { margin-left: auto; display: flex; gap: 3px; }
  @container (max-width: 130px) { .keys { display: none; } }
  @container (max-width: 64px) { .search span { display: none; } .search svg { margin: 0 auto; } }
  .keys kbd {
    font: inherit; font-size: var(--fs-2xs); line-height: 16px; padding: 0 5px;
    border: none; border-radius: 4px; color: var(--faint);
    background: color-mix(in srgb, var(--text) 4%, transparent);
  }
  .search.gone { display: none; }
  /* The name on the left gives way first; the buttons on the right keep their
     room down to the narrowest window (640 px at 150% text). */
  .slot-left { flex-shrink: 1; }
  .slot-right { margin-right: 10px; flex-shrink: 0; }
  .caption { display: flex; align-self: stretch; flex-shrink: 0; margin-left: auto; }
  .cap-btn {
    width: 46px; height: 100%; padding: 0; border: none; background: none; cursor: default;
    display: flex; align-items: center; justify-content: center; color: var(--muted);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .cap-btn svg { fill: none; stroke: currentColor; stroke-width: 1; }
  .cap-btn:hover, .cap-btn.hover { background: color-mix(in srgb, var(--text) 8%, transparent); color: var(--text); }
  .cap-close:hover { background: color-mix(in srgb, var(--danger) 85%, transparent); color: var(--on-accent); }
  /* Over a full dimming (Settings, a question, windows stacked) the light
     theme's gray buttons all but vanish into the gray: they turn white. */
  :global(body:not(.dark):has(.scrim:not(.soft), .settings-overlay, .confirm-scrim, .mini-modal-scrim, .prompt-scrim, .update-scrim, .notice-scrim)) .cap-btn:not(:hover):not(.hover) { color: var(--on-accent); }
</style>
