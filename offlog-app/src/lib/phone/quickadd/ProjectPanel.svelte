<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { projects, spaces } from '../../store';
  import { groupProjects } from '../../shared/projectGroups';
  import { I } from '../icons';

  export let current: string | null;

  const dispatch = createEventDispatcher<{ pick: string }>();

  $: groups = groupProjects($spaces, $projects);
</script>

{#each groups as g (g.id)}
  {#if g.name}<div class="p-lab"><span class="p-dot" style:background={g.dot}></span>{g.name}</div>{/if}
  <div class="p-group">
    {#each g.items as p (p._id)}
      <button class="p-row" aria-pressed={p._id === current} on:click={() => dispatch('pick', p._id)}>
        <span class="p-k"><span>{p.name}</span></span>
        {#if p._id === current}<span class="p-tick">{@html I.check}</span>{/if}
      </button>
    {/each}
  </div>
{/each}

<style>
  .p-lab { display: flex; align-items: center; gap: 7px; }
</style>
