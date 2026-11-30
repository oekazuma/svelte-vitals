---
'svelte-vitals': patch
---

`correctness/unmutated-state`, `performance/state-raw` and `correctness/stale-prop-derivation` no longer read a template binding as the script name it shadows. An `{#each}` item, an `{#await}` value, a snippet parameter or an arrow function's parameter that takes the name of a state, or of a script local holding it, no longer counts as handing that state out when it is passed to a component, bound or given to a directive (`{#each xs as s}<Child item={s} />`, `bind:value={s.n}`, `use:act={s}`), so a state that is otherwise left untouched is now reported. A component's `let:` no longer hides the state from a child with a `slot` attribute, which it does not reach.

An `{#each}` item handed only to a directive, and a nested `{#each}` over an item's member, are still not followed, so neither keeps the state from being reported. This now holds when the item reuses the state's or the outer item's name too (`{#each s as s}<div use:act={s}></div>{/each}`, `{#each s as item}{#each item.kids as item}<Child {item} />{/each}{/each}`), as it already did for a new name.
