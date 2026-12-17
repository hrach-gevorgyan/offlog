// Pure helpers lifted out of SettingsPanel.svelte — no component state, so
// they stay unit-testable without mounting the panel.
import { isTauri as isTauriCheck } from '../../config';
import type { MaintStepResult, ImportedDoc } from '../db';
import { shareViaCache } from './shareFile';
import { localDateStr } from '../utils';
import { safeFileName } from './taskHelpers';

// Named distinctly from db.ts's MaintStatus -- this one adds 'pending' for
// steps that haven't started yet, so the two aren't interchangeable.
export type MaintStepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error';
// key is the same narrow union db.ts's MaintStepResult uses, not a bare
// string -- setMaintStep() requires that union, so a plain `string` here
// meant every call site was one typo away from silently matching nothing.
export interface MaintStep { key: MaintStepResult['key']; label: string; status: MaintStepStatus; note: string }

export function freshMaintSteps(): MaintStep[] {
  return [
    { key: 'check',   label: 'Checking your data for problems', status: 'pending', note: '' },
    { key: 'repair',  label: 'Repairing anything fixable',      status: 'pending', note: '' },
    { key: 'history', label: 'Clearing old activity history',   status: 'pending', note: '' },
    { key: 'trash',   label: 'Clearing old items from the Recycle bin', status: 'pending', note: '' },
    { key: 'compact', label: 'Freeing up unused space',         status: 'pending', note: '' },
  ];
}

export function formatStorageEstimate(usage: number, quota: number): { info: string; percent: number } {
  return {
    info: `${(usage / 1048576).toFixed(1)} MB used / ${quota >= 1073741824 ? `${(quota / 1073741824).toFixed(1)} GB` : `${(quota / 1048576).toFixed(0)} MB`} quota`,
    percent: quota > 0 ? usage / quota : 0,
  };
}

// The blob-URL + <a download> trick below is a no-op inside a
// Capacitor Android WebView — there's no
// browser download manager to hand it to. On native, write the file to
// app storage via @capacitor/filesystem and hand it to the OS share
// sheet via @capacitor/share instead, so the user picks where it ends
// up (Files, Drive, email, etc.) same as any other Android share flow.
/** The name the file was saved under, or null when the save was canceled. */
export async function downloadBlob(content: string, mime: string, filename: string): Promise<string | null> {
  if (window.Capacitor?.isNativePlatform?.()) {
    await shareViaCache(filename, content, true);
    return filename;
  }
  // Same gap as Android's WebView: Tauri's embedded WebView2 has no
  // download manager for the blob-URL + <a download> trick either. A
  // native "Save As" dialog + a real file write is the desktop
  // equivalent of the Filesystem+Share path above.
  if (isTauriCheck()) {
    // defaultPath must be an absolute path (Documents + name): a bare
    // filename doesn't reliably pre-fill the dialog's filename field,
    // since the plugin only populates it for a path resolvable as
    // "some directory + a name". `filters` pre-selects the right
    // extension so the user doesn't have to type it.
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    const { documentDir, join } = await import('@tauri-apps/api/path');
    const ext = filename.split('.').pop() ?? 'txt';
    const defaultPath = await documentDir().then(dir => join(dir, filename)).catch(() => filename);
    const path = await save({
      defaultPath,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!path) return null; // user cancelled the dialog
    await writeTextFile(path, content);
    return path.split(/[\\/]/).pop() || filename;
  }
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  return filename;
}

// Issue types are internal names; this is what a person reads. Singular and
// plural are both spelled out rather than pluralised by appending "s" --
// several of these do not pluralise that way.
const ISSUE_LABELS: Record<string, [string, string]> = {
  orphaned_project:      ['project in a missing space', 'projects in a missing space'],
  orphaned_task:         ['task in a missing project', 'tasks in a missing project'],
  invalid_column:        ['task on a status that no longer exists', 'tasks on a status that no longer exists'],
  no_columns:            ['project with no statuses', 'projects with no statuses'],
  conflict:              ['item edited on two devices', 'items edited on two devices'],
  orphaned_custom_value: ['task holding values from a deleted field', 'tasks holding values from a deleted field'],
  dangling_link:         ['task linked to a task that no longer exists', 'tasks linked to tasks that no longer exist'],
  unarchived_in_archived:['active task inside an archived project', 'active tasks inside an archived project'],
  attachment_mismatch:   ['task whose attachment list does not match its files', 'tasks whose attachment lists do not match their files'],
  wrong_space:           ['task filed under a different space than its project', 'tasks filed under a different space than their project'],
};

// Everything else has a safe automatic fix. Inventing statuses for a project is
// not one, and neither is picking which device's edit to throw away.
const MANUAL_ONLY = new Set(['no_columns', 'conflict']);

export function summarizeIssues(issues: { type: string }[]): { text: string; manual: boolean }[] {
  const counts = new Map<string, number>();
  for (const i of issues) counts.set(i.type, (counts.get(i.type) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([type, n]) => {
      const label = ISSUE_LABELS[type] ?? [type, type];
      return { text: `${n} ${n === 1 ? label[0] : label[1]}`, manual: MANUAL_ONLY.has(type) };
    });
}

// A backup's text as documents, or the one message a person can act on: a
// raw SyntaxError ("Unexpected token < in JSON") means nothing to someone who
// picked the wrong file.
export function parseBackup(text: string): ImportedDoc[] {
  let docs: unknown;
  try { docs = JSON.parse(text); } catch { throw new Error("That doesn't look like an Offlog backup file."); }
  if (!Array.isArray(docs)) throw new Error("That doesn't look like an Offlog backup file.");
  return docs as ImportedDoc[];
}

/** The first reason a new PIN can't be saved, or null when it can. */
export function newPinError(pin: string, confirm: string, hint: string): string | null {
  if (!/^\d*$/.test(pin)) return 'A PIN is digits only.';
  if (pin.length < 4) return 'PIN must be at least 4 digits.';
  if (pin !== confirm) return "PINs don't match.";
  if (hint.trim() && hint.includes(pin)) return "The hint can't contain the PIN itself.";
  return null;
}

export function restoreSummary(ok: number, skipped: number): string {
  return `Restored ${ok} item${ok === 1 ? '' : 's'}${skipped ? `, ${skipped} skipped` : ''}`;
}

/** offlog-backup-2026-11-30.json, or offlog-<project-name>-… for one project. */
export function backupFileName(scope: string | null, projects: { _id?: string; name: string }[], date = new Date()): string {
  // "House: roof" or "Q1/Q2 plan" would give a name Windows refuses.
  const project = scope ? projects.find(p => p._id === scope) : undefined;
  const name = !scope ? 'backup' : project ? safeFileName(project.name.toLowerCase().replace(/[\s:*?"<>|\\/]+/g, '-')) : 'project';
  return `offlog-${name}-${localDateStr(date)}.json`;
}

let picks = 0;
/** Opens the file picker and hands back a parsed backup, or why it isn't one. */
export function pickBackupFile(onPicked: (docs: ImportedDoc[], name: string, modified: string) => void, onError: (message: string) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  const mine = ++picks;
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const docs = parseBackup(await file.text());
      // A later pick read faster than this large one: its preview stays.
      if (mine !== picks) return;
      onPicked(docs, file.name, file.lastModified ? new Date(file.lastModified).toISOString() : '');
    } catch (e) {
      if (mine !== picks) return;
      onError(e instanceof Error ? e.message : "That doesn't look like an Offlog backup file.");
    }
  };
  input.click();
}

/** Best effort: false when the clipboard refuses, and the text stays on screen. */
export async function copyText(text: string): Promise<boolean> {
  try {
    const { Clipboard } = await import('@capacitor/clipboard');
    await Clipboard.write({ string: text });
    return true;
  } catch {
    return false;
  }
}
