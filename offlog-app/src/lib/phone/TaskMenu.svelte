<script lang="ts">
  // The board's card menu for a row in a cross-project list. Mount behind a
  // {#key} bumped per open (Sheet rule); it loads the task's project first,
  // since the menu positions moves against every task in it.
  import { onMount } from 'svelte';
  import type { TaskDoc } from '../types';
  import { getTasksForProject } from '../db';
  import { projects, showError } from '../store';
  import CardMenuSheet from './project/CardMenuSheet.svelte';

  interface Props {
    task: TaskDoc;
    onclose?: () => void;
  }

  let { task, onclose }: Props = $props();

  const project = $projects.find(p => p._id === task.project_id);
  let tasks = $state.raw<TaskDoc[] | null>(null);

  onMount(async () => {
    if (!project) { onclose?.(); return; }
    try {
      tasks = await getTasksForProject(project._id);
    } catch {
      showError('Could not load this task. Please try again.');
      onclose?.();
    }
  });
  let fresh = $derived(tasks?.find(t => t._id === task._id) ?? task);
</script>

{#if project && tasks}
  <!-- Nothing shown as neighbours: up and down would reorder the project's
       board, not the mixed list on screen. -->
  <CardMenuSheet task={fresh} {project} {tasks} shown={[]} onclose={() => onclose?.()} />
{/if}
