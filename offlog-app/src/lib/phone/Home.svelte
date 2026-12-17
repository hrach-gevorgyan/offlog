<script module lang="ts">
  import { applyHeroShift } from './livingHero';
  // The mark's entrance belongs to the app opening, not to every return to
  // Home; a module flag lives exactly as long as the launch does.
  let markPlayed = false;
</script>

<script lang="ts">
  import { watch } from '../watch.svelte';
  import { soften } from '../tagColors';
  import NewProjectSheet from './NewProjectSheet.svelte';
  import { onMount, onDestroy, untrack } from 'svelte';
  import type { ProjectDoc } from '../types';
  import { getDashboardData, getTaskById, subscribe, syncState } from '../db';
  import { staleHostAlert } from '../discovery';
  import { spaces, projects, showError } from '../store';
  import { loadFocusLock, focusDone, FOCUS_CHANGED } from '../focusLock';
  import { prefersReducedMotion, claimStatusBar } from '../theme';
  import { push, actions } from './nav';
  import { greeting, shortDate } from './format';
  import { localDateStr } from '../utils';
  import { onNewDay } from '../today';
  import { I } from './icons';
  import { sideways } from './sideways';
  import { MARK_PATHS } from '../shared/mark';
  import { markIn } from '../motion';

  type Data = Awaited<ReturnType<typeof getDashboardData>>;
  let data = $state.raw<Data | null>(null);
  let focus = $state.raw({ done: 0, total: 0 });

  // Loads overlap (every change re-runs one); only the newest may land.
  let loadSeq = 0;
  async function load() {
    const mine = ++loadSeq;
    hour = new Date().getHours();
    try {
      const d = await getDashboardData();
      const lock = loadFocusLock();
      const locked = lock ? (await Promise.all(lock.taskIds.map(id => getTaskById(id)))).filter(t => t && !t.deleted && !t.archived) : [];
      if (mine !== loadSeq) return;
      const last = (pid: string) => d.byProject[pid]?.lastColId;
      data = d;
      focus = { total: locked.length, done: locked.filter(t => focusDone(t!, last(t!.project_id))).length };
    } catch {
      if (mine === loadSeq) showError('Could not load Home. Reopen the app to try again.');
    }
  }

  // New project sheet: {#key} bumped on every open (Sheet.svelte rule).
  let newIn = $state<string | null>(null), newSession = $state(0);
  function newProject(spaceId: string) { newIn = spaceId; newSession++; }

  let unsub: (() => void) | undefined;
  onMount(() => { applyHeroShift(); load(); unsub = subscribe(load); });
  // Its own claim of the glow strip (Home has no TopBar), taken when Home appears: the screen it
  // returns from may still be animating out with a claim of its own.
  let strip: ReturnType<typeof claimStatusBar> | undefined;
  onMount(() => { strip = claimStatusBar({ lightIcons: false, glow: true }); });
  onDestroy(() => { unsub?.(); if (raf) cancelAnimationFrame(raf); strip?.release(); });
  // Coming back to the app the next morning shows the new day.
  function onVisible() { if (!document.hidden) { todayStr = localDateStr(new Date()); applyHeroShift(); load(); } }
  onMount(() => { document.addEventListener('visibilitychange', onVisible); return () => document.removeEventListener('visibilitychange', onVisible); });
  onMount(() => onNewDay(d => { todayStr = d; load(); }));
  onMount(() => { window.addEventListener(FOCUS_CHANGED, load); return () => window.removeEventListener(FOCUS_CHANGED, load); });

  // A fresh install: the band invites the first task; everything else stays.
  let firstRun = $derived(!!data && data.totalTasks === 0);
  let left = $derived(data?.todayOpenCount ?? 0);
  let doneToday = $derived(data?.todayDoneCount ?? 0);
  let total = $derived(left + doneToday);
  let late = $derived(data ? Object.values(data.byProject).reduce((n, p) => n + p.overdue, 0) : 0);
  let pinned = $derived(data ? Object.values(data.byProject).reduce((n, p) => n + p.pinned, 0) : 0);
  // One dash per task due today, capped so a heavy day still fits one line.
  let dashN = $derived(Math.max(1, Math.min(total, 12)));
  let dashOn = $derived(Math.round(doneToday * dashN / Math.max(total, 1)));
  // Unsorted is the catch-all, so it sits last on Home whatever its stored
  // position (the stored order is left alone).
  const UNSORTED = 'space:unsorted';
  // Spaces holding projects come first, so what the user has is on top.
  const hasProjects = (ps: ProjectDoc[], id: string) => ps.some(p => p.space_id === id);
  let sortedSpaces = $derived([...$spaces].sort((a, b) =>
    Number(!hasProjects($projects, a._id)) - Number(!hasProjects($projects, b._id))
    || Number(a._id === UNSORTED) - Number(b._id === UNSORTED)
    || a.position - b.position));
  // A project arriving by sync can re-sort the list; while a finger is down,
  // and briefly after it lifts, the rows stay where they are so a tap lands
  // on what was under it. The update applies once the touch is over.
  let held = $state(false), release: ReturnType<typeof setTimeout> | undefined;
  let shownSpaces = $state.raw(untrack(() => sortedSpaces)), shownProjects = $state.raw($projects);
  watch(() => [held, sortedSpaces, $projects], () => { if (!held) { shownSpaces = sortedSpaces; shownProjects = $projects; } });
  function hold() { clearTimeout(release); held = true; }
  function letGo() { clearTimeout(release); release = setTimeout(() => (held = false), 400); }
  onDestroy(() => clearTimeout(release));
  let todayStr = $state.raw(localDateStr(new Date()));
  // Read again with every load, so the morning does not open on last night's greeting.
  let hour = $state.raw(new Date().getHours());

  // The top bar is see-through over the hero, then turns into the regular
  // page-coloured bar across the last 40px before the hero's lowest point
  // passes under it. --t follows the finger; nothing here is timed.
  let heroH = $state(0), t = $state(0), fill = $state(0), markY = $state(0), raf = 0;
  // Mounted after Home, so its entrance plays even on the app's first frame
  // (an intro does not run on the initial render).
  let markShown = $state(false);
  const markReplay = !markPlayed;
  const markEntrance = (node: Element) => (markReplay ? markIn(node) : { duration: 0 });
  onMount(() => { markShown = true; markPlayed = true; });
  // The bar is see-through over the band, so the band's lines would slide
  // under the "Offlog" title. Each line fades out over the 30px before it
  // reaches the title (a large title collapsing); at rest the first line sits
  // 74px down, fully visible.
  let heroEl = $state<HTMLElement>()!;
  function fadeHeroLines(y: number) {
    const body = heroEl?.querySelector<HTMLElement>('.hbody');
    if (!body) return;
    // The band doesn't scroll away sideways: a fade from upright must go.
    if ($sideways) { for (const l of body.children) (l as HTMLElement).style.opacity = ''; return; }
    // All reads before any write: interleaving them forces a layout per line
    // on every scroll frame.
    const lines = Array.from(body.children) as HTMLElement[];
    const base = heroEl.offsetTop + body.offsetTop - y;
    const tops = lines.map(l => base + l.offsetTop);
    lines.forEach((line, i) => {
      const o = Math.min(1, Math.max(0, (tops[i] - 44) / 30));
      line.style.opacity = o < 1 ? String(o) : '';
    });
  }

  // Only what will not mend itself: being away from the computer is normal,
  // and says nothing here. A PC set up again, the PC beside the phone not
  // answering, and a conflict to settle each need the person.
  let syncNeeds = $state.raw(false);
  const readSync = () => { syncNeeds = syncState.status === 'error' || !!syncState.hostHere || syncState.conflictCount > 0; };
  let syncStuck = $derived(syncNeeds || !!$staleHostAlert);
  readSync();
  syncState.listeners.add(readSync);
  onDestroy(() => { syncState.listeners.delete(readSync); });

  let scrolledTo = 0;
  // After the turn's own layout, which moves every line.
  // Not on opening: the band is still settling then, and every line is whole.
  let turned = untrack(() => $sideways);
  watch(() => $sideways, () => {
    if ($sideways === turned) return;
    turned = $sideways;
    requestAnimationFrame(() => fadeHeroLines(scrolledTo));
  });
  function onScroll(e: Event) {
    const y = scrolledTo = (e.currentTarget as HTMLElement).scrollTop;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const end = heroH - 48, span = 40; // 48: --p-bar
      const lin = Math.min(1, Math.max(0, (y - (end - span)) / span));
      t = lin * lin * (3 - 2 * lin); // smoothstep: the muddy middle of the mix passes quickly
      // The mark fades out as the hero leaves.
      fill = Math.min(1, Math.max(0, (y - (heroH - 150)) / 24));
      // Inside the band the mark scrolls with it; easing it back down a third
      // of the way makes it move slower than the page (depth).
      markY = prefersReducedMotion() ? 0 : y * .4;
      fadeHeroLines(y);
    });
  }
</script>

<svelte:window onpointerdown={hold} onpointerup={letGo} onpointercancel={letGo} />

<div class="home">
  <div class="appbar" style="--t:{$sideways ? 1 : t}">
    <span class="bt">
      <b>Offlog</b>
      <small>{firstRun ? 'No tasks yet' : total ? `${left} left` : 'Nothing due today'}</small>
    </span>
    <button class="ibtn" onclick={() => actions.openSettings()} aria-label={syncStuck ? 'Settings. Sync needs you' : 'Settings'}>{@html I.gear}{#if syncStuck}<span class="need"></span>{/if}</button>
  </div>

  <div class="scr" onscroll={onScroll}>
    <div class="lead">
    <div class="hero" bind:clientHeight={heroH} bind:this={heroEl}>
      {#if markShown}
        <div class="markwrap" aria-hidden="true" in:markEntrance>
          <svg class="mark" viewBox="0 0 1024 1024" style="transform:translateY({markY}px);opacity:{0.1 * (1 - fill)}">
            {#each MARK_PATHS as d}<path {d} />{/each}
          </svg>
        </div>
      {/if}
      <div class="hpanel glass">
      {#if firstRun}
        <button class="hbody" onclick={() => actions.quickAdd()}>
          <span class="hi">{greeting(hour)} <span>· {shortDate(todayStr)}</span></span>
          <span class="none">Add your first task</span>
        </button>
      {:else}
      <button class="hbody" class:pending={!data} onclick={() => push({ k: 'today' })} aria-label={total ? `Open Today: ${left} left, ${doneToday} of ${total} done${late ? `, ${late} overdue` : ''}` : `Open Today: nothing due${late ? `, ${late} overdue` : ''}`}>
        <span class="hi">{greeting(hour)} <span>· {shortDate(todayStr)}</span></span>
        {#if total || !data}
          <span class="count"><b>{left}</b><span>left today</span></span>
          <span class="track">{#each Array(dashN) as _, i}<i class:on={i < dashOn}></i>{/each}</span>
        {:else}
          <span class="none">Nothing due today</span>
        {/if}
      </button>
      {/if}
      </div>
    </div>

    <div class="tiles" class:pending={!data}>
      <button class="tile" onclick={() => push({ k: 'late' })}>
        <span class="top"><span class="ic">{@html I.late}</span><b class:late={late > 0} class:quiet={!late}>{late}</b></span><span class="lbl">Overdue</span>
      </button>
      <button class="tile" onclick={() => push({ k: 'focus' })}>
        <span class="top"><span class="ic">{@html I.focus}</span><b class:quiet={!focus.total}>{focus.done}/{focus.total || 3}</b></span><span class="lbl">Focus</span>
      </button>
      <button class="tile" onclick={() => push({ k: 'pinned' })}>
        <span class="top"><span class="ic">{@html I.pin}</span><b class:quiet={!pinned}>{pinned}</b></span><span class="lbl">Pinned</span>
      </button>
    </div>
    </div>

    {#each shownSpaces as s (s._id)}
      {@const ps = shownProjects.filter(p => p.space_id === s._id).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.position - b.position)}
      <div class="p-sec sec" role="heading" aria-level="2">
        <span>{s.name}</span>
        {#if ps.length}<button class="secadd" onclick={() => newProject(s._id)} aria-label="New project in {s.name}">{@html I.plus}</button>{/if}
      </div>
      <div class="p-group">
        {#each ps as p (p._id)}
          {@const st = data?.byProject[p._id]}
          <button class="p-row" onclick={() => push({ k: 'project', id: p._id })}>
            <span class="p-dot" style="background:{soften(s.color)}"></span>
            <span class="lbl">{p.name}</span>
            {#if p.pinned}<span class="pin" aria-label="Pinned">{@html I.pin}</span>{/if}
            {#if st?.overdue}<span class="late-n">{st.overdue} overdue</span>{/if}
            {#if st?.open}<span class="p-n">{st.open}<span class="p-sr">{` open task${st.open === 1 ? '' : 's'}`}</span></span>{/if}
          </button>
        {/each}
        {#if !ps.length}
          <button class="p-row acc add" onclick={() => newProject(s._id)}>
            <span class="plus">{@html I.plus}</span><span class="lbl">New project</span>
          </button>
        {/if}
      </div>
    {/each}
    {#if data?.completedLast7Days}
      <p class="stat">{data.completedLast7Days} finished in the past 7 days{data.busiestProjectName ? ` · busiest: ${data.busiestProjectName}` : ''}</p>
    {/if}
  </div>
</div>

{#if newIn}
  {#key newSession}
    <NewProjectSheet spaceId={newIn} oncreated={(v) => push({ k: 'project', id: v._id })} onclose={() => (newIn = null)} />
  {/key}
{/if}

<style>
  .home { position: absolute; inset: 0; overflow: hidden; }
  .scr { position: absolute; inset: 0; overflow-y: auto; padding: 0 16px calc(var(--menu-end) + 72px); scroll-padding: calc(var(--p-bar) + 8px) 0 calc(var(--menu-end) + 8px); scrollbar-width: none; }
  .scr::-webkit-scrollbar { display: none; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }

  .appbar {
    position: absolute; top: 0; left: 0; right: 0; z-index: 6; height: var(--p-bar);
    display: flex; align-items: center; gap: 12px; padding: 0 20px 0 calc(var(--p-edge) + var(--p-in));
    color: var(--text);
  }
  /* The screen's own background fades in behind the bar, with no edge (TopBar's .stick). */
  .appbar::before { content: ''; position: absolute; inset: 0 0 -14px; z-index: -1; opacity: var(--t); pointer-events: none; background: var(--wash) 0 var(--wash-y) / 100% var(--wash-h) no-repeat var(--bg); -webkit-mask-image: linear-gradient(black calc(100% - 14px), transparent); mask-image: linear-gradient(black calc(100% - 14px), transparent); }
  .bt { display: flex; flex-direction: column; justify-content: center; min-width: 0; }
  .bt b { font-size: var(--p-fs-t); font-weight: 700; letter-spacing: -.01em; line-height: 1.1; }
  .bt small { font-size: var(--p-fs-s); font-weight: 600; color: var(--faint); overflow: hidden; height: calc(var(--t) * 16px); opacity: clamp(0, calc(var(--t) * 2 - 1), 1); }
  .ibtn { position: relative; margin-left: auto; width: 44px; height: 44px; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: inherit; }
  .need { position: absolute; top: 8px; right: 8px; width: 9px; height: 9px; border-radius: 50%; background: var(--danger); }
  .ibtn:active { background: color-mix(in srgb, currentColor 12%, transparent); }

  /* Off to the right, partly under the glass panel, which frosts it. */
  .markwrap { position: absolute; right: -92px; top: -36px; width: 252px; height: 252px; pointer-events: none; }
  /* Opacity is set inline: 10%, fading out as the hero leaves. */
  .mark { width: 100%; height: 100%; color: var(--accent); fill: currentColor; }

  /* Clipped sideways only (the mark hangs off the right edge): a full clip
     would cut the panel's shadow at the bottom. */
  .hero {
    position: relative; overflow-x: clip;
    margin: 0 -16px; padding: var(--p-bar) 16px 10px;
  }
  .hpanel { position: relative; border-radius: 22px; padding: var(--p-in); }
  /* stretch is spelled out: older WebViews give buttons align-items:
     flex-start, which collapses the tile rows and the progress track. */
  .hbody { position: relative; display: flex; flex-direction: column; align-items: stretch; width: 100%; color: inherit; }
  .hbody:active { opacity: .85; }
  .hi { font-size: var(--p-fs-m); margin: 0 0 10px; font-weight: 500; }
  .hi span { color: var(--muted); font-weight: 400; }
  .pin { display: flex; color: var(--faint); }
  .pin :global(svg) { width: 14px; height: 14px; }
  .count { display: flex; align-items: baseline; gap: 10px; }
  .count b { font-size: 56px; font-weight: 800; letter-spacing: -.04em; line-height: .9; }
  .count span { font-size: var(--p-fs-xl); font-weight: 600; }
  .none { font-size: 28px; font-weight: 800; letter-spacing: -.02em; line-height: 1.15; margin-bottom: 4px; }
  .track { display: flex; gap: 5px; max-width: 190px; margin-top: 14px; }
  .track i { flex: 1; height: 6px; border-radius: 3px; background: color-mix(in srgb, var(--text) 14%, transparent); transition: background var(--dur-medium) var(--ease-standard); }
  .track i.on { background: var(--accent); }

  .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--p-gap-s); margin: 2px 0 0; position: relative; z-index: 2; }
  /* Before the first load the numbers would read as a real "nothing due /
     0 late" for a frame; the usual layout holds the space instead. */
  .hbody.pending > :not(.hi), .tiles.pending b { visibility: hidden; }
  .tile { background: var(--surface); border-radius: 12px; box-shadow: var(--p-shadow); padding: 12px var(--p-in); display: flex; flex-direction: column; align-items: stretch; gap: 6px; transition: transform var(--dur-hover) var(--ease-hover); }
  .tile:active { transform: scale(.98); }
  .top { display: flex; justify-content: space-between; align-items: center; }
  .ic { display: flex; color: var(--faint); }
  .tile b { font-size: 20px; font-weight: 700; }
  .tile b.late { color: var(--overdue-ink); }
  .tile b.quiet { color: var(--faint); }
  .tile .lbl { font-size: var(--p-fs-s); font-weight: 600; color: var(--muted); }

  /* The row is 32px for the + button, so the outer margins give back its extra
     height: the name still sits a section gap below and a label gap above. */
  .p-sec.sec { justify-content: space-between; min-height: 32px; margin: calc(var(--p-gap-l) - 8px) var(--p-in) 0; }
  .secadd { position: relative; width: 44px; height: 44px; margin: -6px -14px -6px 0; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: var(--faint); transition: background var(--dur-hover) var(--ease-hover); }
  .secadd:active { background: var(--col-bg); }
  /* 48px touch target around the 44px visual. */
  .ibtn::before, .secadd::before { content: ''; position: absolute; inset: -2px; border-radius: 50%; }
  /* Lighter than the space name it sits beside; the 44px target stays. */
  .secadd :global(svg.i) { width: 16px; height: 16px; }
  .p-row.add { font-size: var(--p-fs-m); min-height: 48px; }
  /* Dot and + sit in the 22px icon column, so names start on the text line. */
  .p-row > .p-dot { margin: 0 7px; }
  .plus { display: flex; width: 22px; justify-content: center; }
  .plus :global(svg) { width: 18px; height: 18px; }
  /* Two lines before truncating: at large system font sizes one line cuts most names. */
  .p-row .lbl { flex: 1; min-width: 0; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .late-n { color: var(--overdue-ink); font-size: var(--p-fs-xs); font-weight: 600; }
  /* Inset by the + button's column (16px edge + 56px) on both sides, so it
     stays centred and wraps instead of running under the button. */
  .stat { font-size: var(--p-fs-s); color: var(--faint); text-align: center; text-wrap: balance; margin: 4px 0 0; padding: 0 56px; }

  /* Sideways: today and the three tiles share one row, so projects start at once. */
  @media (orientation: landscape) and (max-height: 500px) {
    .scr { padding: 0 max(var(--side), calc((100% - var(--p-col)) / 2)) calc(var(--menu-end) + 12px); }
    .appbar { padding-inline: calc(max(var(--side), calc((100% - var(--p-col)) / 2)) + 2px) max(var(--side), calc((100% - var(--p-col)) / 2)); }
    .appbar::before { bottom: 0; }
    .appbar .ibtn { margin-right: -10px; height: 40px; }
    .bt b { font-size: 19px; }
    .bt small, .markwrap { display: none; }
    .lead { display: grid; grid-template-columns: 1.25fr 1.75fr; gap: 8px; padding-top: calc(var(--p-bar) + 4px); }
    .hero { display: grid; margin: 0; padding: 0; overflow: visible; }
    .hpanel { display: flex; align-items: center; padding: 8px 14px; border-radius: 14px; }
    .hbody { gap: 6px; }
    .hi { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); }
    .count b { font-size: 28px; }
    .count span { font-size: var(--p-fs-m); }
    .none { font-size: var(--p-fs-xl); margin: 0; }
    .track { margin-top: 0; }
    .tiles { margin: 0; }
    .tile { padding: 9px 12px; gap: 4px; }
    .p-sec.sec { margin-top: 4px; }
  }
</style>
