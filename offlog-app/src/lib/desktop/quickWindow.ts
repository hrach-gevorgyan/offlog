// The main window's side of Quick Add's small window (QuickAddWindow.svelte).
// Only this window touches the database: the small one is sent the projects to
// choose from and sends back what to add. It runs on while hidden in the tray.
import { get } from 'svelte/store';
import { projects, spaces, activeProjectId, reloadTasks } from '../store';
import { invokeTauri } from '../../config';
import { createQuickTask, QuickAddError, type QuickTask } from '../quickCreate';

const WINDOW = 'quickadd';

// blocked: locked, or still starting. The small window names projects, so it
// stays shut behind App Lock; the main window comes up to be unlocked.
export async function listenForQuickWindow(app: { blocked: () => boolean; inApp: () => void }): Promise<void> {
  const { listen, emitTo } = await import('@tauri-apps/api/event');
  const send = () => emitTo(WINDOW, 'quick-data', { projects: get(projects), spaces: get(spaces), activeProjectId: get(activeProjectId) });
  await listen('quick-add', async () => {
    if (app.blocked()) { await invokeTauri('show_main_window'); return; }
    if (document.hasFocus()) { app.inApp(); return; }
    // A window just made asks for its data itself, once it has loaded.
    if (await invokeTauri<boolean>('open_quick_add')) await send();
  });
  await listen('quick-ready', () => { if (!app.blocked()) send(); });
  await listen<QuickTask>('quick-save', async ({ payload }) => {
    let error = '';
    try {
      if (app.blocked()) throw new QuickAddError('Offlog is locked. Unlock it first.');
      await createQuickTask(payload);
    } catch (e) {
      error = e instanceof QuickAddError ? e.message : 'Could not add the task. Please try again.';
    }
    await emitTo(WINDOW, 'quick-result', error);
    if (!error) await reloadTasks().catch(() => {});
  });
}
