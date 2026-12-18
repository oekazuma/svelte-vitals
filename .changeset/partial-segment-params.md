---
'svelte-vitals': patch
'@svelte-vitals/vite': patch
---

A `[...rest]` or `[[optional]]` parameter that is only part of a directory name is now matched the way SvelteKit matches it.

- The Vite plugin recognises `/a`, `/ab` and `/a/b/c` as pages of `src/routes/a[...b]`, and `/a` and `/ab` as pages of `src/routes/a[[b]]`. Such a route with `ssr = false` is now treated as the app shell it is, instead of being reported as a page without a title or an `<h1>`.
- The CLI no longer takes a comparison of `page.url.pathname` with a one-segment template literal (`/${id}`) as certainly true on `src/routes/a[...b]`, whose path can have several segments.
