---
'svelte-vitals': patch
---

A heading inside content passed to a component is now read in the `{#if}`/`{:else}` arm its own tests leave, as it already was inside a plain element. The place a component renders that content could share a number with an `{#if}` block of the same file, which dropped that arm: after an `<h1>`, `{#if !rule}<h2>…{:else}<h2>…<h3>…{/if}<Box>{#if rule}<h4>…{/if}</Box>` reported `seo/heading-level-skip` from `<h2>` to `<h4>`, though the `<h4>` only renders after the `<h3>`.
