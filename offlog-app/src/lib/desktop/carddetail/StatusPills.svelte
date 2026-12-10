<script lang="ts">
  // Every status as a pill, the current one lifted; the last one is done.
  interface Props {
    options: { value: string; label: string }[];
    column_id: string;
  }

  let { options, column_id = $bindable() }: Props = $props();

  // The pills scroll sideways when they don't fit: each edge fades
  // while more pills sit past it, a mouse wheel scrolls the row, and the
  // current status is brought into view when the editor opens.
  let stFadeStart = $state(false), stFadeEnd = $state(false);
  function statusScroll(bar: HTMLElement) {
    const set = () => {
      stFadeStart = bar.scrollLeft > 1;
      stFadeEnd = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1;
    };
    const wheel = (e: WheelEvent) => {
      if (bar.scrollWidth <= bar.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      bar.scrollLeft += e.deltaY;
    };
    const on = bar.querySelector<HTMLElement>('.st.on');
    if (on) bar.scrollLeft = on.offsetLeft - (bar.clientWidth - on.clientWidth) / 2;
    set();
    bar.addEventListener('scroll', set, { passive: true });
    bar.addEventListener('wheel', wheel, { passive: false });
    // Resizing the window changes what overflows, so the fades follow it too.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(set);
    ro?.observe(bar);
    return { destroy() { bar.removeEventListener('scroll', set); bar.removeEventListener('wheel', wheel); ro?.disconnect(); } };
  }
</script>

<div class="status-bar" class:fade-start={stFadeStart} class:fade-end={stFadeEnd} use:statusScroll role="group" aria-label="Status">
  {#each options as o (o.value)}
    <button type="button" class="st" class:on={column_id === o.value} aria-pressed={column_id === o.value} onclick={() => column_id = o.value}>{o.label}</button>
  {/each}
</div>

<style>
  /* Copied from CardDetail, not shared through :global: a :global() element
     selector would also reach nested components' buttons. */
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong); cursor: pointer;
    background: var(--surface); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }

  /* Every choice in this window (status, date, priority) is the same pill.
     The bar scrolls, so it clips: its padding keeps the chosen pill's ring
     inside, the negative margin keeps the pills on the window's left edge. */
  /* position: relative makes it the pills' offsetParent, which the
     centring in statusScroll() measures from. */
  .status-bar {
    flex-shrink: 0; /* a scroller would be squashed once the panel is full */
    position: relative; display: flex; gap: 4px; padding: 10px; margin: -7px -10px;
    overflow-x: auto; scrollbar-width: none;
  }
  .status-bar::-webkit-scrollbar { display: none; }
  .status-bar.fade-end { -webkit-mask-image: linear-gradient(to right, black calc(100% - 48px), transparent); mask-image: linear-gradient(to right, black calc(100% - 48px), transparent); }
  .status-bar.fade-start { -webkit-mask-image: linear-gradient(to left, black calc(100% - 48px), transparent); mask-image: linear-gradient(to left, black calc(100% - 48px), transparent); }
  .status-bar.fade-start.fade-end { -webkit-mask-image: linear-gradient(to right, transparent, black 48px, black calc(100% - 48px), transparent); mask-image: linear-gradient(to right, transparent, black 48px, black calc(100% - 48px), transparent); }
  .st {
    flex: 0 0 auto; height: 28px; padding: 0 10px; border: 0; border-radius: 999px; background: none; cursor: pointer;
    font: inherit; font-size: var(--fs-s); font-weight: 600; color: var(--muted); white-space: nowrap;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .st:hover { color: var(--text); background: var(--rail-hover); }
  .st.on, .st.on:hover { background: var(--surface); color: var(--text); box-shadow: var(--sel-ring); }
  /* The fill and glow barely show under High contrast and vanish under
     Windows contrast themes, so the selected pill also gets an outline. */
  :global(body.high-contrast) .st.on { outline: 2px solid var(--text); outline-offset: -2px; }
  @media (forced-colors: active) { .st.on { outline: 2px solid Highlight; outline-offset: -2px; } }
</style>
