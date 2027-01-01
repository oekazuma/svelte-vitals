---
title: correctness/unmatched-invalidate · invalidate() with a key no load depends on
description: invalidate('app:items') reruns the load functions that called depends('app:items'). When none did, nothing reruns and the page keeps its old data.
---

**Severity:** warning · **Category:** correctness

## What it checks

Flags an `invalidate()` from `$app/navigation` whose key no `load` of the app depends on:

```svelte +page.svelte
<button onclick={() => invalidate('app:item')}>Refresh</button>
```

```ts +page.server.ts
export const load = async ({ depends }) => {
  depends('app:items');
  return { items: await listItems() };
};
```

The key is compared with every `depends()` in the app's `+page` and `+layout` files. When none matches, the app's other `.ts` and `.js` files are searched for the key as well, since a `load` can live there or hand its key to a helper.

Only custom keys such as `app:items` are judged. A key with a part that is computed is compared by the rest of it, so ``invalidate(`app:item-${id}`)`` matches `depends('app:item-3')`.

Not flagged:

- A path or an http URL, as in `invalidate('/api/items')`, and a function. SvelteKit matches those against the addresses that `load` fetched.
- Any key in an app where a `depends()` takes its key from a variable, as in `depends(KEY)`, or where one of the route files cannot be parsed. That key could be the missing one.

## Why it matters

`invalidate()` reruns nothing when no `load` has the key. There is no error and no warning, so the button seems to work while the page keeps showing the data from before the change.

Neither the compiler nor the type check compares the two keys. One that was renamed on one side only goes unnoticed until somebody wonders why the list is out of date.

## How to fix

Use the same key in both calls:

```svelte +page.svelte
<button onclick={() => invalidate('app:items')}>Refresh</button>
```

If no `load` declares the key yet, call `depends()` in the one that should run again:

```ts +page.server.ts
export const load = async ({ depends }) => {
  depends('app:items');
  return { items: await listItems() };
};
```

## Limitations

- An `invalidate()` in a plain `.ts` or `.js` file is not judged. Components and `.svelte.ts` / `.svelte.js` files are.
- A key that only a `load` of another route depends on is accepted, although it reruns nothing on a page where that `load` is not active.
- A `load` that comes from a package can depend on a key that the app never names. Calling `invalidate()` with such a key is flagged.

## Mode differences

None. This rule reads source, the same files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

Silence a single occurrence with `<!-- svelte-vitals-disable-next-line correctness/unmatched-invalidate -->` on the line above it (`// svelte-vitals-disable-next-line correctness/unmatched-invalidate` inside a script), or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/unmatched-invalidate': 'off'
  }
};
```
