---
'svelte-vitals': patch
---

A server file with a handler whose concise body is a function, such as `export const GET = () => () => …`, is now read. It used to be skipped as a file that could not be parsed.
