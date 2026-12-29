---
'@svelte-vitals/core': patch
'svelte-vitals': patch
'@svelte-vitals/vite': patch
---

A `let:` directive that destructures more than one level, or with a rest element (`let:row={{ data: { items }, ...rest }}`), binds every name in it. A use of one of those names inside the tag is no longer read as a use of an import or `$state` variable of the same name.
