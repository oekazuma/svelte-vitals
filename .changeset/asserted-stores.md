---
'@svelte-vitals/core': patch
'svelte-vitals': patch
'@svelte-vitals/vite': patch
---

`security/handler-state-write` and `security/shared-state-import` read through a type assertion around the stored value: `export const seen = new Map() as Map<string, number>` in a server module that a `load` or action writes to, and `export const counter = new Counter() as Counter` in a `.svelte.ts` module, are reported like the same line without the assertion.
