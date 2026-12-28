---
'svelte-vitals': patch
---

The `improve-svelte` skill now says which of a project's own commands it may run. On a project you already run, it may use the typecheck and lint scripts or read pages from the dev server to confirm a finding, but not build, test, seed, migration or deploy scripts. On a checkout you only want inspected, it runs none of the checkout's code and scans it from outside.
