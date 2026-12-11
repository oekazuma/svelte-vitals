---
'svelte-vitals': patch
---

A `load` that calls a function of the same file the file assigns again (`let helper = () => redirect(307, '/'); helper = …`) is no longer read as redirecting or erroring on every call through that function, and neither is the function an imported factory returns when it calls one. So a route whose `load` counted as never rendering only through such a function is analysed again, and its findings can be new in your project.
