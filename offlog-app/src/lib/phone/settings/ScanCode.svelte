<script lang="ts">
  // The camera, full screen, reading the PC's pairing QR on the phone itself:
  // no picture is kept or sent. Calls closeOnBack(), so mount behind a {#key}.
  import { onDestroy, onMount, tick } from 'svelte';
  import { fade } from 'svelte/transition';
  import { closeOnBack } from '../../modalStack';
  import { holdModal } from '../../modalHold';
  import { trapFocus } from '../../focusTrap';
  import { scrimIn, scrimOut } from '../../motion';
  import { claimStatusBar } from '../../theme';
  import { releaseCameraPermission } from './cameraPermission';
  import { parsePairingQr, type PairingOffer } from '../../pairingQr';

  interface Props {
    ondone?: (detail: { offer?: PairingOffer; type?: boolean }) => void;
  }

  let { ondone }: Props = $props();

  // `done` fires once the exit has played, with what to do next.
  let open = $state(true);
  let result = $state.raw<{ offer?: PairingOffer; type?: boolean }>({});
  const requestClose = closeOnBack(() => { open = false; stop(); strip.release(); });
  function finish(r: typeof result) { if (open) { result = r; requestClose(); } }

  let video = $state<HTMLVideoElement>()!, box = $state<HTMLDivElement>()!;
  let stream: MediaStream | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let error = $state(''), wrongCode = $state(false), live = $state(false);
  // Looks at frames in turn large (a far-off code) and small: shrinking
  // averages away camera grain, which otherwise hides the code from jsQR.
  const SIDES = [640, 400];

  function stop() {
    clearTimeout(timer);
    if (!stream) return;
    stream.getTracks().forEach(t => t.stop());
    stream = null;
    releaseCameraPermission();
  }

  async function start() {
    try {
      const [{ default: jsQR }, s] = await Promise.all([
        import('jsqr'),
        navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } }),
      ]);
      stream = s;
      // Back can arrive while the permission question is up.
      if (!open) return stop();
      video.srcObject = s;
      await video.play();
      live = true;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      let turn = 0;
      const look = () => {
        if (!open || !stream) return;
        const w = video.videoWidth, h = video.videoHeight, side = Math.min(w, h);
        if (side) {
          const n = canvas.width = canvas.height = SIDES[turn++ % SIDES.length];
          ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, n, n);
          const text = jsQR(ctx.getImageData(0, 0, n, n).data, n, n, { inversionAttempts: 'dontInvert' })?.data;
          if (text) {
            const offer = parsePairingQr(text);
            if (offer) return finish({ offer });
            wrongCode = true;
          }
        }
        timer = setTimeout(look, 100);
      };
      look();
    } catch (e) {
      stop();
      live = false;
      error = (e as Error)?.name === 'NotAllowedError'
        ? "Offlog can't use the camera. Allow it in your phone's settings, or type the code."
        : 'Could not open the camera. Please type the code instead.';
    }
  }

  // Leaving the app never leaves the camera on.
  function onHidden() { if (document.hidden && stream) finish({}); }
  // preventDefault keeps the sheet underneath from closing too.
  function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); finish({}); } }

  // Light clock and icons over the dark camera, in both themes.
  const strip = claimStatusBar({ lightIcons: true });
  let release: (() => void) | undefined;
  // Shown after mounting, or its entrance does not play (motion.md).
  let ready = $state(false);
  onMount(async () => { release = holdModal(); ready = true; await tick(); box?.focus(); if (open) start(); });
  onDestroy(() => { open = false; stop(); release?.(); strip.release(); });
</script>

<svelte:document onvisibilitychange={onHidden} onkeydowncapture={onKey} />

{#if open && ready}
  <div class="scan" role="dialog" aria-modal="true" aria-label="Scan the code" tabindex="-1" bind:this={box} use:trapFocus
    in:fade={scrimIn} out:fade={scrimOut} onoutroend={() => ondone?.(result)}>
    <!-- Unseen until it plays: Android draws a play symbol over an empty video. -->
    <video class:live bind:this={video} playsinline muted></video>
    {#if !error}<div class="frame"></div>{/if}
    <p class="say" class:mid={!!error} aria-live="polite">{error || (wrongCode ? "That isn't Offlog's code. Point at the one on your computer." : 'Point at the code on your computer')}{#if !error && !wrongCode}<small>It connects by itself</small>{/if}</p>
    <button class="pill" onclick={() => finish({ type: true })}>Type it instead</button>
  </div>
{/if}

<style>
  /* Over the sheet (651), under a confirm (700). */
  .scan { position: fixed; inset: 0; z-index: 660; background: black; color: var(--paper-fixed); outline: none; overflow: hidden; }
  video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0; transition: opacity var(--dur-medium) var(--ease-standard); }
  video.live { opacity: 1; }
  .frame {
    position: absolute; left: 50%; top: 46%; width: min(64vw, 46vh); aspect-ratio: 1; transform: translate(-50%, -50%);
    border: 3px solid color-mix(in srgb, var(--paper-fixed) 85%, transparent); border-radius: 34px; box-shadow: 0 0 0 100vmax rgba(0,0,0,.55);
  }
  .say { position: absolute; left: 24px; right: 24px; top: calc(48px + env(safe-area-inset-top, 0px)); margin: 0; text-align: center; font-size: var(--p-fs-l); font-weight: 700; text-wrap: balance; }
  .say small { display: block; margin-top: 4px; font-size: var(--p-fs-m); font-weight: 400; opacity: .8; }
  .say.mid { top: 40%; }
  .pill {
    position: absolute; left: 50%; bottom: calc(40px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); white-space: nowrap;
    min-height: 48px; padding: 0 24px; border-radius: 999px; font: inherit; font-weight: 600; cursor: pointer; color: inherit;
    background: rgba(0,0,0,.6); border: 1px solid color-mix(in srgb, var(--paper-fixed) 30%, transparent);
  }
  .pill:active { background: rgba(0,0,0,.8); }
  @media (orientation: landscape) and (max-height: 500px) {
    .frame { top: 50%; width: 56vh; }
    .say { top: 16px; }
    .say.mid { top: 34%; }
    .pill { bottom: calc(12px + env(safe-area-inset-bottom, 0px)); }
  }
</style>
