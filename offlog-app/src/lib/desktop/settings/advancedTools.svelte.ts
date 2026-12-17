import { get } from 'svelte/store';
import { getAutoUpdateCheckEnabled, setAutoUpdateCheckEnabled, invokeTauri, isNativePlatform } from '../../../config';
import { syncNow, wipeAndReseed } from '../../db';
import { confirmAction } from '../../confirm';
import { showError } from '../../store';
import { updateState, showUpdateModal, checkForUpdate } from '../updateChecker';

// The Advanced tab's updates, Windows shortcuts and test-data reset (its
// own-server fields stay in SettingsPanel, behind "Save & restart sync").
// Methods are arrow fields: the tab receives them as plain callbacks.
export class AdvancedTools {
  isTauriDebug = $state(false);
  // Ctrl+Alt+O and Ctrl+Alt+N from anywhere. The off state lives on the Rust side, which
  // registers the shortcuts before this panel (or any frontend) loads.
  globalShortcutEnabled = $state(true);
  quickShortcutEnabled = $state(true);
  // Read from the login entry itself, which the tray menu and Windows' own
  // Startup apps page can change too.
  startWithWindows = $state(false);

  // tauri.conf.json's plugins.updater block points at a signed endpoint
  // (GitHub Releases' "latest" download URL) with a pubkey from
  // `cargo tauri signer generate`. The check/download/install state
  // machine lives in updateChecker.ts (shared with App.svelte's
  // background check + banner); this panel just drives it and shows its
  // own status line for the "you're on the latest version" / error cases
  // the shared UpdateModal doesn't cover (it only appears once an update
  // exists).
  updateChecking = $state(false);
  updateStatus = $state('');
  appVersion = $state('');
  autoUpdateCheckEnabled = $state.raw(getAutoUpdateCheckEnabled());

  constructor(isTauri: boolean) {
    if (isTauri) {
      invokeTauri<boolean>('is_debug_build').then((v) => { this.isTauriDebug = v; }).catch(() => {});
      invokeTauri<boolean>('get_global_shortcut_enabled', { quick: false }).then((v) => { this.globalShortcutEnabled = v; }).catch(() => {});
      invokeTauri<boolean>('get_global_shortcut_enabled', { quick: true }).then((v) => { this.quickShortcutEnabled = v; }).catch(() => {});
      invokeTauri<boolean>('get_start_with_windows').then((v) => { this.startWithWindows = v; }).catch(() => {});
      import('@tauri-apps/api/app').then(({ getVersion }) => getVersion()).then(v => { this.appVersion = v; }).catch(() => {});
    } else if (isNativePlatform()) {
      import('@capacitor/app').then(({ App }) => App.getInfo()).then(info => { this.appVersion = info.version; }).catch(() => {});
    }
  }

  private async setShortcut(quick: boolean, enabled: boolean): Promise<boolean> {
    try {
      await invokeTauri('set_global_shortcut_enabled', { quick, enabled });
      return true;
    } catch {
      showError(enabled ? `Could not turn the shortcut on. Another app may be using Ctrl+Alt+${quick ? 'N' : 'O'}. Please try again.` : 'Could not turn the shortcut off. Please try again.');
      return false;
    }
  }
  toggleGlobalShortcut = async () => { if (await this.setShortcut(false, !this.globalShortcutEnabled)) this.globalShortcutEnabled = !this.globalShortcutEnabled; };
  toggleStartWithWindows = async () => {
    const want = !this.startWithWindows;
    try {
      await invokeTauri('set_start_with_windows', { enabled: want });
      this.startWithWindows = want;
    } catch {
      showError(want ? 'Could not turn on Start with Windows. Please try again.' : 'Could not turn off Start with Windows. Please try again.');
    }
  };
  toggleQuickShortcut = async () => { if (await this.setShortcut(true, !this.quickShortcutEnabled)) this.quickShortcutEnabled = !this.quickShortcutEnabled; };

  onCheckForUpdate = async () => {
    if (get(updateState).phase === 'ready' || get(updateState).phase === 'downloading') { showUpdateModal.set(true); return; }
    this.updateChecking = true;
    this.updateStatus = '';
    await checkForUpdate();
    this.updateChecking = false;
    const state = get(updateState);
    if (state.phase === 'available') { showUpdateModal.set(true); }
    else if (state.phase === 'idle') { this.updateStatus = "You're on the latest version."; }
    else if (state.phase === 'error') { this.updateStatus = state.error ?? 'Could not check for updates. Please try again.'; }
  };
  toggleAutoUpdateCheck = () => {
    this.autoUpdateCheckEnabled = !this.autoUpdateCheckEnabled;
    setAutoUpdateCheckEnabled(this.autoUpdateCheckEnabled);
  };

  // Dev-only: wipes this PC's NyxDB data and restarts, so testing "what
  // does a real first-run user see" on a freshly-reinstalled phone
  // doesn't immediately sync down leftover dev/test tasks. The Rust
  // command itself refuses outside a debug build (belt-and-suspenders —
  // this button is also never rendered in a release build).
  resetBusy = $state(false);
  resetPcTestData = async () => {
    const ok = await confirmAction('Delete all tasks/projects on this PC and restart the app?', { confirmLabel: 'Delete everything', danger: true });
    if (!ok) return;
    this.resetBusy = true;
    try {
      // Two halves, both needed: wipeAndReseed() clears this PC's own
      // local PouchDB (the WebView's IndexedDB), which the Rust-only
      // reset below never touches — it's a completely separate database
      // from the embedded NyxDB server, the same local-first split every
      // device in this app has.
      // Letting sync push the resulting deletion tombstones out first
      // (before the server itself gets wiped) is what actually clears
      // an already-paired phone's copy too, not just this PC's view.
      await wipeAndReseed();
      await syncNow().catch(() => {});
      await invokeTauri('reset_sync_data');
    } catch {
      showError('Could not reset test data. Please try again.');
      this.resetBusy = false;
    }
  };
}
