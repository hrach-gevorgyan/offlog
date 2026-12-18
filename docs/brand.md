# Offlog — Brand Book

The reference for anything public-facing: README, website, store listing,
social posts. Section 10 covers who may use the name and icon.

## 1. Name

**Offlog** = **off** (the cloud; nothing runs through a server Offlog
operates) + **log** (the app keeps a real history of every change).

- Explainer line: *"Offlog: off the cloud, still logged."*
- Pronounced "off-log", not "AWF-logue".

## 2. Mission

See [decisions.md](decisions.md)'s opening manifesto. Not restated here.

## 3. Personality

The quietly competent friend, not the one performing enthusiasm.

- **Calm, not urgent.** No countdowns, no "act now", no anxiety badges.
- **Plain, not clever.** Say what a feature does in one clause. No puns
  about the product (the explainer line is the one exception).
- **Confident, not defensive.** No comparing against competitors.
- **Honest.** Limitations (unsigned installers, no iOS, sync only on your
  own network) are stated with the real reason, never buried.

Words to reach for: plain, direct, calm, honest, unhurried, small, personal.

## 4. Voice rules

- **Say what Offlog is, not what it beats.** Don't name Trello, Notion,
  ClickUp, Jira or other products in public copy (fine in decisions.md's
  internal reasoning). The website's one comparison, the "Different by
  design" table, names no product: it compares Offlog with "a typical
  cloud app" on what differs in kind (where tasks live, account, who can
  read them, price), and keeps the rows where a cloud app wins (sync away
  from home, iPhone and Mac, sharing).
- **No hype words**: revolutionary, game-changing, seamless, powerful,
  effortless, unlock, supercharge, all-in-one, next-level, disruptive,
  enterprise-grade. State the fact ("syncs over your own Wi-Fi", not
  "seamless sync").
- **"No account, no cloud, no subscription" is the selling point**, not a
  caveat at the end of a sentence.
- **Limitations get the real reason**, as README's Get it section does.
- **Short sentences.** A sentence that needs a semicolon is two sentences.
- Public copy follows the same naming, spelling and error rules as the app
  (§8).

| Context | Don't | Do |
|---|---|---|
| Hero | "Supercharge your productivity with seamless cross-device sync!" | "Your tasks. Your devices. Nobody else's." |
| Store listing | "The all-in-one task manager that finally does it all." | "A task manager with no account, no cloud, no subscription." |
| Feature | "Powerful Kanban boards unlock your team's full potential." | "Board, List and Agenda views — pick whichever fits how you think." |
| Limitation | *(omitted)* | "Your OS will warn you before installing — this is expected. Here's why: [reason]." |

## 5. Who it's for

**For:** one person who wants a task manager without signing up for
anything; optionally a small trusted group (a family, one office) on the
same network.

**Not for, and copy must never imply it:** remote teams needing central
admin, per-user permissions or audit trails, or multi-device sync without
a PC (decisions.md's mesh-sync entry).

## 6. Visual identity

### Color

One accent only:

| | Light | Dark |
|---|---|---|
| Accent | `#575FCA` | `#8590E5` |

Every other color lives in [tech.md](tech.md)'s Theme System table; don't
copy them here. The phone hero's `--hero-base` is the light accent and
deepens to `#373D81` in dark. Changing either touches native files listed
in CLAUDE.md's Theming rules.

For public material:

- No second "marketing" accent.
- Danger and success colors are functional, never decoration.
- Every asset works on both light and dark backgrounds.
- Use only the app's own visual language (glass panels, soft shadows,
  accent glow): no invented gradients or effects.
- A number that changes (commits, version, downloads) goes in a live
  shields.io or GitHub badge, never in prose.
- Badges with a free color use `575FCA`. Badges whose color belongs to a
  service or logo (GitHub CI, Svelte orange) are left alone.

### Typography

**Hanken Grotesk**, the app's typeface
(`offlog-app/public/fonts/HankenGrotesk-variable.woff2`), on all public
material. No second display or code face. Headlines bold/semibold in
sentence case; body regular.

### Icon and mark

- **Master:** `offlog-app/resources/source-logo.svg`.
  `resources/generate-icons.cjs` exports the Android launcher and
  notification icons and `public/icon-512.png`; `generate-splash.cjs` the
  legacy Android splash images; `generate-installer-art.cjs` the Windows
  installer sidebar. The icon scripts need `npm i --no-save sharp` in
  `offlog-app/` first (not a dependency); the installer art uses headless
  Edge instead. `offlog-desktop/src-tauri/icons/` holds the desktop sizes
  (32/128/128@2x, `icon.png`, `.ico`, `.icns`).
- **No wordmark exists.** For a lockup, put the icon at a fixed height with
  "Offlog" in Hanken Grotesk semibold to its right. A new wordmark is its
  own decision first.
- **Clear space:** at least the icon's width on all sides.
- **Minimum size:** 24px on screen, 32px preferred.
- **In-app** the mark may be drawn in one theme ink (phone Home's watermark
  in `--accent`, empty screens' logo line). That is not a recolor.
- **Don't** recolor it, add a shadow, glow or outline, put it on a
  background that isn't a tech.md background token, or stretch it.

### Imagery

- No stock photography. Only real screenshots from a real build (no
  mockups, no Lorem Ipsum), in light and dark where relevant.
- If an illustration is ever needed: flat, single-accent line work.

**Screenshots in the repo.** `docs/images/` holds README's banner
(`readme-banner.png`), its desktop captures (Dashboard, Board in light and
dark, List, Focus, task detail, search) and three phone captures (Home,
Today, a task). Retake them, and the site's, after any visible change
(sizes in tech.md's Website section).

## 7. What to lead with

1. **Ownership** — your data stays on your devices. No account, no cloud.
2. **Free, always** — no paywalled feature, no subscription, no nag screen.
3. **It just works** — pairs by scanning a code and syncs over Wi-Fi; no
   server to configure, no IP address to type.
4. **Built for one person** — the §5 scope, stated as focus, not apology.

## 8. Naming, spelling, errors

- Feature names are plain nouns, the same on both apps: Board, List,
  Agenda, Focus, Quick Add, History, Recycle bin, Fields, the Android
  "Quick actions" and "Today" widgets. Phone tabs: Home, Today, Agenda, Search. Desktop
  overview: Dashboard.
- A task is never a card ("Add task", not "Add card"; Quick Add is the
  feature, "Add task" is what its buttons say). A task's stage is its
  Status, never a column.
- One name per thing. A playful name only if it's instantly clear without
  explanation.
- American spelling (Color, Canceled, Organize).
- Dates day first, in English, same on both apps: "Wed 30 Sep", "30 Sep",
  year only when not this year (`fmtDay` in `utils.ts`). Month titles
  "October 2026".
- Errors: "Could not [do X]. Please try again." Never "Failed to …". When a
  retry won't help, say what will ("Check that Wi-Fi is on and try again").

## 9. Do / don't

| Do | Don't |
|---|---|
| "No account, no cloud, no subscription" | "Revolutionary offline-first productivity" |
| State the real reason for a limitation | Bury or omit it |
| One accent (indigo), both themes | A second marketing color |
| Hanken Grotesk everywhere | A second display typeface |
| Real app screenshots | Stock photos or mockups |
| "Built for one person" as a feature | Implying team-admin capability |

## 10. Trademark — the name/icon/tagline are reserved separately from the code

The MIT license covers the **source code only**, not the "Offlog" name,
wordmark, tagline or icon (decisions.md's brand-reservation entry explains
why).

- **Forks must rename.** Fork, modify and redistribute the code under MIT,
  commercially too, but not as "Offlog", with the icon, or with "Off the
  cloud, still logged."
- **Reserved by first use.** No registered trademark; common-law rights
  from dated use, recorded in this file's history and the repo's commits
  and release tags.
- **Domains:** offlog.io is the official site; offlog.co is owned and
  forwards to it. Nothing official lives elsewhere.
- **Fine without asking:** naming Offlog in an article, comparison or
  "built with" note; redistributing an official release unmodified.
- **Ask first:** the name or icon on a fork, competing product,
  merchandise, or anything that could look official or endorsed.
- Questions go through [privacy.md](privacy.md#contact) (a GitHub issue, or
  the email there for private matters).

## 11. Not here on purpose

No press-kit boilerplate, and no guidelines for things that don't exist yet
(merch, social icon set, video, a wordmark). Add them when something real
needs them.
