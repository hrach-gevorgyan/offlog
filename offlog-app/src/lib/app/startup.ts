// The root's startup sequence. Each step's position is load-bearing; the
// reason sits beside it.
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { init, buildIndexesWhenIdle } from '../store';
import { subscribeUndo } from '../db';
import { applyTheme, watchSystemTheme } from '../theme';
import { isPhone } from '../phone/nav';
import { isTauri, invokeTauri, takeUpdateRelaunch, hasShownNamePrompt, markNamePromptShown } from '../../config';
import { startBackgroundUpdateChecks } from '../desktop/updateChecker';
import { listenForQuickWindow } from '../desktop/quickWindow';
import { saveOpenEdits } from '../openEdits';
import { showUndoToast } from './undoDelete';

export interface Startup {
  setupBackButton: () => void;
  /** Resolves true when a widget link already navigated (skips the restore). */
  checkLaunchUrl: () => Promise<boolean>;
  listenForWidgetLinks: () => void;
  restoreView: () => void;
  loadDesktop: () => Promise<void>;
  failed: (message: string) => void;
  ready: () => void;
  showNamePrompt: () => void;
  tray: TrayTarget;
}

export async function startApp(s: Startup): Promise<void> {
  applyTheme(); // runs the legacy-key migration once and re-applies (idempotent vs. index.html's pre-paint script)
  watchSystemTheme(); // the root is never unmounted — no cleanup needed
  s.setupBackButton();
  try {
    await init();
  } catch (e) {
    s.failed((e as Error | undefined)?.message ?? 'The app failed to start.');
    await revealTauriWindow(); // crash-recovery screen still needs to be visible
    return;
  }
  // Awaited so the project-widget link's existence check sees a populated
  // `projects` store, and its result is known before the view restore.
  const launchedFromWidget = await s.checkLaunchUrl();
  s.listenForWidgetLinks();
  // A widget tap on this cold start is deliberate and wins over the last view.
  if (!launchedFromWidget) s.restoreView();
  // Before `ready`, so the Windows window is never revealed on the loading
  // screen and the first desktop frame is the finished UI.
  if (!get(isPhone)) await s.loadDesktop();
  s.ready();
  buildIndexesWhenIdle();
  await revealTauriWindow();
  // Asked once, ever (marked right away, not only on save); after `ready`, so
  // it layers over a usable UI instead of gating it.
  if (!hasShownNamePrompt()) {
    s.showNamePrompt();
    markNamePromptShown();
  }
  subscribeUndo(showUndoToast);
  startBackgroundUpdateChecks();
  listenForTrayEvents(s.tray);
}

// The Windows window starts hidden (tauri.conf.json `visible: false`) so it
// never shows a blank shell; tick() + a frame wait for the finished UI to
// paint before Rust reveals it. Rust has its own 5s fallback
// (show_main_window). A no-op off Windows.
async function revealTauriWindow() {
  if (!isTauri()) return;
  await tick();
  const afterUpdate = takeUpdateRelaunch();
  requestAnimationFrame(() => { invokeTauri(afterUpdate ? 'show_main_window' : 'show_main_window_at_start').catch(() => {}); });
}

export interface TrayTarget {
  goToDashboard: () => void;
  blocked: () => boolean;
  openQuickAdd: () => void;
  away: (closed: boolean) => void;
  openSettings: () => void;
}

// Rust's global-shortcut handler and tray menu already show and focus the
// window (lib.rs) before emitting these. 'show-dashboard' is the global
// shortcut (Ctrl+Alt+O; Quick Add has its own in-app Ctrl+N); 'quick-add' is
// the small window's shortcut (Ctrl+Alt+N) and the tray's "Quick Add",
// 'open-settings' the tray's "Settings". A no-op off Windows.
async function listenForTrayEvents(t: TrayTarget) {
  if (!isTauri()) return;
  try {
    const { listen } = await import('@tauri-apps/api/event');
    await listen('show-dashboard', () => t.goToDashboard());
    await listenForQuickWindow({ blocked: t.blocked, inApp: () => t.openQuickAdd() });
    await listen<boolean>('window-away', e => t.away(e.payload));
    // Quit in the tray waits for this, a few seconds at most (tray.rs).
    await listen('quitting', () => { saveOpenEdits(true).finally(() => invokeTauri('quit_now').catch(() => {})); });
    await listen('open-settings', () => t.openSettings());
  } catch {
    // Tray items just do nothing: not worth an error toast for a background
    // listener setup the user never directly triggered.
  }
}
