---
title: correctness/stale-page-params · page.params read once
description: SvelteKit keeps the page component when only a route parameter changes, so a value computed once from page.params keeps the first one.
---

**Severity:** info · **Category:** correctness

## What it checks

Flags a value that the top level of a `+page.svelte` or `+layout.svelte` script computes from `page.params` once:

```svelte src/routes/items/[id]/+page.svelte
<script>
  import { page } from '$app/state';

  const id = page.params.id; // still the first item after a move to another one
</script>

<h1>Item {id}</h1>
```

`$page` from `$app/stores` is read the same way, and so is a destructured `const { id } = page.params`.

Not flagged:

- A name that the component sets again, or one declared with a rune such as `$state(page.params.id)`.
- A parameter that the component also reads in `$derived`, `$effect` or a navigation hook such as `afterNavigate`, since it already follows the change there. `$:` counts only for `$page` from `$app/stores`.
- A page below a layout that renders its children inside a `{#key}`, which creates the page again.
- A parameter named after a token, as in `/reset/[token]`.

## Why it matters

Going from `/items/1` to `/items/2` keeps the page component and updates only its `data` and `page`. The script does not run again, so `id` is still `1`. The page then shows, saves or deletes the wrong item. Reloading the page hides the problem, and the compiler gives no warning.

The severity is `info` because a page nobody can leave for another item of the same route works today. It breaks once such a link is added, for example a "next" button, a sidebar or a search box.

## How to fix

Wrap the value in `$derived`:

```svelte src/routes/items/[id]/+page.svelte
<script>
  import { page } from '$app/state';

  const id = $derived(page.params.id);
</script>
```

In a legacy-mode component, declare it with `$: id = $page.params.id`, with `page` imported from `$app/stores`. A `$:` statement does not run again for `page` from `$app/state`.

A request that uses the value needs to run again as well. Moving it to `load` does that, since SvelteKit reruns a `load` whose `params` changed.

## Limitations

- Whether the app links from one parameter to another is not checked.
- Only pages and layouts are judged. A shared component that reads `page.params` has the same problem when a page keeps it mounted.
- A `{#key}` in a layout counts whatever its key is, even one that does not change with the parameter.

## Mode differences

None. This rule reads source, the same files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it.

## Disabling

Silence a single occurrence with `// svelte-vitals-disable-next-line correctness/stale-page-params` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/stale-page-params': 'off'
  }
};
```
