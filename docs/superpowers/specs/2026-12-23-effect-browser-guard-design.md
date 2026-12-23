# `correctness/effect-browser-guard`

## Intent

Svelte's best practices say never to wrap the contents of an effect in `if (browser) {…}`, because
effects do not run on the server. The check is common all the same, and nothing reports it: the
official ESLint plugin has no such rule and `svelte-autofixer` stays quiet. It also hides other
problems, since a `browser` read makes a mount-only effect look reactive to
`correctness/effect-as-onmount`.

## Measured

On the 658 pinned corpus apps, the rule reports 1,388 checks in 253 apps (median 2 per app with one, 90th
percentile 12, maximum 59). About 600 of them are combined with another condition. A separate scan of the
syntax trees, written before the rule, found 1,385 of the same checks and none that the rule misses. The
other three, `if (!(browser && x))` twice and `typeof document === "object"`, are right as well.

All 473 distinct conditions were read, and each one checks for the browser. In nine places the branch for
the server holds code that never runs. One app escapes HTML there as a fallback for server rendering, so
its server HTML has no description at all.

Removing the 765 checks that stand alone makes `effect-as-derived` report 34 more effects and
`effect-as-onmount` 17 more.

## Goals

- Report each `if` inside an `$effect` / `$effect.pre` of a component's instance script whose test
  checks `browser` from `$app/environment` / `$app/env`, or `typeof window` / `typeof document`.
- Say in the message when the branch for the server holds code, because that code never runs.
- `info`, like `correctness/unmutated-state`: the check is needless, not harmful.

## Decisions

- **The test is read by `guardImplies`**, which keeps the polarity of each outcome, and not by
  `isBrowserGuardTest`. The latter matches a guard name anywhere in a test, which is safe for skipping
  code but would report `if (supports(browser))` here.
- **A combined condition counts** (`if (!browser || !el) return;`). The browser part is as needless
  there as it is alone. The recommendation is to remove the check, not the `if`.
- **One finding per `if`, on its line**, so each can be suppressed and a nested effect is not counted
  twice.
- **Dead code** is a branch that only the server would take and that holds more than a lone `return` of
  a plain value or a function. `return fallback()` is work.
  In `if (browser && open) … else …` the `else` runs when `open` is false, so it is not dead.

## Non-goals

- `.svelte.ts` / `.svelte.js` modules (55 checks in 23 apps): a unit test can run those effects in Node,
  where the check matters.
- `onMount` (409 checks): needless for the same reason, but the official guidance names effects only.
- `typeof localStorage`, `sessionStorage`, `navigator`, and members of `window`: they ask for a feature.
- `browser && x` and `browser ? a : b` (37), and a check kept in a variable first. `browser === true` is
  left out too: no effect in the corpus has it.
- Making `effect-as-onmount` read past the check. Once the check is removed, that rule sees the effect.

## Verification

- Unit tests for each reported form, each form left out, shadowed names, and the two messages.
- A sample in `examples/kitchen-sink`.
- A corpus run against the previous measurement: only findings of this rule may be added, and none may
  disappear.
