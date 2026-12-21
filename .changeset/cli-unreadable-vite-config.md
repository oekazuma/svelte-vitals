---
'svelte-vitals': patch
---

When the first `vite.config.*` exists but cannot be read, the CLI no longer reads SvelteKit's options from `svelte.config` either, since the `sveltekit()` options in the Vite config would take precedence. `paths.base`, the hash router, the aliases and the cross-site form check are then left unread.
