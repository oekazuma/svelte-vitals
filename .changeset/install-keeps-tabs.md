---
'svelte-vitals': patch
---

`svelte-vitals install` keeps tab indentation when it edits `vite.config` and `hooks.server`. It used to rewrite each leading tab as four. The imports it adds have no semicolons when the file has none.
