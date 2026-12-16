// The home-screen widgets and Android's share sheet open MainActivity with a
// com.offlog.app://<host>[?query] VIEW intent. Handled through @capacitor/app's
// own launch-URL support: getLaunchUrl() for a cold start, 'appUrlOpen'
// (fired from the Bridge's onNewIntent) for a warm one. Never a custom native
// JS event from MainActivity.onCreate(): that fires before this script has
// loaded, so a cold-start tap is dispatched into the void.
import { get } from 'svelte/store';
import { projects } from '../store';
import { pendingOpenTaskId } from '../notifications';
import { closeAll } from '../modalStack';
import { isPhone, actions as phoneActions, navigate, tab as phoneTab } from '../phone/nav';
import { reopen } from '../phone/reopen';
import { draftFromUrl, type SharedDraft } from '../share';
import type { Router } from './router.svelte';

export interface LinkTarget {
  router: Router;
  openQuickAdd: () => void;
  queueShare: (draft: SharedDraft) => void;
}

/** True if the url navigated somewhere, so a cold start skips the view restore
    rather than have it clobber a deliberate widget-driven navigation. */
export function handleWidgetUrl(url: string | undefined | null, t: LinkTarget): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false; // malformed url — nothing to navigate to
  }
  // A task on the Today widget; held while locked, like a reminder's.
  if (host === 'task') {
    const id = new URL(url).searchParams.get('id');
    if (!id?.startsWith('task:')) return false;
    pendingOpenTaskId.set(id);
    return true;
  }
  if (host === 'share') { const draft = draftFromUrl(url); if (draft) t.queueShare(draft); return false; }
  if (get(isPhone)) return handlePhoneWidgetUrl(host, url);
  // A widget tap means "show me exactly this": it closes whatever overlay a
  // warm start left open. closeAll() must stay synchronous (modalStack.ts):
  // an async popstate here lets rapid taps coalesce, so every tap after the
  // first re-opens whatever the first one opened.
  closeAll();
  if (host === 'quickadd') { t.openQuickAdd(); return false; } // an overlay, not a view change
  if (host === 'agenda' || host === 'today' || host === 'overdue') { t.router.goToAgenda(); return true; }
  if (host === 'focus') { t.router.goToFocus(); return true; }
  if (host === 'dashboard') { t.router.goToDashboard(); return true; }
  if (host === 'project') {
    // The project-list widget's row may point at a since-deleted project.
    const id = new URL(url).searchParams.get('id');
    if (id && get(projects).some(p => p._id === id)) { t.router.openProject(id); return true; }
  }
  return false;
}

// The phone shell navigates through its own tab stacks instead of the
// desktop view booleans.
function handlePhoneWidgetUrl(host: string, url: string): boolean {
  if (host === 'restore') { reopen(); return true; }
  if (host === 'quickadd') { navigate(get(phoneTab), undefined, () => phoneActions.quickAdd()); return false; }
  if (host === 'agenda') { navigate('agenda'); return true; }
  if (host === 'today') { navigate('today'); return true; }
  if (host === 'overdue') { navigate('home', { k: 'late' }); return true; }
  if (host === 'focus') { navigate('home', { k: 'focus' }); return true; }
  if (host === 'dashboard') { navigate('home'); return true; }
  if (host === 'project') {
    const id = new URL(url).searchParams.get('id');
    if (id && get(projects).some(p => p._id === id)) { navigate('home', { k: 'project', id }); return true; }
  }
  return false;
}

/** Cold start: awaited before the view restore, so a widget-driven navigation
    always wins over whatever was last open. */
export async function checkLaunchUrl(t: LinkTarget): Promise<boolean> {
  if (!window.Capacitor?.isNativePlatform?.()) return false;
  const { App: CapApp } = await import('@capacitor/app');
  const launch = await CapApp.getLaunchUrl();
  return handleWidgetUrl(launch?.url, t);
}

/** Warm start: a later tap has no restore-ordering race to worry about. */
export async function listenForWidgetLinks(t: LinkTarget): Promise<void> {
  if (!window.Capacitor?.isNativePlatform?.()) return;
  const { App: CapApp } = await import('@capacitor/app');
  CapApp.addListener('appUrlOpen', ({ url }) => handleWidgetUrl(url, t));
}

/** Text shared from another app, once the app is up, unlocked and past the
    welcome screen: opens in Quick add. */
export function openShare(draft: SharedDraft, openQuickAdd: (dueDate: null, shared: SharedDraft) => void): void {
  if (get(isPhone)) { navigate(get(phoneTab), undefined, () => phoneActions.quickAdd(null, draft)); return; }
  closeAll();
  openQuickAdd(null, draft);
}
