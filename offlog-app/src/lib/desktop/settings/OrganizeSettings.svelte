<script lang="ts">
  interface Props {
    openSpaceManager: () => void;
    openTagManager: () => void;
    openCustomFieldManager: () => void;
    openArchivedProjectsManager: () => void;
  }

  let {
    openSpaceManager,
    openTagManager,
    openCustomFieldManager,
    openArchivedProjectsManager
  }: Props = $props();
</script>

              <div class="setting-group">
                <div class="setting-section-title">Workspace</div>
                <button class="link-row link-row-compact" onclick={openSpaceManager}>
                  <span class="link-row-text"><span class="link-row-title">Spaces</span><span class="link-row-hint">The groups your projects live in, like Personal and Work.</span></span>
                  <svg viewBox="0 0 8 14" width="7" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="1,1 7,7 1,13"/></svg>
                </button>
                <button class="link-row link-row-compact" onclick={openTagManager}>
                  <span class="link-row-text"><span class="link-row-title">Tags</span><span class="link-row-hint">Rename tags or change their colors.</span></span>
                  <svg viewBox="0 0 8 14" width="7" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="1,1 7,7 1,13"/></svg>
                </button>
                <button class="link-row link-row-compact" onclick={openCustomFieldManager}>
                  <span class="link-row-text"><span class="link-row-title">Fields</span><span class="link-row-hint">Extra fields every task can have.</span></span>
                  <svg viewBox="0 0 8 14" width="7" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="1,1 7,7 1,13"/></svg>
                </button>
                <button class="link-row link-row-compact" onclick={openArchivedProjectsManager}>
                  <span class="link-row-text"><span class="link-row-title">Archived projects</span><span class="link-row-hint">Bring a project back, or delete it for good.</span></span>
                  <svg viewBox="0 0 8 14" width="7" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="1,1 7,7 1,13"/></svg>
                </button>
              </div>

