# NyxDB edit replication check

`edit-replication.js` runs in Desktop CI against the vendored NyxDB. Run it
locally from `offlog-desktop/` after `npm ci` in `offlog-app/` and
`scripts/fetch-nyxdb-win.ps1`:
`node scripts/phase0-repro/edit-replication.js [path\to\nyxdb.exe]`
(default `vendor/nyxdb-win/nyxdb.exe`). Exit code 0 means pass.

It starts its own NyxDB on a free port with a temporary data folder, and
two replicas sync live through it. It fails if an edit after the first
sync (either direction) or a delete leaves a conflict or a shortened
history, as a server dropping `_revisions` on reads would. It then
restarts NyxDB on the same data folder and checks that attachment bytes
and Content-Types survive, read raw and by a fresh replica, and that an
edit after the restart doesn't fork.

`offlog-app/tests/encryptedSync.e2e.test.ts` covers encrypted sync against
the same binary.
