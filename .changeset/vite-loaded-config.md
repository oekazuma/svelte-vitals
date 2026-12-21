---
'@svelte-vitals/vite': patch
---

The Vite plugin now reads SvelteKit's options from the Vite config file that Vite loaded, so a build run with `vite build --config <file>` is checked against that file. It used to read the first `vite.config.*` of the project, which may not be in effect, for `paths.base`, the hash router, the aliases and the cross-site form check.
