// Ctrl with + − 0 sizes the Windows app's page, as in a browser; the engine's
// own zoom keys are off and would not be remembered. Per device.
import { getCurrentWebview } from '@tauri-apps/api/webview';

const KEY = 'offlog_page_zoom';
const STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

export function storedZoom(): number {
  try { const z = Number(localStorage.getItem(KEY)); return STEPS.includes(z) ? z : 1; } catch { return 1; }
}

export function zoomFor(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'>, from: number): number | null {
  if (!e.ctrlKey || e.altKey || e.metaKey) return null;
  if (e.key === '0') return 1;
  const by = e.key === '+' || e.key === '=' ? 1 : e.key === '-' || e.key === '_' ? -1 : 0;
  return by ? STEPS[Math.min(STEPS.length - 1, Math.max(0, STEPS.indexOf(from) + by))] : null;
}

function apply(zoom: number) {
  getCurrentWebview().setZoom(zoom).catch(() => {});
}

/** For a second window of the app (Quick Add): takes on the size set in the
    main window, which may have changed while it was hidden. */
export function followStoredZoom(current: number): number {
  const zoom = storedZoom();
  if (zoom !== current) apply(zoom);
  return zoom;
}

export function installTextSize(): () => void {
  if (storedZoom() !== 1) apply(storedZoom());
  const onKey = (e: KeyboardEvent) => {
    const next = zoomFor(e, storedZoom());
    if (next === null) return;
    e.preventDefault();
    if (next === storedZoom()) return;
    try { localStorage.setItem(KEY, String(next)); } catch { return; }
    apply(next);
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
