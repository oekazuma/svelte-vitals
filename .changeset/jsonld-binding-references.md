---
'svelte-vitals': patch
---

`{@html name}` is no longer read as a JSON-LD block when `name`'s initializer only spells the name of a JSON-LD binding as a class member name, a part of `import.meta`, or a function parameter that shadows it (`const html = class { open() {} }` next to `const open = '<script type="application/ld+json">'`). Such a page no longer counts as having JSON-LD, so `seo/json-ld` reports it when it has none.
