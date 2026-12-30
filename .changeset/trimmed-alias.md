---
'svelte-vitals': patch
'@svelte-vitals/vite': patch
---

An `{#if}` on a `$derived` that trims a prop, or falls back to an empty string, is decided by the value the `$derived` holds. With `const name = $derived(title?.trim() ?? '')`, `{#if name === 'Intro'}` renders for `<Card title=" Intro " />`, and `{#if name === ''}` for `<Card />`. Both used to be compared with the prop as it was passed, so headings, ids and landmarks could be counted in the wrong arm (`seo/single-h1`, `seo/heading-level-skip`, `a11y/id-duplication`, `a11y/duplicate-landmark`). A blank string passed to a prop now decides an `{#if}` too: it is truthy until something trims it.
