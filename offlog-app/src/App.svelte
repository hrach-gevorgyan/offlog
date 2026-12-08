<script lang="ts">
  import { watch } from './lib/watch.svelte';
  import { trapFocus } from './lib/focusTrap';
  import { ICON } from './lib/shared/iconPaths';
  import { soften } from './lib/tagColors';
  import { onMount, tick, untrack } from 'svelte';
  import { fade, scale } from 'svelte/transition';
  import { scrimIn, scrimOut, centredIn, centredOut, toastIn, toastOut, viewIn, viewOut } from './lib/motion';
  import { get } from 'svelte/store';
  import { init, activeProject, activeProjectId, activeSpaceId, projectTasks, projects, spaces, reloadTasks, errorToast, modalOpen, showError } from './lib/store';
  import { updateProject, subscribeUndo, undoDelete, getTaskById, getProjectNote, syncNow, syncOnResume, getCustomFieldDefs, subscribe as subscribeDb } from './lib/db';
  import type { CustomFieldDef, ProjectDoc, TaskDoc } from './lib/types';
  import { filterTasks, shortcutLetter, type CustomFieldFilter } from './lib/utils';
  import { pendingOpenTaskId, notificationActionError } from './lib/notifications';
  import { undoToasts, offerUndo, dismissUndo, runUndo, holdUndo, releaseUndo, releasePointerHolds, shortTitle } from './lib/undoToast';
  import { listenForQuickWindow } from './lib/desktop/quickWindow';
  import { applyTheme, watchSystemTheme, getThemeMode, setThemeMode, isEffectivelyDark } from './lib/theme';
  import { getCommands, printCommand, projectCommands } from './lib/desktop/commands';
  import { printGroups } from './lib/desktop/printGroups';
  import { installNativeFeel } from './lib/desktop/nativeFeel';
  // Type-only: the desktop views load through desktopViews.ts (see below).
  import type Sidebar from './lib/desktop/Sidebar.svelte';
  import ConfirmDialog from './lib/desktop/ConfirmDialog.svelte';
  import OpenFileNotice from './lib/desktop/OpenFileNotice.svelte';
  import NamePrompt from './lib/desktop/NamePrompt.svelte';
  import { hasShownNamePrompt, markNamePromptShown, isTauri, invokeTauri, isAppLockEnabled, getAppLockTimeoutMinutes, syncPrivacyScreen, isSyncEnabled, takeUpdateRelaunch, isNativePlatform } from './config';
  import { closeOnBack, closeAll, openLayers } from './lib/modalStack';
  import AppLock from './lib/desktop/AppLock.svelte';
  import UpdateModal from './lib/desktop/UpdateModal.svelte';
  import { updateState, showUpdateModal, startBackgroundUpdateChecks } from './lib/desktop/updateChecker';
  import { isPhone, actions as phoneActions, backAtRoot, switchTab, navigate, showToast, tab as phoneTab } from './lib/phone/nav';
  import { setStatusBarSuppressed, setStatusBarOnHero, refreshStatusBar } from './lib/theme';
  import { endLaunchCover } from './lib/launch';
  import { draftFromUrl, type SharedDraft } from './lib/share';
  import { fly } from 'svelte/transition';
  import { snackIn, snackOut } from './lib/motion';
  // On the phone errors drop in from the top, clear of the + button and
  // the navigation bar.
  const phoneErrIn = { y: -16, get duration() { return snackIn.duration; }, easing: snackIn.easing };
  const phoneErrOut = { y: -16, get duration() { return snackOut.duration; }, easing: snackOut.easing };

  // The version an already-dismissed banner shouldn't reappear for until
  // a *different* update is found — background checks re-run every ~6h
  // (updateChecker.ts) and would otherwise re-show the same dismissed
  // banner on every check.
  let dismissedUpdateVersion = $state<string | null>(null);

  let ready = $state(false);
  let initError = $state<string | null>(null);
  let showAgenda = $state(false);
  let showDashboard = $state(true);
  let showFocus = $state(false);
  let sidebarOpen = $state(false);

  type View = 'kanban' | 'list';
  // Per-project Board/List choice for the *current* browser session,
  // restored across a same-session refresh (see onMount below) so
  // reloading mid-List-view doesn't silently bounce back to Board.
  // Only reset to 'kanban' at genuine navigation points (picking a
  // project from the sidebar/dashboard) — see goToProject().
  let currentView = $state<View>('kanban');

  // sessionStorage, not localStorage: a hard close (swipe away from
  // recents) must land back on Dashboard, while minimizing and reopening
  // remembers the view. Android's WebView keeps sessionStorage alive
  // across a minimize (same WebView instance) but not across a real
  // process kill. localStorage would survive both, which is wrong here.
  function saveView() {
    if (!ready) return;
    const view = showDashboard ? 'dashboard' : showFocus ? 'focus' : showAgenda ? 'agenda' : 'project';
    sessionStorage.setItem('offlog_view', JSON.stringify({ view, projectId: get(activeProjectId), mode: currentView }));
  }

  // The one place `activeProjectId` should reset the view to Board —
  // called from deliberate "go to this project" actions (sidebar project/
  // space click, dashboard project card), never from state restoration.
  // Must set activeSpaceId as well as activeProjectId: the breadcrumb
  // (`activeSpace`, below) reads activeSpaceId rather than the opened
  // project's space_id, so leaving it stale shows the wrong space.
  function goToProject(id: string) {
    const project = get(projects).find(p => p._id === id);
    if (project) activeSpaceId.set(project.space_id);
    activeProjectId.set(id);
    currentView = 'kanban';
  }
  let showSearch = $state(false);
  let showQuickAdd = $state(false);
  let showShortcuts = $state(false);
  let sidebarRef = $state<Sidebar>()!;
  // See modalStack.ts's mandatory {#key} pattern for any closeOnBack()
  // consumer — QuickAdd/GlobalSearch are reachable from multiple rapid
  // triggers (FAB + Ctrl+N, search button + Ctrl+K), so their {#key} must
  // change on every open.
  let quickAddSession = $state(0);
  let searchSession = $state(0);
  // Open and not on its way out: opening it again would wipe what was typed.
  let quickAddLive = $state(false), searchLive = $state(false);
  // Month view's "Add task" (a day cell tapped in Agenda's Month mode)
  // passes the tapped date through here so the new task's due date is
  // prefilled instead of blank — reset to null after every open so a
  // later Ctrl+N/FAB open (no date context) doesn't inherit a stale one.
  let quickAddDueDate = $state<string | null>(null);
  let quickAddShared = $state.raw<SharedDraft | null>(null);
  // Overlays render outside the inert wrapper, so nothing may open one
  // behind the App Lock screen.
  function openQuickAdd(dueDate: string | null = null, shared: SharedDraft | null = null) { if (locked || quickAddLive) return; quickAddLive = true; quickAddSession++; quickAddDueDate = dueDate; quickAddShared = shared; showQuickAdd = true; }
  function openSearch() { if (locked || searchLive) return; searchLive = true; searchSession++; showSearch = true; }

  // The open project's filter, one for Board and List alike.
  let kbSearch = $state('');
  let kbFilterCol = $state('');
  let kbFilterPrio = $state(0);
  let kbFilterTag = $state('');
  let kbCustomFieldFilters = $state.raw<CustomFieldFilter[]>([]);
  // Custom fields are global (not per-project), same as ListView's own
  // copy, for Board's FilterBar. App never remounts, so a field added,
  // renamed or synced in has to come through the change feed.
  let customFieldDefs = $state.raw<CustomFieldDef[]>([]);
  const loadFieldDefs = () => getCustomFieldDefs().then(f => { customFieldDefs = f; }).catch(() => {});
  onMount(() => { loadFieldDefs(); return subscribeDb(loadFieldDefs); });
  // Stale filter values from a previous project shouldn't silently narrow
  // the next project's board — reset on every genuine navigation.
  // Takes the project id as an argument purely so the reactive dependency
  // on $activeProjectId is a real *use* of it; the `dep, (a = 1, b = 2)`
  // comma idiom behaves identically but the type-checker (correctly)
  // flags its left side as an unused expression with no side effects.
  function resetKanbanFilters(_projectId: string | null) {
    kbSearch = ''; kbFilterCol = ''; kbFilterPrio = 0; kbFilterTag = ''; kbCustomFieldFilters = [];
  }

  // Print: what the open project's view shows, filters included. Android's
  // WebView cannot print.
  let listShown = $state.raw<TaskDoc[]>([]);
  let printing = $state.raw<{ project: ProjectDoc; spaceName: string; tasks: TaskDoc[] } | null>(null);

  // The notes panel stays open from one project to the next.
  let notesOpen = $state(false), hasNote = $state(false);
  function loadHasNote(id: string | null) {
    if (!id) { hasNote = false; return; }
    getProjectNote(id).then(v => { if (id === get(activeProjectId)) hasNote = !!v.trim(); }).catch(() => {});
  }
  onMount(() => subscribeDb(() => loadHasNote(get(activeProjectId))));
  // Escape belongs to whatever has focus (a rename, a menu), so it closes the
  // panel only from inside it, from its button, or with nothing focused.
  const escClosesNotes = (el: HTMLElement | null) => !el?.closest || el === document.body || !!el.closest('.notes-panel, .notes-btn');
  function printProject() {
    const project = get(activeProject);
    if (!canPrint || locked || printing || !project) return;
    const tasks = currentView === 'list' ? listShown
      : filterTasks(get(projectTasks), kbSearch, kbFilterCol, kbFilterPrio, kbFilterTag, kbCustomFieldFilters)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.position - b.position);
    if (!printGroups(project, tasks).length) { showError('There are no open tasks to print.'); return; }
    printing = { project, spaceName: activeSpace?.name ?? '', tasks };
  }

  // The command palette lives inside GlobalSearch. Sidebar's
  // openSettings/openTimeTravel/openTrash must stay `export`ed top-level
  // functions in its instance — that's the only form Svelte 5's
  // bind:this can reach — so a bind:this ref is enough to call them
  // without lifting that state up here.
  // These three navigation helpers are shared by the command palette,
  // DashboardView's links, and the desktop tray/global-shortcut
  // listeners below; keep them as the single definition rather than
  // inlining the assignments at each call site.
  function goToFocus() { showDashboard = false; showAgenda = false; showFocus = true; }
  function goToAgenda() { showDashboard = false; showFocus = false; showAgenda = true; }
  function goToDashboard() { showAgenda = false; showFocus = false; showDashboard = true; }

  let searchDetailTask = $state.raw<import('./lib/types').TaskDoc | null>(null);
  let searchDetailProject = $state.raw<import('./lib/types').ProjectDoc | null>(null);
  // See KanbanBoard.svelte's identical detailOpenSession for why this
  // exists — {#key searchDetailTask._id} alone doesn't change value on a
  // fast close-then-reopen of the same task.
  let searchDetailSession = $state(0);
  function openSearchDetail(task: import('./lib/types').TaskDoc, project: import('./lib/types').ProjectDoc) {
    searchDetailSession++;
    searchDetailTask = task;
    searchDetailProject = project;
  }

  async function openRelatedTask(id: string) {
    const task = await getTaskById(id);
    if (!task) { showError('This task no longer exists.'); return; }
    const proj = get(projects).find(p => p._id === task.project_id);
    if (!proj) { showError('Could not open this task right now.'); return; }
    openSearchDetail(task, proj);
  }

  // The shortcuts panel is a plain boolean toggled within this
  // always-mounted component, not a separate component that mounts/
  // unmounts per open — so unlike the other overlays (which each register
  // their own back-button layer via closeOnBack at component init), it
  // needs it wired reactively. See modalStack.ts.
  let popShortcutsLayer = $state<(() => void) | null>(null);
  function closeShortcuts() { if (popShortcutsLayer) popShortcutsLayer(); else showShortcuts = false; }

  // The mobile sidebar drawer deliberately does NOT get a closeOnBack
  // history layer. It's primarily a launchpad — tapping any nav item
  // inside it immediately opens something else (a project, Settings,
  // Recycle bin…), which pushes its own history entry practically the same
  // instant the drawer closes. Routing the drawer's close through
  // history.back() races the newly-opened overlay's history.pushState()
  // (back() resolves async via 'popstate', pushState runs sync) and can
  // close the *new* overlay instead. A plain direct close avoids that;
  // the tradeoff is no hardware-back support for "drawer open, nothing
  // else". Escape and the scrim/hamburger still close it.
  function closeSidebar() { sidebarOpen = false; }

  // Looks up the id that was just deleted, never "the most recent deletion":
  // a synced or clock-skewed delete can outrank it, and Undo would then
  // restore a different task.
  async function showUndoToast(id: string) {
    const task = await getTaskById(id);
    if (!task || !task.deleted) return;
    // The phone shows it in its own snackbar, above the navigation bar.
    if (get(isPhone)) {
      showToast(`Deleted: ${task.title}`, async () => {
        try { await undoDelete(id); await reloadTasks(); } catch { showError('Could not undo. Please try again.'); }
      });
      return;
    }
    offerUndo(`delete:${id}`, `Deleted "${shortTitle(task.title)}"`, async () => { await undoDelete(id); await reloadTasks(); });
  }

  async function openFromNotification(taskId: string) {
    if (get(isPhone)) { navigate(get(phoneTab), { k: 'task', id: taskId }); pendingOpenTaskId.set(null); return; }
    const task = await getTaskById(taskId);
    const proj = task ? $projects.find(p => p._id === task.project_id) ?? null : null;
    if (task && proj) {
      openSearchDetail(task, proj);
    }
    pendingOpenTaskId.set(null);
  }

  function onKeydown(e: KeyboardEvent) {
    // On the phone layout (a phone or tablet with a keyboard) the shortcuts
    // go to the phone's own Search tab and quick-add sheet.
    // Ctrl+F too: unhandled, it opens the browser engine's own find-on-page bar.
    const letter = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey ? shortcutLetter(e) : '';
    if (letter === 'k' || letter === 'f') { e.preventDefault(); if (get(isPhone)) switchTab('search'); else openSearch(); return; }
    if (letter === 'n') { e.preventDefault(); if (get(isPhone)) { if (!get(modalOpen)) phoneActions.quickAdd(); } else openQuickAdd(); return; }
    // Always taken: unhandled, the browser engine prints the app's own window.
    if (letter === 'p') { e.preventDefault(); if (!get(modalOpen)) printProject(); return; }
    // Don't hijack "?" while the user is typing in a field.
    const el = e.target as HTMLElement;
    const typing = el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.isContentEditable;
    if (e.key === '?' && !typing && !locked && !get(isPhone)) { e.preventDefault(); showShortcuts = true; return; }
    if (e.key === 'Escape' && showShortcuts) { closeShortcuts(); return; }
    if (e.key === 'Escape' && sidebarOpen) { closeSidebar(); return; }
    if (e.key === 'Escape' && notesOpen && inProject && !e.defaultPrevented && !locked && get(openLayers) === 0 && !get(modalOpen) && escClosesNotes(el)) notesOpen = false;
  }

  // A file dropped where nothing takes it would replace the app with the file.
  function refuseFileDrop(e: DragEvent) {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'none';
  }

  // Android hardware/gesture back button: delegate to browser history when
  // there's somewhere to go back to (which is exactly when an overlay
  // registered via closeOnBack has pushed an entry — see modalStack.ts).
  // The sidebar drawer is checked next, not through that history path
  // (see closeSidebar()'s own comment on why it stays plain) — dismissing
  // an open nav drawer with Back is a near-universal platform convention,
  // so it must not fall through to exiting the app. Only past both does
  // the app go to the background. minimizeApp(), never exitApp(): Android
  // 12+ backgrounds a root activity on Back, and finishing it turns the
  // next open into a cold start that loses the open screens.
  // @capacitor/app is a no-op import on web, so this listener only ever
  // fires on native.
  async function setupBackButton() {
    if (!window.Capacitor?.isNativePlatform?.()) return;
    const { App: CapApp } = await import('@capacitor/app');
    CapApp.addListener('backButton', ({ canGoBack }) => {
      // Our own layer count as well as canGoBack: Chrome marks history
      // entries pushed without a user gesture (a sheet opened from the
      // widget or a notification) as skippable, and canGoBack ignores them.
      if (canGoBack || get(openLayers) > 0) window.history.back();
      else if (sidebarOpen) closeSidebar();
      else if (get(isPhone) && backAtRoot()) return;
      else CapApp.minimizeApp();
    });
    backHandler = (enabled: boolean) => { CapApp.toggleBackButtonHandler({ enabled }).catch(() => {}); };
    CapApp.addListener('resume', syncOnResume);
  }

  // Phone on Home with nothing open: Back would only background the app, so
  // hand it to the system instead. Android then plays its predictive-back
  // preview (swipe and see the home screen), which it cannot do while the
  // app's own handler is claiming the gesture. Anything open, another tab, or
  // the lock screen takes it back.
  let backHandler = $state<((enabled: boolean) => void) | null>(null);
  // Only where predictive back exists (Android 13+): before that, a Back the
  // app does not claim finishes the activity, so the next open is cold.
  const predictiveBack = Number(/Android (\d+)/.exec(navigator.userAgent)?.[1] ?? 0) >= 13;

  // The home-screen widget (OffologWidgetProvider) opens MainActivity
  // with a com.offlog.app://<host>[?query] VIEW intent, depending on
  // which part was tapped (brief → agenda, or one of the 3 action
  // buttons). Handled through @capacitor/app's own launch-URL support:
  // getLaunchUrl() for a cold start, the 'appUrlOpen' listener (which
  // Capacitor's Bridge fires on onNewIntent) for a warm one. Do not
  // route this through a custom native JS-event call from
  // MainActivity.onCreate() — that fires before the WebView has loaded
  // this script, so a cold-start tap is dispatched into the void.
  // Returns true if the url actually navigated somewhere, so the caller
  // can skip the localStorage view-restore below rather than have it race
  // and clobber a deliberate widget-driven navigation.
  // closeAll() must stay synchronous (see modalStack.ts): depending on an
  // async popstate here lets rapid widget taps coalesce, so every tap
  // after the first re-opens whatever the first one opened.
  function handleWidgetUrl(url: string | undefined | null): boolean {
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
    if (host === 'share') { pendingShare = draftFromUrl(url) ?? pendingShare; return false; }
    // A widget tap is a "show me exactly this, and only this" request --
    // closes whatever overlay (Quick Add, most commonly) might already be
    // open on a warm start instead of leaving it rendered on top of the
    // new view. No-ops if nothing's open (cold start, the common case).
    if (get(isPhone)) return handlePhoneWidgetUrl(host, url);
    closeAll();
    if (host === 'quickadd') { openQuickAdd(); return false; } // an overlay, not a view change
    if (host === 'agenda' || host === 'today' || host === 'overdue') { showDashboard = false; showFocus = false; showAgenda = true; return true; }
    if (host === 'focus') { showDashboard = false; showAgenda = false; showFocus = true; return true; }
    if (host === 'dashboard') { showAgenda = false; showFocus = false; showDashboard = true; return true; }
    if (host === 'project') {
      // The project-list widget's row may point at a project that's since
      // been deleted — same "don't land on a broken view" caution as the
      // localStorage view-restore below, just via a different trigger.
      const id = new URL(url).searchParams.get('id');
      if (id && get(projects).some(p => p._id === id)) { showDashboard = false; showAgenda = false; showFocus = false; goToProject(id); return true; }
    }
    return false;
  }

  // Text shared from another app waits for the app to be up, unlocked and past
  // the welcome screen, then opens in Quick add.
  let pendingShare = $state.raw<SharedDraft | null>(null);
  function openShare(draft: SharedDraft) {
    pendingShare = null;
    if (get(isPhone)) { navigate(get(phoneTab), undefined, () => phoneActions.quickAdd(null, draft)); return; }
    closeAll();
    openQuickAdd(null, draft);
  }

  // The phone shell navigates through its own tab stacks instead of the
  // desktop view booleans.
  function handlePhoneWidgetUrl(host: string, url: string): boolean {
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

  // Cold start: check synchronously (relative to the rest of onMount)
  // before the view-restore block runs, so a widget-driven navigation
  // always wins over whatever was last open. Warm start (already
  // running): the 'appUrlOpen' listener can fire at any later point,
  // there's no restore-ordering race to worry about there.
  async function checkLaunchUrl(): Promise<boolean> {
    if (!window.Capacitor?.isNativePlatform?.()) return false;
    const { App: CapApp } = await import('@capacitor/app');
    const launch = await CapApp.getLaunchUrl();
    return handleWidgetUrl(launch?.url);
  }

  async function listenForWidgetLinks() {
    if (!window.Capacitor?.isNativePlatform?.()) return;
    const { App: CapApp } = await import('@capacitor/app');
    CapApp.addListener('appUrlOpen', ({ url }) => handleWidgetUrl(url));
  }

  // The Tauri desktop window starts hidden (tauri.conf.json's
  // `visible: false`) specifically so it never shows a blank/white shell
  // that then pops in as things load — tick() + a rAF here wait for
  // Svelte's actual DOM update to have painted before telling Rust to
  // reveal the window, so what the user sees on first frame is already
  // the finished UI. A no-op everywhere else (web, Android) since isTauri()
  // is false there. Rust also has its own 5s timeout fallback in case
  // this is ever late or never called — see show_main_window's comment.
  async function revealTauriWindow() {
    if (!isTauri()) return;
    await tick();
    const afterUpdate = takeUpdateRelaunch();
    requestAnimationFrame(() => { invokeTauri(afterUpdate ? 'show_main_window' : 'show_main_window_at_start').catch(() => {}); });
  }

  // Desktop tray-resident + global shortcut: Rust's
  // global-shortcut handler and tray menu both already show/focus the
  // window themselves (lib.rs) before emitting any of these — by the time
  // one arrives here the app is already in front, each just needs to
  // trigger the same navigation every other entry point (command palette,
  // Sidebar) already uses. 'show-dashboard' is the global shortcut
  // (Ctrl+Alt+O, deliberately Dashboard rather than Quick Add, which
  // already has its own in-app Ctrl+N); 'quick-add' is the small
  // window's shortcut (Ctrl+Alt+N) and the tray's "Quick Add", 'open-settings'
  // the tray's "Settings". A no-op everywhere else since isTauri() gates it, same pattern
  // as revealTauriWindow above.
  async function listenForTrayEvents() {
    if (!isTauri()) return;
    try {
      const { listen } = await import('@tauri-apps/api/event');
      await listen('show-dashboard', () => goToDashboard());
      await listenForQuickWindow({ blocked: () => locked || !ready, inApp: () => openQuickAdd() });
      // Closed to the tray or minimized: the page itself is never told.
      await listen('window-away', () => { if (isAppLockEnabled() && getAppLockTimeoutMinutes() === 0) locked = true; });
      await listen('open-settings', () => { if (!locked) sidebarRef?.openSettings(); });
    } catch {
      // Tray menu items just won't do anything -- not worth an error toast
      // for a background listener setup the user never directly triggered.
    }
  }

  onMount(async () => {
    applyTheme(); // runs the legacy-key migration once and re-applies (idempotent vs. index.html's pre-paint script)
    watchSystemTheme(); // App.svelte is a permanent root singleton, never unmounted — no cleanup needed
    setupBackButton();
    try {
      await init();
    } catch (e) {
      initError = (e as Error | undefined)?.message ?? 'The app failed to start.';
      await revealTauriWindow(); // crash-recovery screen still needs to be visible
      return;
    }
    // Awaited (unlike setupBackButton) so the project-widget deep link's
    // existence check has a populated `projects` store, and so its result
    // is known before deciding whether to run the view-restore below.
    const launchedFromWidget = await checkLaunchUrl();
    listenForWidgetLinks(); // future (warm-start) taps — no ordering race to wait for
    // Restore last view — skipped if a widget tap already navigated
    // somewhere on this cold start; that's a deliberate action and must
    // win over whatever view happened to be open last.
    if (!launchedFromWidget) try {
      const saved = JSON.parse(sessionStorage.getItem('offlog_view') ?? '{}');
      // saved.projectId can point to a project that no longer exists — a
      // wipeAndReseed(), a data reset, or a reinstall that kept
      // localStorage but not IndexedDB all leave a stale id behind.
      // Restoring it blindly lands on a blank project view instead of
      // falling back to Dashboard.
      const projectStillExists = saved.projectId && get(projects).some(p => p._id === saved.projectId);
      if (saved.view === 'agenda') { showDashboard = false; showAgenda = true; }
      else if (saved.view === 'focus') { showDashboard = false; showFocus = true; }
      else if (saved.view === 'project' && projectStillExists) {
        showDashboard = false; showAgenda = false; showFocus = false;
        // Restore via the plain store, not goToProject() — this is state
        // restoration on reload, not a deliberate navigation, so the
        // in-progress Board/List choice (below) must survive too.
        activeProjectId.set(saved.projectId);
        if (saved.mode === 'list' || saved.mode === 'kanban') currentView = saved.mode;
      }
      // 'dashboard', nothing, or a stale projectId → keep showDashboard = true
    } catch {}
    // Before `ready`, so the Tauri window is never revealed on the loading
    // screen and the first desktop frame is the finished UI.
    if (!get(isPhone)) await loadDesktop();
    ready = true;
    await revealTauriWindow();
    // Asked once, ever, regardless of skip/save (markNamePromptShown()
    // fires immediately, not only on save) — never blocks reaching the app,
    // shown after `ready` so it layers on top of a fully usable UI rather
    // than gating it.
    if (!hasShownNamePrompt()) {
      showNamePrompt = true;
      markNamePromptShown();
    }
    subscribeUndo(showUndoToast);
    startBackgroundUpdateChecks();
    listenForTrayEvents();
  });

  // App lock: locks on every fresh page load (a reload/cold start always
  // re-checks isAppLockEnabled() below) plus after `timeout` minutes of
  // being backgrounded or idle while foregrounded. This is a UI gate,
  // not encryption — see config.ts.
  let locked = $state(false);
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let hiddenAt: number | null = null;
  let lastActivity = Date.now();

  function resetIdleTimer() {
    if (idleTimer) clearTimeout(idleTimer);
    const now = Date.now();
    if (locked || !isAppLockEnabled()) { lastActivity = now; return; }
    // Immediately (0) locks on leaving the app, not on a pause while it is in use.
    const minutes = getAppLockTimeoutMinutes();
    // Timers stall while the PC sleeps and a tray window gets no
    // visibilitychange, so the first input after waking checks the wall clock
    // before it re-arms the countdown.
    if (minutes > 0 && now - lastActivity >= minutes * 60000) { locked = true; return; }
    lastActivity = now;
    if (minutes > 0) idleTimer = setTimeout(() => { locked = true; }, minutes * 60000);
  }

  function onVisibilityChange() {
    if (document.hidden) {
      hiddenAt = Date.now();
      if (idleTimer) clearTimeout(idleTimer);
    } else {
      refreshStatusBar();
      if (hiddenAt !== null && isAppLockEnabled() && (Date.now() - hiddenAt) / 60000 >= getAppLockTimeoutMinutes()) {
        locked = true;
      }
      hiddenAt = null;
      resetIdleTimer();
    }
  }

  function onUnlocked() {
    locked = false;
    lastActivity = Date.now();
    resetIdleTimer();
  }

  onMount(() => isTauri() ? installNativeFeel() : undefined);
  onMount(() => {
    if (isAppLockEnabled()) locked = true;
    syncPrivacyScreen();
    const activityEvents = ['click', 'keydown', 'touchstart', 'mousemove'] as const;
    activityEvents.forEach(ev => window.addEventListener(ev, resetIdleTimer, { passive: true }));
    document.addEventListener('visibilitychange', onVisibilityChange);
    resetIdleTimer();
    const settle = [400, 1500].map(ms => setTimeout(refreshStatusBar, ms));
    return () => {
      activityEvents.forEach(ev => window.removeEventListener(ev, resetIdleTimer));
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (idleTimer) clearTimeout(idleTimer);
      settle.forEach(clearTimeout);
    };
  });

  function retryInit() { location.reload(); }

  // The lock screen covers Home's hero, so the status bar must not stay
  // indigo with light icons behind it.
  // The phone shell is its own chunk, fetched only on a phone-sized screen:
  // the desktop app never loads it.
  // The phone's keypad lock screen lives in the phone code too; until it has
  // loaded, a plain cover hides the app, and if it can't load the desktop
  // lock screen stands in.
  let PhoneLock = $state.raw<typeof import('./lib/phone/PhoneLock.svelte').default | null>(null);
  let phoneLockFailed = $state(false);
  // On a phone the welcome page needs no data, so it shows straight after
  // the splash while the database is set up behind it; the desktop's first-run
  // window waits for `ready` below.
  let showNamePrompt = $state.raw(get(isPhone) && !hasShownNamePrompt());
  if (untrack(() => showNamePrompt)) markNamePromptShown();
  // The phone's first-launch page replaces the desktop's preferences window.
  let Welcome = $state.raw<typeof import('./lib/phone/Welcome.svelte').default | null>(null);
  let PhoneApp = $state.raw<typeof import('./lib/phone/PhoneApp.svelte').default | null>(null);
  // Likewise the desktop views are one chunk a phone never fetches. Every
  // desktop component below renders only once `Desktop` is set; a static
  // import of any of them here would put them all back in the main bundle.
  let Desktop = $state.raw<typeof import('./lib/desktop/desktopViews') | null>(null);
  let titleBarLeft = $state.raw<HTMLElement | null>(null);
  let titleBarRight = $state.raw<HTMLElement | null>(null);
  let desktopLoad: Promise<void> | null = null;
  function loadDesktop(): Promise<void> {
    desktopLoad ??= import('./lib/desktop/desktopViews').then(m => { Desktop = m; }).catch(() => showError('Could not load the app. Please reopen it.'));
    return desktopLoad;
  }
  // The phone loading screen is --hero (it continues the splash), so the
  // status icons go light with it until the launch cover has faded away.
  let heroWhileLoading = $state(false), launchGone = $state(false), launchEnding = $state(false);

  async function setView(v: View) {
    currentView = v;
    // An unchanged value would still write a revision that syncs everywhere.
    if (!$activeProject || $activeProject.default_view === v) return;
    // Legacy field, no longer read back — the view switch above
    // already fully succeeded synchronously, so a failure here is a silent
    // background-persistence miss, not something the user needs an error
    // toast for (same "fire and forget" reasoning as rescheduleAll()).
    try {
      await updateProject($activeProject._id, { default_view: v });
      projects.update(ps => ps.map(p => p._id === $activeProject!._id ? { ...p, default_view: v } : p));
    } catch {}
  }

  const ICONS: Record<View, string> = {
    kanban: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="4" height="11" rx="1"/><rect x="6.5" y="2.5" width="4" height="7" rx="1"/><rect x="11.5" y="2.5" width="3" height="9" rx="1"/></svg>',
    list:   `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON.listView}</svg>`,
  };

  const VIEWS: { key: View; label: string }[] = [
    { key: 'kanban', label: 'Board' },
    { key: 'list',   label: 'List' },
  ];
  let commands = $derived([...getCommands({
    goToDashboard,
    goToFocus,
    goToAgenda,
    openQuickAdd,
    toggleTheme: () => setThemeMode(isEffectivelyDark(getThemeMode()) ? 'light' : 'dark'),
    openSettings: () => sidebarRef?.openSettings(),
    openTimeTravel: () => sidebarRef?.openTimeTravel(),
    openTrash: () => sidebarRef?.openTrash(),
    // Paused sync stays paused; an unreachable server is a quiet no-op here
    // (the sync status shows it), not the global "Something went wrong".
    syncNow: () => { if (isSyncEnabled()) syncNow().catch(() => {}); },
  }), ...projectCommands($projects, $spaces, id => { showDashboard = false; showAgenda = false; showFocus = false; goToProject(id); })]);
  watch(() => [ready, showDashboard, showAgenda, showFocus, $activeProjectId, currentView], () => { if (ready) saveView(); });
  let kbAllTags = $derived([...new Set($projectTasks.flatMap(t => t.tags))].sort());
  watch(() => $activeProjectId, () => resetKanbanFilters($activeProjectId));
  let inProject = $derived(!!Desktop && !$isPhone && !showDashboard && !showFocus && !showAgenda && !!$activeProject);
  let canPrint = $derived(inProject && !isNativePlatform());
  watch(() => $activeProjectId, () => loadHasNote($activeProjectId));
  let paletteCommands = $derived(canPrint ? [...commands, printCommand(printProject)] : commands);
  watch(() => showShortcuts, () => {
    if (showShortcuts && !popShortcutsLayer) {
      popShortcutsLayer = closeOnBack(() => { showShortcuts = false; popShortcutsLayer = null; });
    }
  });
  // Held while locked and opened on unlock, rather than behind the lock.
  watch(() => [$pendingOpenTaskId, locked], () => { if ($pendingOpenTaskId && !locked) openFromNotification($pendingOpenTaskId); });
  // A "Done"/"Snooze" tap straight from a notification toast whose write
  // failed — surfaced here rather than via a showError() call inside
  // notifications.ts, which would be a circular import (see that store's
  // own comment).
  watch(() => $notificationActionError, () => {
    if ($notificationActionError) {
      showError($notificationActionError);
      notificationActionError.set('');
    }
  });
  let releaseBack = $derived(predictiveBack && $isPhone && $phoneTab === 'home' && $openLayers === 0 && !locked);
  watch(() => [backHandler, releaseBack], () => backHandler?.(!releaseBack));
  watch(() => [$isPhone, showNamePrompt, Welcome], () => { if ($isPhone && showNamePrompt && !Welcome) import('./lib/phone/Welcome.svelte').then(m => { Welcome = m.default; }).catch(() => { showNamePrompt = false; }); });
  watch(() => [pendingShare, ready, locked, showNamePrompt], () => { if (pendingShare && ready && !locked && !showNamePrompt) openShare(pendingShare); });
  watch(() => [$isPhone, PhoneLock, phoneLockFailed], () => { if ($isPhone && !PhoneLock && !phoneLockFailed) import('./lib/phone/PhoneLock.svelte').then(m => { PhoneLock = m.default; }).catch(() => { phoneLockFailed = true; }); });
  watch(() => [$isPhone, PhoneApp], () => { if ($isPhone && !PhoneApp) import('./lib/phone/PhoneApp.svelte').then(m => { PhoneApp = m.default; }).catch(() => showError('Could not load the app. Please reopen it.')); });
  // The Windows window has no native frame (tauri.conf.json); TitleBar draws
  // the caption buttons and hosts the sidebar's logo row and footer buttons.
  let useTitleBar = $derived(isTauri() && !$isPhone);
  watch(() => useTitleBar, () => document.body.classList.toggle('has-titlebar', useTitleBar));
  watch(() => $isPhone, () => { if (!$isPhone) loadDesktop(); });
  watch(() => locked, () => setStatusBarSuppressed(locked));
  watch(() => [$isPhone, ready, initError, launchGone, heroWhileLoading], () => { if ($isPhone && !ready && !initError && !launchGone && !heroWhileLoading) { heroWhileLoading = true; setStatusBarOnHero(true); } });
  // The cover fades once something real is drawn under it: the app, the
  // first-launch page, or the startup error. A frame first, so it has painted.
  watch(() => [launchEnding, initError, showNamePrompt, Welcome, ready, $isPhone, PhoneApp, Desktop], () => {
    if (!launchEnding && (initError || (showNamePrompt && Welcome) || (ready && ($isPhone ? PhoneApp : Desktop)))) {
      launchEnding = true;
      tick().then(() => requestAnimationFrame(() => endLaunchCover(() => { launchGone = true; })));
    }
  });
  watch(() => [launchGone, heroWhileLoading], () => { if (launchGone && heroWhileLoading) { heroWhileLoading = false; setStatusBarOnHero(false); } });
  // Toasts sit above the phone's navigation bar rather than on top of it.
  watch(() => $isPhone, () => document.body.classList.toggle('phone', $isPhone));
  let activeSpace = $derived($spaces.find(s => s._id === $activeSpaceId));
</script>

<svelte:window ondragover={refuseFileDrop} ondrop={refuseFileDrop} onkeydown={onKeydown} onblur={releasePointerHolds}/>
<svelte:document onvisibilitychange={() => { if (document.hidden) releasePointerHolds(); }}/>

{#if locked}
  {#if $isPhone && !phoneLockFailed}
    {#if PhoneLock}<PhoneLock onunlocked={onUnlocked} />{:else}<div class="lock-cover"></div>{/if}
  {:else}
    <AppLock onunlocked={onUnlocked} />
  {/if}
{/if}

{#if Desktop && useTitleBar}
  <Desktop.TitleBar bind:left={titleBarLeft} bind:right={titleBarRight} {locked} onsearch={openSearch} />
{/if}

{#if ready && ($isPhone || Desktop)}
  <!-- inert (not just visually covered by AppLock's z-index) so a
       keyboard user can't Tab past the lock screen into the app behind
       it, and so screen readers don't expose it either — display:contents
       keeps this wrapper out of the flex/layout tree it sits inside. -->
  <div class="lock-gate" inert={locked}>
  <div class="status-bar-fill"></div>
  <div class="layout" class:with-titlebar={useTitleBar}>
    {#if Desktop}
    <Desktop.Sidebar
      bind:this={sidebarRef}
      titleBarLeft={useTitleBar ? titleBarLeft : null}
      titleBarRight={useTitleBar ? titleBarRight : null}
      bind:showAgenda
      bind:showDashboard
      bind:showFocus
      bind:open={sidebarOpen}
      onnavigate={() => { closeSidebar(); currentView = 'kanban'; }}
    />
    {/if}

    <!-- Mobile scrim -->
    {#if sidebarOpen}
      <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
      <div class="mobile-scrim" onclick={closeSidebar} in:fade={scrimIn} out:fade={scrimOut}></div>
    {/if}

    <main class="main">
      {#if $isPhone}
        <div class="view-fade">{#if PhoneApp}<PhoneApp />{/if}</div>
      {:else if Desktop && showDashboard}
        <div class="view-fade" in:fade={viewIn} out:fade={viewOut}>
          <Desktop.DashboardView
            onmenu={() => sidebarOpen = true}
            onopenProject={(v) => {
              showDashboard = false;
              goToProject(v);
            }}
            onfocus={goToFocus}
            onsearch={openSearch}
            onagenda={goToAgenda}
          />
        </div>
      {:else if Desktop && showFocus}
        <div class="view-fade" in:fade={viewIn} out:fade={viewOut}>
          <Desktop.FocusView onmenu={() => sidebarOpen = true} onsearch={openSearch} />
        </div>
      {:else if Desktop && showAgenda}
        <div class="view-fade" in:fade={viewIn} out:fade={viewOut}>
          <Desktop.AgendaView onmenu={() => sidebarOpen = true} onsearch={openSearch} onaddTask={(v) => openQuickAdd(v)} />
        </div>
      {:else if Desktop && $activeProject}
      <div class="view-fade" in:fade={viewIn} out:fade={viewOut}>
        <div class="fluid-stage">
        <header class="board-header fluid fluid-panel view-head">
          <button class="hamburger" onclick={() => sidebarOpen = true} aria-label="Menu">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">{@html ICON.menu}</svg>
          </button>

          <div class="title-block">
            {#if activeSpace}
              <div class="breadcrumb">
                <span class="bc-dot" style="background:{soften(activeSpace.color)}"></span>
                {activeSpace.name}
              </div>
            {/if}
            <h1 class="board-title">{$activeProject.name}</h1>
          </div>

          <div class="spacer"></div>

          <div class="search-filter-group">
            <!-- One button and one modal either way: GlobalSearch folds
                 search and commands together. List view has its own local
                 "Search tasks…" box in its toolbar, so there this button is
                 labelled "Commands and search" with a distinct icon to avoid
                 reading as a second search; Kanban (no local search box)
                 keeps the plain search framing. -->
            <button
              class="search-btn cmd-entry"
              onclick={openSearch}
              title={currentView === 'list' ? 'Commands and search (Ctrl+K)' : 'Search (Ctrl+K)'}
              aria-label={currentView === 'list' ? 'Commands and search (Ctrl+K)' : 'Search (Ctrl+K)'}
            >
              {#if currentView === 'list'}
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">{@html ICON.palette}</svg>
              {:else}
                <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
                  <circle cx="6.5" cy="6.5" r="4.5"/><line x1="10.5" y1="10.5" x2="14" y2="14"/>
                </svg>
              {/if}
            </button>
            {#if currentView === 'kanban'}
              <span class="search-filter-divider"></span>
              <Desktop.FilterBar compact project={$activeProject} allTags={kbAllTags} tasks={$projectTasks} customFields={customFieldDefs} bind:search={kbSearch} bind:filterCol={kbFilterCol} bind:filterPrio={kbFilterPrio} bind:filterTag={kbFilterTag} bind:customFieldFilters={kbCustomFieldFilters} />
            {/if}
            {#if canPrint}
              <button class="search-btn" onclick={printProject} title="Print (Ctrl+P)" aria-label="Print (Ctrl+P)">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.print}</svg>
              </button>
            {/if}
            <button class="search-btn notes-btn" class:has={hasNote} class:open={notesOpen} class:is-selected={notesOpen} aria-pressed={notesOpen} onclick={() => (notesOpen = !notesOpen)} title={hasNote ? 'Notes' : 'Notes (empty)'} aria-label={hasNote ? 'Notes' : 'Notes, empty'}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.note}</svg>
            </button>
          </div>

          <div class="view-seg">
            {#each VIEWS as v}
              <!-- aria-label, not just the visible .view-label span -- that
                   span is display:none on mobile (icon-only there), which
                   removes it from the accessible-name computation too, so
                   without it the button has no accessible name at all
                   once collapsed. -->
              <button class="view-btn" class:active={currentView === v.key} class:is-selected={currentView === v.key} aria-pressed={currentView === v.key} onclick={() => setView(v.key)} aria-label={v.label} title={v.label}>
                {@html ICONS[v.key]}
                <span class="view-label" aria-hidden="true">{v.label}</span>
              </button>
            {/each}
          </div>
        </header>
        </div>

        {#if currentView === 'kanban'}
          <Desktop.KanbanBoard
            project={$activeProject}
            tasks={$projectTasks}
            search={kbSearch}
            filterCol={kbFilterCol}
            filterPrio={kbFilterPrio}
            filterTag={kbFilterTag}
            customFieldFilters={kbCustomFieldFilters}
            onprojectUpdated={(v) => {
              projects.update(ps => ps.map(p => p._id === v._id ? v : p));
            }}
          />
        {:else}
          <Desktop.ListView project={$activeProject} tasks={$projectTasks} bind:shown={listShown}
            bind:search={kbSearch} bind:filterCol={kbFilterCol} bind:filterPrio={kbFilterPrio} bind:filterTag={kbFilterTag} bind:customFieldFilters={kbCustomFieldFilters} />
        {/if}
      </div>

      {:else}
        <div class="view-fade" in:fade={viewIn} out:fade={viewOut}>
        <div class="empty-state">
          <button class="hamburger" onclick={() => sidebarOpen = true} aria-label="Menu">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">{@html ICON.menu}</svg>
          </button>
          <span>Select or create a project.</span>
        </div>
        </div>
      {/if}
    </main>
    {#if Desktop && inProject && notesOpen && $activeProject}
      <Desktop.NotesPanel project={$activeProject} onclose={() => (notesOpen = false)} />
    {/if}
  </div>
  </div>
{:else if initError}
  <div class="crash-recovery">
    <h2>Offlog couldn't start</h2>
    <p class="crash-hint">This usually clears up on a retry. If it keeps happening, back up your data from another device or an earlier working session first, if you can, before trying anything else.</p>
    <p class="crash-msg">Details: {initError}</p>
    <button class="retry-btn" onclick={retryInit}>Retry</button>
  </div>
{:else}
  <div class="loading"><span class="spinner"></span>Loading…</div>
{/if}

<!-- Phones answer confirms with phone/ConfirmSheet, mounted in PhoneApp. -->
{#if !$isPhone}<ConfirmDialog /><OpenFileNotice />{/if}
{#if showNamePrompt}
  {#if $isPhone}
    <!-- Shown once per install, so a single fixed key satisfies the per-open rule. -->
    {#if Welcome}{#key 'welcome'}<Welcome onstart={() => showNamePrompt = false} onconnect={() => { showNamePrompt = false; navigate('home', { k: 'set', page: 'sync' }); }} />{/key}{/if}
  {:else}
    <NamePrompt onclose={() => showNamePrompt = false} onsetupSync={() => { showNamePrompt = false; sidebarRef?.openSettings('sync'); }} />
  {/if}
{/if}

{#if isTauri()}
  <UpdateModal />
  {#if $updateState.phase === 'available' && $updateState.version !== dismissedUpdateVersion && !$showUpdateModal}
    <div class="update-banner" in:fade={scrimIn} out:fade={scrimOut}>
      <span>Offlog {$updateState.version} is available</span>
      <div class="update-banner-actions">
        <button class="update-banner-dismiss" onclick={() => dismissedUpdateVersion = $updateState.version ?? null}>Dismiss</button>
        <button class="update-banner-view" onclick={() => showUpdateModal.set(true)}>View</button>
      </div>
    </div>
  {/if}
{/if}

{#if !$isPhone && !showQuickAdd && !showSearch && !searchDetailTask && !sidebarOpen && !$modalOpen && !showAgenda && !showFocus}
<button class="fab" class:beside-notes={inProject && notesOpen} onclick={() => openQuickAdd()} title="Quick add task (Ctrl+N)" aria-label="Quick add task">
  <svg viewBox="0 0 16 16" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <line x1="8" y1="2" x2="8" y2="14"/><line x1="2" y1="8" x2="14" y2="8"/>
  </svg>
</button>
{/if}

{#if showQuickAdd && Desktop}
  {#key quickAddSession}
    <Desktop.QuickAdd initialDueDate={quickAddDueDate} shared={quickAddShared} onclosing={() => quickAddLive = false} onclose={() => showQuickAdd = false} oncreated={() => reloadTasks().catch(() => {})} />
  {/key}
{/if}

{#if showSearch && Desktop}
  {#key searchSession}
    <Desktop.GlobalSearch
      commands={paletteCommands}
      onclosing={() => searchLive = false}
      onclose={() => { showSearch = false; searchLive = false; }}
      onnotes={(v) => { showDashboard = false; showAgenda = false; showFocus = false; goToProject(v); notesOpen = true; }}
      onopen={(v) => { openSearchDetail(v.task, v.project); showSearch = false; searchLive = false; }}
    />
  {/key}
{/if}

{#if searchDetailTask && searchDetailProject && Desktop}
  {#key searchDetailTask._id + ':' + searchDetailSession}
    <Desktop.CardDetail
      task={searchDetailTask}
      project={searchDetailProject}
      onclose={async () => { searchDetailTask = null; searchDetailProject = null; await reloadTasks(); }}
      onopenRelated={(v) => openRelatedTask(v)}
    />
  {/key}
{/if}

{#if printing && Desktop}
  <Desktop.PrintSheet {...printing} onclose={() => (printing = null)} />
{/if}

{#if showShortcuts}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" onclick={(e) => { if (e.target === e.currentTarget) closeShortcuts(); }} in:fade={scrimIn} out:fade={scrimOut}>
    <div class="shortcuts-panel" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" use:trapFocus in:scale={centredIn} out:scale={centredOut}>
      <div class="shortcuts-head">
        <h3 id="shortcuts-title">Keyboard shortcuts</h3>
        <button class="shortcuts-close" onclick={closeShortcuts} aria-label="Close">✕</button>
      </div>
      <div class="shortcuts-list">
        <div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>K</kbd><span class="shortcut-desc">Commands and search</span></div>
        <div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>F</kbd><span class="shortcut-desc">Search (same as Ctrl+K)</span></div>
        <div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>N</kbd><span class="shortcut-desc">Quick add task</span></div>
        {#if isTauri()}<div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>Alt</kbd><span>+</span><kbd>O</kbd><span class="shortcut-desc">Bring Offlog to the front, from any app</span></div>
        <div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>Alt</kbd><span>+</span><kbd>N</kbd><span class="shortcut-desc">Quick add, from any app</span></div>{/if}
        <div class="shortcut-row"><kbd>Ctrl</kbd><span>+</span><kbd>P</kbd><span class="shortcut-desc">Print the open project</span></div>
        <div class="shortcut-row"><kbd>?</kbd><span class="shortcut-desc">Show this list</span></div>
        <div class="shortcut-row"><kbd>Esc</kbd><span class="shortcut-desc">Close any open panel</span></div>
        <div class="shortcut-row"><kbd>Enter</kbd><span class="shortcut-desc">Open a focused card, save a rename</span></div>
      </div>
    </div>
  </div>
{/if}

{#if $errorToast}
  {#if $isPhone}
    <div class="error-toast" role="alert" in:fly={phoneErrIn} out:fly={phoneErrOut}>{$errorToast}</div>
  {:else}
    <div class="error-toast" role="alert" in:toastIn out:toastOut>{$errorToast}</div>
  {/if}
{/if}

{#if $undoToasts.length}
  <div class="toast-stack">
    {#each $undoToasts as t (t.key)}
      <div class="toast glass" role="status" onmouseenter={() => holdUndo(t.key, 'pointer')} onmouseleave={() => releaseUndo(t.key, 'pointer')} onfocusin={() => holdUndo(t.key, 'focus')} onfocusout={() => releaseUndo(t.key, 'focus')} in:toastIn out:toastOut>
        <span class="toast-msg">{t.msg}</span>
        <button class="toast-undo" onclick={() => runUndo(t.key)}>Undo</button>
        <button class="toast-close" onclick={() => dismissUndo(t.key)} aria-label="Dismiss">✕</button>
      </div>
    {/each}
  </div>
{/if}

<style>
  /* Colored strip behind the transparent Android status bar (edge-to-edge).
     env(safe-area-inset-top) is 0 on desktop/browser, so this is invisible there. */
  .status-bar-fill {
    position: fixed; top: 0; left: 0; right: 0;
    height: env(safe-area-inset-top, 0px);
    /* Its own token rather than --sidebar-bg: theme.ts pairs this colour
       with the native icon style, so the two have to move together. */
    background: var(--statusbar-fill);
    /* Above page content (its popovers top out at 220), below every modal
       scrim (300 and up) -- otherwise a dialog dims the screen but leaves
       a bright band under the clock. */
    z-index: 299;
  }

  :global(:root) { --notes-w: clamp(220px, 30vw, 312px); }
  .layout {
    display: flex;
    height: 100dvh;
    background: var(--ambient), var(--bg);
    padding-top: env(safe-area-inset-top, 0px);
    box-sizing: border-box;
    overflow: hidden;
  }
  /* The panels' own 14px top margin ends exactly at the bar's lower edge, so
     the bar's items sit centred in the band above the panels. */
  .layout.with-titlebar { padding-top: calc(var(--titlebar-h) - 14px); }
  /* Grid, not flex, and every view lands in the SAME cell. During a view
     switch both are briefly mounted; as flex children they split the height
     and the incoming view snapped to full size when the outgoing one
     unmounted (sveltejs/svelte#6642). Stacked in one cell they simply
     overlap, which is what a crossfade needs. */
  .main {
    flex: 1; min-width: 0; overflow: hidden;
    display: grid; grid-template-rows: 1fr; grid-template-columns: 1fr;
  }
  /* Wraps each top-level view (Dashboard/Board/List/Agenda/Focus/empty-
     state) so the page-fade transition has a single element to animate --
     must mirror .main's own flex layout so the wrapped view still fills
     the available height instead of shrinking to its content. */
  .view-fade {
    grid-row: 1; grid-column: 1;
    display: flex; flex-direction: column; min-height: 0; overflow: hidden;
  }

  /* Mobile scrim */
  .mobile-scrim {
    display: none;
    position: fixed; inset: 0; background: rgba(0,0,0,.5); z-index: 199;
  }

  .board-header {
    display: flex; align-items: center; gap: 16px;
    padding: 16px 24px 6px;
    border-bottom: 1px solid var(--border); flex-shrink: 0;
  }
  /* Fluid: a floating glass panel over a faint light of the space color. */
  /* Stage, panel, surface and blur come from app.css (.fluid-stage, .fluid-panel, .glass). */
  .board-header.fluid { border-bottom: none; }

  /* Hamburger — hidden on desktop, shown on mobile */
  .hamburger {
    display: none;
    background: none; border: none; cursor: pointer;
    color: var(--text); padding: 4px; border-radius: var(--r-s);
    flex-shrink: 0; align-items: center; justify-content: center;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .hamburger:hover { background: var(--hover); }

  .title-block { min-width: 0; }
  .breadcrumb {
    display: flex; align-items: center; gap: 6px;
    font-family: var(--mono); font-size: var(--fs-2xs); letter-spacing: .06em;
    text-transform: uppercase; color: var(--faint); margin-bottom: 3px;
  }
  .bc-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
  .board-title {
    margin: 0; font-size: var(--fs-t); font-weight: 700; letter-spacing: -.015em;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }

  .spacer { flex: 1; }

  /* Board and List start close under it, with 8px of their own. */
  .fluid-stage { padding-bottom: 0; }
  /* Centred on the project's name, not on it and the space above it together. */
  .board-header > .search-filter-group, .board-header > .view-seg { align-self: flex-end; margin-bottom: -2px; }
  /* Search + Filters on one rail (app.css --rail-bg), like .view-seg. */
  .search-filter-group { display: inline-flex; align-items: center; height: 34px; box-sizing: border-box; padding: 3px; gap: 2px; border-radius: 11px; background: var(--rail-bg); flex-shrink: 0; }
  .search-filter-divider { width: 1px; height: 14px; background: var(--border-strong); flex-shrink: 0; }
  .search-btn {
    display: flex; align-items: center; justify-content: center;
    height: 26px; box-sizing: border-box;
    background: none; border: none;
    border-radius: 8px; padding: 0 8px; cursor: pointer;
    color: var(--muted);
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
    flex-shrink: 0;
  }
  .search-btn:hover { color: var(--text); background: var(--rail-hover); }
  /* Pale while empty, dark once something is written. */
  .notes-btn:not(.has, :hover) { color: color-mix(in srgb, var(--faint) 72%, transparent); }
  .notes-btn.has { color: var(--text); }
  .notes-btn.open { background: var(--surface); }

  .view-seg { display: inline-flex; align-items: center; height: 34px; box-sizing: border-box; padding: 3px; gap: 2px; border-radius: 11px; background: var(--rail-bg); flex-shrink: 0; }
  .view-btn {
    display: flex; align-items: center; justify-content: center; gap: 7px;
    height: 26px; box-sizing: border-box;
    border: none; cursor: pointer; font-family: inherit; font-size: var(--fs-s);
    font-weight: 600; padding: 0 10px; border-radius: 8px;
    background: transparent; color: var(--muted);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  /* A white pill on the rail; .is-selected adds the glow. */
  .view-btn.active { background: var(--surface); color: var(--text); }
  .view-btn:not(.active):hover { color: var(--text); background: var(--rail-hover); }

  .empty-state {
    display: flex; flex-direction: column; align-items: flex-start;
    gap: 1rem; padding: 16px 24px; color: var(--muted); font-size: var(--fs-l);
  }
  .empty-state span { margin: auto; align-self: center; }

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

  /* ── Update banner (desktop only) ── */
  .update-banner {
    position: fixed; bottom: 24px; left: 24px; z-index: 300;
    display: flex; align-items: center; gap: .9rem;
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: var(--radius);
    box-shadow: var(--elev-3);
    padding: .7rem 1rem; font-size: var(--fs-m); color: var(--text);
  }
  .update-banner-actions { display: flex; gap: .5rem; flex-shrink: 0; }
  .update-banner-dismiss, .update-banner-view {
    padding: .35rem .7rem; border-radius: var(--radius-sm); font-size: var(--fs-s); font-weight: 600; cursor: pointer;
    border: 1px solid transparent; background: var(--field-bg); color: var(--text);
  }
  .update-banner-view { background: var(--text); border-color: var(--text); color: var(--bg); }
  .update-banner-dismiss:hover { background: var(--hover); }
  .update-banner-view:hover { opacity: .88; }

  /* ── FAB ── */
  .fab {
    position: fixed; bottom: 24px; right: 24px; z-index: 300;
    width: 50px; height: 50px; border-radius: 50%;
    /* Neutral glass, not accent: the brightest thing on screen should be
       content, not this button. */
    background: color-mix(in srgb, var(--surface) 88%, transparent); color: var(--text);
    border: 1px solid var(--glass-edge); cursor: pointer;
    box-shadow: inset 0 1px 0 var(--glass-hi), var(--elev-2);
    display: flex; align-items: center; justify-content: center;
    transition: transform var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  .fab.beside-notes { right: calc(var(--notes-w) + 14px + 24px); }
  .fab:hover { transform: scale(1.08); border-color: var(--glass-edge-hover); }
  .fab:active { transform: scale(.96); }

  /* ── Shortcuts panel ── */
  .scrim { display: flex; align-items: center; justify-content: center; }
  .shortcuts-panel {
    position: relative; z-index: 401;
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: var(--radius);
    padding: 1.25rem 1.4rem; width: min(360px, 90vw);
    box-shadow: var(--elev-3);
  }
  .shortcuts-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: .9rem; }
  .shortcuts-head h3 { margin: 0; font-size: var(--fs-xl); letter-spacing: -.01em; }
  .shortcuts-close {
    background: var(--hover); border: none; cursor: pointer;
    width: 26px; height: 26px; border-radius: var(--r-s); color: var(--muted); font-size: var(--fs-s);
  }
  .shortcuts-close:hover { background: var(--border-strong); color: var(--text); }
  .shortcuts-list { display: flex; flex-direction: column; gap: .6rem; }
  .shortcut-row { display: flex; align-items: center; gap: .3rem; font-size: var(--fs-m); color: var(--text); }
  .shortcut-row kbd {
    font-family: var(--mono); font-size: var(--fs-s); background: var(--col-bg);
    border: 1px solid var(--border-strong); border-radius: 5px; padding: .15rem .4rem;
  }
  .shortcut-desc { margin-left: .5rem; color: var(--muted); }

  /* ── Error toast ── */
  .error-toast {
    position: fixed; bottom: 80px; left: 50%; transform: translateX(-50%);
    /* --on-accent, not hardcoded #fff — --danger is a light red-pink in
       dark mode, where #fff drops to 2.77:1 contrast. */
    background: var(--danger); color: var(--on-accent);
    padding: 11px 18px; border-radius: var(--r-m);
    font-size: var(--fs-m); font-weight: 500;
    box-shadow: var(--elev-2);
    z-index: 1000; white-space: nowrap;
  }

  :global(body.phone) .toast-stack { bottom: calc(96px + env(safe-area-inset-bottom, 0px)); }
  :global(body.phone) .error-toast {
    left: 12px; right: 12px; transform: none; white-space: normal; border-radius: var(--r-l); padding: 14px 16px;
    bottom: auto; top: calc(12px + env(safe-area-inset-top, 0px));
    pointer-events: none;
  }

  /* ── Undo toast ── */
  .toast-stack {
    position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
    display: flex; flex-direction: column; gap: 8px; z-index: 999;
    pointer-events: none;
  }
  .toast {
    display: flex; align-items: center; gap: 10px;
    color: var(--text);
    padding: 11px 14px; border-radius: var(--r-m);
    font-size: var(--fs-m); font-weight: 500;
    pointer-events: all;
    white-space: nowrap;
  }
  .toast-msg { flex: 1; }
  .toast-undo {
    background: var(--accent); color: var(--on-accent); border: none; cursor: pointer;
    padding: 4px 10px; border-radius: var(--r-s); font-size: var(--fs-s); font-weight: 700;
    transition: opacity var(--dur-hover) var(--ease-hover);
  }
  .toast-undo:hover { opacity: .85; }
  .toast-close {
    background: none; border: none; cursor: pointer; color: inherit;
    opacity: .5; font-size: var(--fs-m); padding: 0 2px;
  }
  .toast-close:hover { opacity: 1; }

  /* ── Mobile ── */
  /* Second condition mirrors Sidebar.svelte's own -- a phone in landscape
     needs the same off-canvas hamburger/scrim treatment even though its
     width alone often exceeds 768px. */
  @media (max-width: 768px), (max-height: 500px) and (orientation: landscape) {
    .mobile-scrim { display: block; }
    .hamburger { display: flex; }
    .board-header { padding: 12px 16px 10px; gap: 10px; }
    .board-title { font-size: var(--fs-xl); }
    .breadcrumb { display: none; }
    .view-label { display: none; }
    .view-btn { padding: 0 9px; }
  }
  .lock-cover { position: fixed; inset: 0; z-index: 10001; background: var(--bg); }
  .lock-gate { display: contents; }
</style>
