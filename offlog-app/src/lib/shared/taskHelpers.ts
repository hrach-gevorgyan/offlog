// Pure helpers lifted out of CardDetail.svelte -- no component state, so
// they stay unit-testable without mounting the card.
import { shareViaCache } from './shareFile';
import type { TaskDoc, TaskAttachment } from '../types';
import { fmtTime, localDateStr } from '../utils';
import { getDefaultReminderTime, isNativePlatform, isTauri, invokeTauri } from '../../config';

export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// One-tap relative shortcuts; the exact-date picker covers everything
// else. Local calendar dates (not UTC) so "Today" can't roll over to
// yesterday west of UTC, matching how <input type="date"> works. `from`
// (YYYY-MM-DD) lets a template pass the reactive `$today` store.
export function dateFromToday(days: number, months = 0, from?: string): string {
  const d = from ? new Date(`${from}T00:00:00`) : new Date();
  d.setHours(0, 0, 0, 0);
  if (months) {
    // A day the target month doesn't have becomes its last one (31 Jan -> 28 Feb).
    const day = d.getDate();
    d.setMonth(d.getMonth() + months);
    if (d.getDate() !== day) d.setDate(0);
  }
  d.setDate(d.getDate() + days);
  return localDateStr(d);
}

// Derives reminder_at from due_date + the configured default time
// whenever the toggle is on and due_date changes -- recomputed live, not
// just once on enable, so editing the due date afterward keeps the
// reminder in sync without needing to re-toggle.
export function dueDateToReminderInput(date: string): string {
  const [h, m] = getDefaultReminderTime().split(':');
  return `${date}T${h}:${m}`;
}

const RECURRENCE_LABEL: Record<string, string> = { daily: 'Repeats daily', weekly: 'Repeats weekly', monthly: 'Repeats monthly' };

// Collapsed-state summary for the outer "Extras" toggle.
// Splits parts across two lines as evenly as possible by rendered length,
// not by item count -- a plain word-wrap on one long joined string picks
// its break point by whatever fits the container width, which regularly
// leaves one line nearly full and the other a short, ragged trailer.
// Tries every possible split point (at most ~9 parts, so this is cheap)
// and keeps the one whose two halves are closest in length.
function balanceIntoTwoLines(parts: string[], sep: string): [string, string] {
  if (parts.length <= 1) return [parts.join(sep), ''];
  const join = (arr: string[]) => arr.join(sep);
  // A list in words keeps its comma where the line breaks.
  const carry = sep.trim() === ',' ? ',' : '';
  const total = join(parts).length;
  let bestSplit = 1, bestDiff = Infinity;
  for (let i = 1; i < parts.length; i++) {
    const lenA = join(parts.slice(0, i)).length;
    const diff = Math.abs(lenA - (total - lenA));
    if (diff < bestDiff) { bestDiff = diff; bestSplit = i; }
  }
  return [join(parts.slice(0, bestSplit)) + carry, join(parts.slice(bestSplit))];
}

const EXTRAS_EMPTY_PARTS = ['Repeat', 'reminder', 'steps', 'fields', 'linked tasks', 'attachments'];

export function formatExtrasSummary(
  reminder: string, repeat: string | null, interval: number, weekdaysOnly: boolean,
  cl: { text: string; done: boolean }[], related: TaskDoc[], blocking: TaskDoc[], unresolvedCount: number, atts: TaskAttachment[], notes: string,
): [string, string] {
  const parts: string[] = [];
  if (repeat === 'daily' && weekdaysOnly) parts.push('Repeats weekdays');
  else if (repeat && interval > 1) parts.push(`Repeats every ${interval} ${repeat === 'daily' ? 'days' : repeat === 'weekly' ? 'weeks' : 'months'}`);
  else if (repeat) parts.push(RECURRENCE_LABEL[repeat]);
  if (reminder) parts.push(`${fmtTime(new Date(reminder))} reminder`);
  if (cl.length) parts.push(`${cl.filter(i => i.done).length}/${cl.length} steps`);
  if (related.length) parts.push(`${related.length} related`);
  if (blocking.length) parts.push(unresolvedCount ? `blocked by ${unresolvedCount}` : `${blocking.length === 1 ? 'blocker' : `${blocking.length} blockers`} done`);
  if (atts.length) parts.push(`${atts.length} attachment${atts.length > 1 ? 's' : ''}`);
  if (notes.trim()) parts.push('notes');
  return parts.length ? balanceIntoTwoLines(parts, ' · ') : balanceIntoTwoLines(EXTRAS_EMPTY_PARTS, ', ');
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// The inverse of blobToBase64() -- lets a pending (not-yet-saved) attachment
// get a real thumbnail/open target from the payload already sitting in
// memory, instead of needing a round-trip through the database it hasn't
// been written to yet.
export function base64ToBlob(base64Data: string, contentType: string): Blob {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: contentType });
}

const MAX_IMAGE_DIMENSION = 1600;
const IMAGE_JPEG_QUALITY = 0.8;

// Photos are re-encoded to JPEG (jpg/webp/heic…): downscaling first, not just
// re-compressing at full resolution, is what actually shrinks a modern phone
// photo (4000px+). A PNG stays PNG, since JPEG would drop its transparency
// and blur screenshot text; one already small enough is kept byte for byte.
export async function downscaleImage(file: File): Promise<{ filename: string; base64Data: string; size: number }> {
  const png = file.type === 'image/png';
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height));
  if (png && scale === 1) {
    bitmap.close();
    return { filename: file.name, base64Data: await blobToBase64(file), size: file.size };
  }
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  // JPEG has no transparency and encodes a clear pixel as black, so a
  // see-through WebP or GIF goes onto white first.
  if (!png) { ctx.fillStyle = 'white'; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob(b => b ? resolve(b) : reject(new Error('toBlob failed')), png ? 'image/png' : 'image/jpeg', IMAGE_JPEG_QUALITY);
  });
  return { filename: png ? file.name : file.name.replace(/\.[^.]+$/, '') + '.jpg', base64Data: await blobToBase64(blob), size: blob.size };
}

// Hands an attachment to the user on whatever platform is running.
//
// A blob URL on an <a download> only works in a real browser. Capacitor's
// Android WebView has no download manager to hand it to, and neither does
// Tauri's WebView2 -- settingsHelpers.ts's downloadBlob() already documents
// exactly that and works around it for backup exports. The attachment opener
// used the plain <a download> anyway, so files could be attached, stored,
// synced and backed up on Android and Windows, and never opened again.
//
// Binary, not text: downloadBlob() writes UTF-8 strings, which would corrupt
// every image and PDF.
// A filename is data, not a path. It arrives on the doc, so it can reach here
// from another device over sync or from a hand-edited backup file -- and both
// the Android and desktop branches below turn it into a real path on disk.
// Strip anything that could climb out of the directory we mean to write to.
export function safeFileName(name: string): string {
  // Both separators: a Windows-style path would survive a POSIX-only split.
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    // Leading dots, so "..", "../" remnants and dotfiles cannot climb or hide.
    .replace(/^\.+/, '')
    // Direction marks, which can make "x<RLO>fdp.exe" read as "xexe.pdf".
    .replace(/[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/g, '')
    // Control characters, and the ones Windows refuses in a filename.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:\"|?*]/g, '_')
    .trim();
  return cleaned || 'attachment';
}

export async function openAttachmentFile(blob: Blob, rawName: string): Promise<void> {
  const filename = safeFileName(rawName);
  if (isNativePlatform()) {
    await shareViaCache(filename, await blobToBase64(blob), false);
    return;
  }

  if (isTauri()) {
    // Any type, in its default app: the desktop asks once (CardDetail) first.
    await invokeTauri('open_attachment', { name: filename, data: await blobToBase64(blob) });
    return;
  }

  browserDownload(blob, filename);
}

// Desktop's Save button: a copy wherever the user picks. An Android tablet
// shows the desktop layout but has no download manager, so the share sheet
// offers the places to save there.
export async function saveAttachmentFile(blob: Blob, rawName: string): Promise<void> {
  const filename = safeFileName(rawName);
  if (isNativePlatform()) {
    await shareViaCache(filename, await blobToBase64(blob), false);
    return;
  }
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeFile } = await import('@tauri-apps/plugin-fs');
    const { documentDir, join } = await import('@tauri-apps/api/path');
    const ext = filename.split('.').pop() ?? 'bin';
    const defaultPath = await documentDir().then(dir => join(dir, filename)).catch(() => filename);
    const path = await save({ defaultPath, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!path) return; // user cancelled
    await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
    return;
  }
  browserDownload(blob, filename);
}

function browserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
