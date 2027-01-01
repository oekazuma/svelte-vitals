---
title: correctness/derived-function · Function passed to $derived
description: '$derived takes an expression, so $derived(() => …) stores the function instead of its result. $derived.by takes a function.'
---

**Severity:** warning, or info when every read is a call (see below) · **Category:** correctness

## What it checks

Flags a function passed to `$derived` when the component uses what the function computes:

```svelte
<script>
  let name = $state('');
  const valid = $derived(() => name.length > 0);
</script>

<button disabled={!valid}>Save</button>
```

`$derived` takes an expression, so `valid` is the function itself. The severity depends on how the name is read:

- **warning** when it is read without a call. A function is always truthy, prints as its own source, and has no items, so `{#if valid}`, `{total}` and `{#each items}` all go wrong.
- **info** when every read is a call, as in `{total()}`. The value is right, but `$derived` does nothing: the function runs again at each read.

There is one finding for each declaration, on its line. The message of a warning names the first line that reads the name without a call.

Not flagged:

- A function that takes parameters, is async or a generator, returns nothing, or returns another function.
- A function that sets a variable outside itself.
- A name that is only passed on, to an event handler, a component prop, a property of a custom element, an action or another function. The receiver may want a function.
- A name that is only called for its effect, such as `onclick={() => refresh()}`.
- A name that is assigned again later.

## Why it matters

The compiler gives no warning. In the example the button is never disabled, because `!valid` is always `false`. The code reads as if it were right, so the mistake shows up as a check that never fires or a list that stays empty.

The called form hides the mistake, since the page shows the right value. An expensive filter or sort then runs once for every read, on every update that touches one, where `$derived` was meant to run it once.

## How to fix

Pass the function to `$derived.by`, and read the name without calling it:

```svelte
<script>
  let name = $state('');
  const valid = $derived.by(() => name.length > 0);
</script>

<button disabled={!valid}>Save</button>
```

A single expression needs no function: `$derived(name.length > 0)`.

`$derived.deep` takes an expression too. Its counterpart for a function is `$derived.deep.by`, available since Svelte 5.64.

`$derived.by` keeps its result until state it read changes. A function that reads the clock or the page, such as `Date.now()` or `document.title`, would keep its first answer. When it should run again at every call, remove `$derived` and leave the plain function.

## Limitations

Only the top level of a component's `<script>` is read. A `$derived` in a class or in a `.svelte.ts` module is not judged, since its reads are in other files.

## Mode differences

None. This rule reads source, the same `.svelte` files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

Silence a single occurrence with `// svelte-vitals-disable-next-line correctness/derived-function` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/derived-function': 'off'
  }
};
```
