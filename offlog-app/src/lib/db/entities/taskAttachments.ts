// The bytes live in PouchDB's own `_attachments` map on the task doc, so they
// ride existing replication with no extra code and unchanged content is
// deduped by digest on every sync. TaskDoc.attachments is only the small,
// loggable/diffable metadata list (see types.ts). These writers use
// queueTaskWrite() -- same get-then-put shape on the same doc id as
// updateTask(), so they need the same per-id serialization.
import type { TaskDoc, TaskAttachment } from '../../types';
import { ATTACHMENT_MAX_BYTES, isAttachmentExtensionAllowed, attachmentExtension, attachmentMimeType } from '../../attachments';
import { db, currentSource, invalidateTaskCache, now, nanoid, logChange, queueTaskWrite } from '../core';

export const ATTACHMENT_MAX_PER_TASK = 10;

export interface AddAttachmentInput {
  filename: string;
  base64Data: string; // already base64-encoded, and for images already downscaled/compressed by the caller
  size: number;        // final byte size (post-compression) -- what the 10MB cap and Settings' storage breakdown care about
}

export async function addAttachment(taskId: string, input: AddAttachmentInput): Promise<TaskDoc> {
  if (!isAttachmentExtensionAllowed(input.filename)) {
    throw new Error(`Unsupported file type: .${attachmentExtension(input.filename) || '?'}`);
  }
  if (input.size > ATTACHMENT_MAX_BYTES) {
    throw new Error(`File too large (max ${ATTACHMENT_MAX_BYTES / (1024 * 1024)}MB)`);
  }
  return queueTaskWrite(taskId, () => addAttachmentImpl(taskId, input));
}

async function addAttachmentImpl(taskId: string, input: AddAttachmentInput): Promise<TaskDoc> {
  const doc = await db.get<TaskDoc>(taskId);
  const prevMeta = doc.attachments ?? [];
  // Checked inside the per-doc write queue, not in addAttachment()'s
  // synchronous pre-check -- two concurrent calls on the same task must each
  // see the other's count, or both pass a "9 < 10" check and end up with 11.
  if (prevMeta.length >= ATTACHMENT_MAX_PER_TASK) {
    throw new Error(`This task already has ${ATTACHMENT_MAX_PER_TASK} attachments (the max per task)`);
  }
  const key = `att:${nanoid()}`;
  const contentType = attachmentMimeType(input.filename);
  const meta: TaskAttachment = { key, filename: input.filename, content_type: contentType, size: input.size, added_at: now() };
  const nextMeta = [...prevMeta, meta];

  await db.put({
    ...doc,
    attachments: nextMeta,
    // Existing entries in _attachments come back from db.get() as stubs
    // (content_type/digest/length, no data) unless {attachments:true} was
    // requested -- PouchDB recognizes stub entries on put() and keeps their
    // existing content as-is rather than requiring every attachment to be
    // re-sent on every write. Only the new key needs real `data` here.
    _attachments: { ...doc._attachments, [key]: { content_type: contentType, data: input.base64Data } },
    updated_at: now(), source: currentSource(),
  });
  invalidateTaskCache();
  await logChange(taskId, 'update', 'attachments', prevMeta, nextMeta, { task_title: doc.title });
  return db.get<TaskDoc>(taskId);
}

export async function deleteAttachment(taskId: string, key: string): Promise<TaskDoc> {
  return queueTaskWrite(taskId, () => deleteAttachmentImpl(taskId, key));
}

async function deleteAttachmentImpl(taskId: string, key: string): Promise<TaskDoc> {
  const doc = await db.get<TaskDoc>(taskId);
  const prevMeta = doc.attachments ?? [];
  const nextMeta = prevMeta.filter(a => a.key !== key);
  const nextAttachments = { ...doc._attachments };
  delete nextAttachments[key];

  await db.put({
    ...doc,
    attachments: nextMeta,
    _attachments: nextAttachments,
    updated_at: now(), source: currentSource(),
  });
  invalidateTaskCache();
  await logChange(taskId, 'update', 'attachments', prevMeta, nextMeta, { task_title: doc.title });
  return db.get<TaskDoc>(taskId);
}

// Returns the raw file content for preview/download -- a Blob in every
// environment this app runs in (browser, Capacitor WebView, Tauri webview).
export async function getAttachmentBlob(taskId: string, key: string): Promise<Blob> {
  return db.getAttachment(taskId, key) as Promise<Blob>;
}
