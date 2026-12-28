---
'svelte-vitals': patch
---

Under GitHub Actions, the `github` reporter prints the note about routes that `a11y/no-missing-id-ref` skipped as a `::notice` instead of a `::warning`, so a project with such a route no longer gets a warning annotation on every pull request. Other warnings, such as a rule that crashed or a config problem, stay `::warning`.
