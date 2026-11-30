# NyxDB edit replication check

`edit-replication.js` runs in Desktop CI, after the vendored NyxDB is
built. It needs no setup: `node edit-replication.js [path\to\nyxdb.exe]`
starts its own NyxDB on a free port with a temporary data folder, has two
replicas sync live through it, edits a doc after the first sync in both
directions and deletes it, and fails if either replica ends up with a
conflict or a shortened history. A server whose read paths drop
`_revisions` fails it; a first full pull can't see that, since every doc
is at rev 1. It then restarts the sidecar on the same data folder and
checks that attachment bytes and Content-Types survive, read raw and by a
fresh replica, and that an edit after the restart doesn't fork.

`offlog-app/tests/replication.test.ts` covers the replicator between two
in-memory databases, and `offlog-app/tests/encryptedSync.e2e.test.ts`
covers encrypted sync against the same NyxDB binary.
