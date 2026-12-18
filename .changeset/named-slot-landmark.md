---
'svelte-vitals': patch
---

The accessibility rules no longer place a page in a named slot of its layout. With `<aside><slot name="side" /></aside><slot />`, a `<main>` in the page was reported by `a11y/top-level-landmark` as nested inside the layout's `<aside>`.
