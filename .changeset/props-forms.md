---
'svelte-vitals': patch
---

A layout or component that reads its props through `$props() as Props`, `props.children` after `let props = $props()`, or `const { children } = props` is now followed the same way as one with `let { children } = $props()`. Findings about the first image, landmarks and headings can appear or disappear there: an image in such a layout's footer was reported by `performance/lcp-image` as the first image of the page.
