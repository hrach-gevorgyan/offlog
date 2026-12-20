<script lang="ts">
  import { tick } from 'svelte';
  import { fly } from 'svelte/transition';
  import { popIn, popOut } from '../motion';

  // Native <select> renders as the bare OS picker on Android (a plain list
  // in a system sheet, no app styling at all) — jarring next to every other
  // overlay in the app, which is a themed panel. This is a themed dropdown
  // that looks and behaves the same on every platform. Keyboard-navigable
  // (Up/Down/Enter/Escape) and closes on an outside click; Escape here
  // stops propagation so it only closes this popover, not a parent modal
  // it happens to be opened inside of.

  interface Props {
    // dotColor is optional and additive -- every existing caller omits it and
    // renders exactly as before. Only priority currently sets it.
    options?: { value: string; label: string; group?: string; dotColor?: string }[];
    value: string;
    placeholder?: string;
    placement?: 'up' | 'down';
    disabled?: boolean;
    // Names the control for screen readers when no visible <label> does.
    ariaLabel?: string | undefined;
    onchange?: (detail: string) => void;
  }

  let {
    options = [],
    value = $bindable(),
    placeholder = 'Select…',
    placement = 'down',
    disabled = false,
    ariaLabel = undefined,
    onchange
  }: Props = $props();

  const uid = $props.id();
  let open = $state(false);
  let triggerEl = $state<HTMLButtonElement>()!;
  let panelEl = $state<HTMLDivElement>()!;
  let highlighted = $state(0);

  function groupOptions(opts: typeof options): [string, typeof options][] {
    const groups = new Map<string, typeof options>();
    for (const o of opts) {
      const g = o.group ?? '';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(o);
    }
    return [...groups.entries()];
  }

  // Focus must move into the panel on every open: onPanelKey is wired to
  // panelEl's keydown, not the trigger's, so leaving focus on the trigger
  // (as a mouse click does) makes the arrow keys dead.
  async function openPanel() {
    if (disabled) return;
    open = true;
    highlighted = Math.max(0, options.findIndex(o => o.value === value));
    await tick();
    panelEl?.focus();
    showHighlighted();
  }
  function highlight(i: number) {
    highlighted = Math.max(0, Math.min(i, options.length - 1));
    tick().then(showHighlighted);
  }
  const showHighlighted = () => panelEl?.querySelector('.highlighted')?.scrollIntoView?.({ block: 'nearest' });
  function close() { open = false; triggerEl?.focus(); }
  function toggle() { if (open) close(); else openPanel(); }

  function choose(o: { value: string }) {
    value = o.value;
    onchange?.(o.value);
    close();
  }

  function onTriggerKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openPanel();
    }
  }

  function onPanelKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); highlight(highlighted + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); highlight(highlighted - 1); }
    else if (e.key === 'Home') { e.preventDefault(); highlight(0); }
    else if (e.key === 'End') { e.preventDefault(); highlight(options.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (options[highlighted]) choose(options[highlighted]); }
    else if (e.key === 'Tab') { close(); }
  }

  function onWindowClick(e: MouseEvent) {
    if (!open) return;
    const t = e.target as Node;
    if (triggerEl?.contains(t) || panelEl?.contains(t)) return;
    // The click already moved focus to whatever it landed on (a text box):
    // only take focus back when it would otherwise be lost with the panel.
    open = false;
    const a = document.activeElement;
    if (!a || a === document.body || panelEl?.contains(a)) triggerEl?.focus();
  }
  let selected = $derived(options.find(o => o.value === value));
  let grouped = $derived(groupOptions(options));
</script>

<svelte:window onclick={onWindowClick} />

<div class="custom-select">
  <button
    type="button"
    class="cs-trigger"
    class:cs-disabled={disabled}
    bind:this={triggerEl}
    {disabled}
    onclick={toggle}
    onkeydown={onTriggerKey}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-label={ariaLabel ? `${ariaLabel}: ${selected?.label ?? placeholder}` : undefined}
  >
    <span class="cs-value">{#if selected?.dotColor}<span class="cs-dot" style="background:{selected.dotColor}"></span>{/if}{selected?.label ?? placeholder}</span>
    <svg class="cs-chevron" viewBox="0 0 10 6" width="10" height="6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="1,1 5,5 9,1" /></svg>
  </button>

  {#if open}
    <div class="cs-panel glass pop" class:placement-up={placement === 'up'} bind:this={panelEl} role="listbox" tabindex="-1" aria-label={ariaLabel ?? placeholder} aria-activedescendant={options[highlighted] ? `${uid}-${highlighted}` : undefined} onkeydown={onPanelKey} in:fly={popIn} out:fly={popOut}>
      {#each grouped as [group, opts] (group)}
        {#if group}<div class="cs-group-label">{group}</div>{/if}
        {#each opts as o (o.value)}
          {@const idx = options.indexOf(o)}
          <button
            type="button"
            class="cs-option"
            class:selected={o.value === value}
            class:highlighted={idx === highlighted}
            role="option"
            id="{uid}-{idx}"
            tabindex="-1"
            aria-selected={o.value === value}
            onclick={() => choose(o)}
            onmouseenter={() => highlighted = idx}
          >{#if o.dotColor}<span class="cs-dot" style="background:{o.dotColor}"></span>{/if}{o.label}</button>
        {/each}
      {/each}
    </div>
  {/if}
</div>

<style>
  .custom-select { position: relative; width: 100%; }

  .cs-trigger {
    width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: .45rem .6rem; border: 1px solid transparent; border-radius: var(--radius-sm);
    background: var(--field-bg); color: var(--text); font-size: var(--fs-m); font-family: inherit;
    cursor: pointer; text-align: left; transition: border-color var(--dur-hover) var(--ease-hover);
  }
  .cs-trigger:hover { border-color: var(--border-strong); }
  .cs-trigger.cs-disabled { opacity: .5; cursor: default; }
  .cs-trigger:focus-visible, .cs-trigger[aria-expanded="true"] { outline: none; border-color: var(--accent); }
  .cs-value { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* inline-block, not flex -- keeps every dot-less select's existing
     ellipsis truncation untouched. */
  .cs-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 7px; vertical-align: middle; }
  .cs-chevron { flex-shrink: 0; opacity: .6; }

  .cs-panel {
    position: absolute; left: 0; right: 0; top: calc(100% + 6px); z-index: 20;
    border-radius: var(--radius-sm); overflow-y: auto;
    /* Exactly 7 options visible before scrolling: .cs-option is ~30px
       tall (.4rem padding top/bottom + .85rem text), 1px gap between
       each, plus this panel's own .3rem padding — 7*30 + 6*1 + 2*4.8. */
    max-height: 225.6px;
    padding: .3rem; display: flex; flex-direction: column; gap: 1px;
  }
  .cs-panel.placement-up { top: auto; bottom: calc(100% + 6px); }

  .cs-group-label {
    font-family: var(--mono); font-size: var(--fs-2xs); text-transform: uppercase; letter-spacing: .06em;
    color: var(--faint); padding: .35rem .5rem .15rem;
  }
  .cs-option {
    display: block; width: 100%; text-align: left; background: none; border: none; cursor: pointer;
    padding: .4rem .55rem; border-radius: var(--r-s); font-size: var(--fs-m); color: var(--text);
  }
  .cs-panel:focus-visible { outline: none; }
  .cs-option.highlighted { background: var(--hover); }
  .cs-panel:focus-visible .cs-option.highlighted { box-shadow: inset 0 0 0 1.5px var(--accent); }
  .cs-option.selected { background: var(--pick-fill); color: var(--pick-ink); font-weight: 600; }
  .cs-option.selected.highlighted { background: color-mix(in srgb, var(--pick-fill) 86%, transparent); }
</style>
