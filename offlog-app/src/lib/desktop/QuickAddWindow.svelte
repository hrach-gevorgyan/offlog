<script lang="ts">
  // Quick Add's own small window (Windows: Ctrl+Alt+N in any app, or the tray).
  // It has no database; desktop/quickWindow.ts, in the main window, answers it.
  // The window is Windows' frosted glass and always the form's own height: its
  // lists open inside it. A click on another app puts it away.
  import { onMount, tick } from 'svelte';
  import { emitTo, listen } from '@tauri-apps/api/event';
  import type { ProjectDoc, SpaceDoc } from '../types';
  import type { QuickTask } from '../quickCreate';
  import { invokeTauri } from '../../config';
  import { applyTheme } from '../theme';
  import { installNativeFeel } from './nativeFeel';
  import { shortcutLetter } from '../utils';
  import { followStoredZoom } from './textSize';
  import QuickAddForm from './QuickAddForm.svelte';

  let data = $state.raw<{ projects: ProjectDoc[]; spaces: SpaceDoc[]; activeProjectId: string } | null>(null);
  // Bumped for an empty form. Put away by a click elsewhere, the form stays as
  // it was; Escape and a finished add clear it.
  let session = $state(0), saving = $state(false), error = $state('');
  let form = $state<QuickAddForm>();

  const hide = () => invokeTauri('hide_quick_add').catch(() => {});
  function done() { session++; error = ''; saving = false; hide(); }

  // The main window's text size (Ctrl with + −) applies here too; the window
  // grows with it, as it is sized in screen units, not page ones.
  let zoom = 1, box: HTMLElement | undefined;
  const size = () => { if (box) invokeTauri('size_quick_add', { height: Math.ceil(box.getBoundingClientRect().height * zoom), zoom }).catch(() => {}); };

  async function show(d: typeof data) {
    data = d;
    applyTheme(); // the theme may have changed since the last time
    const was = zoom;
    zoom = followStoredZoom(zoom);
    await tick();
    if (zoom !== was) size();
    await invokeTauri('show_quick_add').catch(() => {});
    form?.focus();
  }

  function fit(el: HTMLElement) {
    box = el;
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(size);
    ro?.observe(el);
    return { destroy: () => ro?.disconnect() };
  }

  // No answer: the main window is gone or stuck. The request stays open, so
  // a late answer still counts, and a retry of the same task keeps its id: the
  // main window answers it once.
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let request: { id: string; task: string } | null = null;
  function add(t: QuickTask) {
    if (saving) return;
    saving = true; error = '';
    const task = JSON.stringify(t);
    if (request?.task !== task) request = { id: crypto.randomUUID(), task };
    clearTimeout(waiting);
    waiting = setTimeout(() => { saving = false; error = 'Could not add the task. Please try again.'; }, 8000);
    emitTo('main', 'quick-save', { id: request.id, task: t }).catch(() => {});
  }

  onMount(() => {
    const uninstall = installNativeFeel();
    const subs = Promise.all([
      listen<NonNullable<typeof data>>('quick-data', e => show(e.payload)),
      listen<{ id: string; error: string }>('quick-result', e => {
        if (e.payload.id !== request?.id) return;
        request = null;
        clearTimeout(waiting);
        if (e.payload.error) { saving = false; error = e.payload.error; }
        else done();
      }),
    ]);
    subs.then(() => emitTo('main', 'quick-ready'));
    return () => { uninstall(); subs.then(fns => fns.forEach(f => f())); };
  });

  // The main window claims these (App.svelte); here they would reach the
  // engine's find bar, print dialog and new window.
  const ENGINE_CTRL = new Set(['f', 'k', 'n', 'p']);
  function onKey(e: KeyboardEvent) {
    if (e.ctrlKey && !e.altKey && !e.metaKey && ENGINE_CTRL.has(shortcutLetter(e))) { e.preventDefault(); return; }
    if (e.key === 'Escape' && !e.defaultPrevented && !form?.closePanel()) done();
  }
</script>

<svelte:window onkeydown={onKey} onblur={hide} />

{#if data}
  <div class="box" role="dialog" aria-label="Quick Add" use:fit>
    {#key session}
      <QuickAddForm bind:this={form} projects={data.projects} spaces={data.spaces} activeProjectId={data.activeProjectId} {saving} {error}
        onadd={(v) => add(v)} />
    {/key}
  </div>
{/if}

<style>
  :global(html), :global(body) { background: transparent !important; overflow: hidden; }
  /* Solid unless the glass behind it is wanted. */
  .box { background: var(--surface); }
  @media (prefers-reduced-transparency: no-preference) {
    :global(body:not(.reduce-transparency):not(.high-contrast)) .box { background: color-mix(in srgb, var(--surface) 52%, transparent); }
  }
</style>
