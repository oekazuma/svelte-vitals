---
'svelte-vitals': minor
---

New rule `correctness/swallowed-throw` (warning): reports a `redirect()` or `error()` called in a `try` whose `catch` does not pass it on. Both work by throwing, so the `catch` takes the throw: the redirect does not happen, or the visitor gets another status. A `catch` that rethrows, checks `isRedirect` / `isHttpError`, or hands what it caught to a helper is not reported, and neither is an `error()` with a status of 500 or more.
