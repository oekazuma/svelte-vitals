---
title: correctness/effect-browser-guard · Browser check inside $effect
description: An $effect never runs on the server, so a browser check inside one does nothing.
---

**Severity:** info · **Category:** correctness

## What it checks

Flags an `if` inside an `$effect` / `$effect.pre`, in the component's instance script, whose test checks for the browser:

- `browser` from `$app/environment` (or SvelteKit 3's `$app/env`), aliases included.
- `typeof window` or `typeof document` compared with a type name, such as `typeof window === 'undefined'`.

An early return (`if (!browser) return;`), a wrapped body (`if (browser) { … }`), an `if` in a nested block or callback, and a check combined with another condition (`if (!browser || !el) return;`) all count. When the branch for the server holds code, the message says that this code is dead.

## Why it matters

Svelte's own guidance is to [never wrap the contents of an effect in `if (browser) {…}`](https://svelte.dev/docs/svelte/best-practices): effects do not run on the server. The check costs nothing at runtime, but it is one more condition to read, and it suggests that the code around it may run on the server. Code written for the server inside an effect never runs, so the value it was meant to give is missing from the server HTML.

## How to fix

Remove the check. In a combined condition, remove only the browser part.

```svelte
<script>
  let { theme } = $props();

  // Instead of:
  // $effect(() => {
  //   if (!browser) return;
  //   localStorage.setItem('theme', theme);
  // });
  $effect(() => {
    localStorage.setItem('theme', theme);
  });
</script>
```

If the effect gives the server HTML a value, compute it outside the effect, for example with `$derived`:

```svelte
<script>
  let { description } = $props();

  // Instead of assigning it in the `else` of an `if (browser)` inside an effect:
  const summary = $derived(description.slice(0, 200));
</script>

<p>{summary}</p>
```

Once the check is gone, [correctness/effect-as-onmount](/rules/correctness/effect-as-onmount) or [correctness/effect-as-derived](/rules/correctness/effect-as-derived) may report the effect, because the check no longer hides what the effect does.

## What it leaves out

- `.svelte.ts` / `.svelte.js` modules, whose effects a unit test can run in Node, where the check matters.
- `onMount`, which does not run on the server either, and `onDestroy`, which does.
- `typeof localStorage`, `typeof sessionStorage` and `typeof navigator`: they ask whether that one feature exists. The same goes for a member, such as `typeof window.IntersectionObserver`.
- A check outside an `if` (`browser && save()`, `browser ? a : b`), one compared with a boolean (`browser === true`), or one kept in a variable first (`const canSave = browser && …`).
- A function declared outside the effect, even when only an effect calls it.

## Mode differences

None. This rule reads source, the same `.svelte` files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

Silence a single occurrence with `// svelte-vitals-disable-next-line correctness/effect-browser-guard` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/effect-browser-guard': 'off'
  }
};
```
