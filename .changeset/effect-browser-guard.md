---
'svelte-vitals': minor
---

New rule `correctness/effect-browser-guard` (info): reports an `if` inside an `$effect` or `$effect.pre` that checks `browser` from `$app/environment` (or `$app/env`), `typeof window` or `typeof document`. An effect runs only in the browser, so the check does nothing, and code written for the server there never runs.
