<script lang="ts">
  import { back, actions } from './nav';
  import { I } from './icons';
  import { onDestroy, type Snippet } from 'svelte';
  import { claimStatusBar } from '../theme';

  interface Props {
    title: string;
    sub?: string;
    /** A tab's first screen has no back arrow and carries the Settings gear. */
    root?: boolean;
    /** Opt-in: a long title wraps to two lines instead of truncating at one. */
    wrap?: boolean;
    /** A main screen's header: a glass panel, the desktop views' look.
        Every bar sticks to the top and expects the screen's 16px gutter. */
    panel?: boolean;
    /** The task screen sticks its bar itself. */
    bare?: boolean;
    /** Ends the line under the title. */
    subEnd?: Snippet;
    /** Buttons at the right end. */
    children?: Snippet;
  }
  let { title, sub = '', root = false, wrap = false, panel = false, bare = false, subEnd, children }: Props = $props();
  // Every screen has one TopBar: it carries the background on under the clock.
  const strip = claimStatusBar({ lightIcons: false, glow: true });
  onDestroy(() => strip.release());
</script>

<div class="wrap-stage" class:stick={!bare} class:stage={panel}>
<div class:head={panel} class:glass={panel} class:fluid-panel={panel}>
<header class="bar" class:split={panel && !!subEnd}>
  {#if !root}<button class="ib back" onclick={back} aria-label="Back">{@html I.back}</button>{/if}
  <div class="ttl"><h1 class:root class:wrap>{title}</h1>{#if sub && panel}<p class="sub"><span class="tx">{sub}</span>{@render subEnd?.()}</p>{/if}</div>
  <span class="acts">
    {@render children?.()}
    {#if root}<button class="ib" onclick={() => actions.openSettings()} aria-label="Settings">{@html I.gear}</button>{/if}
  </span>
</header>
{#if sub && !panel}<p class="sub" class:root>{sub}</p>{/if}
</div>
</div>

<style>
  .bar { display: flex; align-items: center; gap: 4px; min-height: var(--p-bar); }
  .ttl { flex: 1; min-width: 0; }
  h1 { margin: 0; font-size: var(--p-fs-t); font-weight: 700; letter-spacing: -.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  h1.root { margin-left: 2px; }
  h1.wrap { white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; line-height: 1.2; overflow-wrap: anywhere; }
  .acts { display: flex; gap: 2px; flex-shrink: 0; }
  .ib, .acts :global(.ib) {
    width: 44px; height: 44px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    background: none; border: 0; padding: 0; cursor: pointer; color: var(--muted);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .back { margin-left: -10px; color: var(--text); }
  .back :global(svg) { width: 24px; height: 24px; }
  .ib:active, .acts :global(.ib:active) { background: var(--col-bg); }
  /* 48px touch target around the 44px visual. */
  .ib, .acts :global(.ib) { position: relative; }
  .ib::before, .acts :global(.ib::before) { content: ''; position: absolute; inset: -2px; border-radius: 50%; }
  .acts :global(.ib.on) { color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 14%, var(--surface)); }
  /* Under the title, where it starts: past the back arrow (44px, less its 10px
     pull, plus the bar's 4px gap). */
  .sub { font-size: var(--p-fs-s); color: var(--faint); margin: -6px 2px 12px 38px; }
  .sub.root { margin-left: 2px; }
  /* Bare, the wrappers drop out of layout. */
  .wrap-stage:not(.stick), .wrap-stage:not(.stick) > div { display: contents; }
  /* Sticks to the top of the screen's scroller, so Back and the screen's
     actions stay in reach and the list passes under the glass. */
  .stick { position: sticky; top: 0; z-index: 3; margin: 0 calc(-1 * var(--p-edge)); padding: 0 var(--p-edge); }
  .stage { margin-bottom: 10px; padding-block: 2px 4px; }
  /* The screen's own background again, so the bar can't be told from it; rows
     passing under fade out instead of meeting an edge. */
  .stick::before { content: ''; position: absolute; inset: 0 0 var(--fade-out, 0px); z-index: -1; pointer-events: none; background: var(--wash) 0 var(--wash-y) / 100% var(--wash-h) no-repeat var(--bg); -webkit-mask-image: linear-gradient(black calc(100% - 10px), transparent); mask-image: linear-gradient(black calc(100% - 10px), transparent); }
  /* The fade reaches past the bar only where a gap follows it: never over the
     first card at rest. */
  .stage, .stick:has(> div > .sub) { --fade-out: -10px; }
  /* Title and sub on the content line; the last icon ends where card content does. */
  .head { padding: 0 4px 0 var(--p-in); }
  .head .bar { min-height: 56px; }
  .head .ttl { padding: 7px 0; }
  .head h1 { line-height: 1.2; }
  .head .sub { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* With a control on the second line: the actions sit beside the title and
     the second line runs the full width under both. */
  .split { display: grid; grid-template: "back title acts" auto "back sub sub" auto / auto minmax(0, 1fr) auto; row-gap: 0; padding: 6px 0 7px; }
  .split .ttl { display: contents; }
  .split .back { grid-area: back; }
  .split h1 { grid-area: title; align-self: center; }
  .split .acts { grid-area: acts; align-self: start; margin: -7px 0 -9px; }
  .head .split .sub { grid-area: sub; display: flex; align-items: center; gap: 8px; margin-right: 12px; overflow: visible; }
  .split .tx { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .head h1.root { margin-left: 0; }
  /* Sideways: one thin line, title then subtitle, and no panel around it. A
     page keeps a centred column (PhoneApp), so the bar stays inside it. */
  @media (orientation: landscape) and (max-height: 500px) {
    .stick { margin: 0 0 4px; padding: 0; }
    .stick::before { left: calc(-1 * var(--side)); right: calc(-1 * var(--side)); }
    .wrap-stage.stick, .wrap-stage.stick:has(> div > .sub) { --fade-out: 0px; }
    h1, h1.wrap { font-size: 19px; white-space: nowrap; display: block; }
    .ib, .acts :global(.ib) { height: 40px; }
    .stick > div { display: flex; align-items: center; gap: 4px; min-height: var(--p-bar); }
    .stick > div > .bar { display: contents; }
    .stick .back { order: 0; flex-shrink: 0; }
    .stick .ttl { order: 1; flex: 0 1 auto; padding: 0; }
    .stick .acts { order: 3; margin: 0 -10px 0 auto; align-items: center; }
    .stick > div > .sub, .head .sub { order: 2; margin: 0 0 0 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .stick > div > .sub { flex: 1; min-width: 0; }
    .stick.stage > .head.glass.fluid-panel { padding: 0; background: none; border-color: transparent; box-shadow: none; backdrop-filter: none; }
    .stage .ttl { display: flex; align-items: baseline; min-width: 0; flex: 1 1 auto; }
    .stage h1 { flex: 0 1 auto; min-width: 0; }
    .stage .sub { flex: 0 10000 auto; min-width: 0; }
    .head > .bar.split .ttl { display: contents; }
    .head > .bar.split h1 { order: 1; align-self: center; }
    .head > .bar.split .sub { order: 2; flex: 1 1 auto; margin: 0 4px 0 8px; display: flex; overflow: visible; }
  }
</style>
