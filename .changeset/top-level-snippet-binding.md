---
'svelte-vitals': patch
---

`correctness/instance-browser-global` and `correctness/server-browser-global` read a snippet declared at the top level of a component's template as the component's own binding. `const parts = [{ body: history }]` beside `{#snippet history()}` no longer reports `history` as the browser global. `<script module>` sees such a snippet only when it reads nothing from `<script>` but its imports, and no store, since only then does the compiler move it to module scope. A snippet nested in a block is visible only inside that block, so a script read of its name is still reported.
