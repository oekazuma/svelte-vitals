---
'svelte-vitals': patch
---

A `{@render name()}` is now matched with the `{#snippet name()}` in its scope, as Svelte does, instead of the first one of that name in the file.

- With `<Card>{#snippet children()}…{/snippet}</Card>{@render children()}` in a layout, the card's images and headings were placed where the layout renders its page. Findings of `performance/lcp-image`, `seo/heading-level-skip`, `seo/single-h1` and the landmark rules can appear or disappear there.
- A file's own snippet named `children`, or a snippet parameter or `{#each}` item of that name, is no longer taken for the page.
- A snippet that only other snippets render, such as one called from a recursive snippet handed to a component, is read once and in its place.
