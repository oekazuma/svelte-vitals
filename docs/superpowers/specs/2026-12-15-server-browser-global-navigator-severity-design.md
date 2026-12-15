# server-browser-global: a read of a navigator member Node defines is a warning

## Intent

`critical` is reserved for deploy-blocking findings, a crash or a security leak
(`docs/src/content/docs/rules/seo/description-presence.md`). `correctness/server-browser-global`
reports every listed browser global read in server-executed code as `critical`, but a read of a
`navigator` member that Node defines does not throw. Node 24, the published `engines` floor
(`>=24.16.0`), defines `navigator` with `hardwareConcurrency`, `language`, `languages`, `locks`,
`platform` and `userAgent`, and a module-scope `navigator.language` builds and the page answers 200
on SvelteKit 2 and 3. The read still yields the server's value rather than the visitor's, so it
stays reported, at `warning`: the tier `correctness/instance-browser-global` already uses for code
that misbehaves on the server without being proven to crash.

## Goals

- A non-computed read `navigator.<m>`, where `<m>` is one of those six members, is reported at
  `warning` in every position the rule covers (module scope of runes modules and `<script module>`,
  the top level of Kit route and hooks files, load and handler bodies, and the `init` hook) when its
  value is only read: a variable initializer or assigned value, a call argument, an operand (except
  right of `in` and `instanceof`), a test, a template expression, a returned value, a property or
  array element value, or an expression statement. The string members `language`, `platform` and
  `userAgent` may first pass through string methods that never return null: `includes`,
  `startsWith`, `endsWith`, `indexOf`, `lastIndexOf`, and, chainable, `toLowerCase`,
  `toUpperCase`, `trim`, `slice`, `substring`, `replace`, `replaceAll`.
- A read whose value is dereferenced any other way, called, iterated or tested with `in` stays
  `critical`, since the server's value can differ in shape: `navigator.userAgent.match(re)[1]`
  throws on Node, where the match is `null`, and `navigator.languages[1]` is `undefined` there.
- Every other use of `navigator` stays `critical`: bare `navigator`, a computed member, any other
  member (`clipboard`, `serviceWorker`, `geolocation` and the like are `undefined` on Node, so
  using one throws a `TypeError`), and any member inside an assignment target, an update, a
  `delete` or a `for…in`/`for…of` target (ES modules are strict, and assigning a getter-only
  property throws there; a `delete` does not throw, but it is no read).
- A downgraded finding's message says the read gets the server's value. It does not say the global
  is undefined or that the import crashes.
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
3. **Picked.** A read of a member Node defines becomes `warning` when its value is only read, or a
   string member only passes through string methods that never return null; everything else stays
   `critical`. Severity then follows whether the code throws, at the cost of a member table, a
   method table and a list of read-only positions.
4. Only a read whose value is used as is becomes `warning`. Safest, but the commonest shape,
   `navigator.userAgent.includes('Mac')`, would stay `critical`.
5. Keep every `navigator` read `critical`. The message already says "missing or behaves
   differently", but the severity contradicts what `critical` is reserved for.

## Constraints and accepted costs

- The member table is judged on Node, the `engines` floor. Another server runtime may lack a member
  (a Workers deployment without `navigator.platform`), and dereferencing it throws there; the
  finding still appears, at `warning`. A member Node adds later stays `critical` until it is added
  to the table, the over-report the rule makes today.
- A value that is only read can still make the code it is passed to throw
  (`JSON.parse(navigator.userAgent)`); what a callee does with an argument is out of reach.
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
