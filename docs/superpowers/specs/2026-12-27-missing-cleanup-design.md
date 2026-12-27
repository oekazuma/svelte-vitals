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
