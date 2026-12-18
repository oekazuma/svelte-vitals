---
'svelte-vitals': patch
---

A heading inside content passed to a component is now read against the file's `{#if}` blocks the same way as one inside a plain element. The place a component renders that content could share a number with an `{#if}` block of the same file, which mixed the two up. Findings can change in both directions:

- After an `<h1>`, `{#if !rule}<h2>…{:else}<h2>…<h3>…{/if}<Box>{#if rule}<h4>…{/if}</Box>` no longer reports `seo/heading-level-skip` from `<h2>` to `<h4>`: the `<h4>` renders only after the `<h3>`.
- `{#if a}<h1>…{/if}<Box>{#if !a}<h1>…{/if}</Box>` no longer reports `seo/single-h1` for two `<h1>`: the two blocks exclude one another.
- `seo/heading-level-skip` can now report a skip it missed, such as `<h1>…{#if a}<h2>…{/if}<Box>{#if !a}<h3>…{/if}</Box>` from `<h1>` to `<h3>`.
