<script lang="ts">
  // A Material bottom sheet: scrim, drag handle, Escape, Android back, and
  // drag-down-to-dismiss on the handle.
  //
  // Calls closeOnBack() at setup, so — like every closeOnBack consumer —
  // it MUST be mounted behind a {#key} that changes on every real open
  // (see modalStack.ts and CLAUDE.md). Close by calling the bound `close`
  // or through the scrim or Back; never by flipping the parent's
  // flag directly, or the history entry is left behind.
  import { onMount, onDestroy, tick } from 'svelte';
  import { fade } from 'svelte/transition';
  import { closeOnBack, releaseLayer } from '../modalStack';
  import { haptic } from '../haptics';
  import { scrimIn, scrimOut, sheetIn, sheetOut } from '../motion';
  import { get } from 'svelte/store';
  import { confirmRequest } from '../confirm';
  import { trapFocus } from '../focusTrap';
  import { holdModal } from '../modalHold';
  import { prefersReducedMotion } from '../theme';
  import './phone.css';

  interface Props {
    title?: string;
    label?: string;
    // The confirm sheet: drawn above every other sheet, and owns Escape.
    raised?: boolean;
    // Quick add: a frosted card clear of the edges, over a light dim.
    float?: boolean;
    children?: import('svelte').Snippet<[any]>;
    onclosing?: () => void;
    onclose?: () => void;
  }

  let {
    title = '',
    label = '',
    raised = false,
    float = false,
    children,
    onclosing,
    onclose
  }: Props = $props();

  // `closing` fires as the exit starts, `close` once it has played.
  let open = $state(true);
  // Svelte plays no intro on a component's own root while it is created:
  // the sheet is drawn one step after mounting, so it slides in.
  let drawn = $state(false);
  // The parent unmounts this on `close`; the outro runs first.
  const requestClose = closeOnBack(() => { open = false; onclosing?.(); });
  // Safe after the sheet already went (Android back during an await): a
  // second history.back() would pop the screen underneath.
  export function close() { if (open) requestClose(); }

  let panel = $state<HTMLDivElement>()!;
  // While a finger holds the handle the sheet follows it 1:1 (no
  // transition). Let go short of the threshold and it glides back up; past
  // it, the exit carries on from where the finger left it (sheetOut's from).
  let dragY = $state(0), startY = $state<number | null>(null);
  let dragging = $derived(startY !== null);
  function down(e: PointerEvent) {
    startY = e.clientY;
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* the pointer already left */ }
  }
  // Crossing the point where letting go closes it is felt once each way.
  const CLOSE_AT = 90;
  function move(e: PointerEvent) {
    if (startY === null) return;
    const was = dragY > CLOSE_AT;
    dragY = Math.max(0, e.clientY - startY);
    if (dragY > CLOSE_AT !== was) haptic(was ? 'unedge' : 'edge');
  }
  function up() {
    if (startY === null) return;
    startY = null;
    if (dragY > CLOSE_AT) requestClose(); else dragY = 0;
  }
  // The finger whose hold opened the sheet is still down; lifting it can land
  // a click on the scrim, which is no tap on the background.
  let pressed = false;
  function scrimTap(e: MouseEvent) { if (pressed || e.detail === 0) requestClose(); }
  // The same lift can land a click on a row of the sheet that opened under
  // the finger: a pointer click counts only after a press that began inside.
  // A keyboard click (detail 0) always counts.
  function pressFirst(node: HTMLElement) {
    let began = false;
    const down = () => { began = true; };
    const click = (e: MouseEvent) => { if (!began && e.detail !== 0) { e.stopPropagation(); e.preventDefault(); } };
    node.addEventListener('pointerdown', down, true);
    node.addEventListener('click', click, true);
    return () => { node.removeEventListener('pointerdown', down, true); node.removeEventListener('click', click, true); };
  }

  // A confirm raised from inside the sheet owns Escape while it is open.
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || (!raised && get(confirmRequest))) return;
    e.stopPropagation();
    requestClose();
  }

  // The keyboard resizes the window in one step while the keyboard itself
  // slides, so a bottom-anchored sheet would jump. Put it back where it was
  // (no transition), then let it glide to its new place in step with the
  // keyboard. Newer WebViews fire a burst of resizes for one keyboard move
  // (a bogus intermediate height, then the real one, within a frame), so the
  // offset is measured from the height before the burst, not the last event.
  let kbOff = $state(0), kbJump = $state(false);
  onMount(() => {
    const vv = window.visualViewport;
    let lastH = vv?.height ?? window.innerHeight, baseH = lastH, burst = false;
    const onResize = () => {
      const h = vv?.height ?? window.innerHeight;
      if (!burst) baseH = lastH;
      lastH = h;
      const d = baseH - h;
      if (dragging || prefersReducedMotion()) return;
      if (Math.abs(d) < 80) { if (burst) kbOff = 0; return; }
      kbJump = true;
      kbOff = d;
      if (burst) return;
      burst = true;
      requestAnimationFrame(() => requestAnimationFrame(() => { burst = false; kbJump = false; kbOff = 0; }));
    };
    (vv ?? window).addEventListener('resize', onResize);
    return () => (vv ?? window).removeEventListener('resize', onResize);
  });

  let release: (() => void) | undefined, opener: HTMLElement | null = null;
  onMount(() => {
    opener = document.activeElement as HTMLElement | null;
    release = holdModal();
    drawn = true;
    tick().then(() => panel?.focus());
  });
  // Focus goes back to whatever opened the sheet, if it is still there.
  // Taken away without closing (its item deleted on another device): the Back
  // layer goes too, or the next Back closes nothing.
  onDestroy(() => { releaseLayer(requestClose); release?.(); if (opener?.isConnected) opener.focus(); });
  // The sticky title takes a hairline edge only while rows scroll under it.
  let scrolled = $state(false);
</script>

<svelte:window onkeydown={onKey} />

{#if open && drawn}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="psheet-scrim" class:raised class:soft={float} onpointerdown={() => (pressed = true)} onclick={scrimTap} in:fade={scrimIn} out:fade={scrimOut}></div>
  <div
    class="psheet glass solid" class:raised class:float class:dragging class:kbjump={kbJump} role="dialog" aria-modal="true" aria-label={label || title || 'Sheet'} tabindex="-1" bind:this={panel}
    onscroll={() => (scrolled = panel.scrollTop > 4)}
    style:transform={dragY || kbOff ? `translateY(${dragY + kbOff}px)` : null}
    use:trapFocus
    {@attach pressFirst}
    in:sheetIn
    out:sheetOut={{ from: dragY }}
    onoutroend={() => onclose?.()}
  >
    <div class="grab-zone" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} role="presentation">
      <div class="grab"></div>
    </div>
    {#if title}<h2 class:edge={scrolled}>{title}</h2>{/if}
    {@render children?.({ close, })}
  </div>
{/if}

<style>
  /* Below ConfirmDialog (700) so a confirm raised from inside a sheet shows on top. */
  .psheet-scrim { position: fixed; inset: 0; background: rgba(0,0,0,.38); z-index: 650; }
  .psheet {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 651; outline: none;
    max-height: 88dvh; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none;
    color: var(--text); border-radius: 22px 22px 0 0;
    border-width: 1px 0 0; box-shadow: var(--elev-3-up);
    /* Solid over the dimming scrim: any see-through fill reads as dirty grey
       there, and the sticky handle and title would show as a lighter band. */
    --glass-fill: var(--surface);
    padding: 0 16px calc(16px + env(safe-area-inset-bottom, 0px));
    transition: transform var(--dur-medium) var(--ease-standard);
  }
  .psheet::-webkit-scrollbar { display: none; }
  .psheet-scrim.soft { background: rgba(0,0,0,.16); }
  .psheet.float {
    left: 8px; right: 8px; bottom: calc(8px + env(safe-area-inset-bottom, 0px)); padding: 0 12px 12px; overflow: hidden;
    border-width: 1px; border-color: var(--pop-edge); border-radius: 26px; box-shadow: inset 0 1px 0 var(--pop-hi), var(--elev-3);
  }
  .psheet.float .grab-zone { background: none; padding: 8px 0 4px; }
  .psheet.float .grab { width: 32px; height: 4px; }
  /* The frost sits on a layer of its own: a blurred sheet would be the
     containing block of its fixed popovers. */
  @supports (backdrop-filter: blur(1px)) {
    @media (prefers-reduced-transparency: no-preference) {
      :global(body:not(.reduce-transparency):not(.high-contrast)) .psheet.float { --glass-fill: transparent; }
      :global(body:not(.reduce-transparency):not(.high-contrast)) .psheet.float::before {
        content: ''; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none;
        background: color-mix(in srgb, var(--surface) 72%, transparent); backdrop-filter: blur(22px) saturate(1.3);
      }
    }
  }
  .psheet-scrim.raised { z-index: 700; }
  .psheet.raised { z-index: 701; }
  .psheet.dragging, .psheet.kbjump { transition: none; }
  /* The handle and title stay put while a tall sheet scrolls, on the sheet's
     own fill so rows passing under them stay hidden. */
  .grab-zone { position: sticky; top: 0; z-index: 1; background: inherit; padding: 10px 0 12px; touch-action: none; cursor: grab; }
  .grab { width: 40px; height: 5px; border-radius: 3px; background: var(--border-strong); margin: 0 auto; }
  h2 { position: sticky; top: 27px; z-index: 1; background: inherit; margin: 0 -4px 8px; padding: 0 8px 4px; font-size: var(--p-fs-xl); font-weight: 700; }
  h2.edge { box-shadow: 0 1px 0 var(--line); }
  /* Sideways, a sheet keeps a phone's width, centred. */
  @media (orientation: landscape) and (max-height: 500px) {
    .psheet { left: max(0px, calc((100% - 600px) / 2)); right: max(0px, calc((100% - 600px) / 2)); max-height: 94dvh; }
    .grab-zone { padding: 7px 0 5px; }
    h2 { top: 17px; margin-bottom: 4px; font-size: var(--p-fs-l); }
    .psheet { padding-bottom: max(12px, env(safe-area-inset-bottom, 0px)); }
    .psheet.float { left: max(8px, env(safe-area-inset-left, 0px), calc((100% - 680px) / 2)); right: max(8px, env(safe-area-inset-right, 0px), calc((100% - 680px) / 2)); bottom: 6px; padding-bottom: 8px; }
    .psheet.float .grab-zone { padding: 6px 0 0; }
    .psheet.float .grab { display: none; }
  }
</style>
