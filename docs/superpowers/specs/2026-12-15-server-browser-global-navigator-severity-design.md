# server-browser-global: a used-up read of a navigator member Node defines is a warning

## Intent

`critical` is reserved for deploy-blocking findings, a crash or a security leak
(`docs/src/content/docs/rules/seo/description-presence.md`). `correctness/server-browser-global`
reports every listed browser global read in server-executed code as `critical`, but a read of a
`navigator` member that Node defines does not throw. Node 24, the published `engines` floor
(`>=24.16.0`), defines `navigator` with `hardwareConcurrency`, `language`, `languages`, `locks`,
`platform` and `userAgent`, and a module-scope `navigator.language` builds and the page answers 200
on SvelteKit 2 and 3. The read still yields the server's value rather than the visitor's, and code
that goes on to use that value can throw, so a read stays reported, and drops to `warning` (the tier
`correctness/instance-browser-global` already uses for code that misbehaves on the server without
being proven to crash) only where nothing of the server's string is left to throw later.

## Goals

- A non-computed read `navigator.<m>`, where `<m>` is one of those six members, is reported at
  `warning` in every position the rule covers (module scope of runes modules and `<script module>`,
  the top level of Kit route and hooks files, load and handler bodies, and the `init` hook) when its
  value is used up where it is read: compared (`===`, `!==`, `==`, `!=`, `<`, `<=`, `>`, `>=`),
  negated with `!`, or tested (`if`, `while`, `do`, `for`, a ternary's test, `switch` and `case`).
  The string members `language`, `platform` and `userAgent` may also pass through `toLowerCase`,
  `toUpperCase`, `trim`, `slice` or `substring`, and are used up by
  `includes`, `startsWith`, `endsWith`, `indexOf` or `lastIndexOf`, which turn the string into a
  boolean or a number.
- A read whose value is stored, returned, passed on, dereferenced any other way, called, iterated or
  tested with `in` stays `critical`, since the value can reach code that throws on the server's
  value: `navigator.userAgent.match(re)[1]` throws on Node, where the match is `null`, and so does
  `const ua = navigator.userAgent; ua.match(re)[1]`.
- Every other use of `navigator` stays `critical`: bare `navigator`, a computed member, and any other
  member (`clipboard`, `serviceWorker`, `geolocation` and the like are `undefined` on Node, so
  using one throws a `TypeError`). A member written to (an assignment or `for…in`/`for…of` target,
  an update, a `delete`) is not used up either; assigning one of the six throws in a module, since
  ES modules are strict and they are getter-only. A used-up read of any other member is a `warning`
  since the 2026-12-16 amendment below.
- A downgraded finding's message says the read gets the server's value. It does not say the global
  is undefined or that the import crashes. For a member Node lacks, see the 2026-12-16 amendment.
- `sessionStorage` stays `critical`: Node 24 throws a `ReferenceError` on it. No other global
  changes.

## Non-goals

- Optional chaining past an absent member (`navigator.clipboard?.writeText()`) stays `critical`.
  That over-reports, in the direction the rule already errs.
- `correctness/instance-browser-global` is unchanged; it is already `warning`.
- The rule's declared severity stays `critical`, its worst case. Only the downgraded results carry
  `warning`, as `a11y/permitted-contents` already varies severity per result.

## Approaches

1. Every `navigator` read becomes `warning`. Simplest, but a module-scope
   `navigator.clipboard.writeText()` throws and would be understated.
2. Every read of a member Node defines becomes `warning`, whatever is done with its value. Then
   `navigator.userAgent.match(re)[1]`, which throws on Node, would be understated too.
3. A read becomes `warning` when its value is only read (stored, passed, returned, compared) or a
   string member only passes through string methods that never return null. The value still flows
   on: `const ua = navigator.userAgent; ua.match(re)[1]` and
   `(navigator.userAgent || '').match(re)[1]` throw on Node and would be understated, and closing
   that needs tracking every binding the value reaches.
4. **Picked.** A read becomes `warning` only when its value is used up where it is read: compared,
   negated, tested, or turned into a boolean or a number by a string method. Nothing of the
   server's string is left to throw later, and the commonest shape,
   `navigator.userAgent.includes('Mac')`, is a warning. A value stored first
   (`const ua = navigator.userAgent`) stays `critical` even when it never throws, the over-report
   the rule makes today.
5. Keep every `navigator` read `critical`. The message already says "missing or behaves
   differently", but the severity contradicts what `critical` is reserved for.

## Constraints and accepted costs

- The member table is judged on Node, the `engines` floor. Another server runtime may lack a member
  (a Workers deployment without `navigator.platform`), and dereferencing it throws there; the
  finding still appears, at `warning`. A member Node adds later stays `critical` until it is added
  to the table, the over-report the rule makes today. The 2026-12-16 amendment changes this.
- What is left is a boolean or number of the same type the browser gets. Its value can still
  differ and steer code into a throw (`if (!isMac) …`), and dereferencing it further
  (`ua.includes('x').foo.bar`) throws in the browser as well; neither is a difference in shape.
- A position or method missing from the lists keeps the read `critical`, the over-report the rule
  makes today.
- A user's severity setting for the rule still rewrites every result's severity.
- The suppression key (`id::route::location`) does not change, so committed suppressions keep
  matching. The message does change, so corpus verdict keys for affected findings are rewritten
  with their verdicts unchanged.

## Left to the builder

- The message wording, within the goal above.
- Whether the kitchen-sink gallery gains a downgraded sample beside its `critical` `localStorage`
  one.

## Amendment: members Node lacks (2026-12-16)

A used-up read of a `navigator` member Node does not define is a `warning` too, in the same shapes as
the six: compared, negated or tested. String methods still apply only to the string members among
the six. Such a member (`onLine`, `share`, `serviceWorker` and the like) is `undefined` on Node
24.16, 25.9 and 26.15, so a used-up read of it never throws. The message names the member and says
it is undefined on the server. A member every object inherits from `Object.prototype` (`toString`,
`constructor`) counts as one Node defines. Dereferencing or calling such a member, or calling a
string method on it, stays `critical` (`navigator.clipboard.writeText()` and
`navigator.vendor.includes('x')` throw a `TypeError`), and so does the same through `?.`, which does
not throw.

The shapes were weighed on the pinned corpus (662 apps). Three `server-browser-global` findings have
them, all `navigator.onLine`: `!navigator.onLine` in two universal loads (one `tp`, the load
reporting offline on every server-side failure, and one `design`) and `navigator.onLine !== false`
in a runes module (`design`). None is feature detection.

- Keeping them `critical` holds a logic defect, not a crash, at the crash tier, while
  `correctness/instance-browser-global` reports the identical `!navigator.onLine` in the same app as
  `tp` at `warning`.
- **Picked.** `warning` for every member, in the same shapes as the six.
- `warning` only for feature detection (`if (navigator.share)`), with state reads such as `onLine`
  kept `critical`, matches no finding in this corpus. Whether `undefined` lands on the fallback
  branch depends on the member's meaning, not the shape: `!navigator.onLine` reads as offline and
  `navigator.onLine === false` as online. So it would need a member list that no measurement backs.

Accepted costs:

- Code that reads a member Node lacks always takes the branch for a missing value on the server:
  `!navigator.onLine` reads as offline on every server render. That is the logic defect `warning`
  covers, and the finding says the member is undefined there. When that branch throws
  (`if (!navigator.serviceWorker) throw …`), it throws on every server render and is still a
  `warning`: telling a branch that throws from one that does not needs reading the branch, and no
  corpus finding has that shape.
- A member Node adds later keeps the undefined message until it is added to the table. A compared,
  negated or tested read has the same severity either way; one through a string method stays
  `critical` until then.
