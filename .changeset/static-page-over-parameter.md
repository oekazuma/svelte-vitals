---
'@svelte-vitals/vite': patch
---

The Vite plugin no longer skips a prerendered page as an app shell because an `ssr = false` route with a `[param]` or `[...rest]` can match its path too. With `ssr = false` in `src/routes/docs/[slug]`, the page `src/routes/docs/intro` was skipped. SvelteKit renders it from its own route, so it is now checked, and the build can report findings for it that were hidden before. Where the `ssr = false` route has an `[[optional]]` parameter, the page is still skipped, because SvelteKit may serve that path from either route.

A directory such as `(a)(b)` or `(draft))` is now part of the path when a prerendered page is matched with its route, as in SvelteKit. Only a whole `(group)` is left out.
