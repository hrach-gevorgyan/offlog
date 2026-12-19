<script lang="ts">
  import { watch } from '../watch.svelte';
  import { onMount, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { tab, stack, arrival, switchTab, push, actions, TABS, toast, addContext, takeQueuedAdd, reselect, picking, showToast, holdToast, toastSpeech } from './nav';
  import { keepOpen } from './reopen';
  import { fabScrollTracker } from './fabScroll';
  import { sideways } from './sideways';
  import { saveScroll, restoreScroll, forgetScroll } from './keepScroll';
  import { rememberFocus, placeFocus, forgetFocus } from './screenFocus';
  import { prefersReducedMotion } from '../theme';
  import { exactAlarmNudge, requestExactAlarmPermission } from '../notifications';
  import type { Tab } from './nav';
  import { keyboardBarIn, keyboardFabIn, screenIn, screenOut, snackIn, snackOut, snackSwapIn, snackSwapOut } from '../motion';
  import { fly, scale } from 'svelte/transition';
  import { I, ON } from './icons';
  import './phone.css';
  import './bigText.css';
  import { watchTextSize } from './bigText';
  import { modalOpen } from '../store';
  import Home from './Home.svelte';
  import TaskListScreen from './TaskListScreen.svelte';
  import SearchScreen from './SearchScreen.svelte';
  import ProjectScreen from './ProjectScreen.svelte';
  import AgendaScreen from './AgendaScreen.svelte';
  import FocusScreen from './FocusScreen.svelte';
  import type { SharedDraft } from '../share';
  import QuickAddSheet from './QuickAddSheet.svelte';
  import ConfirmSheet from './ConfirmSheet.svelte';
  import { confirmRequest } from '../confirm';
  import { agendaDay } from './agenda/month';
  import SettingsScreen from './settings/SettingsScreen.svelte';
  import TaskScreen from './TaskScreen.svelte';
  import { warmNoteEditor } from './noteEditor';
  import StatusesScreen from './StatusesScreen.svelte';
  import NotesScreen from './NotesScreen.svelte';
  import SettingsPage from './settings/SettingsPage.svelte';

  onMount(() => {
    const onHide = () => { if (document.hidden) keepOpen(); };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  });

  let top = $derived($stack[$stack.length - 1]);
  let key = $derived(`${$tab}:${$stack.length}:${top.k}:${'id' in top ? top.id : 'page' in top ? top.page : ''}`);
  // Quick add opens here as a sheet; it adds where the user is looking: the
  // project and status on screen, or the day picked in Agenda's month.
  let qa = $state.raw<{ projectId: string | null; columnId: string | null; dueDate: string | null; shared: SharedDraft | null } | null>(null);
  let qaSession = $state(0);
  function openAdd(due: string | null = null, shared: SharedDraft | null = null) {
    const ctx = get(addContext), cur = get(stack).at(-1);
    const inProject = cur?.k === 'project' ? ctx : null;
    qa = { projectId: inProject?.projectId ?? null, columnId: inProject?.columnId ?? null, dueDate: due ?? (cur?.k === 'agenda' ? get(agendaDay) : null), shared };
    qaSession++;
  }
  // With the soft keyboard up, the nav bar and + button would eat the little
  // height left; hide them. The WebView resizes (adjustResize), so a large
  // drop from the tallest height seen at this width means the keyboard.
  let kb = $state(false);
  onMount(() => {
    const vv = window.visualViewport;
    let tallest = 0, width = 0, lastH = 0;
    const check = () => {
      const h = vv?.height ?? window.innerHeight, w = window.innerWidth;
      // A rotation with the keyboard up must not take the keyboard height as
      // the new baseline; keep the current state until typing stops.
      if (w !== width) { width = w; tallest = kb ? 0 : h; }
      // Rotated with the keyboard up: the first big growth is the keyboard
      // going away, which gives the real baseline.
      if (!tallest && h - lastH > 150) tallest = h;
      lastH = h;
      // Only while typing and not pinch-zoomed: a shorter window (split
      // screen, a docked dev panel) is not the keyboard.
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (!typing) tallest = Math.max(tallest, h);
      if (!tallest) return;
      kb = typing && (vv?.scale ?? 1) <= 1 && tallest - h > 150;
    };
    check();
    (vv ?? window).addEventListener('resize', check);
    // During focusout the next field is not focused yet; check once it is.
    const later = () => setTimeout(check, 0);
    document.addEventListener('focusout', later);
    document.addEventListener('focusin', check);
    return () => { (vv ?? window).removeEventListener('resize', check); document.removeEventListener('focusout', later); document.removeEventListener('focusin', check); };
  });

  onMount(warmNoteEditor);
  onMount(watchTextSize);

  onMount(() => {
    actions.quickAdd = openAdd;
    const queued = takeQueuedAdd();
    if (queued) openAdd(queued.due, queued.shared);
    actions.openSettings = () => push({ k: 'settings' });
    actions.openTask = (task) => push({ k: 'task', id: task._id });
  });

  // A toast replacing one still on screen crossfades in place instead of
  // rising again; read by both snackbars' transitions when they start.
  let lastToast = $state<number | null>(null), swap = $state(false);
  // The + rises by the snackbar's real height: large text makes it taller.
  let snackH = $state(52);
  watch(() => $toast, () => { const id = $toast?.id ?? null; swap = lastToast !== null && id !== null; lastToast = id; });

  const LABEL: Record<Tab, string> = { home: 'Home', today: 'Today', agenda: 'Agenda', search: 'Search' };

  // Scroll events do not bubble, so one capturing listener on the screens
  // sees every scroller inside them (Home's own list included).
  let screensEl = $state<HTMLElement>()!;
  let fabAway = $state(false);
  const fabScroll = fabScrollTracker(v => (fabAway = v));
  watch(() => key, () => { if (key) fabScroll.reset(); }); // a new screen starts with the + shown

  // Back, or a return to a tab, finds the list where it was left (keepScroll.ts).
  // Saved when the screen is covered or its tab left; a screen closed by Back
  // is gone, so nothing is kept for it.
  let shownKey = '', shownRoot: Element | null = null;
  watch(() => key, () => {
    if (shownKey && shownRoot && shownKey !== key) {
      if (get(arrival) === 'pop') { forgetScroll(shownKey); forgetFocus(shownKey); }
      else { saveScroll(shownKey, shownRoot); rememberFocus(shownKey, shownRoot); }
    }
    shownKey = key;
  });
  const keepPlace = (k: string) => (el: Element) => {
    shownRoot = el;
    const how = get(arrival);
    const unscroll = how === 'pop' || how === 'tab' ? restoreScroll(k, el) : undefined;
    const unfocus = placeFocus(k, el, how);
    return () => { unscroll?.(); unfocus(); };
  };
  onMount(() => {
    const on = (e: Event) => { if (e.target instanceof Element) fabScroll.onScroll(e.target); };
    screensEl.addEventListener('scroll', on, true);
    return () => screensEl.removeEventListener('scroll', on, true);
  });

  // Re-tapping the current tab at its root: back to the top of that screen.
  function scrollToTop() {
    const root = screensEl?.querySelector('.screen');
    if (!root) return;
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (el.scrollTop > 0) { if (el.scrollTo) el.scrollTo({ top: 0, behavior }); else el.scrollTop = 0; }
    }
  }
  // Both counters only react to bumps after mount, not to their current value.
  onMount(() => { const seen = get(reselect); return reselect.subscribe(n => { if (n > seen) scrollToTop(); }); });

  // A reminder just set while exact alarms are off: say so once, with the fix.
  onMount(() => {
    const seen = get(exactAlarmNudge);
    return exactAlarmNudge.subscribe(n => {
      if (n > seen) showToast('Reminders may be a few minutes late', undefined, { label: 'Turn on', run: () => { requestExactAlarmPermission(); } });
    });
  });
</script>

<div class="phone-shell" class:kb>
  <div class="screens" bind:this={screensEl}>
    {#key key}
      <div class="screen" {@attach keepPlace(untrack(() => key))} class:flush={top.k === 'home'} class:board={top.k === 'project'} class:no-lines={top.k === 'settings' || top.k === 'set'} in:screenIn={{ kind: $arrival }} out:screenOut={{ kind: $arrival }}>
        {#if top.k === 'home'}
          <Home />
        {:else if top.k === 'today' || top.k === 'late' || top.k === 'pinned'}
          <TaskListScreen kind={top.k} root={top.k === 'today' && $stack.length === 1} />
        {:else if top.k === 'search'}
          <SearchScreen />
        {:else if top.k === 'project'}
          <ProjectScreen id={top.id} />
        {:else if top.k === 'agenda'}
          <AgendaScreen />
        {:else if top.k === 'focus'}
          <FocusScreen />
        {:else if top.k === 'task'}
          <TaskScreen id={top.id} />
        {:else if top.k === 'statuses'}
          <StatusesScreen id={top.id} />
        {:else if top.k === 'notes'}
          <NotesScreen id={top.id} />
        {:else if top.k === 'settings'}
          <SettingsScreen />
        {:else if top.k === 'set'}
          <SettingsPage page={top.page} />
        {/if}
      </div>
    {/key}
  </div>

  {#if !kb && !$modalOpen && top.k !== 'settings' && top.k !== 'set' && top.k !== 'task' && top.k !== 'statuses' && top.k !== 'notes'}<button class="fab glass pop p-float" in:scale={keyboardFabIn} class:lift={!!$toast && !$sideways} style:--lift="{snackH + 12}px" class:away={fabAway} aria-hidden={fabAway || undefined} tabindex={fabAway ? -1 : undefined} onclick={() => actions.quickAdd()} aria-label="Add task">{@html I.plus}</button>{/if}

  {#if qa}
    {#key qaSession}
      <QuickAddSheet projectId={qa?.projectId ?? null} columnId={qa?.columnId ?? null} dueDate={qa?.dueDate ?? null} shared={qa?.shared ?? null} onclose={() => (qa = null)} />
    {/key}
  {/if}

  <!-- Keyed on the request object, so every confirm gets a fresh sheet. -->
  {#each $confirmRequest ? [$confirmRequest] : [] as r (r)}
    <ConfirmSheet req={r} />
  {/each}

  <!-- A keyed each, not {#if}{#key}: a key block inside an {#if} drops its
       outro when the {#if} closes, so the snackbar would vanish on timeout. -->
  {#each $toast ? [$toast] : [] as t (t.id)}
    <div class="snack glass pop p-float" bind:clientHeight={snackH} in:fly={swap ? snackSwapIn : snackIn} out:fly={swap ? snackSwapOut : snackOut}>
      <span class="msg">{t.text}</span>
      <!-- A leaving snackbar keeps its buttons through the outro: only the live one may act, so a fast double tap runs once. -->
      {#if t.undo}<button onfocus={() => holdToast(true)} onblur={() => holdToast(false)} onclick={() => { if ($toast?.id !== t.id) return; const u = t.undo; toast.set(null); u?.(); }}>Undo</button>
      {:else if t.action}<button onfocus={() => holdToast(true)} onblur={() => holdToast(false)} onclick={() => { if ($toast?.id !== t.id) return; const a = t.action; toast.set(null); a?.run(); }}>{t.action.label}</button>{/if}
    </div>
  {/each}

  <!-- Always mounted and only its text changes: a live region inserted
       already filled is often not announced. -->
  <div class="sr" role="status" aria-live="polite">{toastSpeech($toast)}</div>

  <!-- Out of the layout while the keyboard is up (it covers this space);
       rises back in as the keyboard goes down. -->
  {#if !kb && !$picking}
  <nav class="tabbar glass pop p-float" class:under={!!qa} aria-label="Main" in:fly={keyboardBarIn}>
    <span class="sel" style:--i={TABS.indexOf($tab)}></span>
    {#each TABS as t}
      <button class="tb" class:on={$tab === t} aria-current={$tab === t ? 'page' : undefined} onclick={() => switchTab(t)}>
        <span class="pill">{@html $tab === t ? ON[t] : I[t]}</span>
        {LABEL[t]}
      </button>
    {/each}
  </nav>
  {/if}
</div>

<style>
  .phone-shell { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--wash) 0 var(--wash-y) / 100% var(--wash-h) no-repeat var(--bg); color: var(--text);
    padding-left: env(safe-area-inset-left, 0px); padding-right: env(safe-area-inset-right, 0px);
    /* The menu floats this far up (dipping 4px into the swipe area's empty top);
       above --menu-end nothing hides behind it. */
    --menu-y: max(10px, calc(env(safe-area-inset-bottom, 0px) - 4px)); --menu-h: 62px; --menu-end: calc(var(--menu-y) + var(--menu-h) + 8px); }
  .phone-shell.kb { --menu-end: 0px; }
  /* Rows fade out before Android's own buttons or swipe line. */
  .phone-shell:not(.kb)::after { content: ''; position: absolute; inset: auto 0 0; height: calc(var(--menu-y) + var(--menu-h) / 2); z-index: 4; pointer-events: none; background: linear-gradient(transparent, var(--bg) calc(100% - var(--menu-y))); }
  .screens { position: relative; flex: 1; min-height: 0; overflow: hidden; }
  .screen { position: absolute; inset: 0; overflow-y: auto; overflow-x: hidden; padding: 0 16px calc(var(--menu-end) + 72px); background: var(--wash) 0 var(--wash-y) / 100% var(--wash-h) no-repeat var(--bg); scrollbar-width: none;
    /* The line being typed and a focused row stop clear of the two bars. */
    scroll-padding: calc(var(--p-bar) + 8px) 0 calc(var(--menu-end) + 8px); }
  .screen::-webkit-scrollbar { display: none; }
  .screen.flush { padding: 0; overflow: hidden; }
  .screen.board { padding: 0; display: flex; flex-direction: column; overflow: hidden; }

  .fab {
    position: absolute; right: 16px; bottom: calc(var(--menu-end) + 4px); z-index: 10;
    width: 56px; height: 56px; border-radius: 50%; border: 1px solid var(--glass-edge); padding: 0; cursor: pointer;
    /* Neutral as on the desktop, not accent: the brightest thing on screen should be content, not this button. */
    background: var(--surface); color: var(--text); display: flex; align-items: center; justify-content: center;
    /* translate rides with the snackbar (its timings: rises decelerating,
       drops accelerating); scale is the press. Separate properties, so a
       press is never slowed to the lift's pace. */
    transition: translate var(--dur-medium-out) var(--ease-accelerate), scale var(--dur-hover) var(--ease-hover), transform var(--dur-medium) var(--ease-decelerate), opacity var(--dur-medium) var(--ease-decelerate);
  }
  .fab :global(svg.i) { width: 24px; height: 24px; stroke-width: 2.2; }
  .fab:active { scale: .95; }
  /* Rises above the snackbar instead of hiding under it. */
  .fab.lift { translate: 0 calc(-1 * var(--lift)); transition: translate var(--dur-medium) var(--ease-decelerate), scale var(--dur-hover) var(--ease-hover), transform var(--dur-medium) var(--ease-decelerate), opacity var(--dur-medium) var(--ease-decelerate); }
  /* Scrolled away: drops below the bar's edge, leaving accelerating and
     returning decelerating. */
  .fab.away { transform: translateY(96px) scale(.6); opacity: 0; pointer-events: none;
    transition: translate var(--dur-medium-out) var(--ease-accelerate), scale var(--dur-hover) var(--ease-hover), transform var(--dur-medium-out) var(--ease-accelerate), opacity var(--dur-medium-out) var(--ease-accelerate); }

  .snack {
    position: absolute; left: 20px; right: 20px; bottom: var(--menu-end); z-index: 20;
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    color: var(--text); border-radius: 26px; padding: 4px 8px 4px 20px; min-height: 52px;
    font-size: var(--p-fs-m); line-height: 1.35;
  }
  .msg { min-width: 0; padding: 8px 0; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .snack button { transition: background var(--dur-hover) var(--ease-hover); font: inherit; font-weight: 700; color: var(--accent-ink); background: none; border: 0; min-height: 44px; padding: 0 14px; border-radius: 22px; cursor: pointer; flex-shrink: 0; }
  .snack button:active { background: var(--press); }

  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

  /* A floating glass pill, bottom middle, that pages pass under. */
  .tabbar {
    position: absolute; left: 20px; right: 20px; bottom: var(--menu-y); z-index: 5; box-sizing: border-box; margin-inline: auto; max-width: 352px; height: var(--menu-h);
    display: flex; padding: 4px; border-radius: calc(var(--menu-h) / 2); background: var(--glass-solid);
  }
  /* Quick add stands in its place. */
  .tabbar.under { visibility: hidden; }
  .tb { position: relative; z-index: 0; flex: 1; min-width: 0; transition: color var(--dur-medium) var(--ease-standard); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; font: inherit; font-size: var(--p-fs-xs); line-height: 14px; font-weight: 600; color: color-mix(in srgb, var(--text) 78%, var(--surface)); background: none; border: 0; border-radius: calc(var(--menu-h) / 2 - 4px); padding: 0; cursor: pointer; }
  .tb:active .pill { scale: .86; }
  .tb.on { color: var(--text); }
  .pill { transition: scale var(--dur-hover) var(--ease-hover), color var(--dur-medium) var(--ease-standard); display: flex; align-items: center; justify-content: center; height: 25px; }
  .pill :global(svg.i) { width: 24px; height: 24px; }
  .tb.on .pill { color: var(--text); }
  /* The selected tab's capsule: one, sliding between them. */
  .sel { position: absolute; inset: 4px auto 4px 4px; width: calc((100% - 8px) / 4); border-radius: calc(var(--menu-h) / 2 - 4px); background: var(--sel-fill); box-shadow: var(--sel-ring); transform: translateX(calc(var(--i) * 100%)); transition: transform var(--dur-large) var(--ease-standard); }
  :global(body.high-contrast) .sel { box-shadow: inset 0 0 0 2px var(--text); }
  @media (prefers-contrast: more) { .sel { box-shadow: inset 0 0 0 2px var(--text); } }

  /* Sideways, the camera hole (and Android's three buttons) is at the left or
     right end: both ends keep the same clear margin (--side). */
  @media (orientation: landscape) and (max-height: 500px) {
    .phone-shell { padding-inline: 0; --side: max(16px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px)); --menu-h: 54px; }
    .tb { gap: 0; }
    .tb .pill { height: 24px; }
    .pill :global(svg.i) { width: 22px; height: 22px; }
    .fab { right: var(--side); bottom: var(--menu-y); width: 54px; height: 54px; }
    .snack { left: calc(var(--side) + 64px); right: calc(var(--side) + 64px); bottom: var(--menu-end); max-width: 560px; margin-inline: auto; }
    .screen { padding-bottom: calc(var(--menu-end) + 12px); }
    .screen:not(.flush):not(.board) { padding-inline: max(var(--side), calc((100% - var(--p-col)) / 2)); }
  }
</style>
