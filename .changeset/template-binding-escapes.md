---
'svelte-vitals': patch
---

`correctness/unmutated-state`, `performance/state-raw` and `correctness/stale-prop-derivation` no longer read a template binding as the script name it shadows. An `{#each}` item, an `{#await}` value, a snippet parameter or an arrow function's parameter that takes the name of a state, or of a script local holding it, no longer counts as handing that state out when it is passed to a component, bound or given to a directive (`{#each xs as s}<Child item={s} />`, `bind:value={s.n}`, `use:act={s}`), so a state that is otherwise left untouched is now reported.

A nested `{#each}` over an item's member is still not followed, so a nested item handed out there does not keep the outer state from being reported. This now holds when the nested item reuses the outer item's name too (`{#each s as item}{#each item.kids as item}<Child {item} />{/each}{/each}`), as it already did for a new name.
