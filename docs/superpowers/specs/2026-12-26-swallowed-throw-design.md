# `correctness/swallowed-throw`

## Intent

`redirect()` and `error()` work by throwing. Inside a `try`, the `catch` around them takes that throw, so
the visitor stays on the page, or gets the status the `catch` picks instead of the intended one. SvelteKit's
documentation warns about `redirect()` in a `try`, and neither the type checker nor the official ESLint
plugin reports it.

## Goals

- Report each `redirect()` / `error()` from `@sveltejs/kit` in a `try` whose `catch` does not pass it on.
- Read the SvelteKit modules other rules read: `+page`, `+layout`, `+server`, `hooks.server` and `*.remote`.
- Two messages, one per function, so each can be measured on its own.

## Decisions

- **A `catch` passes the throw on only by handing over its own parameter.** `throw error(500)` in the
  `catch` turns a redirect into a 500, so it does not count as passing on.
- **What the `catch` does with its parameter decides.** Reading `.message` or `.stack`, logging it, testing
  `instanceof` a class other than SvelteKit's, and printing it do not pass it on. Any other use leaves the
  call unreported: `throw err`, `isRedirect(err)`, `err.status`, `'location' in err`, `lastError = err`, or
  a helper this file does not show (`return actionError(err)`).
- **The same outcome is not a finding.** A `catch` that always redirects to the same location, or always
  errors with the same status, loses nothing. Only constants are compared: a name may stand for
  another value in the `catch`, and following every way to change it costs more than it gives. On the corpus
  apps, comparing names as well changes no finding.
- **An `error()` with a status written as 500 or more is left out.** It reports a failure, and the `catch` handles
  every other failure of the block the same way. A 404 or a 403 is an answer the visitor was meant to get.
- **Only the nearest `catch` is read.** When it passes the throw on, an outer one may still take it. That is
  rare, and leaving it out misses a finding rather than inventing one.
- **Nested functions are not entered.** A callback inside the `try` may run after it.

## Non-goals

- A helper that redirects (`requireUser()` in a `try`), and files under `src/lib`.
- `return` in a `finally`, which discards the throw as well.
- SvelteKit 1, where a call that is not thrown only returns a value. The other rules read SvelteKit 2 and
  later too.

## Measured

On the 658 pinned corpus apps, every finding read against its `catch`.

| Function     | Findings | Apps | The intended answer is lost | It still reaches the visitor another way |
| ------------ | -------: | ---: | --------------------------: | ---------------------------------------: |
| `redirect()` |       22 |   12 |                          22 |                                        0 |
| `error()`    |      116 |   28 |                         112 |                                        4 |

Lost redirects include sign-in guards that fall through to the page and actions that save the data and then
answer 500. Lost errors are mostly a 400, 403 or 404 that becomes a 500. In the four others the `catch` puts
the message into the data it returns, or answers a refused path with a 404.

Leaving out server errors removed 20 `error()` findings, where the `catch` replaced one failure message with
another. One app holds 30 of the 116.
