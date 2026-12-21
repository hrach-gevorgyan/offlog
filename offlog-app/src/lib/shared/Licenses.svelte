<script lang="ts">
  // Every package Offlog ships, A–Z (scripts/notices.js), read only when opened:
  // the list is far larger than the page around it. A row opens its license text.
  import { tick } from 'svelte';
  import { showError } from '../store';

  type Entry = { name: string; version: string; license: string; text?: number; author?: string };
  let list = $state.raw<{ entries: Entry[]; texts: string[] } | null>(null);
  let query = $state('');
  let open = $state<string | null>(null);

  const key = (e: Entry) => `${e.name} ${e.version}`;
  // License files are hard-wrapped near 80 columns, which wraps raggedly on a
  // narrow screen: a line runs on into the next when that one goes on in lower
  // case, or follows a full line and is no list item or copyright; short lines
  // (titles, copyrights) keep their own. Indents go.
  const reflow = (t: string) => t.replace(/^[ \t]+/gm, '').replace(/\n(?=[a-z])|(?<=[^\n]{39}[^\n-])\n(?=(?!Copyright)[^\s\-*•(\d])/g, ' ');
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return !list ? [] : q ? list.entries.filter(e => `${e.name} ${e.license}`.toLowerCase().includes(q)) : list.entries;
  });

  async function load(e: Event) {
    const box = e.currentTarget as HTMLDetailsElement;
    if (!box.open || list) return;
    try {
      const r = await fetch('./licenses.json');
      if (!r.ok) throw new Error(String(r.status));
      list = await r.json();
      // The list is its own scroll box: bring all of it into sight.
      await tick();
      box.scrollIntoView({ block: 'nearest' });
    } catch {
      box.open = false;
      showError('Could not open the licenses. Please try again.');
    }
  }
</script>

<details ontoggle={load}>
  <summary>Open-source licenses<span class="chev" aria-hidden="true"></span></summary>
  {#if !list}
    <p class="note">Loading…</p>
  {:else}
    <p class="note">Offlog is built with the open-source work below. Thank you to everyone who made it.</p>
    <input class="find" type="search" bind:value={query} placeholder="Search {list.entries.length} libraries" aria-label="Search libraries" autocomplete="off" />
    <!-- The engine itself makes a scrolling box reachable by keyboard. -->
    <ul class="rows">
      {#each shown as e (key(e))}
        <li>
          <button class="row" aria-expanded={open === key(e)} onclick={() => open = open === key(e) ? null : key(e)}>
            <span class="name">{e.name}</span>
            <span class="meta">{[e.version, e.license].filter(Boolean).join(' · ')}</span>
          </button>
          {#if open === key(e)}
            <div class="text">{e.text !== undefined ? reflow(list.texts[e.text]) : `Its package names the ${e.license} license without including the text${e.author ? `. By ${e.author}.` : '.'}`}</div>
          {/if}
        </li>
      {:else}
        <li class="note">No library matches.</li>
      {/each}
    </ul>
  {/if}
</details>

<style>
  summary { cursor: pointer; font-weight: 600; min-height: 44px; display: flex; align-items: center; justify-content: space-between; }
  /* The flex summary loses the engine's marker; this one shows it opens. */
  .chev { width: 7px; height: 7px; border-right: 1.6px solid currentColor; border-bottom: 1.6px solid currentColor; transform: rotate(-45deg); color: var(--faint); transition: transform var(--dur-small) var(--ease-standard); }
  details[open] .chev { transform: rotate(45deg); }
  .note { margin: 0 0 10px; font-size: var(--fs-s); line-height: 1.45; color: var(--muted); }
  .find {
    width: 100%; box-sizing: border-box; min-height: 36px; padding: 0 12px; margin-bottom: 6px;
    border: 1px solid var(--line); border-radius: var(--r-m); background: var(--field-bg); color: var(--text); font: inherit; font-size: var(--fs-m);
  }
  /* The one scroll box here, short enough to sit whole in the page around it;
     at either end the wheel goes on to that page. An open license grows the
     list instead of scrolling in a box of its own. */
  .rows { list-style: none; margin: 0; padding: 0 0 8px; max-height: min(60vh, 400px); overflow-y: auto; }
  .rows li + li { border-top: 1px solid var(--line); }
  .row {
    background: none; border: 0; color: inherit; font: inherit; text-align: left; box-sizing: border-box; width: 100%; min-height: 40px; padding: 8px 2px; cursor: pointer;
    display: flex; align-items: baseline; justify-content: space-between; gap: 12px;
  }
  .name { font-size: var(--fs-m); color: var(--text); overflow-wrap: anywhere; }
  .meta { font-size: var(--fs-s); color: var(--faint); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .row[aria-expanded="true"] .name { font-weight: 600; }
  .text {
    white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;
    font-size: var(--fs-s); line-height: 1.45; color: var(--muted); padding: 2px 2px 12px;
  }
</style>
