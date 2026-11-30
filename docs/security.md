# Offlog — What Protects Your Data

*Last updated: 2026-10-13*

This page explains, in plain language, everything Offlog actually does to
keep your data safe — and, just as importantly, the things it
deliberately does **not** do.

**This is not the vulnerability-reporting page.** If you've found a
security bug, see [SECURITY.md](../SECURITY.md) instead. If you want to
know what data exists and where it lives, see
[privacy.md](privacy.md). This page is the "how does it actually work"
version.

Everything below describes code that is in the app today. Where
something is a deliberate compromise rather than a protection, it says
so — the last section is nothing but honest limitations, and it's
probably the most important part of this document.

---

## The short version

Offlog has no accounts, no servers of ours, and no analytics. Your tasks
live on your own devices, and sync, if you turn it on, goes to a server you
run: normally the Offlog PC app, over your own Wi-Fi.
That design removes most of the ways an app leaks data — there's no
database of ours to breach, because there is no database of ours.

What's left to protect is: the handoff when two of your devices first
meet, the password that lets them keep talking, what the sync server
holds, and the app itself on a device someone else picks up.

---

## At a glance

Every protection on this page, grouped. The sections after this one
explain each in plain language; the last one lists what is *not*
protected.

| Area | What protects you | Section |
|---|---|---|
| Pairing a phone with your PC | The 10-character code never crosses the network; the reply is encrypted; the code expires in 5 minutes, works once and dies after 8 wrong guesses; every failure looks the same; requests are small and capped; the check takes constant time; an app too old for encrypted sync is turned away | 1 |
| The stored sync password | Encrypted by Windows (DPAPI) and the Android Keystore; random per install; no built-in fallback | 2 |
| What the sync server holds | Tasks, files and checkpoints are end-to-end encrypted (AES-256-GCM) under a key only your devices hold; the server can't read, forge or alter them; the encryption layer refuses anything it can't seal | 3 |
| Someone picking up your device | App Lock: only a hash of the PIN is stored, no way around the lock screen, slowed-down guessing, fingerprint as an extra, a one-time recovery code, an optional hint, an optional privacy screen | 4 |
| Hostile text or code | The app can't load anything from the internet; text from other devices is treated as untrusted; links from outside are checked | 5–7 |
| Attachments | Size limits; unknown types kept as plain data; images re-saved; problem formats refused | 8 |
| Nothing phones home | No analytics, crash reports or ads; no third-party servers; bundled font; on-device text parsing; Android cloud backup off; minimal permissions | 9 |
| When something goes wrong | Recycle bin before deleting; conflicts never resolved silently; automatic backups; a database check and repair | 10 |
| The Windows app | Its sync server can't outlive it; one copy at a time; test and real installs kept apart; a damaged settings file is kept, not replaced; logs hold no secrets; signed updates; no admin rights; narrow file access | 11 |
| How the project is built | Build tools pinned to exact versions; least-privilege automation; nothing ships without passing tests; code scanning; monthly dependency review; a recurring manual audit | 12 |
| What isn't protected | Stated plainly, with the reason for each | 13 |

---

## 1. Connecting a phone to your PC (pairing)

**The problem.** Your PC has a sync password. Your phone needs it. They
have to hand it over across Wi-Fi — possibly a Wi-Fi other people are
also on.

**What you see.** The PC shows a code like `K7P2-9XQM-R4`. You type it
into the phone (capitals, dashes and spaces don't matter). Done.

**What actually happens.** The interesting part is what *doesn't* cross
the network:

- **The code is never sent.** Not encrypted, not hashed — never
  sent at all. Instead, both devices independently do 210,000 rounds of
  a slow calculation (PBKDF2-HMAC-SHA256) using the code plus a fresh
  random number, and the phone sends only the *result*. The PC does the
  same maths and checks the results match. Someone watching the network
  sees a 32-byte value that doesn't tell them the code.
- **The password is never sent in the clear either.** The PC encrypts
  its reply with AES-256-GCM, using a key derived from that same code.
  Only a device that knew the code can unlock it. The same reply carries
  the **sync key** (section 3), and that is the only way it ever leaves
  the PC.
- **Two different keys, from one code.** The value that proves "I know
  the code" and the key that decrypts the password are derived
  separately (by mixing in the words `auth` and `enc` respectively). So
  even if someone captured the proof your phone sent, they still
  couldn't use it to decrypt the password.

**Example.** Someone sits in the same café, capturing all Wi-Fi traffic
while you pair. They get: a random number, a 32-byte proof, and a blob
of ciphertext. To get your password they'd have to guess the code, and
each guess costs them 210,000 rounds of PBKDF2. There are about a
quadrillion possible codes (32 choices for each of 10 characters), so one
graphics card would need centuries.

**Why it's that long.** A fake "PC" on the same Wi-Fi could get your phone
to send it a proof, then test codes at leisure: the 5-minute expiry and
the 8-guess limit live on your real PC, which it never talks to. With a
6-digit code that took about a minute on one graphics card, and the reward
was your sync password and key. The code's length is what makes both the
café capture and the fake PC useless.

**Extra locks on the code itself:**

| Protection | What it means |
|---|---|
| **Expires in 5 minutes** | A code left on screen from this morning is already dead. |
| **Single use** | The first successful pairing consumes it. Generating a new code kills the old one. |
| **8 wrong guesses and it's gone** | Someone spamming guesses at your PC over the network gets 8 tries, then the code self-destructs and you have to generate a new one. |
| **Identical error every time** | Wrong code, expired code, already-used code, code that never existed — all return the same blank `403`. Nothing tells an attacker they're getting warmer. |
| **Small requests only** | While no code is on screen the pairing listener turns every request away at once. With one showing, it refuses request bodies over 4 KB and handles at most 8 requests at once; anything beyond that is turned away straight away, so clients that never finish sending can't tie up the PC. |
| **Constant-time comparison** | The check takes the same amount of time whether the first byte is wrong or only the last one is. Otherwise the timing itself would leak how much of a guess was right. |

**Honest limit:** the protection is the code's length. Someone who
captures the exchange can still try codes offline, and a correct guess
would unlock the sync key (section 3) as well as the password; at 10
characters that search is out of reach, but a code read off your screen
by someone standing behind you is as good as yours. This is a handshake
between two devices you own on your own Wi-Fi, and it's built for that.

**One more safeguard.** The phone and the PC implement this crypto
separately — one in TypeScript, one in Rust. A test on each side is pinned
to the same known-good values, so a library update that quietly changed
the output on one side fails loudly instead of breaking pairing for
everyone.

---

## 2. Your sync password, while it's stored

Once paired, each device keeps the sync password so it doesn't have to
ask again. Where it keeps it depends on the platform, and each one uses
the operating system's real mechanism rather than something invented:

- **Windows:** encrypted with **DPAPI**, the OS's own facility, tied to
  your Windows user account. Copy the file to another PC or another
  Windows account and it's unreadable. There's no prompt and no master
  password to remember — Windows handles it.
- **Android:** encrypted with AES/GCM under a key held in the **Android
  Keystore** (the key can't be exported), via the `capacitor-native-biometric`
  plugin, and usable only while the device is unlocked. No fingerprint
  prompt at sync time. **A known weakness:** the plugin uses a fixed IV
  (nonce) for every encryption, and it encrypts both the username and the
  password under the same key. GCM must never reuse a nonce: because the
  username is the known word `offlog`, anyone who can already read the
  app's private storage (a rooted phone, a forensic copy) can recover the
  first six of the password's 24 characters without the key. The rest stays
  protected. Fixing it needs a different storage plugin or an upstream fix.
- **Plain web browser:** `localStorage`, unencrypted. See the
  limitations section — this build is a development and testing surface,
  not how the app is meant to be used.
- **The PC's own copy is plain text.** The desktop app's built-in sync
  server keeps its admin password, and the sync key (section 3), in
  `sync-host.json` in the app's data folder, unencrypted. Anything running as your Windows user can read it.
  The DPAPI protection above covers the password the app *uses to
  connect*, not this server-side file.

**Why not "encrypt it ourselves" in the browser too?** Because that
would be theatre. Any code that can read the encrypted value can also
read the key sitting next to it. The project's recorded position is that
fake protection is worse than a documented gap, because it invites
misplaced trust.

Two related details:

- **Every install generates its own password** — 24 random characters,
  created once on your PC. Nothing is baked into the downloaded app, so
  there is no shared default password to look up.
- **Nothing is hardcoded as a fallback.** If no credential is found, the
  app sends an empty one and fails cleanly, rather than quietly trying
  some built-in default.

---

## 3. What the sync server can see

**The problem.** Sync goes through a server: normally the Offlog PC app's
built-in one, possibly one you run elsewhere. Anyone who can watch its
traffic, or who learns the sync password, would otherwise read every task.

**What actually happens.** What your devices send to the server, and so
what it stores, is encrypted end to end with **AES-256-GCM** under a key
only your paired devices hold. Each device keeps its own copy readable;
nothing changes in how the app looks or works.

- **One key, made by your PC.** 32 random bytes, created once. It reaches
  a phone only inside the encrypted pairing reply (section 1). You never
  see it, type it or remember it.
- **What the server can't read:** titles, notes, tags, dates, checklists,
  file names, types or contents, or which task is which.
- **What the server still sees:** the shape of your data. How many items
  there are and how big each is; how long each item's id is (which hints
  at its kind, a task or a tag, and a tag name's length); revision numbers
  and the full edit and conflict history of each item; which items are
  deleted; and when anything changes.
- **Revision ids are fingerprints of the content.** PouchDB names each
  version by a hash of what it holds, so for an item whose content is
  easy to guess (a tag color, the starter spaces) someone with the server
  data can confirm a guess. Tasks, with their random ids and free text,
  aren't practically exposed this way.
- **What the server can't do:** add, change or forge a task, move one
  version's content onto another, strip a photo from a task, or invent
  an edit history. Each encrypted document is bound to its id, revision,
  deleted flag and full set of attachments, and carries its own history;
  anything else fails to open. Your devices drop it, never store it, and
  Settings → Sync says how many items were refused. Replication
  checkpoints are sealed too, so the server can't make a device skip
  changes by faking where it got to.
- **What the server can still do:** hold things back. It can withhold a
  new version, or an item, from a device; it can't make one up.
- **It fails closed.** If anything ever asked the encryption layer to send
  a request elsewhere, use any request it doesn't handle, or write in a
  way it can't seal, it refuses rather than sending it readable.
- **Where the key is kept:** in each app's own storage, beside your tasks,
  and on the PC also in `sync-host.json` (section 2). Anyone who can read
  those can read the tasks directly, so locking the key away more tightly
  would protect nothing. For the same reason the encryption adds nothing
  against someone reading the PC's own disk, where the readable app data
  sits next to the server's files. It protects against the network and
  against someone holding only the password.
- **Only with your computer.** A server you set up yourself under "Own
  server" or the manual connection gets readable data; the app says so
  there.

**Upgrading.** A device from before this change syncs with nothing
encrypted. On first start the updated PC creates the key, changes the sync
password, moves to a new encrypted database, and once its first sync is
done copies in anything only the old readable database held and deletes
it from the server. That removes its attachment files, but doesn't scrub
the rest of the PC's disk: pieces of the old readable task text can stay in
the server's database files until they are overwritten, next to the app's
own readable copy anyway. An older phone app stops
syncing and can't pair again: it only shows "Incorrect or expired code",
while the PC's pairing screen says that a phone with an older Offlog
tried. Once updated, each phone pairs again, once.

If the PC can't read `sync-host.json` at startup it runs that session with
a temporary identity: a new key and password, so phones ask to pair again
until the next normal start, and an extra encrypted database is left
behind.

**Honest limits.** The connection itself is still plain HTTP (section
13): someone watching your Wi-Fi sees the sync password, so they could put
junk on the server or hold back updates, but not read or forge tasks.
Someone who records a pairing can try all million codes offline
(section 1); succeeding gives them the sync key as well as the password,
and so everything they captured or capture later. There is no forward
secrecy; the key changes only if the PC's `sync-host.json` is rebuilt.

---

## 4. App Lock — the PIN on the app itself

Optional. Off by default. Turn it on and Offlog asks for a PIN when you
open it, and again after a time in the background or unused that you choose
(5 minutes unless you change it, or Immediately: as soon as you leave the
app). The time is read from the clock, so a PC that slept past it is locked
on waking.

- **The PIN itself is never stored.** Only a salted SHA-256 hash, with a
  fresh random salt generated when you set it. That stops someone casually
  reading the stored files from seeing it, but a PIN of 4 to 8 digits can
  be guessed from its hash in seconds by anyone who copies those files off
  the device. App Lock guards the screen, not the data at rest, so don't
  reuse your phone's unlock PIN here.
- **No escape hatch.** Unlike every other screen in the app, the lock
  screen ignores the back button, the Escape key, and taps outside it.
  As the code puts it: *a lock screen that closes on Escape isn't a
  lock.*
- **Three wrong tries adds a 3-second pause**, to make rapid guessing
  tedious. The count and the pause are saved on the device, so closing and
  reopening the app resets neither. On a phone the lock screen has its own
  number pad: it opens as soon as the digits match, and a pause on digits
  that don't match counts as one wrong try, as does deleting them. The PIN's length is not stored anywhere.
- **"Unlock with fingerprint or face" is additive, never a
  replacement** (Android only). It's a faster way in; the PIN remains
  the only thing that can change or remove the lock, and no new secret
  is stored for it. A failed or cancelled scan just drops you to the PIN
  screen. Turning the feature on requires one real successful scan
  first, so you can't end up locked out of a phone with nothing
  enrolled.
- **A recovery code is shown once**, in the format `XXXXX-XXXXX`, drawn
  from an alphabet with no `0`/`O` or `1`/`I`/`L` so it can't be copied
  down ambiguously. Only its salted hash is kept. Save it — "Forgot PIN"
  requires it. Copy puts it on the clipboard; on the phone, Share also
  hands it to an app you pick (a password manager, notes). Nothing sends
  it anywhere on its own, and it can't be shown again later.
- **An optional PIN hint** can be revealed from the lock screen. It's a
  reminder you write yourself and it's stored as plain text, so don't
  make it the PIN.
- **If you never saved the code, the app tells you the truth**: there's
  no way in. There's no server to prove your identity to, so a
  "confirm and wipe" button would just be a lock anyone can pick.
- **Optional privacy screen** (Android): hides the app's contents in the
  app switcher. Separate toggle, because Android's flag for this also
  blocks *all* screenshots while the app is open, and that's a trade you
  should opt into knowingly.

**The one thing to understand:** the PIN gates the *app*, not the
*data*. Your tasks are not encrypted on disk. Someone with real access
to the device's filesystem can read them without ever seeing the lock
screen. Encrypting the database properly would mean key management, a
story for what happens when you forget the key, and every synced device
agreeing on how encrypted data replicates — a much bigger feature than
"stop a passer-by opening my task list", which is what this is for.

---

## 5. The app can't load anything from the internet

Offlog ships a **Content Security Policy** — a rule set the browser
engine enforces, independent of the app's own code. The practical
effect: even if a bug somewhere let hostile text reach the page, the
usual next step is blocked at the platform level.

| Rule | What it stops |
|---|---|
| `script-src 'self'` | Any script that isn't part of the app. This is the one that matters — it's the payoff an injection attack is usually after. |
| `object-src 'none'` | Embedded Flash/applet/plugin content. |
| `base-uri 'self'` | A trick where injected markup rewrites where every relative link on the page points. |
| `form-action 'self'` | An injected form quietly posting your data somewhere else. |
| `font-src 'self'` | Fonts from anywhere but the app itself — see privacy, below. |
| `frame-ancestors 'none'` | Other sites embedding the desktop app in a hidden frame (clickjacking). |

Network connections are deliberately **not** restricted: `connect-src`
allows any host on any port (`http://*:*` and `https://*:*`), because a sync server *you* chose can be at any
address and port. The policy limits what can run, not where the app may
connect.

Two implementation notes worth recording: the policy is applied only to
real builds, because the development server needs looser rules to work
at all; and `frame-ancestors` is only present on desktop, because the
specification says browsers must ignore that particular rule unless it
arrives as a real HTTP header, so as a page tag it would do nothing.

---

## 6. Text from another device is treated as untrusted

When your phone syncs a task to your PC, that title is *text from
somewhere else*. Offlog renders search results and update notes as HTML
so it can highlight matches and show formatting — which is exactly the
situation where hostile text becomes a hostile page.

Every place that does this escapes the text **first**, then adds the
formatting. There are well over a hundred such places in the app; almost all
render fixed built-in icons and never touch your text at all. Exactly
three handle real text — two for search-result highlighting, one for the
release notes in the update dialog — and all three run everything
through an escaping function before any markup is added. Escaping first
and highlighting second is the part that matters; done the other way
round, the escaping would neutralise the highlight markup instead of the
hostile text.

**Task notes don't go through HTML at all.** Notes support markdown, and
the obvious way to show that is to convert the text to HTML and sanitise
it afterwards. Offlog doesn't: the editor styles the text *in place*,
applying formatting as styling rules over ranges of characters rather
than building HTML from what you typed. Your note text is never
converted into markup, so there is no sanitiser to get wrong — the
entire category of bug is absent rather than defended against.

**Example.** Name a task `<script>steal()</script>` on your phone and
search for it on your PC. It shows up as that literal text, with your
search term highlighted. It does not run. And if it somehow did get
through, the Content Security Policy above would refuse to execute it —
two independent layers.

**Links inside notes open only as web addresses.** A `[text](address)`
link in a note opens when tapped (Ctrl+click while you are typing in the
note), and only if the address is a plain `http://` or `https://` one.
The phone hands it to the browser; on Windows the native command
`open_web_link` checks the address again on its own (no spaces, quotes or
control characters, at most 2048 characters) before Windows opens it, so a
synced note can never ask your PC to open a file, a `file:` path or another
app's custom link.

---

## 7. Links from outside the app

Android widgets and shortcuts open the app with URLs like
`com.offlog.app://focus`. The link is registered as BROWSABLE, so any
app, and a web page in a browser, can invoke it; it's treated as
untrusted input:

- The URL is parsed with the standard parser inside a try/catch; a
  malformed one does nothing at all.
- Only **five** destinations are accepted, compared literally:
  `quickadd`, `agenda`, `focus`, `dashboard`, `project`. There's no
  lookup table indexed by whatever text arrived, no `eval`, no dynamic
  property access — the classic ways this kind of handler turns into a
  vulnerability.
- The only parameter accepted anywhere is a project id, and it is
  **checked against your actual project list before use**. A made-up or
  hostile id is ignored.

---

## 8. Attachments

- **10 MB per file, 10 files per task**, both checked twice — once when
  you pick the file, once again as it's written. The second check runs
  inside a queue so that two attachments added at the same moment can't
  both look at "9 files" and produce 11. Restoring a backup applies the
  same two limits: a file over 10 MB, or past the tenth on a task, is left
  out. Restore also ignores any deletion marks in the file, so an edited
  backup can't delete your tasks on every synced device.
- **Unknown file types are marked as plain binary data**, so the system
  offers them as a download rather than trying to display them.
- **Images are re-encoded** — resized to at most 1600px and saved as
  JPEG. A useful side effect: re-encoding strips the photo's embedded
  metadata, including **GPS coordinates**. A holiday photo attached to a
  task doesn't carry the location it was taken.
- **HEIC/HEIF photos are rejected**, purely for a technical reason — the
  image engine can't reliably decode them for resizing.

There is deliberately **no allowed-file-type list**. The reasoning
recorded in the code: attachments are only ever stored and downloaded,
never executed, and anyone can rename a file anyway — so a type check
would be curation dressed up as protection.

---

## 9. Nothing phones home

Verified in the code, not just claimed:

- **No analytics, telemetry, crash reporting, or advertising library.**
  The dependency list contains none — no Sentry, Firebase, Google
  Analytics, Amplitude, Crashlytics.
- **No third-party network calls.** The only two things Offlog ever
  connects to are the sync server you configured and, on desktop,
  GitHub's release feed for update checks (on by default; can be turned
  off in Settings). The only other web addresses in the app are the
  project's GitHub pages (the repository and its privacy policy), which
  the phone's settings open in your own browser when you tap those links.
- **The font is bundled, not fetched.** One typeface, shipped inside the
  app. Loading it from a font CDN would tell that CDN your IP address
  every time you opened the app.
- **Typing a task like "pay rent friday" is parsed on-device** with
  ordinary pattern matching. Sending keystrokes to a language model
  would mean streaming the most sensitive text in the app to somebody
  else's server.
- **Android's automatic cloud backup is switched off.** Left on, Android
  quietly uploads app data to the user's Google account — which would
  undo the entire "nothing leaves your devices" premise without ever
  telling you.
- **The installed Android app holds 11 permissions**, eight declared by
  Offlog and three added by the plugins it uses: internet; three
  networking permissions needed to find your PC on the Wi-Fi;
  notifications, exact alarms, restart-after-reboot and a wake lock for
  reminders; biometrics and the older fingerprint permission for the
  optional App Lock; and vibration for haptics. No location, camera,
  contacts, storage or accounts.

---

## 10. Things that only matter if something goes wrong

- **Deleting is never really deleting, at first.** A deleted task is
  flagged, not destroyed, and goes to the Recycle bin. Beyond being
  convenient, this is what makes sync safe: if a device that was offline
  reconnects, a genuinely destroyed record would come back to life as a
  brand-new one. Flagged deletions replicate correctly.
- **Sync conflicts over real edits are never resolved silently.** If two
  devices edited the same task while apart, Offlog shows you both and
  asks. The recorded reasoning: whichever version the database "prefers"
  is arbitrary rather than newest, so auto-resolving would silently throw
  away one device's real work. The one exception is the starter spaces
  and Draft project every fresh install creates: a copy of one that still
  exactly matches what was first created is discarded without asking
  when it conflicts, since it holds nothing anyone wrote. Two real edits are never
  chosen between automatically.
- **Automatic local backups**, on by default, at most daily, the newest
  seven kept, written to the app's private storage and never uploaded.
  Attachments are included in full rather than as references, because a
  backup missing its attachment data fails to restore *entirely*.
- **A built-in database check and repair** that looks for nine specific
  kinds of inconsistency. It only applies fixes that are well understood
  and safe; anything where the right answer is a judgement call is left
  for you to decide rather than guessed at.

---

## 11. The desktop app's own housekeeping

- **The bundled sync server can't outlive the app.** On Windows it runs
  inside a Job Object, which means the operating system kills it the
  moment Offlog's process handle closes — including on a crash or a
  force-kill from Task Manager, not just a clean quit. Otherwise a
  stopped app could leave a database server running and holding your
  data directory. If the server crashes and the app restarts it, the new
  copy joins the same Job Object, so the guarantee still holds.
- **Only one copy can run at a time**, enforced before anything else
  starts. Two instances would each start a sync server on the same port
  and data directory, advertise the same identity on your network, and
  replicate against each other.
- **The app warns you if it finds a second Offlog PC** on the same
  network, since two independent hubs means devices silently splitting
  into two sets of data that never merge.
- **Development and release builds are kept apart**, with separate
  identities, data folders, stored sync passwords and browser storage, so
  a phone paired with one can't accidentally talk to the other's
  database, and a test build never reads or changes your real tasks.
- **A damaged sync settings file isn't silently replaced.** If the file
  holding your PC's sync identity can't be read, Offlog keeps the broken
  copy alongside (renamed `.bad-…`) and logs a warning before making a new
  one, and it saves that file in a way a crash can't leave half-written.
- **A damaged sync database doesn't stop sync for good.** If the built-in
  sync server can't open its data twice in a row, Offlog moves that folder
  aside (renamed `.damaged-…`, never deleted) and starts a fresh one; your
  devices upload their full copies again on their next sync. Settings → Sync
  says it happened and where the old folder is.
- **The log records pairing outcomes, not secrets.** It notes that a
  pairing succeeded or was rejected — never the code or anything derived
  from it.
- **Desktop updates are signature-checked** before installing. A
  tampered or corrupted download is rejected.
- **Installs are per-user and never ask for administrator rights.**
- **File access is narrowly scoped.** The desktop app can create, list,
  write, check and delete files only inside its own automatic-backups
  folder, each action granted for that folder alone. It has no general read
  access, not even to its own app-data folders, and the sync identity,
  stored sync credential, NyxDB data and WebView profile are explicitly
  denied. Files you export go through the system's own Save dialog, which
  grants access to exactly the file you chose.
- **Window control is limited to the app's own window.** Offlog draws its
  own title bar, so it may minimize, maximize, close (which hides it to the
  tray), start a window drag and read whether it is maximized, for its own
  window only. Nothing else about the window or the system is granted.
- **Only five kinds of memory-unsafe code exist** in the whole desktop
  app: the Windows call that shuts down the sync server (used on quit,
  and by a reset that only debug builds allow), the calls that first ask
  it to stop on its own (a Ctrl+Break sent only to the sync server, by
  its process id), the two calls to Windows'
  encryption facility, the call that opens a link from a note in your
  browser, and the small invisible window over the title bar's maximize
  button that lets Windows 11 show its snap layouts there
  (`snap_layout.rs`; it takes only a position and size from the page and
  never paints). Each is a handful of lines. The link call is the only one
  that sees text from outside (a note can arrive by sync), so it accepts
  only a plain `http://` or `https://` address, never a file or program
  path, and a test holds it to that. Debug builds also have a page-capture
  helper (`debug_capture.rs`) that release builds never compile. Every
  maintenance pass counts them — a sixth kind would be treated as a finding
  in itself.

---

## 12. How the project itself is kept honest

Security isn't only what's in the app; it's also what stops a bad change
from reaching you.

- **Every automated build step is pinned to an exact version** by its
  full checksum, not a moving label. Labels can be repointed at new code
  by whoever controls them; a checksum can't.
- **Each automation has the minimum permissions it needs** — almost all
  of them read-only. The exceptions are the one that publishes releases
  (and even inside it, the steps that only run tests are narrowed back to
  read-only), the code scanners, which may upload their results, the
  website deploy, which may publish offlog.io, and the one-step trigger
  that refreshes the website when a release is published.
- **One install-time patch.** `npm install` runs
  `scripts/patch-capacitor-app.js`, which edits one line of the
  `@capacitor/app` plugin's Android source so Back reaches the app. It is
  in this repo, idempotent, and touches nothing else. If the plugin's code
  changes so the patch no longer applies, the install fails instead of
  shipping without it.
- **Nothing publishes without the tests passing on the exact released
  code.** The release process re-runs the version check, type check and
  full test suite against the tagged commit before it builds anything.
- **Automatic code scanning** (CodeQL) runs over the TypeScript, the
  Rust, the Android Java/Kotlin, *and* the automation files themselves,
  on every change and weekly.
- **Dependency updates are batched monthly so they actually get read**,
  rather than arriving as a stream of notifications nobody reviews. But
  **security advisories bypass that schedule entirely** and open
  immediately.
- **A recurring manual audit** with a written checklist. Some checks
  exist because of specific past incidents — for instance, it requires
  searching the *built output* for credentials, not just the source code,
  because a source-only scan can miss credentials compiled into a build.
- **Widening a permission is treated as a finding**, even when a feature
  needed it, because permission lists grow quietly and nobody re-reads
  them.

---

## 13. What Offlog does *not* protect against

The honest list. None of these are bugs — they're recorded decisions,
and knowing them is what lets you judge whether Offlog fits your
situation.

- **The sync connection is plain HTTP.** Your tasks travel encrypted
  (section 3), but the connection around them doesn't, and the password
  goes as standard HTTP Basic authentication. Anyone able to monitor
  traffic *on your own Wi-Fi* sees that password, and which items change
  when. TLS for the connection was scoped and turned down: a certificate for a home IP address that
  changes whenever your router feels like it can only be self-signed,
  and shipping that means shipping an exception to your device's trust
  settings — more risk than the problem it solves, for a connection that
  never leaves your home network. If sync ever crossed a network you
  don't control, this decision would have to be revisited.
- **Your tasks are not encrypted on disk.** App Lock is a door, not a
  safe. Full-disk encryption on your phone or PC is what protects data
  at rest, and both platforms offer it.
- **The plain web version stores its password unencrypted**, because
  browsers offer nothing better. It's a development and testing surface
  and is formally out of scope.
- **Pairing over plain HTTP still shows that a pairing happened**, and
  when. The code's length keeps what was exchanged secret; it doesn't hide
  the exchange itself.
- **The pairing endpoint accepts requests from any web origin.** It has
  to be reachable from your phone, and the secret protecting it is the
  code itself, not the origin.
- **The sync server is reachable from your whole local network** — it
  must be, for your phone to reach it — protected by that random
  24-character password, which the PC itself stores in plain text
  (section 2). With it, someone can store junk on the server, delete
  what's there or hold back updates; your devices refuse what they
  didn't write, and their own copies stay intact.
- **The Android credential store uses a fixed IV** (section 2), a
  weakness inherited from the plugin, not a choice Offlog made.
- **Offlog has never had a third-party security audit.** It's a personal
  project maintained by one person. The measures above are real and
  deliberate, but they haven't been reviewed by an independent expert.
- **One known dependency advisory is accepted**: a flaw in a Linux
  graphics library that appears in the dependency list because the build
  tool resolves every platform it *could* target. It is not compiled
  into the Windows app that actually ships — verified by asking the
  build tool directly.

---

## Related documents

- [SECURITY.md](../SECURITY.md) — how to report a vulnerability, what's
  in scope, supported versions.
- [privacy.md](privacy.md) — what data exists and where it lives.
- [decisions.md](decisions.md) — the full reasoning behind the
  tradeoffs above, and why alternatives were declined.
- [maintenance.md](maintenance.md) — the recurring audit checklist.
