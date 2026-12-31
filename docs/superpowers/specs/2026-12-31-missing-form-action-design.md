# `correctness/missing-form-action`

## Intent

`<form method="POST" action="?/create">` posts to the `create` action in the `+page.server` file next to the page. When
that action does not exist, SvelteKit answers 404, or 405 when the page has no actions at all. Neither the compiler nor
the type check compares the two names, so a renamed or forgotten action only shows when somebody submits the form.

## Goals

- Report a form, or a button with `formaction`, that names an action its page does not have.
- Report `?/default`. SvelteKit reserves that name and answers 500, also when the page has a default action.

## Decisions

- **Only a page is judged.** A component or a layout posts to whichever page it is on. `?/default` fails on every page,
  so it is reported in any file.
- **The names have to be all in the source**: an object of plain keys, exported as `actions` directly or through an
  alias. A spread, a computed key, a call, an import, `export *` or a later `actions.x = …` keeps the rule silent. So
  does a server file that was not read.
- **Only a form that SvelteKit submits is judged.** A submit handler, an attachment, a spread, or an action other than
  `enhance` from `$app/forms` can send the form somewhere else. The same goes for an `enhance` callback that always
  calls `cancel()` or that is not in the file.
- **A form without a named action is not judged.** Its button may have a `formaction` in another component or carry a
  `form` attribute somewhere else on the page.
- **An address with a path is not judged**, such as `/login?/create`. It needs the route table and `kit.paths.base`.
- **The severity is `warning`.** A `critical` would fail the CI of a project that passes today.
- **An `action` handed to a component is not judged**, even when it is `?/default`. The corpus has 14 of them. In 6 the
  component puts the address on its form, so the page is broken and the rule misses it. In the other 8 the component
  ignores the prop and builds its own address, so a report would be wrong.

## Measured

On the 654 apps of the corpus, 24 forms in 9 apps are reported. All 24 were read in the source, and 23 fail when they are
submitted. The other is an empty form that nothing submits yet, and is judged `design`.

- 19 name an action the page does not have. In 9 of them the page has no actions at all, or no server file.
- 5 post to `?/default` on pages that do have a default action.

The first version also reported 43 forms in two apps whose own code takes the submit event over. The rule about
`enhance` above comes from them.
