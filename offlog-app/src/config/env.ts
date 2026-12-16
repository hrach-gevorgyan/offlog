// Credentials for local development come from .env.local (git-ignored via
// *.local); nothing here reaches a build.

// Vite loads `.env.local` for EVERY build mode, not just `npm run dev`, so
// without this `import.meta.env.DEV` gate a developer's own sync URL and
// credentials would be compiled into production bundles (and from there into
// the shipped APK/installer). `import.meta.env.DEV` is statically known at
// build time, so gating on it lets the minifier dead-code-eliminate the
// literal secret values out of any non-dev build entirely.
export const envUrl = import.meta.env.DEV ? (import.meta.env.VITE_SYNC_URL as string | undefined) : undefined;
export const envUser = import.meta.env.DEV ? (import.meta.env.VITE_SYNC_USER as string | undefined) : undefined;
export const envPass = import.meta.env.DEV ? (import.meta.env.VITE_SYNC_PASS as string | undefined) : undefined;
