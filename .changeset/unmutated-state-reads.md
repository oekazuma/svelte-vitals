---
'@svelte-vitals/core': minor
'svelte-vitals': minor
'@svelte-vitals/vite': minor
---

`correctness/unmutated-state` now reports a `$state` that the component only reads through methods such as `includes`, `has`, `split`, `trim` or `getHours`. Before, any method call on the state counted as a possible write. Methods that return an element, such as `find`, `filter` or `at`, still count, because the element can be written through.

If you have recorded suppressions for this rule, they can already cover these findings in the same file.
