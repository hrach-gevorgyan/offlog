/** @type {import("@sveltejs/vite-plugin-svelte").SvelteConfig} */
export default {
  // CI fails on any compiler warning: the build must stay warning-free.
  onwarn(warning, handler) {
    if (process.env.CI) throw new Error(`Svelte warning (${warning.code}) in ${warning.filename}: ${warning.message}`);
    handler(warning);
  },
}
