**What does this change and why?**

**Checklist** (from `offlog-app/`; judge each by its exit code)
- [ ] `npm run build` (zero Svelte warnings), `npm run check` and `npm test` pass
- [ ] `npx cap sync android`, if this touches TypeScript, Vite, Capacitor or Tauri
- [ ] `npm run version:check`, if this touches a version source
- [ ] Every new task-mutating call site has `try/catch` + `showError()`
- [ ] UI changes checked in light and dark, desktop layout and phone width
- [ ] The `docs/` file this change touches is updated (see CLAUDE.md's Docs table)
