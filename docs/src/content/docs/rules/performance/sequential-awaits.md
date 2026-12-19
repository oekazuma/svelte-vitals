---
title: performance/sequential-awaits · Sequential independent awaits
description: Awaits that don't use each other's results still run one after another; start them together.
---

**Severity:** info · **Category:** performance

## What it checks

Flags an await in a `load` function (universal or server), or at the top level of a component's `<script>`, that uses no result from any await before it. The requests serialize for no data-flow reason.

Detection uses the same conservative straight-line scan as `performance/load-waterfall`: forward taint through bindings and intermediate constants, callback-parameter shadowing respected, `await parent()` exempt. A container a callback over an earlier result fills (`lists.forEach((l) => ids.add(l.id))`) carries that result on. Awaiting an already-created promise (`await somePromise`, `await store.ready`) starts no request and is never flagged: only an await of a call, tagged template, `new`, or `import()` counts as starting work. A method awaited for its effect alone (`await session.load()`) is read as filling its object, so a later await that reads the object is not flagged. Calling another method of an imported object does not count as reading it: `await db.a(); await db.b()` is flagged.

An await is not flagged either when it may depend on an earlier one through code the statements only refer to: a function declared next to it, a callback, or a `$derived`. In `await loadUser(); await loadPosts()`, `loadPosts` may read the `user` that `loadUser` assigns. A statement that hands an earlier result to an object, such as `api.setToken(token)`, links later uses of that object too.

In a component, `$derived(await …)` is neither flagged nor counted as an earlier await, since Svelte itself warns in development about a derived that waits for no reason (`await_waterfall`). `await untrack(() => query)`, which waits for a promise it did not start, is never flagged, and `await tick()` and `await settled()` are neither flagged nor counted.

## Why it matters

Two independent requests awaited sequentially cost the sum of their latencies; started together they cost only the slowest. In a load function or a component this is pure waste on every page visit. `Promise.all` gives the same data with no behavior change when the requests are truly independent.

## How to fix

```ts
const [a, b] = await Promise.all([fetchA(), fetchB()]);
```

## Limitations

A [remote query](https://svelte.dev/docs/kit/remote-functions) that the page already uses elsewhere, for example in a layout, comes from the cache. The rule does not know this, and flags an await of it like any other.

The rule follows a dependency through the names of one file. It does not see one that runs through `this`, through a parameter that a function fills in, through a second name for the same object, through an object filled by a method whose result is kept (`const { error } = await auth.signIn()`), or through a function imported from another file that changes what a later call reads.

Static data flow cannot see side-effect ordering. If an earlier await performs setup a later request relies on (sessions, locale, cache warming), the sequence is intentional. That is why this rule reports at `info` severity. Suppress a deliberate sequence per line with `// svelte-vitals-disable-next-line performance/sequential-awaits`, or raise/lower the severity in your config.

## Mode differences

None. This rule reads source, the same `.svelte` and `.ts` files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

```js svelte-vitals.config.js
export default {
  rules: {
    'performance/sequential-awaits': 'off'
  }
};
```
