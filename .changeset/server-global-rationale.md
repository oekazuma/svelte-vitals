---
'svelte-vitals': patch
---

`correctness/server-browser-global`'s rationale, shown by `svelte-vitals explain` and in the installed skill's rule digest, no longer says every read "crashes SSR". Reads in server `load` functions, actions, endpoints and hooks fail requests that never render a page, and a read at the top level of `hooks.server.ts` or in its `init` hook stops the server from starting; the rationale and the rule page now say so. The rule page also notes that Node defines `navigator` and `localStorage` differently from a browser, and that a `handle` built with `sequence(…)` is not checked. No finding, message or suppression key changes.
