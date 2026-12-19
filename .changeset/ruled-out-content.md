---
'svelte-vitals': patch
---

Landmarks and ids in the content of a component are no longer counted when a prop of the use rules out every place the component renders that content. `<Shell open={false}><main>…</main></Shell>` over a `Shell` that renders its children only when `open` is true could report `a11y/duplicate-landmark`, `a11y/id-duplication` or `a11y/top-level-landmark` for content that is not on the page.

`a11y/no-missing-id-ref` and `a11y/unverified-id-ref` list a reference once per line, id and attribute. A reference in a page that its layout renders in more than one `{#if}` arm was listed once for each arm.
