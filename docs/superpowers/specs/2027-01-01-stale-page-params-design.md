# `correctness/stale-page-params`

## Intent

SvelteKit keeps a page component when only the parameters of its route change. Its `<script>` does not run again, so
`const id = page.params.id` still holds the first item after a visitor goes from `/items/1` to `/items/2`. The page then
shows, saves or deletes the wrong item. The Svelte compiler gives no warning.

## Goals

- Report a value computed from `page.params` once at the top level of a page or a layout.
- Say what is known. Whether the app links from one parameter to another cannot be told from the page alone.

## Approaches

1. **Report every such value as `info`.** The claim holds for each of them, and the fix is one word. Most are harmless
   until someone adds a link between two items.
2. **Report only when a link to the same route is found.** The link is often built in a menu, a search dialog or a
   helper module, so the analyser would have to follow imports and compare templates. It would still miss `goto()` with
   an address from the server.
3. **`warning` with such a link, `info` without.** It needs the same work as the second.

The rule takes the first.

## Decisions

- **`page` of `$app/state` and `$page` of `$app/stores`**, read directly or through a destructuring. Code inside a
  function runs later and is not reported.
- **A name that is set again is left out**, through an assignment or `bind:`, and so is one declared with a rune. Its first
  value may be wanted.
- **A parameter that `$derived`, `$effect`, `$:` or a navigation hook such as `afterNavigate` also reads is left out.**
  The component already follows it, and the other name usually keeps the first value on purpose. A name that was only
  forgotten is missed. `$:` counts only for `$page` of `$app/stores`: it does not run again when `page` of `$app/state`
  changes.
- **A parameter named after a token is left out.** Nobody navigates from one reset link to another.
- **A page below a layout that renders its children in a `{#key}` is left out**, since it is created
  again. The key is not read, so a layout keyed by the language hides its pages too, and so does a layout that a
  `+page@.svelte` skips.
- **Only `+page.svelte` and `+layout.svelte` are judged.** What mounts a shared component is not known.

## Measured

On the 653 apps of the corpus, 153 values in 52 apps are reported.

- For 26 of them, a link that changes the parameter was found on the same page or in a layout. A first reading puts about
  20 of these as broken today, through a switcher in the sidebar, a search dialog or a notification.
- For the others no such link was found. They are right about the code and harmless today, so most verdicts would be
  `design`.
- The files of a first run were searched for other ways to refresh. Three pages load again in `afterNavigate`, which led to
  that exemption.

## Amendment (2027-01-02): the findings judged

All 153 findings were read one by one. 35 in 16 apps are `tp` and 118 are `design`; none is `fp`.

- A finding is `tp` when something on the page or in a surrounding layout opens the same route with another value, and the
  first value still reaches the output or a request. The sidebar, a switcher, a search dialog, a notification, a link in
  the page and a `goto` after a save were all seen.
- A `design` finding keeps the first value too. No such control was found for it: most of these pages are opened
  from a list, or the switcher above them goes to another route, so the component is created again.
