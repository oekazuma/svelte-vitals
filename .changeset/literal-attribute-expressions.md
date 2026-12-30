---
'@svelte-vitals/core': minor
'svelte-vitals': minor
'@svelte-vitals/vite': minor
---

An attribute whose value is one string, number or template literal in braces is read like the plain attribute: `tabindex={5}`, `pattern={'[0-9]{6}'}`, `<option value={0}>`, `alt={''}`, ``id={`main`}``. These used to count as unknown, so a rule stayed silent about them, or took `rel={'canonical'}` for a missing canonical link. The same goes for the props of a component. Values that have to be computed are still left alone, and so are `true`, `false`, `null`, and a `0` or `''` on `autofocus`, `autoplay` and `required`.

Rules that judge attribute values can report more on existing code, mostly `a11y/pattern-title` and `a11y/placeholder-label-option`. A suppression already recorded for such a rule in a component covers these findings too.
