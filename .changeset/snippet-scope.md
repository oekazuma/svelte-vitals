---
'svelte-vitals': patch
---

A `{#snippet}` handed to a component is no longer taken for the prop or snippet of the same name rendered outside that component. With `<Card>{#snippet children()}…{/snippet}</Card>{@render children()}` in a layout, the card's images and headings were placed where the layout renders its page, which changed what `performance/lcp-image` and `seo/heading-level-skip` compared. A file's own snippet named `children` is no longer taken for the page either.
