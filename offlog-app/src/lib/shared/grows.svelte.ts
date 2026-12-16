import type { Attachment } from 'svelte/attachments';

const FIRST = 60, STEP = 60;

// A long list drawn as far as it has been scrolled: thousands of cards at once
// freeze the app for most of a second. Counts, moves, bulk changes and print
// all work on the data, never on what is drawn. In the markup:
//   {#each long.of(rows) as row (row._id)} … {/each}
//   {#if long.more(rows)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}
export class Grows {
  shown = $state(typeof IntersectionObserver === 'undefined' ? Infinity : FIRST);
  /** Rows are only being revealed: nothing happened to them, so nothing plays. */
  revealing = false;

  of<T>(rows: T[]): T[] { return rows.length > this.shown ? rows.slice(0, this.shown) : rows; }
  more(rows: unknown[]): boolean { return rows.length > this.shown; }
  /** For a list that stays while its project changes. */
  restart() { if (this.shown !== Infinity) this.shown = FIRST; }

  end: Attachment<HTMLElement> = node => {
    let root: HTMLElement | null = node.parentElement;
    while (root && !/(auto|scroll)/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const seen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      this.revealing = true;
      this.shown += STEP;
      requestAnimationFrame(() => requestAnimationFrame(() => { this.revealing = false; }));
    }, { root, rootMargin: '1200px' });
    seen.observe(node);
    return () => seen.disconnect();
  };
}
