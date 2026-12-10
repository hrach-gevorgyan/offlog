<script lang="ts">
  // The desktop's floating + button. App.svelte decides when it shows.
  let { besideNotes, onclick }: { besideNotes: boolean; onclick: () => void } = $props();
</script>

<button class="fab" class:beside-notes={besideNotes} {onclick} title="Quick add task (Ctrl+N)" aria-label="Quick add task">
  <svg viewBox="0 0 16 16" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <line x1="8" y1="2" x2="8" y2="14"/><line x1="2" y1="8" x2="14" y2="8"/>
  </svg>
</button>

<style>
  .fab {
    position: fixed; bottom: 24px; right: 24px; z-index: 300;
    width: 50px; height: 50px; border-radius: 50%;
    /* Neutral glass, not accent: the brightest thing on screen should be
       content, not this button. */
    background: color-mix(in srgb, var(--surface) 88%, transparent); color: var(--text);
    border: 1px solid var(--glass-edge); cursor: pointer;
    box-shadow: inset 0 1px 0 var(--glass-hi), var(--elev-2);
    display: flex; align-items: center; justify-content: center;
    transition: transform var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  .fab.beside-notes { right: calc(var(--notes-w) + 14px + 24px); }
  .fab:hover { transform: scale(1.08); border-color: var(--glass-edge-hover); }
  .fab:active { transform: scale(.96); }
</style>
