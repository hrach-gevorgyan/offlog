// Stroke icons for the phone shell, drawn on a 24px grid; size and colour
// come from the `.i` rule in phone.css (currentColor). That rule stays at
// two classes, so a component's own `X :global(svg.i)` size always wins.
import { ICON } from '../shared/iconPaths';

// Meanings shared with desktop come from shared/iconPaths.ts; phone-only
// shapes stay here.
const svg = (d: string) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;

// The tab menu's selected icons: the same shapes, filled.
export const ON = {
  home: svg('<path fill="currentColor" d="M4 11l8-6.5 8 6.5V19a1.5 1.5 0 01-1.5 1.5H14V15h-4v5.5H5.5A1.5 1.5 0 014 19z"/>'),
  today: svg('<path d="M8 2.5v3M16 2.5v3"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.5 3.6h11a3.9 3.9 0 013.9 3.9v10a3.9 3.9 0 01-3.9 3.9h-11a3.9 3.9 0 01-3.9-3.9v-10a3.9 3.9 0 013.9-3.9zM5.6 8.7h12.8v1.5H5.6zM12 13a2.3 2.3 0 100 4.6 2.3 2.3 0 000-4.6z"/>'),
  agenda: svg('<path d="M8 2.5v3M16 2.5v3"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.5 3.6h11a3.9 3.9 0 013.9 3.9v10a3.9 3.9 0 01-3.9 3.9h-11a3.9 3.9 0 01-3.9-3.9v-10a3.9 3.9 0 013.9-3.9zM5.6 8.7h12.8v1.5H5.6zM7 12.8h10v1.5H7zM7 16.4h6v1.5H7z"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5" fill="currentColor" fill-opacity=".22" stroke-width="2.5"/><path stroke-width="2.5" d="M16 16l4.5 4.5"/>'),
};

export const I = {
  home: svg('<path d="M4 11l8-6.5 8 6.5V19a1.5 1.5 0 01-1.5 1.5H14V15h-4v5.5H5.5A1.5 1.5 0 014 19z"/>'),
  today: svg(ICON.today),
  agenda: svg(ICON.agenda),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
  plus: svg(ICON.plus),
  gear: svg(ICON.gear),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  chev: svg('<path d="M9 6l6 6-6 6"/>'),
  more: svg('<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>'),
  pin: svg(ICON.pin),
  late: svg(ICON.overdue),
  focus: svg(ICON.focus),
  repeat: svg(ICON.repeat),
  flag: svg(ICON.flag),
  tag: svg(ICON.tag),
  bell: svg(ICON.bell),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  up: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  filter: svg('<path d="M4 5h16l-6 7.5V19l-4-2v-4.5z"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7"/>'),
  block: svg(ICON.blocked),
  link: svg(ICON.related),
  steps: svg(ICON.steps),
  clip: svg(ICON.attach),
  status: svg('<rect x="4" y="4" width="6" height="16" rx="1.5"/><rect x="14" y="4" width="6" height="10" rx="1.5"/>'),
  field: svg(ICON.field),
  clock: svg(ICON.clock),
  copy: svg(ICON.copy),
  moveTo: svg(ICON.moveTo),
  arch: svg(ICON.archive),
  shield: svg(ICON.shield),
  trash: svg(ICON.trash),
  setSun: svg(ICON.sun),
  setLock: svg(ICON.lock),
  setBox: svg(ICON.organize),
  setDisk: svg(ICON.backup),
  phone: svg(ICON.device),
  monitor: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  server: svg('<rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M8 7.5h.01M8 16.5h.01"/>'),
  pen: svg(ICON.pen),
  wrench: svg('<path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.8-3.8a6 6 0 01-7.9 7.9l-6.9 6.9a2.1 2.1 0 01-3-3l6.9-6.9a6 6 0 017.9-7.9z"/>'),
  info: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>'),
  code: svg(ICON.code),
  disk: svg(ICON.storage),
  ext: svg('<path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 01-1 1H6a1 1 0 01-1-1V8a1 1 0 011-1h4"/>'),
  grid: svg('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M4 15h16M10 4v16"/>'),
  key: svg(ICON.key),
  note: svg(ICON.note),
  share: svg('<path d="M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 002 2h10a2 2 0 002-2v-6"/>'),
  sliders: svg(ICON.sliders),
  sort: svg('<path d="M5 7h14M5 12h9M5 17h5"/>'),
  board: svg('<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M9.5 5v14M14.5 5v14"/>'),
  list: svg('<path d="M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01"/>'),
  date: svg(ICON.date),
  sync: svg(ICON.sync),
  history: svg(ICON.history),
  backUpNow: svg(ICON.backUpNow),
  restoreFile: svg(ICON.restoreFile),
};
