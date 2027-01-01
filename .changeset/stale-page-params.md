---
'@svelte-vitals/core': minor
'svelte-vitals': minor
'@svelte-vitals/vite': minor
---

New rule `correctness/stale-page-params` (info): reports a value that a page or a layout computes from `page.params` once. SvelteKit keeps the component when only a route parameter changes, so the value still belongs to the first page.
