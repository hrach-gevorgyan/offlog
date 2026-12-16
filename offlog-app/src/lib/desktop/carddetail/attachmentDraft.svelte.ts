import { addAttachment, deleteAttachment, getAttachmentBlob, ATTACHMENT_MAX_PER_TASK } from '../../db';
import { ATTACHMENT_MAX_BYTES, isAttachmentExtensionAllowed, isAttachmentImage, attachmentExtension, attachmentMimeType } from '../../attachments';
import { blobToBase64, base64ToBlob, downscaleImage } from '../../shared/taskHelpers';
import type { TaskAttachment } from '../../types';

interface PendingAttachment { key: string; filename: string; content_type: string; size: number; base64Data: string }

// A task's attachments while its editor is open. Batched into the editor's
// save like every other field -- a pending attachment carries its own base64
// payload locally (already downscaled/encoded by attachOneFile below) until
// flush() actually writes it, keyed by a temporary "pending:N" id that
// doubles as the #each key AttachmentsBlock uses and what remove() matches on.
export class AttachmentDraft {
  private saved = $state.raw<TaskAttachment[]>([]);
  private removed = $state.raw(new Set<string>());
  private pending = $state.raw<PendingAttachment[]>([]);
  private taskId: string;
  private seq = 0;
  private gone = false;
  busy = $state(false);
  error = $state('');
  thumbnailUrls = $state<Record<string, string>>({});
  /** The batch still being read; a save waits for it. */
  job: Promise<void> = Promise.resolve();

  attachments = $derived([
    ...this.saved.filter(a => !this.removed.has(a.key)),
    ...this.pending.map(p => ({ key: p.key, filename: p.filename, content_type: p.content_type, size: p.size, added_at: '' } as TaskAttachment)),
  ]);

  constructor(taskId: string, initial: TaskAttachment[]) {
    this.taskId = taskId;
    this.saved = [...initial];
  }

  // Returns why the file could not be attached, or null on success. It must
  // NOT write `error` itself: picking several files at once runs this
  // per file, and setting a shared message meant the last file decided what
  // the user saw -- a success after a failure wiped the failure entirely, so
  // two of three files attached and nothing said so.
  private async attachOneFile(file: File): Promise<string | null> {
    if (this.attachments.length >= ATTACHMENT_MAX_PER_TASK) {
      return `"${file.name}" — this task already has ${ATTACHMENT_MAX_PER_TASK} attachments (the max per task).`;
    }
    const ext = attachmentExtension(file.name);
    if (!isAttachmentExtensionAllowed(file.name)) {
      return (ext === 'heic' || ext === 'heif')
        ? `"${file.name}" — HEIC/HEIF photos aren't supported yet, please share or convert as JPEG first.`
        : `"${file.name}" — unsupported file type: .${ext || '?'}`;
    }
    try {
      const out = isAttachmentImage(file.name)
        ? await downscaleImage(file)
        : { filename: file.name, base64Data: await blobToBase64(file), size: file.size };
      if (out.size > ATTACHMENT_MAX_BYTES) {
        return `"${file.name}" — too large (max ${ATTACHMENT_MAX_BYTES / (1024 * 1024)}MB).`;
      }
      if (this.gone) return null; // the task closed meanwhile
      const key = `pending:${this.seq++}`;
      const content_type = attachmentMimeType(out.filename);
      this.pending = [...this.pending, { key, filename: out.filename, content_type, size: out.size, base64Data: out.base64Data }];
      if (isAttachmentImage(out.filename)) {
        this.thumbnailUrls[key] = URL.createObjectURL(base64ToBlob(out.base64Data, content_type));
      }
      return null;
    } catch {
      return `"${file.name}" — could not be attached.`;
    }
  }

  private async attachBatch(files: File[]) {
    this.error = '';
    this.busy = true;
    const failures: string[] = [];
    try {
      for (const file of files) {
        const err = await this.attachOneFile(file);
        if (err) failures.push(err);
      }
    } finally {
      this.busy = false;
    }

    // Every failure is reported, and when only some of a batch failed the
    // count leads -- otherwise a partial success reads as a total one.
    if (!failures.length) return;
    const attached = files.length - failures.length;
    this.error = files.length === 1
      ? failures[0]
      : `Attached ${attached} of ${files.length}. ${failures.join(' ')}`;
  }

  // One batch at a time, so each sees how many the last one attached.
  attachFiles(files: File[]) {
    if (files.length) this.job = this.job.then(() => this.attachBatch(files));
  }

  // Nothing is written until flush() -- a pending attachment is just dropped
  // from the local list, and an already-saved one is staged for removal
  // the same way a removed tag is, no confirmation needed twice (Save
  // itself is the point of no return now).
  remove(key: string) {
    if (key.startsWith('pending:')) {
      this.pending = this.pending.filter(p => p.key !== key);
    } else {
      this.removed = new Set([...this.removed, key]);
    }
    if (this.thumbnailUrls[key]) { URL.revokeObjectURL(this.thumbnailUrls[key]); delete this.thumbnailUrls[key]; }
  }

  // Only ever needed for already-saved attachments -- a pending one gets its
  // thumbnail set directly in attachOneFile from the base64 payload already
  // in memory, since getAttachmentBlob() has nothing to fetch until Save.
  async ensureThumbnails() {
    for (const a of this.saved) {
      if (this.removed.has(a.key) || this.thumbnailUrls[a.key] || !isAttachmentImage(a.filename)) continue;
      try {
        const blob = await getAttachmentBlob(this.taskId, a.key);
        // A second pass or a closed window got here first: no URL to leak.
        if (this.gone || this.thumbnailUrls[a.key]) continue;
        this.thumbnailUrls[a.key] = URL.createObjectURL(blob as Blob);
      } catch { /* thumbnail is a nice-to-have, not worth surfacing an error for */ }
    }
  }

  async blob(key: string): Promise<Blob | null> {
    if (!key.startsWith('pending:')) return await getAttachmentBlob(this.taskId, key) as Blob;
    const p = this.pending.find(x => x.key === key);
    return p ? base64ToBlob(p.base64Data, p.content_type) : null;
  }

  // Same replay-the-diff shape as the editor's related/blocked-by flushes:
  // succeeded items are removed from the pending/removed sets so a retry Save
  // (after fixing whatever else failed) doesn't redo them.
  async flush(): Promise<string[]> {
    const errors: string[] = [];
    for (const key of [...this.removed]) {
      try {
        await deleteAttachment(this.taskId, key);
        this.saved = this.saved.filter(a => a.key !== key);
        this.removed.delete(key);
      } catch {
        errors.push('Could not remove an attachment. Please try again.');
      }
    }
    for (const p of [...this.pending]) {
      try {
        await addAttachment(this.taskId, { filename: p.filename, base64Data: p.base64Data, size: p.size });
        this.pending = this.pending.filter(x => x.key !== p.key);
      } catch (e) {
        // A generic "try again" is actively wrong advice when storage is
        // genuinely full -- the retry fails identically. IndexedDB (via
        // PouchDB) surfaces this as a QuotaExceededError, but not always
        // with that exact `.name` once wrapped, so the message is checked too.
        const isQuota = e instanceof Error && (e.name === 'QuotaExceededError' || /quota/i.test(e.message));
        errors.push(isQuota
          ? `"${p.filename}" — this device is out of storage space. Remove files you no longer need, or empty the Recycle bin, and try again.`
          : `"${p.filename}" — could not be attached.`);
      }
    }
    return errors;
  }

  /** The editor is gone: no more thumbnails, and the ones made are freed. */
  destroy() {
    this.gone = true;
    for (const url of Object.values(this.thumbnailUrls)) URL.revokeObjectURL(url);
  }
}
