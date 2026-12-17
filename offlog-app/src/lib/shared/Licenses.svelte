<script lang="ts">
  // The licenses of everything Offlog ships (scripts/notices.js), read only
  // when opened: the file is far larger than the page around it.
  import { showError } from '../store';

  let text = $state('');
  async function load(e: Event) {
    const box = e.currentTarget as HTMLDetailsElement;
    if (!box.open || text) return;
    try {
      const r = await fetch('./licenses.txt');
      if (!r.ok) throw new Error(String(r.status));
      text = await r.text();
    } catch {
      box.open = false;
      showError('Could not open the licenses. Please try again.');
    }
  }
</script>

<details ontoggle={load}>
  <summary>Open-source licenses<span class="chev" aria-hidden="true"></span></summary>
  <!-- The engine itself makes a scrolling box reachable by keyboard. -->
  <div class="text">{text || 'Loading…'}</div>
</details>

<style>
  summary { cursor: pointer; font-weight: 600; min-height: 44px; display: flex; align-items: center; justify-content: space-between; }
  /* The flex summary loses the engine's marker; this one shows it opens. */
  .chev { width: 7px; height: 7px; border-right: 1.6px solid currentColor; border-bottom: 1.6px solid currentColor; transform: rotate(-45deg); color: var(--faint); transition: transform var(--dur-small) var(--ease-standard); }
  details[open] .chev { transform: rotate(45deg); }
  .text {
    max-height: 50vh; overflow-y: auto; overscroll-behavior: contain; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;
    font-size: var(--fs-s); line-height: 1.45; color: var(--muted); padding-bottom: 12px;
  }
</style>
