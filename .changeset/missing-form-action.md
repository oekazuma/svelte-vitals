---
'@svelte-vitals/core': minor
'svelte-vitals': minor
'@svelte-vitals/vite': minor
---

New rule `correctness/missing-form-action` (warning): reports a form, or a button with `formaction`, that posts to an action its page does not have, as in `<form method="POST" action="?/create">` next to a `+page.server.ts` without `create`. Submitting it answers 404, or 405 when the page has no actions. It also reports `?/default`, which SvelteKit refuses even when the page has a default action.
