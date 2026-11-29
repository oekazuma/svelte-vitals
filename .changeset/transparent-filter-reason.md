---
'svelte-vitals': patch
---

`a11y/permitted-contents` now names what a transparent element's filter excludes when it rejects a child. `<noscript><noscript>` reads "`<noscript>`'s content model excludes `<noscript>`" instead of "`<noscript>` admits no element children", and a media element inside `<video>` or `<audio>`, as the child or deeper in its subtree, is named instead of the `<source>`/`<track>` list.
