---
'svelte-vitals': patch
---

A layout that renames its children (`let { children: content } = $props()`) is now read the same way as one that renders `{@render children()}`. Two readings missed the new name: the `page.url.pathname` test around `{@render content()}`, and which of the layout's images come before it. Findings can change in both directions:

- `{#if page.url.pathname === '/login'}{@render content()}{:else}<main>{@render content()}</main>{/if}` no longer makes `a11y/top-level-landmark` report a `<main>` in the `/login` page as nested inside the layout's `<main>`. `a11y/duplicate-landmark`, `seo/single-h1` and `seo/heading-level-skip` can change with it.
- `performance/lcp-image` no longer takes an image after `{@render content()}` as the first image of a page that has one of its own. A page whose own first image is `loading="lazy"` is now reported where the layout's image hid it.
