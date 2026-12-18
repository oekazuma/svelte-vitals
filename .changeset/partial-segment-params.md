---
'svelte-vitals': patch
'@svelte-vitals/vite': patch
---

Two checks now match a parameter that is only part of a directory name (`a[...b]`, `a[[b]]`) as SvelteKit does.

- The Vite plugin recognises `/a` and `/a/b/c`, as well as `/ab`, as pages of `src/routes/a[...b]`, and `/a` and `/ab` as pages of `src/routes/a[[b]]`. Such a route with `ssr = false` is now treated as the app shell it is, instead of being reported as a page without a title or an `<h1>`. One with `ssr = true` below a layout with `ssr = false` is now analyzed.
- The CLI no longer takes a comparison of `page.url.pathname` with a one-segment template literal (`/${id}`) as certainly true on a route whose segment holds more than the parameter, such as `src/routes/a[b]` or `src/routes/a[...b]`. A layout's `<h1>` shown when the two differ was then reported as missing.
