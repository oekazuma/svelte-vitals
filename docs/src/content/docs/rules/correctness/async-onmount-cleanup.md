---
title: correctness/async-onmount-cleanup · Cleanup returned from an async onMount
description: Svelte never calls a cleanup function that an async onMount callback returns.
---

**Severity:** warning · **Category:** correctness

## What it checks

Flags a `return` of a function in the body of an `async` callback passed to `onMount`. It counts a function written in the `return` and a name bound to a function in the callback or at the top level of the script.

## Why it matters

Svelte calls the function that `onMount` returns when the component is destroyed. An `async` callback returns a promise instead, so [Svelte never sees the function inside it](https://svelte.dev/docs/svelte/lifecycle-hooks#onMount). The listeners, timers, charts and maps it was meant to remove stay behind, and one more set is added each time the component is mounted.

`svelte-check` reports this in a component with `lang="ts"`. A component in plain JavaScript gets no such report unless the project turns on `checkJs`.

## How to fix

Make the callback synchronous and start the async work inside it:

```svelte
<script>
  import { onMount } from 'svelte';

  // Instead of:
  // onMount(async () => {
  //   await loadSettings();
  //   window.addEventListener('keydown', onKeydown);
  //   return () => window.removeEventListener('keydown', onKeydown);
  // });
  onMount(() => {
    loadSettings();
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  });
</script>
```

When the cleanup needs what the async work gives, keep the promise and clean up once it resolves:

```svelte
<script>
  import { onMount } from 'svelte';

  let canvas;

  onMount(() => {
    const chart = import('./chart.js').then(({ draw }) => draw(canvas));
    return () => chart.then((c) => c.destroy());
  });
</script>

<canvas bind:this={canvas}></canvas>
```

## What it leaves out

- A returned value that may not be a function, such as `return unsubscribe` where the name holds the result of a call.
- An empty function, since nothing is lost when it does not run.
- `.svelte.ts` / `.svelte.js` modules, and a callback declared elsewhere, as in `onMount(init)`.
- `$effect(async () => …)`, whose returned function is ignored in the same way.

## Mode differences

None. This rule reads source, the same `.svelte` files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

Silence a single occurrence with `// svelte-vitals-disable-next-line correctness/async-onmount-cleanup` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/async-onmount-cleanup': 'off'
  }
};
```
