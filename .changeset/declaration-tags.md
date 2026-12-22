---
'svelte-vitals': patch
---

`{const …}` and `{let …}` tags (Svelte 5.56) are now read like the script's own declarations in two places where they were missed:

- `{const C = Heading}<C />` renders `Heading`, as `{@const C = Heading}` already did. A page whose `<h1>` or `<title>` came from such a component was reported as having none. A `{let C = …}` is followed only when it holds `$derived`, as in the script.
- `correctness/unmutated-state`, `correctness/nonreactive-builtin-state` and `performance/state-raw` report a `$state` declared by a tag, and `correctness/stale-prop-derivation` reports a tag that copies a prop without `$derived`. A tag is told apart from a script variable, or a tag of another block, with the same name.

A suppression already recorded for one of these rules in a file also covers the new findings in that file.

Two readings of the bindings around them are corrected, for the script's declarations too. The list and the `{:else}` of an `{#each}`, the pending branch of an `{#await}` and the attributes next to a `let:` directive no longer see the names the block or directive binds, and `{:then}` and `{:catch}` each see only their own. A component in a `let` that holds `$derived` is no longer followed when the template assigns it, by destructuring or `bind:` included.

Two more writes and loads are read correctly, in the script too. An assignment through a type assertion (`(n as number) = 1`) counts as a write, so `correctness/unmutated-state` no longer calls such a state constant. Two functions that each load a component into a local of the same name (`const m = await import('./A.svelte')`) are told apart, and an assignment to a function's own variable no longer counts as one to the script's `let` of that name.

A component that renders only in the browser, one loaded with `import()` included, and may take its heading level from a prop (`<C tag="h1" />`), or is listed in `metaComponents`, no longer counts as a heading or as head tags the server renders, when the component cannot be read. A `let` that a function fills with `import()` is also followed to the component it starts with, which is what the server renders.

A component tag whose name an `{#each}`, a snippet parameter or another block binds is no longer taken for the import of that name.
