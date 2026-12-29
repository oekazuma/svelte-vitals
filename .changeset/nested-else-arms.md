---
'@svelte-vitals/core': patch
'svelte-vitals': patch
'@svelte-vitals/vite': patch
---

`seo/single-h1` and `seo/heading-level-skip` no longer count two headings as rendering together when one sits in the `{:else}` of a block that is itself inside another `{#if}`, as in `{#if signedIn}<h1>…{/if}` beside `{#if ready}{#if signedIn}…{:else}<h1>…{/if}{/if}`. The outer block used to hide that the two tests rule each other out.
