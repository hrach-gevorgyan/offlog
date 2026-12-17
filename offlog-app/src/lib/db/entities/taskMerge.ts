// Merges what an editor changed into the task as it is stored now. The editor
// opened on `base` and cannot see what synced in since, so a list is merged
// item by item: writing it back whole would erase the other device's items.
import type { ProjectDoc, TaskDoc } from '../../types';

type Step = { text: string; done: boolean };

// Steps have no id: the text names one, plus its count among equal texts.
function keyed(steps: Step[]): Map<string, Step> {
  const seen = new Map<string, number>(), out = new Map<string, Step>();
  for (const s of steps) {
    const n = seen.get(s.text) ?? 0;
    seen.set(s.text, n + 1);
    out.set(`${n}:${s.text}`, s);
  }
  return out;
}

export function mergeSteps(base: Step[], mine: Step[], theirs: Step[]): Step[] {
  const b = keyed(base), m = keyed(mine), t = keyed(theirs);
  const merged = (k: string): Step | null => {
    const was = b.get(k), my = m.get(k), their = t.get(k);
    const ticked = !!was && !!my && my.done !== was.done;
    if (was && !my) return null;                // removed here
    if (was && !their && !ticked) return null;  // removed there
    return ticked || !their ? my ?? null : { ...their };
  };
  const order = (of: Map<string, Step>, other: Map<string, Step>) => [...of.keys()].filter(k => b.has(k) && other.has(k)).join('\n');
  // Their order, unless the steps were moved here.
  const moved = order(m, b) !== [...b.keys()].filter(k => m.has(k)).join('\n');
  const [first, second] = moved ? [m, t] : [t, m];
  const keys = [...first.keys()];
  // What only the other list has goes after the step it follows there.
  let after = -1;
  for (const k of second.keys()) {
    const at = keys.indexOf(k);
    if (at >= 0) after = at;
    else keys.splice(++after, 0, k);
  }
  return keys.map(merged).filter((s): s is Step => !!s);
}

// Where one side's lines differ from the base: lines start..end became `put`.
function changedLines(base: string[], now: string[]) {
  const most = Math.min(base.length, now.length);
  let start = 0, tail = 0;
  while (start < most && base[start] === now[start]) start++;
  while (tail < most - start && base.at(-1 - tail) === now.at(-1 - tail)) tail++;
  return { start, end: base.length - tail, put: now.slice(start, now.length - tail) };
}

// Two edits of one note, line by line. Where both changed the same lines, ours
// stand and theirs follow them: typed text is never dropped without a word.
export function mergeText(base: string, mine: string, theirs: string): string {
  if (theirs === base || theirs === mine) return mine;
  if (mine === base) return theirs;
  const b = base.split('\n'), m = changedLines(b, mine.split('\n')), t = changedLines(b, theirs.split('\n'));
  const join = (x: typeof m, y: typeof m) => [...b.slice(0, x.start), ...x.put, ...b.slice(x.end, y.start), ...y.put, ...b.slice(y.end)].join('\n');
  if (m.end <= t.start && m.start < t.start) return join(m, t);
  if (t.end <= m.start && t.start < m.start) return join(t, m);
  const known = new Set([...b, ...m.put]);
  const extra = t.put.filter(l => l.trim() && !known.has(l));
  return [...b.slice(0, m.start), ...m.put, ...extra, ...b.slice(m.end)].join('\n');
}

function mergeTags(base: string[], mine: string[], theirs: string[]): string[] {
  const kept = theirs.filter(t => mine.includes(t) || !base.includes(t));
  return [...kept, ...mine.filter(t => !base.includes(t) && !kept.includes(t))];
}

type Values = Record<string, string | number | null>;
function mergeValues(base: Values, mine: Values, theirs: Values): Values {
  const out = { ...theirs };
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (mine[k] === base[k]) continue;
    if (k in mine) out[k] = mine[k]; else delete out[k];
  }
  return out;
}

// The status picked in the editor, in the project the task is in now: it may
// have moved, or the status may be gone. Done stays done, else the same name.
export function statusNow(picked: string, from: ProjectDoc, to: ProjectDoc): string | undefined {
  if (to.columns.some(c => c.id === picked)) return picked;
  if (picked === from.columns.at(-1)?.id) return to.columns.at(-1)?.id;
  const name = from.columns.find(c => c.id === picked)?.name.trim().toLowerCase();
  return to.columns.find(c => c.name.trim().toLowerCase() === name)?.id ?? to.columns[0]?.id;
}

export function mergeEdits(base: TaskDoc, edits: Partial<TaskDoc>, now: TaskDoc, from: ProjectDoc, to: ProjectDoc | null): Partial<TaskDoc> {
  const out = { ...edits };
  if (edits.checklist) out.checklist = mergeSteps(base.checklist ?? [], edits.checklist, now.checklist ?? []);
  if (edits.tags) out.tags = mergeTags(base.tags ?? [], edits.tags, now.tags ?? []);
  if (edits.body !== undefined) out.body = mergeText(base.body ?? '', edits.body, now.body ?? '');
  if (edits.custom_values) out.custom_values = mergeValues(base.custom_values ?? {}, edits.custom_values, now.custom_values ?? {});
  if (edits.column_id && to) {
    out.column_id = statusNow(edits.column_id, from, to);
    // Finished on the other device too: again would skip a turn.
    if (now.recurrence && now.due_date !== base.due_date && now.last_done !== base.last_done && out.column_id === to.columns.at(-1)?.id) delete out.column_id;
  }
  return out;
}
