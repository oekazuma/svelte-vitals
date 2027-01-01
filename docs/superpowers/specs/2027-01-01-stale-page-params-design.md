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

The prototype takes the first.

## Decisions

- **`page` of `$app/state` and `$page` of `$app/stores`**, read directly or through a destructuring. Code inside a
  function runs later and is not reported.
- **A name that is set again is left out**, through an assignment or `bind:`, and so is one declared with a rune. Its first
  value may be wanted.
- **A parameter that `$derived`, `$effect` or `$:` also reads is left out.** The component already follows it, and the
  other name keeps the first value on purpose.
- **A parameter named after a token is left out.** Nobody navigates from one reset link to another.
- **A page below a layout that renders its children in a `{#key}` is left out**, since it is created again.
- **Only `+page.svelte` and `+layout.svelte` are judged.** What mounts a shared component is not known.

## Measured

On the 653 apps of the corpus, 156 values in 52 apps are reported.

- 26 pages were read together with the links that lead to them from the same page or a layout. About 20 of them are
  broken today: a switcher in the sidebar, a search dialog, a notification.
- For the others no such link was found. 26 pages picked at random were read, and each does compute the value once.
