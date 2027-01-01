# `correctness/unmatched-invalidate`

## Intent

`invalidate('app:items')` runs the `load` functions again that called `depends('app:items')`. When none did, SvelteKit
reruns nothing and reports nothing, and the page keeps showing the data from before the change. Neither the compiler nor
the type check compares the two keys.

## Goals

- Report an `invalidate()` from `$app/navigation` whose custom key no `load` of the app depends on.

## Decisions

- **Only a custom key is judged**, such as `app:items`. SvelteKit matches a path or an http URL against what `load`
  fetched, and a predicate against both, so those need the addresses every `load` fetches. The corpus has 14 calls in 3
  apps that pass a page path and look like they rerun nothing.
- **The whole app is one scope.** A key that a `load` of another route depends on is accepted, although it reruns nothing
  on a page where that `load` is not active.
- **A key is compared by the parts that are in the source.** `` `app:item-${id}` `` matches `app:item-3`. A `depends()`
  whose key is not in the source at all, as in `depends(KEY)`, can be any key and keeps the rule silent for the app,
  whether it is in a route file or in another module.
- **Another module can supply the key.** A route file may re-export a `load` from elsewhere, or hand the event or the key
  to a helper. So before a key is reported, the app's `.ts` and `.js` modules are searched for it. Any string with that
  key counts, except one passed to `invalidate()` and one in a test file. This is a search of the text. Only a module
  with the word `depends` in it is parsed, and its `depends()` calls are read as those of a route file are.
- **The modules are read only when a key is unmatched.** An app without such a key pays nothing. Reading took 5 to 22 ms
  in six of the seven corpus apps where it happened, and about 200 ms in the seventh, which has 2,055 modules.
- **Only components and `.svelte.ts` / `.svelte.js` modules are judged**, because plain modules have no facts today. 13
  more calls in 2 corpus apps sit in plain modules. Reporting them means reading every module of every app.
- **The severity is `warning`.** A `critical` would fail the CI of a project that passes today.

## Limits

- A `load` from an npm package or from another workspace package can depend on a key that the app's `src` never names. No
  app of the corpus does this.
- The search of the other modules accepts any quoted string with the key, so a `depends()` that is commented out also
  keeps the rule silent.
- A route file that does not parse keeps the rule silent for the app.

## The score floor

The rule brings the default weight of `correctness::component` to 137, past `5 × INVENTORY_FLOOR`. The floor goes from 27
to 28, as `2026-08-16-score-semantics-freeze.md` prescribes.

## Measured

On the 653 apps of the corpus, 685 custom keys are read and 7 calls in 5 apps are reported. All 7 were read in the source,
and in each of them no `load` depends on the key.

Without the search of the other modules, 4 more calls in 2 apps would be reported, all wrongly.

A `depends()` with a key that is not in the source keeps the rule silent in 5 apps, which have 37 custom keys between them.
None of those calls lacks a matching `depends()`.
