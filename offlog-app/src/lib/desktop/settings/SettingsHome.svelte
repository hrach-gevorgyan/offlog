<script lang="ts">
  import { CATEGORIES, type Category } from './categories';

  // Settings' home: one tile per topic, each with how that topic stands now.
  interface Props {
    activeCategory: Category | null;
    tileStatus: Record<Category, string>;
    /** A tile glows only when that topic needs the user. */
    needsAttention: Partial<Record<Category, boolean>>;
    conflictCount: number;
    onselect: (key: Category) => void;
  }

  let { activeCategory, tileStatus, needsAttention, conflictCount, onselect }: Props = $props();
</script>

<nav class="settings-nav" aria-label="Settings sections">
  <div class="nav-head">
    <h3 class="nav-title">Settings</h3>
    <p class="nav-sub">Everything here is saved on this device.</p>
  </div>
  {#each CATEGORIES as cat (cat.key)}
    <button class="nav-item" class:active={activeCategory === cat.key} class:needs={needsAttention[cat.key]} aria-current={activeCategory === cat.key ? 'page' : undefined} onclick={() => onselect(cat.key)}>
      <svg viewBox={cat.vb ?? '0 0 18 18'} width="16" height="16" fill="none" stroke="currentColor" stroke-width={cat.vb ? 1.8 : 1.5} stroke-linecap="round" stroke-linejoin="round">{@html cat.icon}</svg>
      <span class="tile-text"><span class="tile-label">{cat.label}</span><span class="tile-status">{tileStatus[cat.key]}</span></span>
      {#if cat.key === 'sync' && conflictCount > 0}<span class="nav-badge">{conflictCount}</span>{/if}
      <svg class="chevron" viewBox="0 0 8 14" width="7" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="1,1 7,7 1,13"/></svg>
    </button>
  {/each}
</nav>

<style>
  .settings-nav {
    width: 190px; flex-shrink: 0; display: flex; flex-direction: column; gap: .1rem;
    border-right: 1px solid var(--border); padding: 1.1rem .6rem; overflow-y: auto;
  }
  .nav-head { margin: 0 0 .5rem; padding: 0 .5rem; }
  .nav-title { margin: 0; font-size: var(--fs-xl); letter-spacing: -.01em; }
  .nav-sub { margin: 3px 0 0; font-size: var(--fs-s); color: var(--faint); font-weight: 400; }
  .nav-item {
    display: flex; align-items: center; gap: .55rem;
    background: none; border: none; cursor: pointer; text-align: left;
    padding: .55rem .55rem; border-radius: var(--radius-sm);
    color: var(--muted); font-size: var(--fs-m); font-weight: 500;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .nav-item svg { flex-shrink: 0; opacity: .8; }
  .nav-item span { flex: 1; }
  .nav-item:hover { background: var(--hover); }
  .nav-item.active { background: var(--sel-fill); color: var(--text); box-shadow: var(--sel-ring); }
  .nav-item.active svg { opacity: 1; color: var(--accent); }
  /* `.nav-item span{flex:1}` above (class+element, specificity 11) beats
     plain `.nav-badge` (specificity 10) regardless of source order, so
     this badge stretched to fill the row instead of sizing to its own
     content -- needs the extra class in the selector to actually win. */
  .nav-item .nav-badge {
    flex: 0 0 auto;
  }
  .chevron { display: none; flex-shrink: 0; opacity: .5; }

  .tile-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .tile-status { font-size: var(--fs-xs); color: var(--muted); font-weight: 400; }
  /* Desktop: a home of topic tiles, each with its current state; choosing
     one swaps the whole panel to that topic, with Back to return. */
  @media (min-width: 641px) {
    .settings-nav {
      width: 100%; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
      grid-auto-rows: min-content; align-content: start; gap: 14px;
      padding: 1.6rem 1.8rem; border-right: none;
    }
    .nav-head { grid-column: 1 / -1; margin: 0 0 .3rem; padding: 0; }
    .nav-item {
      flex-direction: column; align-items: flex-start; gap: 14px;
      min-height: 112px; padding: 16px; border-radius: var(--r-l);
      background: color-mix(in srgb, var(--text) 2.5%, transparent); border: 1px solid var(--glass-edge);
      transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
    }
    .nav-item:hover { background: color-mix(in srgb, var(--text) 4.5%, transparent); border-color: var(--glass-edge-hover); }
    .nav-item > svg:first-child { width: 20px; height: 20px; color: var(--muted); }
    .tile-label { font-size: var(--fs-m); font-weight: 600; color: var(--text); }
    /* Needs the user: a warm edge and glow plus a dot, never a filled tile. */
    .nav-item.needs { border-color: color-mix(in srgb, var(--due-soon-ink) 38%, transparent); box-shadow: 0 0 18px color-mix(in srgb, var(--due-soon-ink) 14%, transparent); }
    .nav-item.needs .tile-status { color: var(--due-soon-ink); }
    .nav-item.needs::after {
      content: ''; position: absolute; top: 16px; right: 16px; width: 7px; height: 7px; border-radius: 50%;
      background: var(--due-soon-ink); box-shadow: 0 0 8px color-mix(in srgb, var(--due-soon-ink) 60%, transparent);
    }
    .nav-item { position: relative; }
    .nav-item .nav-badge { position: absolute; top: 12px; right: 12px; }
    /* The conflict count already marks the corner; the dot would sit under it. */
    .nav-item.needs:has(:global(.nav-badge))::after { content: none; }
  }

  /* Narrow: category list OR full-width detail, never both — see the
     SettingsPanel's script comment for why a two-column squeeze fails on phones. */
  @media (max-width: 640px) {
    .settings-nav { width: 100%; border-right: none; }
    .chevron { display: block; }
  }
</style>
