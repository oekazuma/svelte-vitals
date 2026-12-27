# `correctness/missing-cleanup`

## Intent

A timer from `setInterval` and a listener on `window` or `document` do not end with the component that
started them. After a client-side navigation they keep running, and coming back to the page adds one more, so
the same work runs twice, then three times. A timer started at the top level of the script also starts on the
server, once for every render.

## Goals

- Report a start that nothing in the component can undo, where the component starts it by itself: at the top
  level of the instance script, in an `onMount` or `$effect` callback, or in a function of the component that
  one of these calls directly.

## Approaches

1. **Report what cannot be stopped as written.** The timer's id is dropped, or the listener is a function
   written in place. Every finding can be read off one line.
2. **Report what is never stopped on teardown.** This follows an id through variables and helper functions to
   `onDestroy` or a returned cleanup. It finds more, and a helper it cannot read turns into a false report.

The rule takes the first.

## Decisions

- **A listener written in place counts even when the component calls `removeEventListener`.** Passing a
  second function that reads the same removes nothing. The one exception is a function written in place that
  refers to itself by its own name, since it can remove itself.
- **A named listener counts only when the component never mentions `removeEventListener`** and a `function`
  or a `const` of the instance script gives the name its function. The browser adds the same function once, so
  an imported one does not pile up, and one written outside an effect does not pile up when the effect runs
  again. A `let` is left out: it can be a prop or change later, and all 14 listeners found in the corpus apps
  that are declared with one are in components that call `removeEventListener`.
- **Only objects that outlive every component count**: `window`, `document`, `document.body`,
  `document.documentElement`, `navigator.serviceWorker`, `navigator.mediaDevices` and `window.visualViewport`.
  A listener on an element goes with the element.
- **Options have to be written out.** `once: true`, a `signal`, a spread or a name leaves the listener out.
- **Events that a page gets about once are left out**: `load`, `DOMContentLoaded`, `beforeinstallprompt`,
  `appinstalled` and `controllerchange`. A listener left behind has nothing more to do.
- **The root layout is left out, and so is a component that only the root layout uses**, directly or through
  other such components. They stay for as long as the page is open. Only imports of `.svelte`
  files are followed. A component reached through a barrel file alone is still reported, and one the root
  layout imports directly is left out even when a page also reaches it through a barrel file. Counting every
  barrel file as a possible user would report components that never leave the page.

## Non-goals

- A timer or listener that an event handler starts, and one that some paths stop and others do not.
- `setTimeout`, `requestAnimationFrame`, observers, sockets, and stores subscribed to by hand.
- `.svelte.ts` / `.svelte.js` modules.

## Measured

On the 657 pinned corpus apps the CLI reports 59 findings in 31 apps. All 59 were read against the code around
them, and in each one nothing stops the timer or the listener. Four are in components that no page uses yet.
Seven are timers at the top level of the script, which a server render starts too unless a parent keeps the
component off the server. Two of the listeners run on the server as well, where
`correctness/instance-browser-global` reports the same line for its own reason.

## Amendment 2026-12-28: store subscriptions

`store.subscribe(fn)` returns the function that ends the subscription. A component that drops it leaves `fn`
in the store for good. A store in a module outlives every component, and on the server it outlives the request.
This takes stores off the non-goals above.

- **Reported when the call is a statement of its own**, in the places the rule already reads. A subscription
  that a callback of `onMount` or `$effect` returns is the cleanup, also when it comes from a helper function.
  In an async function it is not: Svelte gets a promise and never calls what is in it. What a block returns is
  read like the value of a one-expression function, for timers and listeners too.
- **Only a name the component imports.** A store the component makes goes with it, and one that comes from a
  prop, from context or from a library call made in the component may go with it too. The file behind the
  import is not read: a `subscribe` that takes a function first keeps it, in a store and in most other sources.
- **The first argument has to be a function**, written in place or declared in the component's script. `bus.subscribe('topic', fn)` and a call
  without arguments follow another contract.
- **Left out when the component names `unsubscribe` on the same object**, which takes the function back. A
  call is not required, because `onDestroy(bus.unsubscribe)` ends it too. A parameter or a template name that
  hides the import is another object. An
  imported object that the component ends under another name, like `actor.stop()`, is still reported.
- **An import counts as a use only when it can take the component.** A type import and an import of names that
  `<script module>` exports do not, so they no longer make a component of the root layout alone reported.
- **An arm of this rule instead of a rule of its own.** The cause, the places read and the components left out
  are the same. Suppressions recorded for the rule cover the new findings too, so the changeset says so.
- **The message speaks of a server render only when a page or layout that the server renders uses the
  component**, found by the same walk up the imports that finds the root layout. This holds for timers too. A
  condition in the markup, like `{#if browser}`, is not read, so the message says "server render of it". SvelteKit makes the `$app/stores` stores anew for each render, so those are left out of it.

Measured on the 657 corpus apps: 117 new findings in 30 apps, all of them subscriptions, and no finding
disappears. All 117 were read, with the store behind each one and the files that use each component. In each
one the function that ends the subscription is dropped, and none of the components stays for as long as the
page is open. Six findings are in components that no page uses.
