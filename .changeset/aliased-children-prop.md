---
'svelte-vitals': patch
---

A layout that renames its children (`let { children: content } = $props()`) is now read the same way as one that renders `{@render children()}`. Two readings missed the new name, so these false findings are gone:

- `{#if page.url.pathname === '/login'}{@render content()}{:else}<main>{@render content()}</main>{/if}` no longer makes `a11y/top-level-landmark` report a `<main>` in the `/login` page as nested inside the layout's `<main>`.
- `performance/lcp-image` no longer takes an image after `{@render content()}` as the first image of a page that has one of its own.
