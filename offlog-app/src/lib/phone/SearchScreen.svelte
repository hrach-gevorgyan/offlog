<script lang="ts">
  import { watch } from '../watch.svelte';
  import Empty from './Empty.svelte';
  import { onMount } from 'svelte';
  import { searchAllTasks, searchProjectNotes, subscribe } from '../db';
  import type { TaskSearchMatch } from '../db';
  import { projects, spaces, showError } from '../store';
  import { push, actions, memo } from './nav';
  import { I } from './icons';
  import { soften } from '../tagColors';
  import { snippetAround } from '../utils';
  import { SEARCH_RESULT_LIMIT, searchCapNote } from '../constants';
  import TopBar from './TopBar.svelte';
  import TaskCard from './TaskCard.svelte';
  import TaskMenu from './TaskMenu.svelte';
  import { collapseIn, collapseOut } from '../motion';
  import { leaves, returns } from './rowMotion';

  const m = memo({ q: '', limit: 40 });
  let q = $state.raw(m.q), limit = $state(m.limit);
  // The search repeats in the empty state so a typo shows; a long one is cut.
  let echo = $derived(q.trim().length > 40 ? `${q.trim().slice(0, 39)}…` : q.trim());
  watch(() => q, () => { m.q = q; });
  let lastQ = m.q;
  watch(() => q, () => { if (q !== lastQ) { lastQ = q; limit = 40; } });
  watch(() => limit, () => { m.limit = limit; });
  let results = $state.raw<Awaited<ReturnType<typeof searchAllTasks>>>([]);
  let notes = $state.raw<Awaited<ReturnType<typeof searchProjectNotes>>>([]);
  let seq = 0;

  const WHERE: Partial<Record<TaskSearchMatch, string>> = { attachments: 'attachments' };
  type Result = (typeof results)[number];

  // The stretch of note or step text around the hit.
  function snippet(t: Result, q: string): [string, string, string] | null {
    const text = t.matchedIn === 'body' ? t.body
      : t.matchedIn === 'checklist' ? t.checklist?.find(i => i.text.toLowerCase().includes(q))?.text : undefined;
    return text ? snippetAround(text, q) : null;
  }

  let input = $state<HTMLInputElement>()!;
  function clear() { q = ''; input?.focus(); }

  // The card menu; {#key} bumped on every open (Sheet rule).
  let menuTask = $state.raw<Result | null>(null), menuSession = $state(0);
  function openMenu(t: Result) { menuTask = t; menuSession++; }

  async function run(query: string) {
    const my = ++seq;
    if (!query.trim()) { results = []; notes = []; return; }
    try {
      const [r, n] = await Promise.all([searchAllTasks(query.trim()), searchProjectNotes(query)]);
      if (my === seq) { results = r; notes = n; }
    } catch {
      showError('Could not search. Please try again.');
    }
  }
  watch(() => q, () => run(q));
  // Re-run on any write, so a finish, an Undo or a menu action shows at once.
  onMount(() => subscribe(() => run(q)));
  // Opening the tab goes straight to typing; coming back to results already
  // shown leaves the keyboard down.
  onMount(() => { if (!q) input?.focus({ preventScroll: true }); });
  let ql = $derived(q.trim().toLowerCase());
  let matchedProjects = $derived(ql ? $projects.filter(p => p.name.toLowerCase().includes(ql)) : []);
  const colorOf = (spaceId: string) => { const c = $spaces.find(s => s._id === spaceId)?.color; return c ? soften(c) : 'var(--faint)'; };
</script>

<TopBar panel title="Search" root />
<label class="field">
  {@html I.search}
  <input bind:this={input} bind:value={q} placeholder="Tasks, notes, steps, tags…" autocomplete="off" enterkeyhint="search" aria-label="Search" />
  {#if q}<button class="p-ib clr" onclick={clear} aria-label="Clear search">{@html I.x}</button>{/if}
</label>

{#if !ql}
  <Empty title="Search everything" text="Tasks, notes, steps, tags and projects." />
{:else}
  {#if matchedProjects.length}
    <div class="p-sec" role="heading" aria-level="2">Projects</div>
    <div class="p-group">
      {#each matchedProjects as p (p._id)}
        <button class="p-row" onclick={() => push({ k: 'project', id: p._id })}>
          <span class="p-dot" style="background:{colorOf(p.space_id)}"></span><span class="lbl">{p.name}</span>
        </button>
      {/each}
    </div>
  {/if}
  {#if notes.length}
    <div class="p-sec" role="heading" aria-level="2">Project notes</div>
    <div class="p-group">
      {#each notes as n (n.project._id)}
        {@const sn = snippetAround(n.body, ql)}
        <button class="p-row" onclick={() => push({ k: 'notes', id: n.project._id })}>
          <span class="p-dot" style="background:{colorOf(n.project.space_id)}"></span>
          <span class="lbl">{n.project.name}{#if sn}<small>{sn[0]}<mark>{sn[1]}</mark>{sn[2]}</small>{/if}</span>
        </button>
      {/each}
    </div>
  {/if}
  {#if results.length}
    <div class="p-sec" role="heading" aria-level="2">Tasks</div>
    {#each results.slice(0, Math.min(limit, SEARCH_RESULT_LIMIT)) as t, i (t._id)}
      {@const sn = snippet(t, ql)}
      {#if t.archived && !results[i - 1]?.archived}<div class="p-sec" role="heading" aria-level="2">Archived</div>{/if}
      <div in:collapseIn={{ on: returns(t._id) }} out:collapseOut={{ on: leaves(t._id) }}>
        <TaskCard task={t} highlight={t.matchedIn === 'title' ? ql : ''} menu onopen={() => actions.openTask(t)} onchanged={() => run(q)} onmenu={() => openMenu(t)}
          note={sn ? { pre: sn[0], hit: sn[1], post: sn[2] } : WHERE[t.matchedIn] ? { pre: `Matched in ${WHERE[t.matchedIn]}` } : null} />
      </div>
    {/each}
    {#if limit < SEARCH_RESULT_LIMIT && results.length > limit}<button class="p-tbtn more" onclick={() => (limit += 40)}>Show {Math.min(40, results.length - limit, SEARCH_RESULT_LIMIT - limit)} more</button>
    {:else if limit >= SEARCH_RESULT_LIMIT && results.length > SEARCH_RESULT_LIMIT}<p class="cap-note">{searchCapNote(results.length)}</p>{/if}
  {:else if !matchedProjects.length && !notes.length}
    <Empty title={`No matches for "${echo}"`} text="Archived projects aren't searched." />
  {/if}
{/if}

{#key menuSession}
  {#if menuTask}<TaskMenu task={menuTask} onclose={() => (menuTask = null)} />{/if}
{/key}

<style>
  .field { display: flex; align-items: center; gap: 8px; background: var(--surface); border-radius: 12px; padding: 10px var(--p-in); margin: 0 0 var(--p-gap-m); color: var(--faint); box-shadow: var(--p-shadow); }
  .field input { flex: 1; border: 0; outline: none; background: none; font: inherit; font-size: var(--p-fs-l); color: var(--text); min-width: 0; }
  .field:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
  .more { display: block; margin: 4px auto 0; }
  .cap-note { margin: 8px var(--p-in) 0; text-align: center; font-size: var(--p-fs-s); color: var(--muted); }
  .clr { margin: -8px -6px -8px 0; flex-shrink: 0; }
  .lbl mark { background: color-mix(in srgb, var(--accent) 22%, transparent); color: inherit; border-radius: 3px; }
  .lbl small { display: block; overflow: hidden; text-overflow: ellipsis; font-size: var(--p-fs-s); color: var(--faint); }
  .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
