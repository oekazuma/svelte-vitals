---
'svelte-vitals': patch
---

The accessibility rules no longer place a page in a named slot of its layout. With `<aside><slot name="side" /></aside><slot />`, a `<main>` in the page was reported by `a11y/top-level-landmark` as nested inside the layout's `<aside>`. A `<main>` beside a named slot, in a branch that does not render the page, is no longer counted by `a11y/duplicate-landmark` either. When an imported constant rules out the only unnamed slot, the page is now read as never rendered, as it already was in a layout without a named slot.
