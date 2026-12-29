---
'svelte-vitals': patch
---

The route tests that decide a layout's or page's `{#if}` (`seo/single-h1`, `seo/heading-level-skip`, `a11y/id-duplication`, `a11y/duplicate-landmark`) follow `page` through its import. A renamed import (`import { page as appPage } from '$app/state'`) is now read, so a layout heading shown on `/` only is no longer counted beside another page's own `<h1>`. A local variable, prop or `{#each}` item that is merely called `page` is no longer read as SvelteKit's.

A `$derived`, `$state` or component binding with a type assertion around it (`$derived(…) as boolean`, `$derived(…) satisfies boolean`) is read like one without.
