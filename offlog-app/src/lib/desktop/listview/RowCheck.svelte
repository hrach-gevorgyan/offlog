<script lang="ts">
  interface Props {
    checked: boolean;
    label: string;
    head?: boolean;
    onclick: (e: MouseEvent) => void;
  }
  let { checked, label, head = false, onclick }: Props = $props();
</script>

<button class="row-check" class:head-check={head} class:checked role="checkbox" aria-checked={checked} aria-label={label} {onclick}>
  {#if checked}<svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="var(--on-accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,6.5 5,9.5 10,3"/></svg>{/if}
</button>

<style>
  .row-check {
    position: relative; z-index: 1;
    width: 16px; height: 16px; padding: 0; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    border-radius: 5px; border: 1.6px solid var(--border-strong);
    background: var(--surface); transition: border-color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .row-check:hover { border-color: var(--accent); }
  .row-check.checked { background: var(--accent); border-color: var(--accent); }
  .head-check { margin: 0; }
  /* An invisible 24px+ hit area around the small box (inset from the
     padding box, inside the border); the grid's 14px gap keeps it off the
     neighbouring cell. */
  .row-check::before { content: ''; position: absolute; inset: -6px; }
</style>
