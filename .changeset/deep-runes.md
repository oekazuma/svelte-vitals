---
'svelte-vitals': patch
---

The rules read `$state.deep` and `$derived.deep` (Svelte 5.63) as the state and derived declarations they are. `correctness/effect-as-onmount` no longer reports an effect whose only reactive read is one of them. `correctness/unmutated-state`, `correctness/effect-as-derived`, `correctness/nonreactive-builtin-state` and `security/shared-state-import` report `$state.deep` as they do `$state`. `performance/state-raw` leaves it alone, since the form asks for the deep proxy. The fix that `correctness/effect-as-derived` suggests now names `$derived.deep` for a value the component edits in place.

A project that has suppressions recorded for one of those four rules may already hide its new findings in the same file.
