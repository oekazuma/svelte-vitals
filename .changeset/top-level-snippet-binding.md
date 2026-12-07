---
'svelte-vitals': patch
---

`correctness/instance-browser-global` and `correctness/server-browser-global` read a snippet declared at the top level of a component's template as the component's own binding, which both its `<script>` and its `<script module>` can reference. `const parts = [{ body: history }]` beside `{#snippet history()}` no longer reports `history` as the browser global. A snippet nested in a block is visible only inside that block, so a script read of its name is still reported.
