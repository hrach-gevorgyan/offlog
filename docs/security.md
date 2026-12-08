# Offlog — What Protects Your Data

*Last updated: 2026-11-30*

What Offlog does to keep your data safe — and what it deliberately does
**not** do. To report a security bug, see [SECURITY.md](../SECURITY.md);
for what data exists and where, see [privacy.md](privacy.md).

Everything here describes code in the app today. Deliberate compromises
are labeled as such; the last section lists only honest limitations, and
is probably the most important part.

---

## The short version

Offlog has no accounts, no servers of ours, and no analytics. Your tasks
live on your own devices, and sync, if you turn it on, goes to a server you
run: normally the Offlog PC app, over your own Wi-Fi. There's no database
of ours to breach, because there is no database of ours.

What's left to protect: the handoff when two of your devices first meet,
the password that lets them keep talking, what the sync server holds, and
the app on a device someone else picks up.

---

## At a glance

| Area | What protects you | Section |
|---|---|---|
| Pairing a phone with your PC | The 10-character code never crosses the network; the reply is encrypted; the code expires in 5 minutes, works once and dies after 8 wrong guesses; every failure looks the same; requests are small and capped; the check takes constant time; an app too old for encrypted sync is turned away | 1 |
| The stored sync password | Encrypted by Windows (DPAPI) and the Android Keystore; random per install; no built-in fallback. The PC's built-in sync server keeps its own copy in plain text in your Windows user folder, like other local servers; the PC's login and disk encryption protect it | 2 |
| What the sync server holds | Tasks, files and checkpoints are end-to-end encrypted (AES-256-GCM) under a key only your devices hold; the server can't read, forge or alter them; the encryption layer refuses anything it can't seal | 3 |
| Someone picking up your device | App Lock guards the screen, not the files (keep the device itself encrypted): only a hash of the PIN is stored, no way around the lock screen, slowed-down guessing, fingerprint or face as an extra, a one-time recovery code, an optional hint, an optional privacy screen | 4 |
| Hostile text or code | The app can't load anything from the internet; text from other devices is treated as untrusted; links from outside are checked | 5–7 |
| Attachments | Size limits; unknown types kept as plain data; images re-saved; problem formats refused; Windows Open is the user's call, after a one-time warning | 8 |
| Nothing phones home | No analytics, crash reports or ads; no third-party servers; bundled font; on-device text parsing; Android cloud backup off; minimal permissions | 9 |
| When something goes wrong | Recycle bin before deleting; conflicts never resolved silently; automatic backups; a database check and repair | 10 |
| The Windows app | Its sync server can't outlive it; one copy at a time; test and real installs kept apart; a damaged settings file is kept, not replaced; logs hold no secrets; signed updates; no admin rights; narrow file access | 11 |
| How the project is built | Build tools pinned to exact versions; least-privilege automation; nothing ships without passing tests; code scanning; monthly dependency review; a recurring manual audit | 12 |
| What isn't protected | Stated plainly, with the reason for each | 13 |

---

## 1. Connecting a phone to your PC (pairing)

The PC shows a code like `K7P2-9XQM-R4`; you type it into the phone
(capitals, dashes and spaces don't matter). That hands the PC's sync
password to the phone across Wi-Fi others may share.

- **The code is never sent** — not encrypted, not hashed, not at all. Both
  devices run 210,000 rounds of PBKDF2-HMAC-SHA256 over the code plus a
  fresh random number; the phone sends only the 32-byte result, which the
  PC checks against its own and which doesn't reveal the code.
- **The password is never sent in the clear.** The PC's reply is encrypted
  with AES-256-GCM under a key derived from the code, so only a device that
  knew the code can open it. The reply also carries the **sync key**
  (section 3) — the only way it ever leaves the PC.
- **The proof and the decryption key are derived separately** (mixing in
  `auth` and `enc`), so a captured proof can't decrypt the password.

**Scanning instead of typing.** The PC also shows the code as a QR, with its
name, local addresses and pairing port. The phone then runs this same
exchange, so nothing above changes. It accepts only an Offlog QR naming
addresses on a local network, and reads it inside the app: no link or web
page can start a pairing. Anyone who photographs the screen has the code,
just as if they had read it.

**Why 10 characters.** Someone capturing a pairing in a café gets a random
number, a 32-byte proof and ciphertext; each code guess costs 210,000
PBKDF2 rounds, over about a quadrillion codes (32 choices × 10
characters): centuries on one graphics card. A fake "PC" on the same Wi-Fi
could also get your phone to send it a proof and test codes at leisure,
since the expiry and guess limit live on your real PC. A 6-digit code
would fall in about a minute, giving away your sync password and key.

| Protection | What it means |
|---|---|
| **Expires in 5 minutes** | A code left on screen from this morning is already dead. |
| **Single use** | The first successful pairing consumes it; generating a new code kills the old one. |
| **8 wrong guesses and it's gone** | Then you generate a new one. |
| **Identical error every time** | Wrong, expired, used or never-existing code: the same blank `403`. |
| **Small requests only** | With no code on screen, every request is turned away at once. With one showing, bodies over 4 KB are refused and at most 8 requests are handled at once; more are turned away immediately, so clients that never finish sending can't tie up the PC. |
| **Constant-time comparison** | Timing can't leak how much of a guess was right. |

**Honest limit:** the protection is the code's length. A captured exchange
can be attacked offline, and a correct guess unlocks the sync key as well
as the password; at 10 characters that's out of reach, but a code read off
your screen by someone behind you is as good as yours. It's built for a
handshake between two devices you own on your own Wi-Fi.

The phone (TypeScript) and PC (Rust) implement this crypto separately; a
test on each side is pinned to the same known-good values, so a library
change on one side fails loudly instead of breaking pairing.

---

## 2. Your sync password, while it's stored

- **Windows:** encrypted with **DPAPI**, tied to your Windows user account;
  copied to another PC or account it's unreadable. No prompt, no master
  password.
- **Android:** AES/GCM under a non-exportable **Android Keystore** key, via
  the `@capgo/capacitor-native-biometric` plugin, usable only while the
  device is unlocked (except on Android 12 to 14, whose bugs with that the
  plugin avoids); no fingerprint prompt at sync time. Every save uses a fresh
  random IV. Until 7.5 an older plugin used a fixed one, which let someone
  who could read the app's private storage recover the first six of the
  password's 24 characters; the first sync after updating re-stores it.
- **Plain web browser:** `localStorage`, unencrypted — a development and
  testing surface, not how the app is meant to be used (section 13).
  Encrypting it ourselves would be theater, since code that can read the
  value can read the key beside it, and fake protection invites misplaced
  trust.
- **The PC's own copy is plain text.** The built-in sync server keeps its
  admin password and the sync key in `sync-host.json` in the app's data
  folder, unencrypted; anything running as your Windows user can read it.
  DPAPI covers the password the app *uses to connect*, not this file.
- **Every install generates its own password** — 24 random characters,
  created once on your PC. Nothing is baked into the download; there's no
  shared default.
- **No hardcoded fallback.** With no credential found, the app sends an
  empty one and fails cleanly.

---

## 3. What the sync server can see

What your devices send the sync server (normally the PC app's built-in
one), and so what it stores, is end-to-end encrypted with **AES-256-GCM**
under a key only your paired devices hold. Each device keeps its own copy
readable; the app works the same.

- **The key:** 32 random bytes, created once by your PC. It reaches a
  phone only inside the encrypted pairing reply (section 1); you never see
  or type it.
- **The server can't read** titles, notes, tags, dates, checklists, file
  names, types or contents, or which task is which.
- **The server still sees the shape of your data:** how many items and how
  big each is; each id's length (hinting at its kind, a task or a tag, and
  a tag name's length); revision numbers and each item's full edit and
  conflict history; which items are deleted; and when anything changes.
- **Revision ids fingerprint the content** (PouchDB hashes each version),
  so for easily guessed content (a tag color, the starter spaces) someone
  with the server data can confirm a guess. Tasks, with random ids and
  free text, aren't practically exposed.
- **The server can't** add, change or forge a task, move one version's
  content onto another, strip a photo from a task, or invent an edit
  history. Each encrypted document is bound to its id, revision, deleted
  flag and full set of attachments, and carries its own history; anything
  else fails to open and is dropped, never stored, and Settings → Sync
  says how many items were refused. Replication checkpoints are sealed
  too, so the server can't make a device skip changes.
- **The server can still hold things back** — withhold a new version, or
  an item, from a device. It can't make one up.
- **It fails closed.** Asked to send a request elsewhere, use a request it
  doesn't handle, or write in a way it can't seal, the encryption layer
  refuses rather than sending readable data.
- **The key is kept** in each app's own storage beside your tasks, and on
  the PC also in `sync-host.json` (section 2). Whoever can read those can
  read the tasks directly, so locking the key away tighter would protect
  nothing; for the same reason the encryption adds nothing against someone
  reading the PC's own disk, where the readable app data sits next to the
  server's files. It protects against the network and against
  someone holding only the password.
- **Only with your computer.** A server you set up yourself under "Own
  server" or the manual connection gets readable data; the app says so
  there.

**Upgrading.** A version from before end-to-end encryption syncs with
nothing encrypted. On first start the updated PC creates the key, changes the
sync password and moves to a new encrypted database; after its first sync
it copies in anything only the old readable database held and deletes that
database from the server. That removes its attachment files but doesn't
scrub the disk: pieces of old readable task text can stay in the server's
database files until overwritten, next to the app's own readable copy
anyway. An older phone app stops syncing and can't pair again — it shows
only "Incorrect or expired code", while the PC's pairing screen says a
phone with an older Offlog tried. Each updated phone pairs again, once.

If the PC can't read `sync-host.json` at startup, it runs that session with
a temporary identity (new key and password): phones ask to pair again
until the next normal start, and an extra encrypted database is left
behind.

**Honest limits.** On the plain-HTTP connection (section 13), someone
watching your Wi-Fi sees the sync password, so they could put junk on the
server or hold back updates, but not read or forge tasks. Someone who
records a pairing and guesses the code offline (section 1) — out of reach
at 10 characters — would get the sync key as well as the password, and so
everything they captured or capture later. There is no forward secrecy;
the key changes only if the PC's `sync-host.json` is rebuilt.

---

## 4. App Lock — the PIN on the app itself

Optional, off by default. Offlog asks for a PIN on opening and after a
time in the background or unused that you choose (5 minutes unless
changed, or Immediately: as soon as you leave). The time is read from the
clock, so a PC that slept past it is locked on waking.

- **The PIN is never stored** — only a salted SHA-256 hash with a fresh
  random salt. That stops casual reading of the stored files, but a 4–8
  digit PIN can be guessed from its hash in seconds by anyone who copies
  those files off the device. App Lock guards the screen, not the data at
  rest; don't reuse your phone's unlock PIN.
- **No escape hatch.** The lock screen ignores Back, Escape and taps
  outside it.
- **Three wrong tries add a 3-second pause**; count and pause are saved on
  the device, so reopening the app resets neither. On a phone the lock
  screen's own number pad opens as soon as the digits match; a pause on
  non-matching digits counts as one wrong try, as does deleting them. The
  PIN's length is not stored anywhere.
- **Fingerprint or face unlock is additive, never a replacement**
  (Android only). Only the PIN can change or remove the lock, and no new
  secret is stored. A failed or canceled scan drops you to the PIN;
  turning it on needs one real successful scan, so you can't be locked out
  of a phone with nothing enrolled.
- **A recovery code is shown once**, as `XXXXX-XXXXX`, with no `0`/`O` or
  `1`/`I`/`L`. Only its salted hash is kept; "Forgot PIN" requires it.
  Copy puts it on the clipboard; on the phone, Share hands it to an app you
  pick. Nothing sends it anywhere on its own, and it can't be shown again.
- **An optional PIN hint** can be revealed on the lock screen; it is
  stored as plain text, so don't make it the PIN.
- **Without the recovery code there's no way in**, and the app says so —
  with no server to prove identity to, a "confirm and wipe" button would
  be a lock anyone can pick.
- **Optional privacy screen** (Android) hides the app in the app switcher.
  It's a separate toggle because Android's flag for it also blocks *all*
  screenshots while the app is open.

**The PIN gates the *app*, not the *data*.** Tasks are not encrypted on
disk; real filesystem access reads them without the lock screen. Database
encryption (key management, forgotten keys, encrypted replication) is a
much bigger feature than stopping a passer-by, which is what this is for.

---

## 5. The app can't load anything from the internet

A **Content Security Policy**, enforced by the browser engine
independently of the app's code, blocks the usual next step even if
hostile text reached the page.

| Rule | What it stops |
|---|---|
| `script-src 'self'` | Any script that isn't part of the app — what an injection attack is usually after. |
| `object-src 'none'` | Embedded Flash/applet/plugin content. |
| `base-uri 'self'` | Injected markup rewriting where relative links point. |
| `form-action 'self'` | An injected form posting your data elsewhere. |
| `font-src 'self'` | Fonts from anywhere but the app (section 9). |
| `frame-ancestors 'none'` | Other sites embedding the desktop app in a hidden frame (clickjacking). |

Connections are deliberately **not** restricted: `connect-src` allows any
host on any port (`http://*:*` and `https://*:*`), since your sync server
can be anywhere. The policy limits what can run, not where the app
connects. It applies only to real builds (the dev server needs looser
rules); `frame-ancestors` is on desktop only, because browsers ignore it
unless it arrives as a real HTTP header.

---

## 6. Text from another device is treated as untrusted

Search results and update notes are rendered as HTML for highlighting.
Every such place escapes the text **first**, then adds formatting (the
other order would neutralize the highlight instead of the hostile text).
Of well over a hundred HTML-rendering places, almost all show fixed
built-in icons; exactly three handle real text (two search highlighters,
one for release notes in the update dialog), and all three escape before
adding markup.

**Task notes don't go through HTML at all.** The markdown editor styles
text in place over character ranges; note text never becomes markup, so
there is no sanitizer to get wrong.

**Example.** A task named `<script>steal()</script>` shows up in search as
that literal text and does not run; if it somehow got through, the CSP
(section 5) would refuse to execute it.

**Links in notes open only as web addresses.** A `[text](address)` link
or a plain address opens when tapped (Ctrl+click while typing in the note),
only if it's plain `http://` or `https://`. The phone hands it to the browser; on
Windows the native `open_web_link` re-checks it (no spaces, quotes or
control characters, at most 2048 characters), so a synced note can never
make your PC open a file, a `file:` path or another app's custom link.

---

## 7. Links from outside the app

Widgets and shortcuts open the Android app with URLs like
`com.offlog.app://focus`. The link is BROWSABLE, so any app or web page can
invoke it; it's treated as untrusted:

- Parsed with the standard parser in a try/catch; a malformed URL does
  nothing.
- Only **five** destinations, compared literally: `quickadd`, `agenda`,
  `focus`, `dashboard`, `project`. No lookup by incoming text, no `eval`,
  no dynamic property access.
- **Text shared from another app** (Android's Share menu) only fills in
  Quick Add: nothing is saved until you press Add, nothing in it is read as
  a date, tag or project, and it's cut at 20,000 characters. It waits behind
  App Lock.
- Focus on the lock screen shows task titles outside the app, only once the
  user turns it on in Settings, and never with App Lock on. Its Done button
  works without unlocking, as a reminder's does.
- The Today widget opens `today`, `overdue` and `task`; a task id that
  isn't one, or no longer exists, opens nothing. **With App Lock on, the
  widget gets numbers only, never a task's name.**
- The only other parameter is a project id, **checked against your actual
  project list before use**; anything else is ignored.

---

## 8. Attachments

- **10 MB per file, 10 files per task**, checked when you pick the file
  and again, inside a queue, as it's written (so two simultaneous additions
  can't make 11). Restoring a backup applies the same limits (an
  over-limit file is left out) and ignores deletion marks in the file, so
  an edited backup can't delete your tasks on every synced device.
- **Unknown file types are marked as plain binary data**, offered as a
  download rather than displayed.
- **Images are re-encoded** to JPEG, at most 1600px, which strips embedded
  metadata including **GPS coordinates**.
- **HEIC/HEIF photos are rejected**, only because the image engine can't
  reliably decode them for resizing.

There's deliberately **no allowed-file-type list**: Offlog itself never
runs a file, and any file can be renamed.

- **Open (Windows) is the user's call.** It writes a copy to the app's
  cache folder and hands it to Windows, which opens it in its default app,
  whatever the type; a program or script would run. The first Open warns
  about that, with "Don't ask again", and says changes made there aren't
  saved back. The filename is cleaned on the native side too (last path
  part only, no device names, no direction marks), and the command opens
  only the copy it just wrote, never a path the page names. It takes
  whatever bytes the page sends, so what keeps hostile code from using it
  is that none can run in the app: no remote scripts (the CSP allows only
  the app's own), and every `{@html}` is a fixed internal constant.
  Copies older than an hour go at each Open, the rest at the next start.

---

## 9. Nothing phones home

Verified in the code:

- **No analytics, telemetry, crash reporting or advertising library** (no
  Sentry, Firebase, Google Analytics, Amplitude, Crashlytics).
- **No third-party network calls.** Offlog connects only to the sync
  server you configured and, on desktop, GitHub's release feed for update
  checks (on by default; can be turned off in Settings). The only other
  web addresses are the project's GitHub pages (repository and privacy
  policy), opened in your browser when you tap those links in the phone's
  settings.
- **The font is bundled**, so no font CDN sees your IP address.
- **Quick-add text** ("pay rent friday") is parsed on-device by pattern
  matching, never sent to a language model.
- **Android's automatic cloud backup is off**, so app data isn't uploaded
  to your Google account.
- **The Android app holds 13 permissions** (ten declared by Offlog,
  three added by plugins): internet; four networking permissions to find
  and reach your PC on the Wi-Fi (Android 17 asks you about one, as “Nearby
  devices”); notifications, exact alarms, restart-after-reboot
  and a wake lock for reminders; biometrics and the older fingerprint
  permission for optional App Lock; vibration for haptics; the camera, asked
  for only when you tap Scan to pair and read only by the app itself (no
  picture is kept or sent), and given back once the app closes on Android 13
  and newer. No location, contacts, storage or accounts.

---

## 10. Things that only matter if something goes wrong

- **Deleting flags first.** A deleted task is flagged, not destroyed, and
  goes to the Recycle bin — which also keeps sync safe, since a destroyed record would
  return as a new one when an offline device reconnects.
- **Conflicts over real edits are never resolved silently.** Offlog shows
  both versions and asks, because the database's preferred version is
  arbitrary, not newest. The one exception: a starter space or Draft
  project copy still exactly as a fresh install created it is discarded
  without asking when it conflicts, since nobody wrote anything in it.
- **Automatic local backups**, on by default: at most daily, newest seven
  kept, in the app's private storage, never uploaded. Attachments are
  included in full, because a backup missing them fails to restore
  *entirely*.
- **A built-in check and repair** looks for ten specific kinds of
  inconsistency, sync conflicts among them, and applies only
  well-understood, safe fixes; judgment calls are left to you.

---

## 11. The desktop app's own housekeeping

- **The bundled sync server can't outlive the app.** It runs in a Windows
  Job Object, so the OS kills it when Offlog's process handle closes, even
  on a crash or Task Manager force-kill; a restarted server joins the same
  Job Object.
- **Only one copy runs at a time**, enforced before anything else starts.
- **A second Offlog PC on the network triggers a warning**, since two hubs
  would split your devices into two sets of data that never merge.
- **Development and release builds are kept apart** (identities, data
  folders, stored sync passwords, browser storage), so a phone paired with
  one can't reach the other's database and a test build never reads or
  changes your real tasks.
- **A damaged sync settings file is kept** (renamed `.bad-…`) with a logged
  warning before a new one is made, and the file is saved so a crash can't
  leave it half-written.
- **A damaged sync database doesn't stop sync for good.** If the server
  can't open its data twice in a row, the folder is moved aside (renamed
  `.damaged-…`, never deleted) and a fresh one started; devices upload
  their full copies on their next sync, and Settings → Sync says it happened
  and where the old folder is.
- **The log records pairing outcomes, not secrets** — never the code or
  anything derived from it.
- **Desktop updates are signature-checked** before installing; a tampered or corrupted download is
  rejected.
- **Installs are per-user and never ask for administrator rights.**
- **File access is narrow.** The app can create, list, write, check and
  delete files only in its automatic-backups folder, each action granted
  for that folder alone. It has no general read
  access, not even to its own app-data folders, and the sync identity,
  stored sync credential, NyxDB data and WebView profile are explicitly
  denied. Exports go through the system Save dialog, which grants access
  to exactly the chosen file.
- **Window control covers only its own window** — minimize, maximize,
  close (to the tray), start a drag, read whether it's maximized — for its
  custom title bar. Nothing else about the window or system is granted.
- **Only five kinds of memory-unsafe code exist**, each a handful of lines:
  shutting down the sync server (on quit, and by a debug-only reset);
  first asking it to stop (a Ctrl+Break sent only to it, by process id);
  the two calls to Windows' encryption facility; opening a note's link in
  your browser — the only one seeing outside text, so it accepts only a
  plain `http://` or `https://` address, never a file or program path, and
  a test holds it to that; and the invisible window over the maximize
  button for Windows 11 snap layouts (`snap_layout.rs`; takes only a
  position and size, never paints). Debug builds also have a page-capture
  helper (`debug_capture.rs`) release builds never compile. Every
  maintenance pass counts them; a sixth kind is a finding in itself.

---

## 12. How the project itself is kept honest

- **Every automated build step is pinned to an exact version** by full
  checksum, not a label
  that could be repointed.
- **Each automation has minimum permissions**, almost all read-only. The
  exceptions: the release publisher (its test-only steps narrowed back to
  read-only), the code scanners (may upload results), the website deploy
  (may publish offlog.io), and the trigger that refreshes the website when
  a release is published.
- **One install-time patch:** `scripts/patch-capacitor-app.js`, run by
  `npm install`, edits one line of `@capacitor/app`'s Android source so
  Back reaches the app. It's in this repo, idempotent, touches nothing
  else, and fails the install if it no longer applies.
- **Nothing publishes without tests passing on the tagged commit**: the
  version check, type check and full test suite, before anything is built.
- **CodeQL scanning** covers the TypeScript, Rust, Android Java/Kotlin
  *and* automation files, on every change and weekly.
- **Dependency updates are batched monthly** so they get read; **security
  advisories bypass that** and open immediately.
- **A recurring manual audit** ([maintenance.md](maintenance.md)),
  including a credentials search of the *built output*, since a
  source-only scan can miss credentials compiled into a build.
- **Widening a permission is a finding**, even when a feature needed it.

---

## 13. What Offlog does *not* protect against

Recorded decisions, not bugs ([decisions.md](decisions.md) has the
reasoning) — so you can judge whether Offlog fits your situation.

- **The sync connection is plain HTTP.** Tasks travel encrypted (section
  3), but the password goes as standard HTTP Basic authentication; anyone
  monitoring *your own Wi-Fi* sees it, and which items change when. TLS
  was turned down: a home IP that keeps changing can only get a
  self-signed certificate, which means shipping an exception to your
  device's trust settings — more risk than it solves on a connection that
  never leaves your home network. If sync ever crossed a network you don't
  control, this would have to be revisited.
- **Your tasks are not encrypted on disk.** App Lock is a door, not a
  safe; full-disk encryption, offered on both platforms, protects data at
  rest.
- **The plain web version stores its password unencrypted**, because
  browsers offer nothing better. It's a development and testing surface,
  formally out of scope.
- **Pairing over plain HTTP still shows that a pairing happened**, and
  when; the code keeps what was exchanged secret, not the exchange itself.
- **The pairing endpoint accepts requests from any web origin.** It must
  be reachable from your phone; the code protects it, not the origin.
- **The sync server is reachable from your whole local network** (it must
  be, for your phone), protected by the random 24-character password the
  PC stores in plain text (section 2). With it, someone can store junk,
  delete what's on the server or hold back updates; your devices refuse
  what they didn't write, and their own copies stay intact.
- **Offlog has never had a third-party security audit.** It's a one-person project; the
  measures above are real and deliberate but not independently reviewed.
- **One dependency advisory is accepted**: a flaw in a Linux graphics
  library listed only because the build tool resolves every platform it
  *could* target. It is not compiled into the shipped Windows app —
  verified by asking the build tool directly.

---

## Related documents

- [SECURITY.md](../SECURITY.md) — reporting a vulnerability, scope,
  supported versions.
- [privacy.md](privacy.md) — what data exists and where it lives.
- [decisions.md](decisions.md) — the reasoning behind these tradeoffs.
- [maintenance.md](maintenance.md) — the recurring audit checklist.
