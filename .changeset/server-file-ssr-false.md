---
'svelte-vitals': patch
---

`correctness/server-browser-global` now checks a server file (`+page.server.ts`, `+layout.server.ts`, `+server.ts`, `hooks.server.ts`) that exports `ssr = false`. The file was skipped whole, yet SvelteKit always imports a server file on the server and runs its `load` and actions there, so a `window` or `localStorage` read in it still crashes with a `ReferenceError`. Only a universal `+page.ts`/`+layout.ts` with a literal `ssr = false` stays off the server, as before. Findings can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for that rule has them suppressed too.
