---
'svelte-vitals': minor
---

New rule `correctness/async-onmount-cleanup` (warning): reports a function returned from an `async` callback passed to `onMount`. Svelte calls only a function the callback returns directly, so the cleanup never runs and its listeners and timers stay behind.
