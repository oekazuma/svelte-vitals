---
'@svelte-vitals/core': minor
'svelte-vitals': minor
'@svelte-vitals/vite': minor
---

New rule `correctness/misused-fail` (warning): reports a `fail()` that never reaches the form. Without `return` it does nothing and the code below still runs, which lets a request past a permission check. Thrown, or returned from a server `load`, it becomes a 500 error.
