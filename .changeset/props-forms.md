---
'svelte-vitals': patch
---

Props taken in these forms are now followed like `let { children } = $props()`:

- `let { children } = $props() as Props`
- `const { children } = props` or `$derived(props)`, after `let props = $props()`
- `{@render props.children()}` and `const children = $derived(props.children)`, after `let props = $props()`

Findings can appear or disappear in projects that use them, for the first image, headings, landmarks, and the head tags a component writes from its props. For example, an image in the footer of such a layout was reported by `performance/lcp-image` as the first image of the page.

An `{#if}` on a `$derived` alias of a prop (`const shown = $derived(title)`) is no longer decided from what the parent passes when the component assigns that prop itself, as was already the case for an `{#if}` on the prop.
