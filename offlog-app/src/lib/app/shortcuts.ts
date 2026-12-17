// The root's window-level keyboard shortcuts.
import { get } from 'svelte/store';
import { modalOpen } from '../store';
import { openLayers } from '../modalStack';
import { shortcutLetter } from '../utils';
import { isPhone, actions as phoneActions, switchTab } from '../phone/nav';

export interface ShortcutTarget {
  openSearch: () => void;
  openQuickAdd: () => void;
  printProject: () => void;
  locked: () => boolean;
  /** A yes/no question is waiting; nothing may open over it. */
  asking: () => boolean;
  shortcutsOpen: () => boolean;
  showShortcuts: () => void;
  closeShortcuts: () => void;
  sidebarOpen: () => boolean;
  closeSidebar: () => void;
  /** The notes panel is open on a project view. */
  notesShown: () => boolean;
  closeNotes: () => void;
}

// Escape belongs to whatever has focus (a rename, a menu), so it closes the
// notes panel only from inside it, from its button, or with nothing focused.
const escClosesNotes = (el: HTMLElement | null) => !el?.closest || el === document.body || !!el.closest('.notes-panel, .notes-btn');

export function handleShortcut(e: KeyboardEvent, t: ShortcutTarget): void {
  // On the phone layout (a phone or tablet with a keyboard) the shortcuts go
  // to the phone's own Search tab and quick-add sheet.
  // Ctrl+F too: unhandled, it opens the browser engine's own find-on-page bar.
  const letter = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey ? shortcutLetter(e) : '';
  // Enter in a panel opened over a delete question used to answer it Yes.
  if (t.asking()) { if (letter === 'k' || letter === 'f' || letter === 'n' || letter === 'p') e.preventDefault(); return; }
  if (letter === 'k' || letter === 'f') { e.preventDefault(); if (get(isPhone)) switchTab('search'); else t.openSearch(); return; }
  if (letter === 'n') { e.preventDefault(); if (get(isPhone)) { if (!get(modalOpen)) phoneActions.quickAdd(); } else t.openQuickAdd(); return; }
  // Always taken: unhandled, the browser engine prints the app's own window.
  if (letter === 'p') { e.preventDefault(); if (!get(modalOpen)) t.printProject(); return; }
  // Don't hijack "?" while the user is typing in a field.
  const el = e.target as HTMLElement;
  const typing = el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.isContentEditable;
  if (e.key === '?' && !typing && !t.locked() && !get(isPhone)) { e.preventDefault(); t.showShortcuts(); return; }
  if (e.key === 'Escape' && t.shortcutsOpen()) { t.closeShortcuts(); return; }
  if (e.key === 'Escape' && t.sidebarOpen()) { t.closeSidebar(); return; }
  if (e.key === 'Escape' && t.notesShown() && !e.defaultPrevented && !t.locked() && get(openLayers) === 0 && !get(modalOpen) && escClosesNotes(el)) t.closeNotes();
}
