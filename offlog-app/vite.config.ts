import { MARK_PATHS } from './src/lib/shared/mark.ts';
import { createLogger, defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// Defense-in-depth against the {@html} sinks elsewhere in the app (all
// currently escape untrusted text, but a CSP means a future bug in one of
// those doesn't also hand an injected script a path to an external
// origin). Mirrors offlog-desktop's tauri.conf.json CSP -- connect-src
// stays open to any LAN host since the sync server address is
// user-configured, and img-src needs blob: for attachment thumbnails
// (URL.createObjectURL()). build-only: Vite's dev server relies on
// techniques (inline module eval, its own HMR websocket) a CSP this
// strict would break, and the dev server is never what ships.
// frame-ancestors is deliberately absent here: the CSP spec only honors it
// via a real HTTP header, never a <meta> tag -- Tauri desktop already
// enforces the equivalent through tauri.conf.json's own header-based CSP,
// so the meta version was a pure no-op that only produced a console
// warning on every launch.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; font-src 'self'; connect-src 'self' http://*:* https://*:*; object-src 'none'; base-uri 'self'; form-action 'self'"

// The launch cover's mark comes from the same paths the app draws, so the two
// can never drift (index.html's <!--launch-cover-->).
function launchCoverPlugin(): Plugin {
  return {
    name: 'launch-cover',
    transformIndexHtml(html) {
      const svg = `<svg viewBox="0 0 1024 1024">${MARK_PATHS.map(d => `<path d="${d}"/>`).join('')}</svg>`;
      return html.replace('<!--launch-cover-->', `<div id="launch" aria-hidden="true">${svg}</div>`);
    },
  };
}

function cspPlugin(): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
    },
  }
}

// CI fails on any of Vite's own warnings too (svelte.config.js has Svelte's).
const logger = createLogger(), say = logger.warn;
logger.warn = logger.warnOnce = (message, options) => {
  // pouchdb-utils names Node's "events" in code the app never reaches (the
  // UMD PouchDB has its own), so the empty stand-in Vite puts there is right.
  if (message.includes('Module "events" has been externalized') && message.includes('pouchdb-utils')) return;
  if (process.env.CI) throw new Error(`Build warning: ${message}`);
  say(message, options);
};

export default defineConfig({
  customLogger: logger,
  plugins: [svelte(), launchCoverPlugin(), cspPlugin()],
  base: './',
  // quickadd.html is Quick Add's small window in the Windows app. Rolldown's
  // timing check warns when a slow CI machine builds slowly; with warnings
  // failing CI that is a random failure, not a code problem.
  build: { rollupOptions: { input: ['index.html', 'quickadd.html'], checks: { bundlerTimings: false } } },
})
