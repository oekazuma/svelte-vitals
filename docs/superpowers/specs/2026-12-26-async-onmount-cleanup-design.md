# `correctness/async-onmount-cleanup`

## Intent

Svelte calls the function `onMount` returns when the component is destroyed. An `async` callback returns a
promise, so the cleanup it resolves to never runs, and listeners, timers and charts pile up on each visit.
Svelte's documentation says that the callback has to be synchronous for this.

`svelte-check` rejects the pattern in a `lang="ts"` component, because `onMount` is typed that way. A
component in plain JavaScript gets no report, and neither does a project that does not run the type check.

## Goals

- Report a `return` of a function in the body of an `async` callback passed to `onMount` from `svelte`.

## Decisions

- **The returned value has to be a function for certain**: a function written in the `return`, or a name bound
  to one in the callback or at the top level of the script. `return unsubscribe`, where the name holds the
  result of a call, is left out.
- **An empty function is left out**, since nothing is lost when it does not run.
- **One finding per `return`, on its line.**

## Non-goals

- `.svelte.ts` / `.svelte.js` modules, and a callback declared elsewhere (`onMount(init)`).
- `$effect(async …)`, whose returned function is ignored in the same way.

## Measured

On the 658 pinned corpus apps: 18 findings in 8 apps, and every one returns a cleanup that never runs. 16 leave
a listener, a timer, a chart or a map behind. One repeats its cleanup in `onDestroy`, and one sits in the root
layout, which is not destroyed. 15 of the 18 are in `lang="ts"` components, where `svelte-check` reports them too.
One app holds 10 of the 18. `$effect(async …)` returning a function does not occur.
