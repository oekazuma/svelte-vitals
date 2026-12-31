---
'@svelte-vitals/core': minor
'svelte-vitals': minor
'@svelte-vitals/vite': minor
---

New rule `correctness/derived-function` (warning): reports a function passed to `$derived`, as in `const valid = $derived(() => name.length > 0)`. `$derived` takes an expression, so `valid` is the function: `{#if valid}` is always true and `{valid}` prints its source. When every read calls it (`valid()`), the value is right but `$derived` keeps nothing, and the finding is `info`. Pass the function to `$derived.by` and read the name without calling it.
