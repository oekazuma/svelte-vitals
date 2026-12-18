---
'svelte-vitals': patch
---

A prop given a message whose name has letters outside ASCII (`title={m.título()}`) is now read as text, the same way as `title={m.title()}`. A component's `{#if title}<h2>…</h2>{/if}` then counts as rendered, so an `<h1>`, that component and an `<h3>` no longer report `seo/heading-level-skip` from `<h1>` to `<h3>`. A translation call on an object whose name has such letters (`übersetzung.t('title')`) is read the same way.
