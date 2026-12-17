---
'svelte-vitals': patch
---

`{@html name}` is no longer read as a JSON-LD block when `name`'s initializer only spells the name of a JSON-LD binding without reading that binding: as a class member, object key or label name, a part of `import.meta`, a type, or a parameter or local binding of a function inside the initializer that shadows it (`const html = class { open() {} }` next to `const open = '<script type="application/ld+json">'`). Such a page no longer counts as having JSON-LD, so `seo/json-ld` reports it when it has none.
