<script lang="ts">
  import { watch } from '../watch.svelte';
  interface Props {
    // The pairing QR. Dark on white in both themes: some scanners miss an
    // inverted code. If it can't be drawn, the typed code beside it still works.
    text: string;
  }

  let { text }: Props = $props();

  let size = $state(0), path = $state('');
  async function draw(t: string) {
    path = '';
    try {
      const { encodeQR } = await import('qr');
      const rows = encodeQR(t, 'raw', { ecc: 'low', border: 4 });
      if (t !== text) return;
      size = rows.length;
      path = rows.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('');
    } catch { /* the typed code is on screen */ }
  }
  watch(() => text, () => draw(text));
</script>

{#if path}
  <svg class="qr" viewBox="0 0 {size} {size}" shape-rendering="crispEdges" role="img" aria-label="Pairing QR code"><path d={path} /></svg>
  <div class="or">or type this code</div>
{/if}

<style>
  .qr { display: block; flex-shrink: 0; width: 210px; height: 210px; margin: 0 auto; border-radius: 14px; background: var(--paper-fixed); fill: var(--ink-fixed-dark); }
  .or { display: flex; align-items: center; gap: .75rem; color: var(--faint); font-size: var(--fs-s); }
  .or::before, .or::after { content: ''; flex: 1; height: 1px; background: var(--border); }
</style>
