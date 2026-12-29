---
'@svelte-vitals/core': patch
'svelte-vitals': patch
'@svelte-vitals/vite': patch
---

A child in a named slot is read outside the `let:` directives and `{@const}` tags of the component around it, as Svelte compiles it. In `<List let:items><button slot="footer" onclick={() => items.push(1)}>`, the button writes to the component's own `items`, so `correctness/unmutated-state` no longer reports that `$state` as never mutated, and `correctness/nonreactive-builtin-state` sees a write to a `Map` or `Set` there. The attributes of an element that has a `slot` attribute now see that element's own `let:`, so in `<button slot="footer" let:items onclick={() => items.add(1)}>` the write is no longer taken for one to the component's own `items`.
