---
'@svelte-vitals/core': minor
'svelte-vitals': minor
'@svelte-vitals/vite': minor
---

New rule `correctness/pattern-quantifier` (warning): reports a `pattern` such as `[0-9]{6}` on an `<input>` or a component. Svelte reads `{6}` as an expression, so the browser gets `[0-9]6` and rejects the values the field asks for. Write it as a string in braces, `pattern={'[0-9]{6}'}`.
