---
'@svelte-vitals/core': patch
'svelte-vitals': patch
'@svelte-vitals/vite': patch
---

Read `$derived.deep.by`, added in Svelte 5.64, as a derived value. `correctness/effect-as-onmount` no longer takes an effect that reads one for an effect that runs once. `correctness/derived-function` also reports a function passed to `$derived.deep` and points to `$derived.deep.by`. A suppression already recorded for that rule also covers these new findings at the same place.
