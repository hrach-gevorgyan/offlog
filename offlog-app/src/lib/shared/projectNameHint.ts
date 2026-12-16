import { get } from 'svelte/store';
import { findProjectsByName } from '../db';
import { spaces } from '../store';

// The "already exists" nudge while naming a project; it never blocks. One per
// field: `show` gets the line, or '' for none. An answer that arrives after
// more typing is dropped, and a failed lookup shows nothing.
export function projectNameHint(show: (hint: string) => void) {
  let seq = 0;
  return async (typed: string, own?: { id: string; name: string }): Promise<void> => {
    const name = typed.trim(), mine = ++seq;
    if (!name || name === own?.name) { show(''); return; }
    try {
      const matches = await findProjectsByName(name, own?.id);
      if (mine !== seq) return;
      const where = [...new Set(matches.map(p => get(spaces).find(s => s._id === p.space_id)?.name ?? 'another space'))];
      show(matches.length ? `“${name}” already exists in ${where.join(', ')}.` : '');
    } catch { if (mine === seq) show(''); }
  };
}
