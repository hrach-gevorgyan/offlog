<script lang="ts">
  // Shown until the app is ready: the loading screen, or the crash-recovery
  // screen when startup failed.
  let { error }: { error: string | null } = $props();

  function retryInit() { location.reload(); }
</script>

{#if error}
  <div class="crash-recovery">
    <h2>Offlog couldn't start</h2>
    <p class="crash-hint">This usually clears up on a retry. If it keeps happening, back up your data from another device or an earlier working session first, if you can, before trying anything else.</p>
    <p class="crash-msg">Details: {error}</p>
    <button class="retry-btn" onclick={retryInit}>Retry</button>
  </div>
{:else}
  <div class="loading"><span class="spinner"></span>Loading…</div>
{/if}

<style>
  .loading {
    display: flex; align-items: center; justify-content: center; gap: 9px;
    height: 100dvh; color: var(--faint);
    font-family: var(--mono); font-size: var(--fs-s); letter-spacing: .04em;
  }
  /* On the phone it continues the launch splash (same --hero colour, see
     android colors.xml splashBg) until Home's hero takes over. */
  :global(body.phone) .loading { background: var(--hero); color: transparent; }
  :global(body.phone) .loading > * { display: none; }

  .crash-recovery {
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    height: 100dvh; padding: 24px; text-align: center; gap: 10px;
    background: var(--bg); color: var(--text);
  }
  .crash-recovery h2 { margin: 0; font-size: var(--fs-xl); }
  .crash-msg { color: var(--danger); font-size: var(--fs-m); max-width: 380px; }
  .crash-hint { color: var(--faint); font-size: var(--fs-s); max-width: 380px; line-height: 1.5; }
  .retry-btn {
    margin-top: 8px; padding: 8px 20px; border-radius: var(--radius-sm);
    border: 1px solid var(--text); background: var(--text); color: var(--bg);
    cursor: pointer; font-size: var(--fs-m); font-weight: 600;
  }
</style>
