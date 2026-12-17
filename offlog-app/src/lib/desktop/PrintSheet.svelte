<script lang="ts">
  // The paper version of a project. Mounting it opens the system's print
  // window (which also saves a PDF); `close` fires once that is gone. It shows
  // only on paper, where it replaces the whole app.
  import { onMount, tick, untrack } from 'svelte';
  import type { ProjectDoc, TaskDoc } from '../types';
  import { PRIORITY_LABEL } from '../constants';
  import { dayOf, fmtDay } from '../utils';
  import { portal } from './portal';
  import { printGroups } from './printGroups';

  interface Props {
    project: ProjectDoc;
    spaceName?: string;
    tasks: TaskDoc[];
    onclose?: () => void;
  }

  let { project, spaceName = '', tasks, onclose }: Props = $props();

  const groups = untrack(() => printGroups(project, tasks));

  onMount(() => {
    // The PDF's suggested file name.
    const title = document.title;
    document.title = project.name;
    document.body.classList.add('printing');
    const done = () => onclose?.();
    window.addEventListener('afterprint', done, { once: true });
    tick().then(() => window.print());
    return () => {
      window.removeEventListener('afterprint', done);
      document.body.classList.remove('printing');
      document.title = title;
    };
  });
</script>

<!-- A table because its head and foot repeat on every page: they are the top
     and bottom margins (see @page). -->
<table class="print-sheet" role="presentation" use:portal={document.body}>
<thead><tr><td class="edge"></td></tr></thead>
<tbody><tr><td class="sheet">
  <header>
    <h1>{project.name}</h1>
    <p>{spaceName ? `${spaceName} · ` : ''}{fmtDay(new Date(), { year: true })}</p>
  </header>
  {#each groups as g (g.id)}
    <section>
      <h2>{g.name} <span>{g.tasks.length}</span></h2>
      <ul>
        {#each g.tasks as t (t._id)}
          <li>
            <div class="line">
              <i class="box"></i>
              <span class="title">{t.title}</span>
              {#if t.priority >= 3}<span class="fact">{PRIORITY_LABEL[t.priority]}</span>{/if}
              {#if t.due_date}<span class="fact">{fmtDay(dayOf(t.due_date), { weekday: true })}</span>{/if}
            </div>
            {#if t.checklist?.length}
              <ul class="steps">
                {#each t.checklist as step}
                  <li class="line" class:done={step.done}><i class="box"></i><span class="title">{step.text}</span></li>
                {/each}
              </ul>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</td></tr></tbody>
<tfoot><tr><td class="edge"></td></tr></tfoot>
</table>

<style>
  .print-sheet { display: none; }
  /* No margin leaves the print window no room for its own date, title and
     address lines, which would name an internal address. */
  @page { margin: 0; }
  @media print {
    /* The app fills one window and scrolls inside it; paper flows over pages. */
    :global(html:has(body.printing)), :global(body.printing) { height: auto; overflow: visible; background: none; }
    :global(body.printing > *:not(.print-sheet)) { display: none !important; }
    /* Black on white, whatever the app's theme. */
    .print-sheet { --soft: color-mix(in srgb, CanvasText 62%, Canvas); display: table; width: 100%; border-collapse: collapse; color-scheme: light; color: CanvasText; font-size: 11pt; line-height: 1.4; }
    .edge { height: 16mm; padding: 0; }
    .sheet { padding: 0 16mm; }
    header { border-bottom: 1pt solid CanvasText; padding-bottom: 6pt; }
    h1 { font-size: 20pt; line-height: 1.2; margin: 0; overflow-wrap: anywhere; }
    header p { margin: 2pt 0 0; color: var(--soft); font-size: 10pt; }
    h2 { font-size: 12pt; margin: 16pt 0 4pt; break-after: avoid; }
    h2 span { font-weight: 400; color: var(--soft); }
    ul { list-style: none; margin: 0; padding: 0; }
    section > ul > li { padding: 4pt 0; border-bottom: .5pt solid color-mix(in srgb, CanvasText 18%, Canvas); }
    .line { display: flex; align-items: flex-start; gap: 8pt; break-inside: avoid; }
    .box { flex: none; width: 9pt; height: 9pt; margin-top: 3pt; border: 1pt solid CanvasText; border-radius: 2pt; }
    .title { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .fact { flex: none; color: var(--soft); font-size: 10pt; line-height: 15.4pt; }
    /* A task's name never ends a page with its steps on the next one. */
    section > ul > li > .line:has(+ .steps) { break-after: avoid; }
    .steps { margin: 2pt 0 0 18pt; font-size: 10pt; }
    .steps .box { width: 7pt; height: 7pt; }
    .steps .done { color: var(--soft); text-decoration: line-through; }
    .steps .done .box { background: currentColor; print-color-adjust: exact; }
  }
</style>
