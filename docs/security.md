# Offlog — What Protects Your Data

What Offlog does to keep your data safe, and what it deliberately does
**not** do. To report a security bug, see [SECURITY.md](../SECURITY.md);
for what data exists and where, see [privacy.md](privacy.md). Everything
here describes code in the app today.

---

## The short version

Offlog has no accounts, no servers of ours and no analytics. Your tasks
live on your own devices. Sync, if you turn it on, goes to a server you
run: normally the Offlog PC app, over your own Wi-Fi. There is no
database of ours to breach.

**What it protects:** the moment your phone and PC first connect, the
password they use afterward, your task content on the sync server (it is
encrypted there), and the app screen on a device someone else picks up.

**What it doesn't:** your tasks on the device's own disk (use the
device's disk encryption), the sync password on your Wi-Fi (sync is plain
HTTP, made for a home network you trust), and anyone who can already run
programs as you on your PC. Section 13 lists every limit with its reason.

---

## At a glance

| Area | What protects you | Section |
|---|---|---|
| Pairing a phone with your PC | The 10-character code never crosses the network; the reply is encrypted; the code expires in 5 minutes, works once and dies after 8 wrong guesses; failures look the same; requests are small and capped; an app too old for encrypted sync is turned away; the phone checks the PC's proof before saving anything | 1 |
| The stored sync password | Windows DPAPI and the Android Keystore; random per install; no built-in fallback. The PC's own sync server keeps a plain-text copy in your Windows user folder | 2 |
| What the sync server holds | Tasks, files and checkpoints are end-to-end encrypted (AES-256-GCM) under a key only your devices hold; the server can't read, forge or alter them; the encryption layer refuses anything it can't seal | 3 |
| Someone picking up your device | App Lock guards the screen, not the files: only a hash of the PIN is stored, no way around the lock screen, slowed guessing, optional fingerprint or face, a one-time recovery code, an optional privacy screen | 4 |
| Hostile text or code | The app can't load scripts from anywhere; text from other devices is escaped; outside links are checked | 5–7 |
| Attachments | Size limits; unknown types kept as plain data; photos re-saved; Windows Open is your call, after a warning | 8 |
| Nothing phones home | No analytics, crash reports or ads; WebView2's crash reports stay on the PC (Windows' own diagnostic data follows its setting); no third-party servers; bundled font; on-device text parsing; Android cloud backup off; few permissions | 9 |
| When something goes wrong | Recycle bin before deleting; conflicts never resolved silently; automatic backups; a database check and repair | 10 |
| The Windows app | Its sync server can't outlive it; one copy at a time; test and real installs kept apart; damaged files kept, not overwritten; no secrets in logs; signed updates; no admin rights; narrow file access | 11 |
| How the project is built | Build tools pinned by checksum; least-privilege automation; nothing ships without passing tests; code scanning; monthly dependency review; a recurring manual audit | 12 |
| What isn't protected | Stated plainly, with the reason for each | 13 |

---

## 1. Connecting a phone to your PC (pairing)

The PC shows a code like `K7P2-9XQM-R4`; you type it into the phone
(capitals, dashes and spaces don't matter). Pairing hands the PC's sync
password and sync key to the phone across Wi-Fi others may share.

- **The code is never sent**, in any form. Both devices run 210,000 rounds
  of PBKDF2-HMAC-SHA256 over the code plus a fresh random number from the
  phone; the phone sends only the 32-byte result, which the PC compares
  with its own.
- **The reply is encrypted** with AES-256-GCM under a second key derived
  from the code, so only a device that knew the code can open it. It
  carries the sync password and the **sync key** (section 3); this is the
  only way the key ever leaves the PC.
- **The proof and the decryption key are derived separately** (with the
  labels `auth` and `enc`), so a captured proof can't decrypt the reply.

**Scanning instead of typing.** The PC also shows the code as a QR, with
its name, local addresses and pairing port. The phone reads it with its
camera inside the app and runs the same exchange. It accepts only an
Offlog QR whose addresses are in private network ranges (10.x, 172.16–31.x,
192.168.x) or Tailscale's 100.64–127.x, so a planted QR can't point
pairing at the internet. No link or web page can start a pairing. Anyone
who photographs the screen has the code, just as if they had read it.

**Why 10 characters.** Someone who records a pairing gets a random number,
a 32-byte proof and ciphertext. Each code guess costs 210,000 PBKDF2
rounds, over about a quadrillion codes (32 characters, 10 positions):
centuries on one graphics card. A fake "PC" on the same Wi-Fi could get
your phone to send it a proof and guess at leisure, since the expiry and
guess limit live on your real PC. A 6-digit code would fall in about a
minute.

| Protection | What it means |
|---|---|
| **Expires in 5 minutes** | A code left on screen is soon dead. |
| **Single use** | The first successful pairing consumes it; a new code replaces the old one. |
| **8 wrong guesses and it's gone** | Then you generate a new one. |
| **Same error for every bad code** | Wrong, expired, used or never-existing: the same empty `403`. |
| **Gone with its window** | Closing Connect a phone cancels the code at once. |
| **Small and few requests** | Bodies over 4 KB are refused. At most 16 connections are open at a time, 4 from any one device, and each gets 10 seconds, so clients that never finish sending can't tie up the PC. With no code on screen, every pairing request is refused. |
| **Constant-time comparison** | Timing can't reveal how much of a guess was right. |
| **Old apps turned away** | An app too old for encrypted sync is refused before it can use up the code or its guesses; the PC says why. |

**Limit:** the protection is the code's length. A recorded exchange can be
attacked offline, and a correct guess gives the sync key as well as the
password. At 10 characters that is out of reach, but a code read off your
screen by someone behind you is as good as yours.

**At pairing, before anything is saved**, the phone asks the same proof
question (below) with the key it was just sent. Something on the Wi-Fi that
relays a pairing to your real PC would otherwise receive this phone's sync
password from then on; it fails the question, because the PC signs for the
address it was reached at. Only home-network addresses (and Tailscale's) are
paired with.

**When the PC's address changes**, the phone looks for it on the network by
its server id, which is announced to everyone, so a match proves nothing.
Before sending its sync password there, the phone sends a random number and
the computer must answer with a proof made from the sync key and the address
it was reached at. An impostor has no key, and one that passes the question
on to your real PC gets a proof for the wrong address. Only local addresses
are tried. A PC on an older Offlog can't answer; update it, or pair again.

The phone (TypeScript) and PC (Rust) implement this separately; a test on
each side is pinned to the same known values, so a library change on one
side fails loudly instead of breaking pairing.

---

## 2. Your sync password, while it's stored

| Where | How it's stored |
|---|---|
| **Windows app** | Encrypted with **DPAPI**, tied to your Windows user account; unreadable if copied to another PC or account. No prompt. |
| **Android app** | AES-GCM under a non-exportable **Android Keystore** key, through the `@capgo/capacitor-native-biometric` plugin, with a fresh random IV on every save. The key works only while the phone is unlocked, except on Android 8, which lacks the setting, and on Android 12–14, where the plugin skips it because of platform bugs. No fingerprint prompt at sync time. Entries saved before 7.5 used a fixed IV that exposed part of the password to someone able to read the app's private storage; the app re-saves them in the new form the first time it reads them. |
| **PC's built-in sync server** | **Plain text.** Its admin password and the sync key sit in `sync-host.json` in the app's data folder; anything running as your Windows user can read it. DPAPI protects the copy the app *connects with*, not this file. |
| **Plain web browser** | `localStorage`, unencrypted. A development surface, out of scope (section 13). Encrypting it ourselves would be theater: code that can read the value can read the key beside it. |

- **Every install makes its own password**: 24 random characters, created
  once on your PC. Nothing is baked into the download.
- **No hardcoded fallback.** With no stored credential, the app sends an
  empty one and fails cleanly.

---

## 3. What the sync server can see

What your devices send the sync server (normally the PC app's built-in
one), and so what it stores, is end-to-end encrypted with **AES-256-GCM**
under a key only your paired devices hold. Each device keeps its own copy
readable, so the app works the same.

- **The key:** 32 random bytes, created once by your PC. It reaches a
  phone only inside the encrypted pairing reply (section 1); you never see
  or type it.

| The server can't | The server can |
|---|---|
| Read titles, notes, tags, dates, checklists, file names, types or contents, or which item is which | See how many items there are, their sizes, each id's length (hinting at its kind and a tag name's length), revision numbers, full edit and conflict history, which items are deleted, and when anything changes |
| Add, change or forge an item, move one version's content onto another, strip a photo from a task, or invent an edit history | Tell whether an attachment changed between edits (an unchanged one encrypts to the same bytes) |
| Make a device skip changes (replication checkpoints are sealed too), or plant a record of its own (a checkpoint inside a listing is refused) | Withhold a new version or an item from a device |

- **How forgery is stopped.** Each encrypted item is bound to its id,
  revision, deleted flag and full set of attachments, and carries its own
  history. Anything that fails to open is dropped, never stored, and
  Settings → Sync says how many items were refused.
- **Revision ids fingerprint content** (PouchDB hashes each version), so
  for easily guessed content (a tag color, the starter spaces) someone
  with the server data can confirm a guess. Tasks, with random ids and
  free text, aren't practically exposed.
- **It fails closed.** Asked to send a request to another address, use an
  endpoint it doesn't handle, or write something it can't seal, the
  encryption layer refuses rather than sending readable data.
- **Where the key is kept:** in each app's own storage beside your tasks,
  and on the PC also in `sync-host.json` (section 2). Whoever can read
  those can read the tasks directly, so locking the key away tighter would
  protect nothing. For the same reason, the encryption adds nothing
  against someone reading the PC's disk, where the readable app data sits
  next to the server's files. It protects against the network and against
  someone holding only the sync password.
- **Only with your PC.** A server you set up yourself ("Own server" or a
  manual connection) receives readable data; the app says so there.

**Upgrading from before encryption.** On first start the updated PC
creates the key, changes the sync password and moves to a new encrypted
database. After its first sync it copies in anything only the old readable
database held, then deletes that database from the server. This doesn't
scrub the disk: pieces of old task text can remain in the server's files
until overwritten. An older phone app can no longer sync or pair; it shows
only "Incorrect or expired code", while the PC says an older Offlog tried.
Each updated phone pairs once more.

If the PC can't read `sync-host.json` at startup, it runs that session
with a temporary key and password: phones are asked to pair again until
the next normal start, and an extra encrypted database is left behind.

**Limits.** On the plain-HTTP connection (section 13), someone watching
your Wi-Fi sees the sync password, so they could put junk on the server or
hold back updates, but not read or forge tasks. Someone who records a
pairing and guesses the code offline (section 1) would get the key and so
everything captured before or after. There is no forward secrecy; the key
changes only if `sync-host.json` is rebuilt.

---

## 4. App Lock — the PIN on the app itself

Optional, off by default. Offlog asks for a PIN on opening and after a
time away that you choose (5 minutes unless changed, or Immediately). The
time is read from the clock, so a PC that slept past it is locked on
waking.

- **The PIN is never stored**, only a SHA-256 hash with a random salt. That
  stops casual reading, but a 4–8 digit PIN can be recovered from its hash
  in seconds by anyone who copies the app's files. Don't reuse your
  phone's unlock PIN.
- **No way around it.** The lock screen ignores Back, Escape and taps
  outside it.
- **Three wrong tries add a 3-second pause.** The count is saved on the
  device, so reopening the app doesn't reset it. On a phone the lock opens
  as soon as the digits match; pausing on wrong digits, or deleting them,
  counts as a wrong try. The PIN's length is not stored.
- **Fingerprint or face unlock** (Android) is an extra, never a
  replacement. Only the PIN can change or remove the lock, and no new
  secret is stored. A failed or canceled scan falls back to the PIN;
  turning it on needs one successful scan.
- **A recovery code is shown once**, as `XXXXX-XXXXX` (no `0`/`O` or
  `1`/`I`/`L`). Only its salted hash is kept; "Forgot PIN" requires it.
  Copy puts it on the clipboard, where other apps, Android's clipboard
  preview and Windows' clipboard history can see it, and both apps say so;
  the clipboard plugin can't mark it secret. On the phone, Share hands it to
  an app you pick. It can't be shown again.
- **Without the recovery code there's no way in**, and the app says so.
  With no server to prove identity to, a "confirm and wipe" button would
  be a lock anyone can pick.
- **An optional PIN hint** is stored as plain text and shown on the lock
  screen, so don't make it the PIN.
- **Closing the Windows app's window always locks it**, as does hiding it
  with the tray icon; minimizing locks only when set to Immediately.
- **Reminders don't name the task** while App Lock is on, like widgets and
  Focus: they say "Task reminder".
- **Optional privacy screen** (Android) hides the app in the app switcher.
  It's a separate toggle because Android's flag for it also blocks all
  screenshots while the app is open.

**The PIN guards the app, not the data.** Tasks are not encrypted on disk;
direct file access reads them without the lock screen. Database encryption
is a much bigger feature than stopping a passer-by, which is what this is
for.

---

## 5. The app can't load scripts from anywhere

A **Content Security Policy**, enforced by the browser engine itself,
blocks the usual next step even if hostile text reached the page.

| Rule | What it stops |
|---|---|
| `script-src 'self'` | Any script that isn't part of the app, which is what an injection attack is usually after. |
| `object-src 'none'` | Embedded plugin content. |
| `base-uri 'self'` | Injected markup changing where relative links point. |
| `form-action 'self'` | An injected form posting your data elsewhere. |
| `font-src 'self'` | Fonts from anywhere but the app (section 9). |
| `frame-ancestors 'none'` | Other pages embedding the desktop app in a hidden frame (clickjacking). Desktop only: browsers honor it only as a real HTTP header. |

Connections are deliberately **not** restricted: `connect-src` allows any
host and port over HTTP or HTTPS, since your sync server can be anywhere.
The policy limits what can run, not where the app connects. It applies to
real builds only; the development server needs looser rules.

---

## 6. Text from another device is treated as untrusted

Of the app's many HTML-rendering spots, almost all show fixed built-in
icons. Exactly four render real text: two search-result lists, the
release notes in the desktop update dialog, and the notes editor. All four
escape the text **first**, then add highlighting.

**Notes are drawn from escaped text, never parsed as HTML.** The notes
editor turns each line into spans with fixed class names around escaped
text (`shared/markdownLive.ts`); the Markdown marks stay visible as typed,
so there is no sanitizer to get wrong. Its only attribute with note text
is a link's escaped `http(s)` address.

**Example.** A task named `<script>steal()</script>` shows in search as
that literal text. If it somehow got through, the CSP (section 5) would
refuse to run it.

**Links in notes open only as web addresses.** A link opens when tapped
(Ctrl+click while editing) only if it is plain `http://` or `https://`.
The phone hands it to the browser; on Windows, the native side checks it
again (no spaces, quotes or control characters, at most 2048 characters),
so a synced note can't make your PC open a file or another app.

---

## 7. Links from outside the app

Widgets and shortcuts open the Android app with links like
`com.offlog.app://focus`. Any app or web page can send such a link, so it
is treated as untrusted:

- It's parsed in a try/catch; a malformed link does nothing.
- Outside links reach only **ten** destinations: `quickadd`, `agenda`,
  `focus`, `dashboard`, `project`, `today`, `overdue`, `task`, `share` and
  `restore` (the last two are what the app itself sends; `restore` only
  reopens the screens the phone app last had open). The app compares the destination
  against a fixed list; nothing is looked up or run from the incoming
  text.
- A **project id** is checked against your actual projects before use.
  The Today widget's task link opens only an id that is a task; anything
  else opens nothing.
- **A link is used once**: Android hands the last one over again when it
  restores the app, and that copy is dropped.
- **Text shared from another app** (Android's Share menu) only fills in
  Quick Add: nothing is saved until you press Add, nothing in it is read as
  a date, tag or project, and it's cut at 20,000 characters. It waits
  behind App Lock. Web pages can't send it.
- **With App Lock on, widgets show numbers only**, never a task's name.
- **Focus on the lock screen** shows task titles outside the app only if
  you turn it on, and never with App Lock on. Its Done button works
  without unlocking, like a reminder's.

---

## 8. Attachments

- **10 MB per file, 10 files per task**, checked when you pick a file and
  again as it's saved, so two quick additions can't make 11. Restoring a
  backup applies the same limits and ignores deletion marks in the file,
  so an edited backup can't delete tasks on every synced device.
- **Unknown file types are stored as plain binary data**, offered as a
  download rather than displayed.
- **Photos are re-saved.** JPEG and WebP images are re-encoded as JPEG, at
  most 1600 px, which drops embedded metadata such as **GPS location**.
  PNGs stay PNG: one larger than 1600 px is re-encoded, but a smaller one
  is kept byte for byte, with any metadata it carries.
- **HEIC/HEIF photos are refused**, only because the image engine can't
  reliably decode them for resizing.

There's deliberately **no allowed-file-type list**: Offlog itself never
runs a file, and any file can be renamed.

**Open (Windows) is your call.** It writes a copy to the app's cache folder
and hands it to Windows, which opens it in its default app, whatever the
type: a program or script would run. The first Open warns about that,
with "Don't ask again", and says changes there aren't saved back. The
native side cleans the filename (last part only, no device names, no
direction marks) and opens only the copy it just wrote, never a path the
page names. It accepts whatever bytes the page sends, so what keeps hostile
code from using it is that none can run in the app (sections 5 and 6).
Copies older than an hour are removed at each Open, the rest at the next
start.

---

## 9. Nothing phones home

- **No analytics, telemetry, crash reporting or advertising code.** On
  Windows, `webview_env.rs` starts WebView2 with custom crash reporting on,
  so its crash dumps stay in the profile (`EBWebView\Crashpad\reports`)
  instead of going to Microsoft. WebView2 still sends the diagnostic data
  the Windows Diagnostic data setting allows. **Copy diagnostics** builds a
  report only on request (`diagnostics.ts`, `diagnostics.rs`): counts,
  versions, recent errors with quoted names and addresses removed, the log's
  end with the Windows account path hidden.
- **No third-party network calls.** Offlog connects only to the sync
  server you set up and, on Windows, GitHub's release feed to check for
  updates (on by default; Settings → Advanced turns off the automatic
  check). The project's GitHub pages (source, privacy policy, feedback)
  and the how-to guide on offlog.io open in your browser only when you
  tap those links.
- **The font is bundled**, so no font service sees your IP address.
- **Quick Add text** ("pay rent friday") is parsed on the device by pattern
  matching, never sent to a language model.
- **Android's cloud backup is off**, so app data isn't uploaded to your
  Google account. (A phone-to-phone transfer you start yourself may still
  copy it.)
- **The Android app holds 13 permissions** (11 declared by Offlog, 2 added
  by plugins), and none for location, contacts, storage or accounts:

| Permission | Why |
|---|---|
| Internet, Wi-Fi state, network state, Wi-Fi multicast, local network | Find and reach your PC on the Wi-Fi. Android 17 asks about local network access as "Nearby devices". |
| Notifications, promoted notifications, exact alarms, start after reboot, wake lock | Reminders on time, and Focus on the lock screen if you turn it on |
| Biometric, fingerprint (older Android) | Optional fingerprint or face unlock for App Lock |
| Camera | Asked for only when you tap Scan to pair. Frames are read on the device by the app; no picture is kept or sent. On Android 13 and newer the permission is given back when the app closes. |

---

## 10. If something goes wrong

- **Deleting flags first.** A deleted task goes to the Recycle bin instead
  of being destroyed, which also keeps sync safe: a destroyed record would
  come back as new when an offline device reconnects.
- **Conflicts over real edits are never resolved silently.** Offlog shows
  both versions and asks, because the database's own pick is arbitrary,
  not newest. The one exception: a starter space or the starter project (Inbox, Draft before 7.5) still
  exactly as a fresh install made it is dropped without asking, since
  nobody wrote anything in it.
- **Automatic local backups**, on by default: at most daily, newest seven
  kept, in the app's private storage, never uploaded. Attachments are
  included, because a backup missing them can't be restored.
- **A built-in check and repair** looks for ten kinds of inconsistency,
  sync conflicts among them, and applies only safe fixes; judgment calls
  are left to you.

---

## 11. The desktop app's own housekeeping

- **The sync server can't outlive the app.** It runs in a Windows Job
  Object, so Windows ends it when Offlog's process ends, even on a crash or
  a Task Manager force-quit.
- **Only one copy runs at a time.**
- **A second Offlog PC on the network triggers a warning**, since two hubs
  would split your devices into two sets of data that never merge.
- **Development and release builds are kept apart** (identities, data
  folders, stored passwords, browser storage), so a test build never reads
  or changes your real tasks.
- **A damaged sync settings file is kept** (renamed `.bad-…`) with a logged
  warning before a new one is made, and the file is always written whole,
  so a crash can't leave it half-written.
- **A damaged sync database doesn't stop sync for good.** If the server
  can't open its data twice in a row, the folder is renamed `.damaged-…`
  and a fresh one started; devices upload their full copies on their next
  sync, and Settings → Sync says where the old folder is. The newest two
  such folders are kept; older ones are deleted.
- **The log records pairing outcomes, never the code** or anything derived
  from it.
- **Updates are signature-checked** before installing; a tampered or
  corrupted download is rejected.
- **Installs are per-user and never ask for administrator rights.**
- **File access is narrow.** The page can create, list, read, write, check
  and delete files only in its automatic-backups folder. The sync
  identity, stored sync password, sync server data and browser profile are
  explicitly denied. Exports go through the system Save dialog, which
  grants access to exactly the chosen file.
- **Window control is limited** to what its custom title bar needs
  (minimize, maximize, close to the tray, drag, theme) plus Tauri's
  default read-only window queries.
- **Memory-unsafe code is limited to a few Windows calls**, each a handful
  of lines:
  - stopping the sync server (a Ctrl+Break sent only to it, then ending
    its Job Object; the latter also by a debug-only reset) (`sync_host.rs`,
    `sidecar.rs`);
  - Windows' encryption facility, DPAPI (section 2) (`secure_storage.rs`);
  - opening a note's link in your browser, only after the `http(s)` check
    in section 6 (a test holds it to that) (`open_external.rs`);
  - opening an attachment copy (section 8), only the file just written
    (`open_external.rs`);
  - rounding the window's corners on Windows 11 (`quick_add.rs`);
  - asking Windows whether your keyboard types a letter with a shortcut's
    keys (`shortcuts.rs`; nothing you type is read);
  - the invisible window over the maximize button for Windows 11 snap
    layouts (`snap_layout.rs`; takes only a position and size).

  Debug builds also have a page-capture helper (`debug_capture.rs`) that
  release builds never compile. Every maintenance pass recounts these; a
  new one is a finding in itself.

---

## 12. How the project itself is kept honest

- **Every automated build step is pinned by full checksum**, not a label
  that could be moved; so is the Gradle download that builds the Android
  app. The Rust compiler and the `cargo-audit` scanner are pinned to exact
  versions, raised by hand. The Tauri build tool is pinned to one exact version and installed
  in its own step before the Windows build, which never sees the update
  signing key.
- **Each automation has minimum permissions**, almost all read-only. The
  exceptions: the release publisher, the code scanners (upload results),
  the website deploy, and the trigger that refreshes the website after a
  release.
- **One install-time script, two one-line patches:**
  `scripts/patch-capacitor-app.js`, run by `npm install`, edits one line of
  `@capacitor/app`'s Android code so Back reaches the app (the install fails
  if it no longer applies), and one build setting of `capacitor-zeroconf`
  that the current Android tools removed. It's in this repository and
  touches nothing else.
- **Nothing publishes without tests passing on the tagged commit**: the
  version check, type check and full test suite run before anything is
  built, and the PC app's own Rust tests run before its installer is.
- **CodeQL scanning** covers the TypeScript, Rust, Android Java/Kotlin and
  automation files, on every change and weekly.
- **Known vulnerabilities are looked up every week** for both apps
  (`audit.yml`).
- **Dependency updates are batched monthly** so they get read; security
  advisories open immediately.
- **A recurring manual audit** ([maintenance.md](maintenance.md)) includes
  a credentials search of the *built output*, since a source-only scan can
  miss credentials compiled into a build.
- **Widening a permission is a finding**, even when a feature needed it.

---

## 13. What Offlog does *not* protect against

Recorded decisions, not bugs ([decisions.md](decisions.md) has the
reasoning), so you can judge whether Offlog fits your situation.

- **The sync connection is plain HTTP.** Tasks travel encrypted (section
  3), but the password goes as standard HTTP Basic authentication; anyone
  watching *your own Wi-Fi* sees it, and which items change when. TLS was
  turned down: a home address that keeps changing can only get a
  self-signed certificate, which means adding an exception to your
  device's trust settings, more risk than it solves on a connection that
  stays on your home network. If sync ever had to cross a network you
  don't control, this would need revisiting.
- **Your tasks are not encrypted on disk.** App Lock is a door, not a
  safe; the full-disk encryption both platforms offer protects data at
  rest.
- **Anything running as your Windows user can read the PC's sync password
  and key** in `sync-host.json` (section 2), and your tasks directly.
- **The sync server is reachable from your whole local network** (it must
  be, for your phone), protected by its random 24-character password. With
  that password, someone can store junk, delete what's on the server or
  hold back updates; your devices refuse what they didn't write, and their
  own copies stay intact.
- **The PC announces itself on the local network** (its name, server id
  and pairing port, over mDNS) so your phone can find it.
- **Pairing over plain HTTP shows that a pairing happened**, and when; the
  code keeps what was exchanged secret, not the exchange itself.
- **The pairing endpoint accepts requests from any web origin.** It must be
  reachable from your phone; the code protects it, not the origin.
- **The plain web version stores its password unencrypted**, because
  browsers offer nothing better. It's a development surface, out of scope.
- **On Windows, WebView2 sends Microsoft the diagnostic data the Windows
  setting allows** (section 9). Its crash dumps stay on the PC, where they
  can hold parts of what the app had in memory.
- **Offlog has never had a third-party security audit.** It's a one-person
  project; the measures above are real and deliberate but not
  independently reviewed.
- **Three dependency warnings are accepted**: unmaintained Linux D-Bus
  crates, listed only because the build tool considers every platform it
  *could* target. None is compiled into the Windows app, and no known
  vulnerability is open (details in
  [SECURITY.md](../SECURITY.md#dependency-advisories)).

---

## Related documents

- [SECURITY.md](../SECURITY.md) — reporting a vulnerability, scope,
  supported versions.
- [privacy.md](privacy.md) — what data exists and where it lives.
- [decisions.md](decisions.md) — the reasoning behind these tradeoffs.
- [maintenance.md](maintenance.md) — the recurring audit checklist.
