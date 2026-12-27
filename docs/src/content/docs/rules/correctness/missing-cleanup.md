---
title: correctness/missing-cleanup · Timer, page-wide listener or store subscription that nothing stops
description: A timer, a listener on window or document or a store subscription goes on after its component is gone, and each new mount adds another.
---

**Severity:** warning · **Category:** correctness

## What it checks

Flags a timer, a listener or a store subscription that a component starts by itself and that nothing in the component can stop:

- `setInterval(…)` whose return value is thrown away, so there is no id to pass to `clearInterval`.
- `addEventListener` with a function written in place, on `window`, `document` or another object that belongs to the page. `removeEventListener` needs the same function, and a second one that reads the same is not it.
- `addEventListener` with a function the component declares with `function` or `const`, when nothing in the component calls `removeEventListener`.
- `store.subscribe(…)` with a function, on a store the component imports, when the return value is thrown away. That value is the function that ends the subscription.

It reads the top level of the script, the callbacks of `onMount` and `$effect`, and a function of the component that one of these calls directly.

## Why it matters

A client-side navigation destroys the component, but the timer, the listener on the page or the function in the store stays. It keeps running against a component that is gone. When the visitor comes back to the page one more is added, so the same request is sent twice, then three times.

A timer started at the top level of the script also starts while the server renders the component. Nothing stops it there either, so each render leaves one running in the server process. A subscription made there stays too, because a store in a module is shared by all requests. The stores of `$app/stores` are the exception: SvelteKit makes them for each request.

## How to fix

Keep the id and return a function that stops the timer:

```svelte
<script>
  import { onMount } from 'svelte';

  let { refresh } = $props();

  // Instead of:
  // onMount(() => {
  //   setInterval(refresh, 5000);
  // });
  onMount(() => {
    const id = setInterval(refresh, 5000);
    return () => clearInterval(id);
  });
</script>
```

For an event on `window`, `document` or `body`, use [`<svelte:window>`](https://svelte.dev/docs/svelte/svelte-window), `<svelte:document>` or `<svelte:body>`. Svelte removes the listener with the component:

```svelte
<script>
  let width = $state(0);
</script>

<svelte:window onresize={() => (width = window.innerWidth)} />
```

For any other object, give the function a name and pass the same one to both calls:

```svelte
<script>
  import { onMount } from 'svelte';

  let { onlost } = $props();

  onMount(() => {
    const lost = () => onlost();
    navigator.mediaDevices.addEventListener('devicechange', lost);
    return () => navigator.mediaDevices.removeEventListener('devicechange', lost);
  });
</script>
```

To read a store, use `$` and its name. Svelte subscribes with the component and unsubscribes when it goes:

```svelte
<script>
  import { cart } from '$lib/cart';
</script>

<p>{$cart.length} items</p>
```

To run something on each change, return what `subscribe` gives you:

```svelte
<script>
  import { onMount } from 'svelte';
  import { cart } from '$lib/cart';

  onMount(() => cart.subscribe((items) => localStorage.setItem('cart', JSON.stringify(items))));
</script>
```

## What it leaves out

- The root layout, and a component that only the root layout uses. They stay for as long as the page is open. The rule follows imports of `.svelte` files only: a component reached through a barrel file (`index.ts`) or `import()` alone is still reported, and one the root layout imports directly is left out even when a page also reaches it that way.
- A listener with `once: true` or a `signal`, or with options that are not written out in the call.
- Events a page gets about once: `load`, `DOMContentLoaded`, `beforeinstallprompt`, `appinstalled` and `controllerchange`.
- A listener on an element, which goes with the element.
- A store the component makes itself, or takes from a prop, from context or from a call.
- A `subscribe` whose first argument is not a function written in place or declared with `function` or `const` in the component's script, and one on an object whose `unsubscribe` the component calls.
- Anything an event handler starts, and an id or an unsubscribe function that is kept but never used.
- `setTimeout`, `requestAnimationFrame`, observers and sockets.
- `.svelte.ts` / `.svelte.js` modules.

## Mode differences

None. This rule reads source, the same `.svelte` files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

Silence a single occurrence with `// svelte-vitals-disable-next-line correctness/missing-cleanup` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/missing-cleanup': 'off'
  }
};
```
