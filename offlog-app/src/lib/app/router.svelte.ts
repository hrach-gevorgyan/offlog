// Which desktop view is showing, and the open project's Board/List choice.
import { get } from 'svelte/store';
import { activeProject, activeProjectId, activeSpaceId, projects } from '../store';
import { updateProject } from '../db';

export type View = 'kanban' | 'list';

export class Router {
  ready = $state(false);
  showAgenda = $state(false);
  showDashboard = $state(true);
  showFocus = $state(false);
  // Per-project Board/List choice for the current browser session, restored
  // across a same-session refresh (restore()) so reloading mid-List doesn't
  // bounce back to Board. Reset to 'kanban' only by goToProject().
  currentView = $state<View>('kanban');

  // Shared by the command palette, DashboardView's links and the desktop
  // tray/global-shortcut listeners: keep them the single definition.
  goToFocus = () => { this.showDashboard = false; this.showAgenda = false; this.showFocus = true; };
  goToAgenda = () => { this.showDashboard = false; this.showFocus = false; this.showAgenda = true; };
  goToDashboard = () => { this.showAgenda = false; this.showFocus = false; this.showDashboard = true; };

  // The one place a project change resets the view to Board: deliberate "go to
  // this project" actions only, never state restoration. Sets activeSpaceId as
  // well: the breadcrumb reads it, not the project's space_id.
  goToProject = (id: string) => {
    const project = get(projects).find(p => p._id === id);
    if (project) activeSpaceId.set(project.space_id);
    activeProjectId.set(id);
    this.currentView = 'kanban';
  };

  // From anywhere (palette, search, a widget): leaves the other views first.
  openProject = (id: string) => { this.showDashboard = false; this.showAgenda = false; this.showFocus = false; this.goToProject(id); };

  // sessionStorage, not localStorage: a hard close (swiped from recents) must
  // land back on Dashboard, while minimizing and reopening remembers the view.
  // Android's WebView keeps sessionStorage across a minimize, not a process kill.
  save() {
    if (!this.ready) return;
    const view = this.showDashboard ? 'dashboard' : this.showFocus ? 'focus' : this.showAgenda ? 'agenda' : 'project';
    sessionStorage.setItem('offlog_view', JSON.stringify({ view, projectId: get(activeProjectId), mode: this.currentView }));
  }

  restore() {
    try {
      const saved = JSON.parse(sessionStorage.getItem('offlog_view') ?? '{}');
      // A wipe, data reset or reinstall that kept storage leaves a stale id
      // behind; restoring it blindly would land on a blank project view.
      const projectStillExists = saved.projectId && get(projects).some(p => p._id === saved.projectId);
      if (saved.view === 'agenda') { this.showDashboard = false; this.showAgenda = true; }
      else if (saved.view === 'focus') { this.showDashboard = false; this.showFocus = true; }
      else if (saved.view === 'project' && projectStillExists) {
        this.showDashboard = false; this.showAgenda = false; this.showFocus = false;
        // The plain store, not goToProject(): restoration keeps the Board/List choice.
        activeProjectId.set(saved.projectId);
        if (saved.mode === 'list' || saved.mode === 'kanban') this.currentView = saved.mode;
      }
      // 'dashboard', nothing, or a stale projectId → stays on Dashboard
    } catch {}
  }

  setView = async (v: View) => {
    this.currentView = v;
    // An unchanged value would still write a revision that syncs everywhere.
    const project = get(activeProject);
    if (!project || project.default_view === v) return;
    // Legacy field, no longer read back: the switch above already happened, so
    // a failed write is a silent background miss, not an error toast.
    try {
      await updateProject(project._id, { default_view: v });
      projects.update(ps => ps.map(p => p._id === get(activeProject)!._id ? { ...p, default_view: v } : p));
    } catch {}
  };
}
