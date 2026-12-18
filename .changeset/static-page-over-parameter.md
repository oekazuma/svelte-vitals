---
'@svelte-vitals/vite': patch
---

The Vite plugin no longer skips a prerendered page because a route with a parameter and `ssr = false` can match its path too. With `ssr = false` in `src/routes/docs/[slug]`, the page `src/routes/docs/intro` was skipped as an app shell. SvelteKit renders it from its own route, so it is now checked, and the build can report findings for it that were hidden before.
