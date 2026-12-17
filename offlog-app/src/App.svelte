<script lang="ts">
  import { taskToOpen } from './lib/desktop/openTask';
  import { watch } from './lib/watch.svelte';
  import { ICON } from './lib/shared/iconPaths';
  import { onMount, tick, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, viewIn, viewOut } from './lib/motion';
  import { get } from 'svelte/store';
  import { activeProject, activeProjectId, activeSpaceId, projectTasks, projects, spaces, reloadTasks, modalOpen, showError } from './lib/store';
  import { getTaskById, getProjectNote, syncNow, getCustomFieldDefs, subscribe as subscribeDb } from './lib/db';
  import type { CustomFieldDef, ProjectDoc, TaskDoc } from './lib/types';
  import { filterTasks, type CustomFieldFilter } from './lib/utils';
  import { pendingOpenTaskId, notificationActionError } from './lib/notifications';
  import { releasePointerHolds } from './lib/undoToast';
  import { saveOpenEdits } from './lib/openEdits';
  import { getThemeMode, setThemeMode, isEffectivelyDark, setStatusBarSuppressed, setStatusBarOnHero } from './lib/theme';
  import { getCommands, printCommand, projectCommands, syncCommand } from './lib/desktop/commands';
  import { printGroups } from './lib/desktop/printGroups';
  import { installNativeFeel, isTextField } from './lib/desktop/nativeFeel';
  import { panelOpened, menusOpen } from './lib/desktop/openPanels';
  // Type-only: the desktop views load through desktopViews.ts (see below).
  import type Sidebar from './lib/desktop/Sidebar.svelte';
  import ConfirmDialog from './lib/desktop/ConfirmDialog.svelte';
  import OpenFileNotice from './lib/desktop/OpenFileNotice.svelte';
  import { confirmRequest } from './lib/confirm';
  import { openNoticeRequest } from './lib/desktop/openNotice';
  import NamePrompt from './lib/desktop/NamePrompt.svelte';
  import AppLock from './lib/desktop/AppLock.svelte';
  import UpdateModal from './lib/desktop/UpdateModal.svelte';
  import { showUpdateModal } from './lib/desktop/updateChecker';
  import { hasShownNamePrompt, markNamePromptShown, isTauri, isSyncEnabled, isNativePlatform } from './config';
  import { closeOnBack, openLayers } from './lib/modalStack';
  import { isPhone, navigate, tab as phoneTab } from './lib/phone/nav';
  import { endLaunchCover } from './lib/launch';
  import type { SharedDraft } from './lib/share';
  import { Router } from './lib/app/router.svelte';
  import { LockGate } from './lib/app/lockGate.svelte';
  import { handleShortcut } from './lib/app/shortcuts';
  import { checkLaunchUrl, listenForWidgetLinks, openShare, type LinkTarget } from './lib/app/deepLinks';
  import { setupBackButton, predictiveBack } from './lib/app/backButton';
  import { startApp } from './lib/app/startup';
  import ProjectHeader from './lib/app/ProjectHeader.svelte';
  import ShortcutsPanel from './lib/app/ShortcutsPanel.svelte';
  import Toasts from './lib/app/Toasts.svelte';
  import StorageLost from './lib/app/StorageLost.svelte';
  import UpdateBanner from './lib/app/UpdateBanner.svelte';
  import StartScreen from './lib/app/StartScreen.svelte';
  import QuickAddFab from './lib/app/QuickAddFab.svelte';

  const view = new Router();
  const lock = new LockGate();
  let initError = $state<string | null>(null);
  let sidebarOpen = $state(false);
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
  // Agenda's Month "Add task" passes the tapped date so the new task's due date
  // is prefilled; reset on every open so a later Ctrl+N doesn't inherit it.
  let quickAddDueDate = $state<string | null>(null);
  let quickAddShared = $state.raw<SharedDraft | null>(null);
  // Overlays are inert while locked, but one opened then would wait on top
  // once unlocked: nothing opens behind the App Lock screen. Nor before the app
  // is up: on the start-up error screen there is nothing to add to or find.
  function openQuickAdd(dueDate: string | null = null, shared: SharedDraft | null = null) { if (lock.locked || !view.ready || quickAddLive) return; quickAddLive = true; quickAddSession++; quickAddDueDate = dueDate; quickAddShared = shared; showQuickAdd = true; }
  function openSearch() { if (lock.locked || !view.ready || searchLive) return; searchLive = true; searchSession++; showSearch = true; }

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
  // Stale filter values from a previous project shouldn't silently narrow the
  // next project's board. The id argument makes the watch's dependency a real use.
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
  function printProject() {
    const project = get(activeProject);
    if (!canPrint || lock.locked || printing || !project) return;
    const tasks = view.currentView === 'list' ? listShown
      : filterTasks(get(projectTasks), kbSearch, kbFilterCol, kbFilterPrio, kbFilterTag, kbCustomFieldFilters, project.columns)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.position - b.position);
    if (!printGroups(project, tasks).length) { showError('There are no open tasks to print.'); return; }
    printing = { project, spaceName: activeSpace?.name ?? '', tasks };
  }

  // The command palette lives inside GlobalSearch. Sidebar's
  // openSettings/openTimeTravel/openTrash must stay `export`ed top-level
  // functions in its instance — the only form Svelte 5's bind:this can
  // reach — so a bind:this ref calls them without lifting that state here.
  let searchDetailTask = $state.raw<TaskDoc | null>(null);
  let searchDetailProject = $state.raw<ProjectDoc | null>(null);
  // See KanbanBoard.svelte's identical detailOpenSession for why this
  // exists — {#key searchDetailTask._id} alone doesn't change value on a
  // fast close-then-reopen of the same task.
  let searchDetailSession = $state(0);
  function openSearchDetail(task: TaskDoc, project: ProjectDoc) {
    searchDetailSession++;
    searchDetailTask = task;
    searchDetailProject = project;
  }

  async function openRelatedTask(id: string) {
    const to = await taskToOpen(id);
    if (to) openSearchDetail(to.task, to.project);
  }

  // The shortcuts panel is a plain boolean in this always-mounted component,
  // not a component that mounts per open, so unlike the other overlays it
  // registers its back-button layer reactively. See modalStack.ts.
  let popShortcutsLayer = $state<(() => void) | null>(null);
  function closeShortcuts() { if (popShortcutsLayer) popShortcutsLayer(); else showShortcuts = false; }

  // A row pressed on the Dashboard goes away with it: the keyboard lands on
  // the project's name, not the top of the page.
  async function landOnTitle() {
    const from = document.activeElement;
    await tick();
    const now = document.activeElement;
    if (!now || now === document.body || now === from) document.querySelector<HTMLElement>('.board-title')?.focus({ preventScroll: true });
  }

  // The mobile sidebar drawer deliberately gets no closeOnBack history layer.
  // It is a launchpad: a tap inside opens something else, which pushes its own
  // history entry the instant the drawer closes, and routing the close through
  // history.back() (async, via popstate) races that pushState (sync) and can
  // close the new overlay instead. Escape, the scrim and the hamburger close it.
  function closeSidebar() { sidebarOpen = false; }

  async function openFromNotification(taskId: string) {
    if (get(isPhone)) { navigate(get(phoneTab), { k: 'task', id: taskId }); pendingOpenTaskId.set(null); return; }
    const task = await getTaskById(taskId);
    const proj = task ? $projects.find(p => p._id === task.project_id) ?? null : null;
    if (task && proj) {
      openSearchDetail(task, proj);
    }
    pendingOpenTaskId.set(null);
  }

  const onKeydown = (e: KeyboardEvent) => handleShortcut(e, {
    openSearch, openQuickAdd: () => openQuickAdd(), printProject, locked: () => lock.locked,
    // The update window too: Quick Add opened by its key landed under it.
    asking: () => !!get(confirmRequest) || !!get(openNoticeRequest) || get(showUpdateModal),
    shortcutsOpen: () => showShortcuts, showShortcuts: () => { if (view.ready) showShortcuts = true; }, closeShortcuts,
    sidebarOpen: () => sidebarOpen, closeSidebar,
    notesShown: () => notesOpen && inProject, closeNotes: () => { notesOpen = false; },
  });

  // A file or link dropped where nothing takes it would replace the app with it.
  function refuseDrop(e: DragEvent) {
    const types = e.dataTransfer?.types ?? [];
    const link = types.includes('text/uri-list') && !isTextField(e.target);
    if (e.defaultPrevented || !e.dataTransfer || !(types.includes('Files') || link)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'none';
  }

  // Phone on Home with nothing open: Back would only background the app, so
  // hand it to the system instead. Android then plays its predictive-back
  // preview (swipe and see the home screen), which it cannot do while the
  // app's own handler is claiming the gesture. Anything open, another tab, or
  // the lock screen takes it back.
  let backHandler = $state<((enabled: boolean) => void) | null>(null);

  // Text shared from another app waits for the app to be up, unlocked and past
  // the welcome screen (the watch below), then opens in Quick add.
  let pendingShare = $state.raw<SharedDraft | null>(null);
  const links: LinkTarget = { router: view, openQuickAdd: () => openQuickAdd(), queueShare: draft => { pendingShare = draft; } };

  onMount(() => startApp({
    setupBackButton: () => { setupBackButton({ locked: () => lock.locked, sidebarOpen: () => sidebarOpen, closeSidebar, sethandler: fn => { backHandler = fn; } }); },
    checkLaunchUrl: () => checkLaunchUrl(links),
    listenForWidgetLinks: () => { listenForWidgetLinks(links); },
    restoreView: () => view.restore(),
    loadDesktop,
    failed: message => { initError = message; },
    ready: () => { view.ready = true; },
    showNamePrompt: () => { showNamePrompt = true; },
    tray: {
      goToDashboard: view.goToDashboard,
      blocked: () => lock.locked || !view.ready,
      openQuickAdd: () => openQuickAdd(),
      away: closed => { saveOpenEdits(); lock.away(closed); },
      openSettings: () => { if (!lock.locked) sidebarRef?.openSettings(); },
    },
  }));

  onMount(() => isTauri() ? installNativeFeel() : undefined);
  onMount(() => { if (isTauri()) import('./lib/desktop/textSize').then(m => m.installTextSize()).catch(() => {}); });
  onMount(() => lock.install());

  // The phone shell is its own chunk, fetched only on a phone-sized screen:
  // the desktop app never loads it.
  // The phone's keypad lock screen lives in the phone code too; until it has
  // loaded, a plain cover hides the app, and if it can't load the desktop
  // lock screen stands in.
  let PhoneLock = $state.raw<typeof import('./lib/phone/PhoneLock.svelte').default | null>(null);
  let phoneLockFailed = $state(false);
  // On a phone the welcome page needs no data, so it shows straight after
  // the splash while the database is set up behind it; the desktop's first-run
  // window waits for `ready` (startup.ts).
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

  let commands = $derived([...getCommands({
    goToDashboard: view.goToDashboard,
    goToFocus: view.goToFocus,
    goToAgenda: view.goToAgenda,
    openQuickAdd,
    toggleTheme: () => setThemeMode(isEffectivelyDark(getThemeMode()) ? 'light' : 'dark'),
    openSettings: () => sidebarRef?.openSettings(),
    openTimeTravel: () => sidebarRef?.openTimeTravel(),
    openTrash: () => sidebarRef?.openTrash(),
  }), ...projectCommands($projects, $spaces, view.openProject)]);
  watch(() => [view.ready, view.showDashboard, view.showAgenda, view.showFocus, $activeProjectId, view.currentView], () => { if (view.ready) view.save(); });
  let kbAllTags = $derived([...new Set($projectTasks.flatMap(t => t.tags))].sort());
  watch(() => $activeProjectId, () => resetKanbanFilters($activeProjectId));
  let inProject = $derived(!!Desktop && !$isPhone && !view.showDashboard && !view.showFocus && !view.showAgenda && !!$activeProject);
  let canPrint = $derived(inProject && !isNativePlatform());
  watch(() => $activeProjectId, () => loadHasNote($activeProjectId));
  // Read at each open: sync is switched in Settings. An unreachable server is a
  // quiet no-op here (the sync status shows it), not "Something went wrong".
  let paletteCommands = $derived([...commands, ...(showSearch && isSyncEnabled() ? [syncCommand(() => { syncNow().catch(() => {}); })] : []), ...(canPrint ? [printCommand(printProject)] : [])]);
  watch(() => showShortcuts, () => {
    if (showShortcuts && !popShortcutsLayer) {
      const closed = panelOpened(); // over a task already open
      popShortcutsLayer = closeOnBack(() => { closed(); showShortcuts = false; popShortcutsLayer = null; });
    }
  });
  // Held while locked and opened on unlock, rather than behind the lock.
  watch(() => [$pendingOpenTaskId, lock.locked], () => { if ($pendingOpenTaskId && !lock.locked) openFromNotification($pendingOpenTaskId); });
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
  let releaseBack = $derived(predictiveBack && $isPhone && $phoneTab === 'home' && $openLayers === 0 && !lock.locked);
  watch(() => [backHandler, releaseBack], () => backHandler?.(!releaseBack));
  watch(() => [$isPhone, showNamePrompt, Welcome], () => { if ($isPhone && showNamePrompt && !Welcome) import('./lib/phone/Welcome.svelte').then(m => { Welcome = m.default; }).catch(() => { showNamePrompt = false; }); });
  watch(() => [pendingShare, view.ready, lock.locked, showNamePrompt], () => { if (pendingShare && view.ready && !lock.locked && !showNamePrompt) { const draft = pendingShare; pendingShare = null; openShare(draft, openQuickAdd); } });
  watch(() => [$isPhone, PhoneLock, phoneLockFailed], () => { if ($isPhone && !PhoneLock && !phoneLockFailed) import('./lib/phone/PhoneLock.svelte').then(m => { PhoneLock = m.default; }).catch(() => { phoneLockFailed = true; }); });
  watch(() => [$isPhone, PhoneApp], () => { if ($isPhone && !PhoneApp) import('./lib/phone/PhoneApp.svelte').then(m => { PhoneApp = m.default; }).catch(() => showError('Could not load the app. Please reopen it.')); });
  // The Windows window has no native frame (tauri.conf.json); TitleBar draws
  // the caption buttons and hosts the sidebar's logo row and footer buttons.
  let useTitleBar = $derived(isTauri() && !$isPhone);
  watch(() => useTitleBar, () => document.body.classList.toggle('has-titlebar', useTitleBar));
  watch(() => $isPhone, () => { if (!$isPhone) loadDesktop(); });
  // The lock screen covers Home's hero, so the status bar must not stay
  // indigo with light icons behind it.
  watch(() => lock.locked, () => setStatusBarSuppressed(lock.locked));
  watch(() => [$isPhone, view.ready, initError, launchGone, heroWhileLoading], () => { if ($isPhone && !view.ready && !initError && !launchGone && !heroWhileLoading) { heroWhileLoading = true; setStatusBarOnHero(true); } });
  // The cover fades once something real is drawn under it: the app, the
  // first-launch page, or the startup error. A frame first, so it has painted.
  watch(() => [launchEnding, initError, showNamePrompt, Welcome, view.ready, $isPhone, PhoneApp, Desktop], () => {
    if (!launchEnding && (initError || (showNamePrompt && Welcome) || (view.ready && ($isPhone ? PhoneApp : Desktop)))) {
      launchEnding = true;
      tick().then(() => requestAnimationFrame(() => endLaunchCover(() => { launchGone = true; })));
    }
  });
  watch(() => [launchGone, heroWhileLoading], () => { if (launchGone && heroWhileLoading) { heroWhileLoading = false; setStatusBarOnHero(false); } });
  // Toasts sit above the phone's navigation bar rather than on top of it.
  watch(() => $isPhone, () => document.body.classList.toggle('phone', $isPhone));
  let activeSpace = $derived($spaces.find(s => s._id === $activeSpaceId));
</script>

<svelte:window ondragover={refuseDrop} ondrop={refuseDrop} onkeydown={onKeydown} onblur={() => { releasePointerHolds(); saveOpenEdits(); }}/>
<svelte:document onvisibilitychange={() => { if (document.hidden) { releasePointerHolds(); saveOpenEdits(); } }}/>

{#if lock.locked}
  {#if $isPhone && !phoneLockFailed}
    {#if PhoneLock}<PhoneLock onunlocked={lock.onUnlocked} />{:else}<div class="lock-cover"></div>{/if}
  {:else}
    <AppLock onunlocked={lock.onUnlocked} />
  {/if}
{/if}

{#if Desktop && useTitleBar}
  <Desktop.TitleBar bind:left={titleBarLeft} bind:right={titleBarRight} locked={lock.locked} ready={view.ready} onsearch={openSearch} />
{/if}

{#if view.ready && ($isPhone || Desktop)}
  <!-- inert (not just visually covered by AppLock's z-index) so a
       keyboard user can't Tab past the lock screen into the app behind
       it, and so screen readers don't expose it either — display:contents
       keeps this wrapper out of the flex/layout tree it sits inside. -->
  <div class="lock-gate" inert={lock.locked}>
  <div class="status-bar-fill"></div>
  <div class="layout" class:with-titlebar={useTitleBar}>
    {#if Desktop}
    <Desktop.Sidebar
      bind:this={sidebarRef}
      titleBarLeft={useTitleBar ? titleBarLeft : null}
      titleBarRight={useTitleBar ? titleBarRight : null}
      bind:showAgenda={view.showAgenda}
      bind:showDashboard={view.showDashboard}
      bind:showFocus={view.showFocus}
      bind:open={sidebarOpen}
      onnavigate={() => { closeSidebar(); view.currentView = 'kanban'; }}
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
      {:else if Desktop && view.showDashboard}
        <div class="view-fade" in:fade={viewIn} out:fade={viewOut}>
          <Desktop.DashboardView
            onmenu={() => sidebarOpen = true}
            onopenProject={(v) => {
              view.showDashboard = false;
              view.goToProject(v);
              landOnTitle();
            }}
            onfocus={view.goToFocus}
            onsearch={openSearch}
            onagenda={view.goToAgenda}
          />
        </div>
      {:else if Desktop && view.showFocus}
        <div class="view-fade" in:fade={viewIn} out:fade={viewOut}>
          <Desktop.FocusView onmenu={() => sidebarOpen = true} onsearch={openSearch} />
        </div>
      {:else if Desktop && view.showAgenda}
        <div class="view-fade" in:fade={viewIn} out:fade={viewOut}>
          <Desktop.AgendaView onmenu={() => sidebarOpen = true} onsearch={openSearch} onaddTask={(v) => openQuickAdd(v)} />
        </div>
      {:else if Desktop && $activeProject}
      <div class="view-fade" in:fade={viewIn} out:fade={viewOut}>
        <ProjectHeader {Desktop} project={$activeProject} space={activeSpace} tasks={$projectTasks} allTags={kbAllTags} customFields={customFieldDefs}
          currentView={view.currentView} {canPrint} {hasNote} {notesOpen}
          bind:search={kbSearch} bind:filterCol={kbFilterCol} bind:filterPrio={kbFilterPrio} bind:filterTag={kbFilterTag} bind:customFieldFilters={kbCustomFieldFilters}
          onmenu={() => sidebarOpen = true} onsearch={openSearch} onprint={printProject} onnotes={() => (notesOpen = !notesOpen)} onview={view.setView} />

        {#if view.currentView === 'kanban'}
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
{:else}
  <StartScreen error={initError} />
{/if}

<!-- Every overlay sits behind the lock too: a task opened from Search must not
     be reachable with Tab from the lock screen. -->
<div class="lock-gate" inert={lock.locked}>
<!-- Phones answer confirms with phone/ConfirmSheet, mounted in PhoneApp. -->
{#if !$isPhone}<ConfirmDialog locked={lock.locked} /><OpenFileNotice locked={lock.locked} />{/if}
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
  <UpdateBanner />
{/if}

{#if view.ready && !$isPhone && !showQuickAdd && !showSearch && !searchDetailTask && !sidebarOpen && !$modalOpen && !$menusOpen && !view.showAgenda && !view.showFocus}
  <QuickAddFab besideNotes={inProject && notesOpen} onclick={() => openQuickAdd()} />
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
      onnotes={(v) => { view.openProject(v); notesOpen = true; }}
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

<ShortcutsPanel open={showShortcuts} onclose={closeShortcuts} />

<Toasts />
</div>
<StorageLost />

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

  /* Hamburger — hidden on desktop, shown on mobile. Also in ProjectHeader:
     other views have their own .hamburger, so no :global(). */
  .hamburger {
    display: none;
    background: none; border: none; cursor: pointer;
    color: var(--text); padding: 4px; border-radius: var(--r-s);
    flex-shrink: 0; align-items: center; justify-content: center;
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .hamburger:hover { background: var(--hover); }

  .empty-state {
    display: flex; flex-direction: column; align-items: flex-start;
    gap: 1rem; padding: 16px 24px; color: var(--muted); font-size: var(--fs-l);
  }
  .empty-state span { margin: auto; align-self: center; }

  /* ── Mobile ── */
  /* Second condition mirrors Sidebar.svelte's own -- a phone in landscape
     needs the same off-canvas hamburger/scrim treatment even though its
     width alone often exceeds 768px. */
  @media (max-width: 768px), (max-height: 500px) and (orientation: landscape) {
    .mobile-scrim { display: block; }
    .hamburger { display: flex; }
  }
  .lock-cover { position: fixed; inset: 0; z-index: 10001; background: var(--bg); }
  .lock-gate { display: contents; }
</style>
