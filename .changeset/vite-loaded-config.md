---
'@svelte-vitals/vite': patch
---

The Vite plugin's build pass now reads SvelteKit's options from the Vite config file that Vite loaded, so a build run with `vite build --config <file>` is checked against that file. The live dashboard still reads the first `vite.config.*`, as the CLI does. It used to read the first `vite.config.*` of the project, which may not be in effect, for `paths.base`, the hash router, the aliases and the cross-site form check.
