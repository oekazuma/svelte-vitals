# `correctness/derived-function`

## Intent

`$derived` takes an expression and `$derived.by` takes a function. `const valid = $derived(() => name.length > 0)`
compiles without a warning and stores the function. `disabled={!valid}` is then never true, `{total}` prints the source
of the function, and `{#each items}` has nothing to iterate.

## Goals

- Report a function passed to `$derived` when the component uses what it computes.
- Separate the uses that are wrong today from the ones that only waste work.

## Approaches

1. **Report every function passed to `$derived`.** Some are written to be functions: a handler, a callback handed to a
   component. `$derived.by` would run those while rendering.
2. **Report only a read without a call.** It leaves out most of the mistakes. `total()` shows the right value, so nobody
   notices that `$derived` keeps nothing.
3. **Report by how the name is read.** A read without a call is a `warning`, and a name whose every read is a call is
   `info`.

The rule takes the third.

## Decisions

- **The function has to compute something**: no parameters, not async, not a generator, and it returns a value that is
  not a function. One that sets a variable outside itself is left out, since `$derived.by` throws on a state change.
- **A read without a call** is a place that cannot want a function: a test, a comparison, arithmetic, text, a list, a
  member, an attribute of an HTML element.
- **A name that is only handed on is left out**: an event handler, a component prop, a property of a custom element, an
  action, an argument. The receiver may want a function.
- **A call counts when its result is used.** A name that is only called as a statement, or as the whole body of an
  inline event handler, is run for its effect.
- **One finding for each declaration**, on its line. The message names the first line that reads it without a call.
- **Only the top level of a component's `<script>` is read.** In a `.svelte.ts` module or a class the reads are in other
  files.
- **A name that is assigned later is left out**, since the assignment can replace the function.

## The score floor

The rule brings the default weight of `correctness::component` past `5 × INVENTORY_FLOOR`. The floor goes from 25 to 27,
which the score semantics ask for in the same change. Categories that check little score a little higher.

## Measured

On the 654 apps of the corpus, 748 names in 145 apps are reported.

- 40 are read without a call, in 7 apps. All 40 were read in the source and all are wrong today: a button that is never
  disabled, a warning that never shows, a class that is never set, a list that stays empty.
- 708 are only called. A script sorted them by how they are called, and none is only run for its effect. The start of 30
  picked at random was read, and each computes a value.
- 23 of the 708 read the clock or the page, such as `Date.now()`, and are judged `design`. `$derived.by` keeps the first result until some state
  changes. The recommendation says to remove `$derived` when the function should run again at every call.
