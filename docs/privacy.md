# Offlog — Privacy Policy

*Last updated: 2026-11-30*

This page meets app-store requirements (Google Play, and Windows/desktop
channels that ask for one) honestly — not because Offlog collects anything
that needs disclosing.

**Who this policy is from.** Offlog is developed and published by
**Hrach Gevorgyan**, an individual developer, as a free and open-source
personal project. No company, legal entity or third party is involved in
its development or distribution.

## The short version

Offlog collects nothing. No account, no analytics, no telemetry, no
crash reporting, no advertising, no data sent to the developer or to
any third party, ever. Everything you enter into the app stays on your
own device(s).

Both apps show a short version of this page (phone: Settings → Advanced →
Privacy; desktop: Settings → Privacy) with a link back here: what stays
private, and the limits to know from [security.md](security.md)'s "What
Offlog does not protect against". The two are kept in step.

This page covers *what data exists and where*. How it is protected — the
pairing handshake, App Lock, where the sync password is stored, and the
limits of each — is in [security.md](security.md).

## What data exists, and where it lives

- **Your tasks, projects, and everything else you create** are stored
  locally in the app's own database (PouchDB) on your device. The
  developer never has access to them; nothing is uploaded anywhere by
  default.
- **Sync between your own devices** (e.g. phone and PC) is optional:
  nothing syncs to another device until you pair one or enter a server
  address. (The desktop app replicates to its own built-in server on the
  same PC from the start; that never leaves the machine.) Sync connects
  directly to a server *you* run — the Windows desktop app (built in) over
  your local network (Wi-Fi), or your own self-hosted server at the
  address you give. No Offlog-operated server exists, is involved, or ever
  sees your data, so there is nothing for the developer to collect. What
  your devices send is end-to-end encrypted, so the server stores only
  scrambled data plus sizes and timing; a server you set up by hand, or
  an older PC app, receives it readable.
- **Automatic backups** (on by default; can be turned off) are written
  about once a day, keeping the last seven, only to the app's private
  storage on your device — never uploaded. Android's own cloud backup of
  app data is switched off for Offlog.
- **Shared exports.** A backup, CSV or attachment you share from the
  phone is written to the app's private cache for the share sheet; the
  next share replaces it, so at most one such copy stays there.
- **Device name.** To tell your devices apart in sync and History, the
  app reads your device's name (Android's device name or model; Windows'
  computer name) once; you can change it. It is stored with your data and
  goes only where your data goes: your own devices or server.
- **The camera** (Android) is used only if you tap Scan to pair with your
  PC. The app looks for the QR code on the phone itself; no picture is kept
  or sent anywhere, and typing the code works without it.
- **Reminders** are scheduled and shown on-device by your OS's
  notification system; nothing goes through a server.
- **Update checks** (Windows desktop app only; on by default, can be
  turned off in Settings) ask GitHub, where releases are published,
  whether a newer version exists. The request reaches GitHub with your IP
  address, like any web request, but carries none of your data. The
  Android app makes no update check of its own; you update it by
  installing a newer APK, or through the Play Store once it is listed there.
- **Links** such as "Full privacy policy", "Source code" or "Report a bug
  or idea" open GitHub in your browser only when you tap them. The
  feedback email address is only copied for you to use in your own mail
  app; Offlog sends nothing.

## What Offlog does *not* do

- No account or sign-up of any kind, so no account data to store.
- No analytics or usage tracking.
- No crash/error reporting sent anywhere.
- No advertising or advertising SDKs.
- No data sold, shared or disclosed to any third party — none is ever
  collected.

## Permissions the app requests, and why

On Android:

- **Internet and local network access** (internet, Wi-Fi state, network
  state, multicast): only to discover and connect to the sync server you
  set up.
- **Notifications, exact alarms, restart after reboot, wake lock**: only
  to show reminders you've set for your own tasks on time.
- **Biometrics / fingerprint**: only for App Lock's optional fingerprint
  or face unlock.
- **Vibration**: haptic feedback.

Offlog requests no storage permission. It reads and writes only its own
private app storage; exporting a file goes through the system's share
sheet or save dialog, where you choose the destination.

No permission is ever used to collect data for the developer; each exists
only to make a feature you use work on your own device.

## Children's privacy

Offlog collects no personal information from anyone, of any age, so it
does not knowingly collect any from children; there is no data-collection
mechanism that would distinguish an adult user from a child.

## Google Play Data safety

The Play Store listing's separate **Data safety** section, filled in
through the Play Console, must match this policy: no data collected, no
data shared, no data types declared. If this policy changes, that form is
updated in the same pass; the two are checked against each other.

## The website

offlog.io is a static page served by GitHub Pages (offlog.co forwards
to it). It sets no cookies, runs no analytics and loads nothing from other
sites: its font, images and script are its own files. GitHub, as the host,
keeps ordinary server logs such as IP addresses under
[GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement);
Offlog never sees them.

## Changes to this policy

If this policy changes (for example, because a new feature changes what's
described above), this page will be updated along with the "Last updated"
date. Given Offlog's design (no accounts, no telemetry, ever — see
[docs/decisions.md](decisions.md)'s manifesto), no change is planned that
would make it meaningfully different.

## Contact

Questions about this policy can be raised publicly via
[GitHub Issues](https://github.com/hrach-gevorgyan/offlog/issues), or
privately by email to **hrach.gevorgyan@yandex.com**.
