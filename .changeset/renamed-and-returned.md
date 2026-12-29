---
'svelte-vitals': patch
'@svelte-vitals/vite': patch
---

Two more ways of writing a test that decides an `{#if}` are read, so headings, ids and landmarks in the arm it rules out are no longer counted (`seo/single-h1`, `seo/heading-level-skip`, `a11y/id-duplication`, `a11y/duplicate-landmark`):

- a list search whose callback has a body: `PUBLIC.some((r) => { return page.url.pathname.startsWith(r); })`, also with `function (r) {…}`
- a prop given a translation or message function imported under another name: `import { t as tr } from '$lib/i18n'` and `<Card title={tr('Details')}>`
