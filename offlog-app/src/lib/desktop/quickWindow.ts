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
  const save = async (task: QuickTask): Promise<string> => {
    try {
      if (app.blocked()) throw new QuickAddError('Offlog is locked. Unlock it first.');
      await createQuickTask(task);
    } catch (e) {
      return e instanceof QuickAddError ? e.message : 'Could not add the task. Please try again.';
    }
    reloadTasks().catch(() => {});
    return '';
  };
  // One answer per request: the window sends a retry after no answer under
  // the same id, which must not add the task a second time.
  const answers = new Map<string, Promise<string>>();
  await listen<{ id: string; task: QuickTask }>('quick-save', async ({ payload }) => {
    let answer = answers.get(payload.id);
    if (!answer) {
      answer = save(payload.task);
      answers.set(payload.id, answer);
      if (answers.size > 20) answers.delete(answers.keys().next().value!);
    }
    await emitTo(WINDOW, 'quick-result', { id: payload.id, error: await answer });
  });
}
