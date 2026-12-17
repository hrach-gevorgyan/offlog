<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { SharedDraft } from '../share';
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, quickAddIn, quickAddOut, exitMs } from '../motion';
  import { projects, reloadTasks, spaces, showError, activeProjectId } from '../store';
  import { findTasksByTitleInProject, updateTask } from '../db';
  import { offerUndo, shortTitle } from '../undoToast';
  import { closeOnBack, isTopLayer } from '../modalStack';
  import { panelOpened } from './openPanels';
  import { trapFocus } from '../focusTrap';
  import { createQuickTask, QuickAddError, type QuickTask } from '../quickCreate';
  import QuickAddForm from './QuickAddForm.svelte';
  // Svelte does not run intro transitions on a component's own root elements
  // when the component itself is being created -- and every panel here is
  // created by a parent's {#if}. Without the gate below no modal animates,
  // however carefully its preset is tuned. Gating the
  // markup on a flag set in onMount() makes the elements the product of an
  // UPDATE inside this component, which is what Svelte animates.
  // See docs/motion.md.
  let __introReady = $state(false);
  onMount(() => { __introReady = true; });

  interface Props {
    initialDueDate?: string | null;
    shared?: SharedDraft | null;
    onclose?: () => void;
    onclosing?: () => void;
    oncreated?: () => void;
  }

  let { initialDueDate = null, shared = null, onclose, onclosing, oncreated }: Props = $props();

    // Closing hides the markup first and only tells the parent once the outro
  // has played -- the parent's {#if} destroys this component the instant it
  // hears, which would cut the exit off before its first frame.
  //
  // modalStack is deliberately untouched: closeOnBack() still runs
  // history.back() immediately and unwinds its own entry, so back-button
  // behaviour is identical. Only the parent notification waits.
  //
  // The duration is read HERE, at close time, so Reduce Motion is honoured
  // even if it was switched on after this modal opened.
  onDestroy(panelOpened()); // over a task already open
  const requestClose = closeOnBack(() => {
    __introReady = false;
    onclosing?.();
    setTimeout(() => onclose?.(), exitMs.large);
  });

  let saving = $state(false);
  let form = $state<QuickAddForm>()!;

  // Scoped to the target project — see findTasksByTitleInProject() in db.ts.
  const isDuplicate = async (pid: string, t: string) => (await findTasksByTitleInProject(pid, t)).length > 0;

  // Window-level, not on the title input, so Escape works wherever focus
  // is. It closes the form's open list first, then the panel.
  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !isTopLayer(requestClose)) return;
    if (!form?.closePanel()) requestClose();
  }

  async function add(t: QuickTask) {
    saving = true;
    let id: string;
    try {
      id = (await createQuickTask(t))._id!;
    } catch (e) {
      showError(e instanceof QuickAddError ? e.message : 'Could not create task. Please try again.');
      saving = false;
      return;
    }
    // Saved, and `saving` stays on: another Enter while the panel fades away
    // would add it twice. A list that can't refresh must not read as a failure
    // either, and have it added again.
    try { await reloadTasks(); } catch { /* lists catch up on the next change */ }
    oncreated?.();
    requestClose();
    // The new task may land out of sight, in another project or further down.
    const where = $projects.find(p => p._id === t.projectId)?.name;
    offerUndo(`add:${id}`, where ? `Added to ${shortTitle(where)}` : 'Added', async () => { await updateTask(id, { deleted: true }); await reloadTasks(); });
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
{#if __introReady}
<div class="scrim soft" onclick={() => requestClose()} in:fade={scrimIn} out:fade={scrimOut}></div>

<div class="panel glass" role="dialog" aria-modal="true" aria-label="Quick Add" use:trapFocus in:quickAddIn out:quickAddOut>
  <QuickAddForm bind:this={form} projects={$projects} spaces={$spaces} activeProjectId={$activeProjectId} {initialDueDate} {shared} {saving} {isDuplicate}
    onadd={(v) => add(v)} />
</div>
{/if}

<style>
  /* .scrim is defined globally in app.css; lighter here, so the frosted panel
     has the page to blur and not a grey sheet. */
  .scrim.soft { background: rgba(0,0,0,.16); }

  .panel {
    position: fixed; bottom: 80px; left: 0; right: 0; margin: 0 auto;
    width: min(680px, 95vw); max-height: calc(100vh - 100px); overflow-y: auto; z-index: 501;
    border-radius: var(--r-xl); box-shadow: inset 0 1px 0 var(--pop-hi), var(--elev-3);
  }
  @supports (backdrop-filter: blur(1px)) {
    @media (prefers-reduced-transparency: no-preference) {
      :global(body:not(.reduce-transparency):not(.high-contrast)) .panel.glass {
        background: color-mix(in srgb, var(--surface) 62%, transparent); backdrop-filter: blur(22px) saturate(1.3); border-color: var(--pop-edge);
      }
    }
  }
</style>
