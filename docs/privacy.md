# Offlog — Privacy Policy

*Last updated: 2026-12-17*

**Who this policy is from.** Offlog is developed and published by
**Hrach Gevorgyan**, an individual developer, as a free and open-source
personal project. No company, legal entity or third party is involved in
its development or distribution. This page exists because app stores
(Google Play, and desktop channels that ask) require one, not because
Offlog collects anything that needs disclosing.

## The short version

Offlog collects nothing. No account, no analytics, no telemetry, no crash
reporting, no advertising, and no data sent to the developer or to any
third party, ever. Everything you enter stays on your own devices, and
goes only to a sync server you run, if you set one up. One thing is
outside Offlog's control: on Windows, Microsoft's WebView2 engine, which
draws the app, sends Microsoft the diagnostic data your Windows settings
allow (see the table below). Its crash reports Offlog keeps on your PC.

Both apps show a short version of this page (phone: Settings → Advanced →
Privacy; desktop: Settings → Privacy) with a link back here, covering what
stays private and the limits from [security.md](security.md)'s "What
Offlog does not protect against". The two are kept in step.

This page covers *what data exists and where*. How it is protected, and
the limits of each protection, is in [security.md](security.md).

## What data exists, and where it lives

| Data | Where it goes |
|---|---|
| **Your tasks, projects and everything you create** | The app's own database on your device. Nothing is uploaded by default; the developer never has access. |
| **Sync between your own devices** (optional) | Only to a server *you* run: the Windows app's built-in one over your local network, or your own server at the address you give. Nothing syncs to another device until you pair one or enter a server address. The desktop app syncs with its own built-in server on the same PC from the start, which never leaves the machine. No Offlog-operated server exists. |
| **Automatic backups** (on by default; can be turned off) | About once a day, newest seven kept, in the app's private storage on your device. Never uploaded by Offlog. Android's cloud backup is switched off for Offlog. On Windows they sit in your profile's AppData\\Roaming folder, which some workplaces copy to their own server. |
| **Files you share** (backup, CSV, attachment, phone) | Written to the app's private cache for the share sheet; the next share replaces it. |
| **Device name** | Read once from your device (Android's device name or model; Windows' computer name) to tell devices apart in sync and History; you can change it. Stored with your data, so it goes only where your data goes. The PC app also announces its name on your local network so your phone can find it. |
| **Camera** (Android) | Used only if you tap Scan to pair with your PC. The QR code is read on the phone itself; no picture is kept or sent. Typing the code works without it. |
| **Reminders** | Scheduled and shown on the device by your system's notifications. Nothing goes through a server. |
| **Update checks** (Windows app only; on by default, can be turned off in Settings → Advanced) | Ask GitHub, where releases are published, whether a newer version exists. GitHub sees your IP address, as with any web request, but none of your data. The Android app has no update check of its own; it updates through a newer APK or the Play Store. |
| **Links** ("Full privacy policy", "Source code", "Report a bug or idea", "How-to guide") | Open GitHub, or the guide on offlog.io, in your browser only when you tap them. A web address in your own notes also opens in your browser only when you tap it. The feedback email address is only copied for your own mail app; Offlog sends nothing. |
| **Installing on Windows** | Offlog shows itself with Windows' own WebView2. On a PC without it, the installer downloads it from Microsoft. |
| **WebView2 crash and diagnostic data** (Windows app only) | WebView2 is part of Windows, not Offlog. Offlog turns on WebView2's own crash reporting, so a crash report stays on your PC, in Offlog's folder, instead of going to Microsoft. WebView2 still sends Microsoft diagnostic data as your Windows **Settings → Privacy & security → Diagnostics & feedback → Diagnostic data** setting allows, and some required data regardless; no app can change that. Offlog itself sends none of it and receives none of it. See Microsoft's [Data and privacy in WebView2](https://learn.microsoft.com/microsoft-edge/webview2/concepts/data-privacy). |

**What a sync server holds.** With the Offlog PC app, what your devices
send is end-to-end encrypted, so the server stores only scrambled data plus
sizes and timing. A server you set up by hand, or a PC app from before
encryption, receives it readable.

## What Offlog does *not* do

- No account or sign-up, so no account data.
- No analytics or usage tracking.
- No crash or error reports sent anywhere. **Copy diagnostics** (Settings →
  Advanced) puts versions, counts, recent errors and the end of Offlog's log
  into text you can paste into a report yourself, never your tasks, notes,
  passwords or server address; nothing is sent unless you send it.
- No advertising or advertising SDKs.
- No data sold, shared or disclosed to anyone; none is collected.

## Permissions the app requests, and why

On Android:

- **Internet and local network** (internet, Wi-Fi state, network state,
  Wi-Fi multicast, local network access): only to find and connect to the
  sync server you set up.
- **Notifications, promoted notifications, exact alarms, start after
  reboot, wake lock**: only to show your reminders on time, and Focus on
  the lock screen if you turn it on.
- **Biometric / fingerprint**: only for App Lock's optional fingerprint or
  face unlock.
- **Camera**: only to scan the pairing QR code, asked for when you tap
  Scan. On Android 13 and newer it is given back when the app closes.

Offlog requests no storage, location, contacts or accounts permission. It
reads and writes only its own private storage; exporting a file goes
through the system's share sheet or save dialog, where you choose the
destination.

No permission is used to collect data for the developer; each exists only
to make a feature work on your own device.

## Children's privacy

Offlog collects no personal information from anyone of any age, so it
collects none from children.

## Google Play Data safety

The Play Store listing's **Data safety** section must match this policy:
no data collected, no data shared, no data types declared. If this policy
changes, that form is updated in the same pass.

## The website

offlog.io is a static page served by GitHub Pages (offlog.co forwards to
it). It sets no cookies, runs no analytics and loads nothing from other
sites: its font, images and script are its own files. GitHub, as the host,
keeps ordinary server logs such as IP addresses under
[GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement);
Offlog never sees them.

## Changes to this policy

If a change to the app changes anything above, this page is updated along
with its date. Offlog's design rules out accounts and telemetry for good
(see [decisions.md](decisions.md)), so no change is planned that would make
it meaningfully different.

## Contact

Questions about this policy can be raised publicly via
[GitHub Issues](https://github.com/hrach-gevorgyan/offlog/issues), or
privately by email to **hrach.gevorgyan@yandex.com**.
