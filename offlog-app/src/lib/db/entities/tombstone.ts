// A purge writes only {_id, _rev, _deleted}. A deleted revision that keeps
// the doc's fields keeps its _attachments digests, so compaction never frees
// the blobs, and it replicates the deleted content to every paired device.
export function tombstone(doc: { _id?: string; _rev?: string }): { _id: string; _rev: string; _deleted: true } {
  return { _id: doc._id!, _rev: doc._rev!, _deleted: true };
}
