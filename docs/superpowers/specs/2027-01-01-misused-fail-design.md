# `correctness/misused-fail`

## Intent

`redirect()` and `error()` stop the function they are called in. `fail()` does not. It builds the value a form action
returns, so `if (!user) fail(403);` changes nothing and the code below it still runs. When the line is a permission
check, the request goes through.

SvelteKit answers a thrown `fail()` with a 500 error. The same happens when a server `load` returns one: development
mode asks for a plain object, and the production build cannot serialize the value. In a universal `load` only
development mode refuses it.

## Goals

- Report a `fail()` whose value never reaches the form.
- Name the call that works at that place: `return fail()` in an action, `error()` anywhere else.

## Approaches

1. **Report only a call that stands as a whole statement.** It is the most harmful form, and it leaves out the other two.
2. **Report the three forms under one rule.** They come from the same wrong idea of what `fail()` does, and the message
   can tell them apart.

The rule takes the second, as a `warning`.

## Decisions

- **A dropped call** is a whole statement, an arm of a conditional, or the right side of `&&`, `||` or `??`.
- **A thrown call** counts anywhere in the file, except inside a `try` that has a `catch`, since the `catch` may return
  the value. A helper that throws it into an action's own `try` is not followed. The corpus has none.
- **A returned call** counts only in `load` itself. A function inside it returns to its caller. A `load` built by
  another function is not resolved, so what it returns is not read.
- **The message names `error()` alone where no action can run**, which is inside `load` and in every file but
  `+page.server`. In the rest of a `+page.server` file it names both ways out, since a helper may serve `load` too.
- **`fail` of `sveltekit-superforms` counts too.** It returns what SvelteKit's own `fail()` builds.
- **Only SvelteKit's route and hooks files are read.** A plain server module is left out, as in the other rules on
  these files.

## The score floor

The rule brings the default weight of `correctness::component` past `5 × INVENTORY_FLOOR`. The floor goes from 28 to 29,
which the score semantics ask for in the same change. Categories that check little score a little higher.

## Measured

On the 653 apps of the corpus, 28 calls in 14 apps are reported. All 28 were read in the source and all are wrong today.

- 10 are dropped. Several are permission checks.
- 9 are thrown.
- 9 are returned from `load`.

More than 17,000 other uses of `fail()` are returned from an action and are not reported. One dropped call sits in a
plain server module and is not read.
