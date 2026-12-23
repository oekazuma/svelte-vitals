---
'@svelte-vitals/vite': patch
'@svelte-vitals/core': patch
---

`vite build` now judges the SvelteKit options the build runs with instead of reading them from the config source, on SvelteKit 2.62 and later. `paths.base`, the hash router, the import aliases and the `csrf` options are known there when they are computed, come from a function, or are passed to `sveltekit({ … })` in an inline Vite config. A `csrf` check that is on in the build is no longer reported because of a literal in the source, and a link that already starts with a computed base is no longer reported. A base the config computes still counts when it is empty in this build. The CLI and the live dashboard read the source as before.

Findings of the import rules that a newly known alias brings can already be suppressed in a project that has an entry for that rule and file.
