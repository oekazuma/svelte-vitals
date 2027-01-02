# @svelte-vitals/vite

## 0.70.0

### Minor Changes

- 8338dc6: New rule `correctness/misused-fail` (warning): reports a `fail()` that never reaches the form. Without `return` it does nothing and the code below still runs, which lets a request past a permission check. Thrown, or returned from a server `load`, it becomes a 500 error.
- 8338dc6: The same findings now score a little higher in categories that check little. The least severity weight a route or a component is scored against goes from 28 to 29, so two `warning` findings there score 65 instead of 64. The new correctness rules require it: this floor keeps an `info` in a small category from costing more than a `warning` in a large one.
- 8338dc6: New rule `correctness/stale-page-params` (info): reports a value that a page or a layout computes from `page.params` once. SvelteKit keeps the component when only a route parameter changes, so the value still belongs to the first page.

### Patch Changes

- fe781df: Read `$derived.deep.by`, added in Svelte 5.64, as a derived value. `correctness/effect-as-onmount` no longer takes an effect that reads one for an effect that runs once. `correctness/derived-function` also reports a function passed to `$derived.deep` and points to `$derived.deep.by`. A suppression already recorded for that rule also covers these new findings at the same place.
- Updated dependencies [fe781df]
- Updated dependencies [8338dc6]
- Updated dependencies [8338dc6]
- Updated dependencies [8338dc6]
  - @svelte-vitals/core@0.70.0
  - svelte-vitals@0.70.0

## 0.69.0

### Minor Changes

- 0da9cc9: The same findings now score a little higher in categories that check little. The least severity weight a route or a component is scored against goes from 27 to 28, so one `warning` there scores 82 instead of 81. The new correctness rule requires it: this floor keeps an `info` in a small category from costing more than a `warning` in a large one.
- 0da9cc9: New rule `correctness/unmatched-invalidate` (warning): reports `invalidate('app:items')` when no `load` of the app calls `depends('app:items')`. SvelteKit then reruns nothing and reports nothing, so the page keeps showing the data from before the change. Only custom keys are judged, not paths or http URLs.

### Patch Changes

- Updated dependencies [0da9cc9]
- Updated dependencies [0da9cc9]
  - @svelte-vitals/core@0.69.0
  - svelte-vitals@0.69.0

## 0.68.0

### Minor Changes

- 8523af1: `correctness/unmutated-state` now reports a `$state` that the component only reads through methods such as `includes`, `has`, `split`, `trim` or `getHours`. Before, any method call on the state counted as a possible write. Methods that return an element, such as `find`, `filter` or `at`, still count, because the element can be written through.
  
  If you have recorded suppressions for this rule, they can already cover these findings in the same file.

### Patch Changes

- Updated dependencies [8523af1]
  - @svelte-vitals/core@0.68.0
  - svelte-vitals@0.68.0

## 0.67.0

### Minor Changes

- 838c659: New rule `correctness/derived-function` (warning): reports a function passed to `$derived`, as in `const valid = $derived(() => name.length > 0)`. `$derived` takes an expression, so `valid` is the function: `{#if valid}` is always true and `{valid}` prints its source. When every read calls it (`valid()`), the value is right but `$derived` keeps nothing, and the finding is `info`. Pass the function to `$derived.by` and read the name without calling it.
- 838c659: New rule `correctness/missing-form-action` (warning): reports a form, or a button with `formaction`, that posts to an action its page does not have, as in `<form method="POST" action="?/create">` next to a `+page.server.ts` without `create`. Submitting it answers 404, or 405 when the page has no actions. It also reports `?/default`, which SvelteKit refuses even when the page has a default action.
- 838c659: The same findings now score a little higher in categories that check little. The least severity weight a route or a component is scored against goes from 25 to 27, so one `warning` there scores 81 instead of 80. The two new correctness rules require it: this floor keeps an `info` in a small category from costing more than a `warning` in a large one.

### Patch Changes

- Updated dependencies [838c659]
- Updated dependencies [838c659]
- Updated dependencies [838c659]
  - @svelte-vitals/core@0.67.0
  - svelte-vitals@0.67.0

## 0.66.1

### Patch Changes

- 3d81603: An `{#if}` on a `$derived` that trims a prop, or falls back to an empty string, is decided by the value the `$derived` holds. With `const name = $derived(title?.trim() ?? '')`, `{#if name === 'Intro'}` renders for `<Card title=" Intro " />`, and `{#if name === ''}` for `<Card />`. Both used to be compared with the prop as it was passed, so headings, ids and landmarks could be counted in the wrong arm (`seo/single-h1`, `seo/heading-level-skip`, `a11y/id-duplication`, `a11y/duplicate-landmark`). A blank string passed to a prop now decides an `{#if}` too: it is truthy until something trims it.
- Updated dependencies [3d81603]
  - svelte-vitals@0.66.1
  - @svelte-vitals/core@0.66.1

## 0.66.0

### Minor Changes

- d79dcb6: New rule `correctness/pattern-quantifier` (warning): reports a `pattern` such as `[0-9]{6}` on an `<input>` or a component. Svelte reads `{6}` as an expression, so the browser gets `[0-9]6` and rejects the values the field asks for. Write it as a string in braces, `pattern={'[0-9]{6}'}`.

### Patch Changes

- Updated dependencies [d79dcb6]
  - @svelte-vitals/core@0.66.0
  - svelte-vitals@0.66.0

## 0.65.0

### Minor Changes

- a73c730: An attribute whose value is one string, number or template literal in braces is read like the plain attribute: `tabindex={5}`, `pattern={'[0-9]{6}'}`, `<option value={0}>`, `alt={''}`, ``id={`main`}``. These used to count as unknown, so a rule stayed silent about them, or took `rel={'canonical'}` for a missing canonical link. The same goes for the props of a component. Values that have to be computed are still left alone, and so are `true`, `false`, `null`, and a `0` or `''` on `autofocus`, `autoplay` and `required`.
  
  Rules that judge attribute values can report more on existing code, mostly `a11y/pattern-title` and `a11y/placeholder-label-option`. A suppression already recorded for such a rule in a component covers these findings too.

### Patch Changes

- Updated dependencies [a73c730]
  - @svelte-vitals/core@0.65.0
  - svelte-vitals@0.65.0

## 0.64.2

### Patch Changes

- 052e82a: A child in a named slot is read outside the `let:` directives and `{@const}` tags of the component around it, as Svelte compiles it. In `<List let:items><button slot="footer" onclick={() => items.push(1)}>`, the button writes to the component's own `items`, so `correctness/unmutated-state` no longer reports that `$state` as never mutated, and `correctness/nonreactive-builtin-state` sees a write to a `Map` or `Set` there. The attributes of an element that has a `slot` attribute now see that element's own `let:`, so in `<button slot="footer" let:items onclick={() => items.add(1)}>` the write is no longer taken for one to the component's own `items`.
- Updated dependencies [052e82a]
  - @svelte-vitals/core@0.64.2
  - svelte-vitals@0.64.2

## 0.64.1

### Patch Changes

- 5c201ff: `security/handler-state-write` and `security/shared-state-import` read through a type assertion around the stored value: `export const seen = new Map() as Map<string, number>` in a server module that a `load` or action writes to, and `export const counter = new Counter() as Counter` in a `.svelte.ts` module, are reported like the same line without the assertion.
- 06c9411: `seo/single-h1` and `seo/heading-level-skip` no longer count two headings as rendering together when one sits in the `{:else}` of a block that is itself inside another `{#if}`, as in `{#if signedIn}<h1>…{/if}` beside `{#if ready}{#if signedIn}…{:else}<h1>…{/if}{/if}`. The outer block used to hide that the two tests rule each other out.
- 5c201ff: A `let:` directive that destructures more than one level, or with a rest element (`let:row={{ data: { items }, ...rest }}`), binds every name in it. A use of one of those names inside the tag is no longer read as a use of an import or `$state` variable of the same name.
- 5c201ff: Two more ways of writing a test that decides an `{#if}` are read, so headings, ids and landmarks in the arm it rules out are no longer counted (`seo/single-h1`, `seo/heading-level-skip`, `a11y/id-duplication`, `a11y/duplicate-landmark`):
  
  - a list search whose callback has a body: `PUBLIC.some((r) => { return page.url.pathname.startsWith(r); })`, also with `function (r) {…}`
  - a prop given a translation or message function imported under another name: `import { t as tr } from '$lib/i18n'` and `<Card title={tr('Details')}>`
- Updated dependencies [5c201ff]
- Updated dependencies [c5b8df8]
- Updated dependencies [06c9411]
- Updated dependencies [5c201ff]
- Updated dependencies [a42ac5b]
- Updated dependencies [5c201ff]
  - @svelte-vitals/core@0.64.1
  - svelte-vitals@0.64.1

## 0.64.0

### Patch Changes

- Updated dependencies [3093c78]
  - svelte-vitals@0.64.0
  - @svelte-vitals/core@0.64.0

## 0.63.1

### Patch Changes

- Updated dependencies [a95715f]
- Updated dependencies [f403d52]
  - svelte-vitals@0.63.1
  - @svelte-vitals/core@0.63.1

## 0.63.0

### Patch Changes

- Updated dependencies [d5e558f]
  - svelte-vitals@0.63.0
  - @svelte-vitals/core@0.63.0

## 0.62.0

### Patch Changes

- Updated dependencies [6aa6b01]
  - svelte-vitals@0.62.0
  - @svelte-vitals/core@0.62.0

## 0.61.0

### Patch Changes

- Updated dependencies [1d4f9a4]
- Updated dependencies [1d4f9a4]
  - svelte-vitals@0.61.0
  - @svelte-vitals/core@0.61.0

## 0.60.0

### Minor Changes

- b0377f7: The console report lists the rules of each severity by category: Correctness, Accessibility, Performance, Security, Architecture, then SEO. It used to rank them by count alone, so a tag missing from every route filled the five shown rules and hid the findings about the code. The category scores follow the same order, and the closing line says how many rules were left out per category. Severities still come first, so a missing `<title>` is still listed above every warning. Scores, exit codes and the other reporters are unchanged.

### Patch Changes

- Updated dependencies [b0377f7]
- Updated dependencies [c2cbbb6]
- Updated dependencies [5939005]
- Updated dependencies [f3f1ac9]
  - svelte-vitals@0.60.0
  - @svelte-vitals/core@0.60.0

## 0.59.1

### Patch Changes

- Updated dependencies [8f71e0b]
  - svelte-vitals@0.59.1
  - @svelte-vitals/core@0.59.1

## 0.59.0

### Patch Changes

- Updated dependencies [2f69885]
  - svelte-vitals@0.59.0
  - @svelte-vitals/core@0.59.0

## 0.58.1

### Patch Changes

- a13c328: `vite build` now judges the SvelteKit options the build runs with instead of reading them from the config source, on SvelteKit 2.62 and later. `paths.base`, the hash router, the import aliases and the `csrf` options are known there when they are computed, come from a function, or are passed to `sveltekit({ … })` in an inline Vite config. A `csrf` check that is on in the build is no longer reported because of a literal in the source, and a link that already starts with a computed base is no longer reported. A base the config computes still counts when it is empty in this build. The CLI and the live dashboard read the source as before.
  
  Findings of the import rules that a newly known alias brings can already be suppressed in a project that has an entry for that rule and file.
- Updated dependencies [a13c328]
  - @svelte-vitals/core@0.58.1
  - svelte-vitals@0.58.1

## 0.58.0

### Patch Changes

- 545894a: With `SVELTE_VITALS_DEBUG` set, the dev server's warning about a rule that failed now starts with `svelte-vitals:`, like every other warning of the plugin.
- a15940a: Two checks now match a parameter that is only part of a directory name (`a[...b]`, `a[[b]]`) as SvelteKit does.
  
  - The Vite plugin recognises `/a` and `/a/b/c`, as well as `/ab`, as pages of `src/routes/a[...b]`, and `/a` and `/ab` as pages of `src/routes/a[[b]]`. Such a route with `ssr = false` is now treated as the app shell it is, instead of being reported as a page without a title or an `<h1>`. One with `ssr = true` below a layout with `ssr = false` is now analyzed.
  - The CLI no longer takes a comparison of `page.url.pathname` with a one-segment template literal (`/${id}`) as certainly true on a route whose segment holds more than the parameter, such as `src/routes/a[b]` or `src/routes/a[...b]`. A layout's `<h1>` shown when the two differ was then reported as missing.
- 9a98517: The Vite plugin no longer skips a prerendered page as an app shell because an `ssr = false` route with a `[param]` or `[...rest]` can match its path too. With `ssr = false` in `src/routes/docs/[slug]`, the page `src/routes/docs/intro` was skipped. SvelteKit renders it from its own route, so it is now checked, and the build can report findings for it that were hidden before. Where the `ssr = false` route has an `[[optional]]` parameter, the page is still skipped, because SvelteKit may serve that path from either route.
  
  A directory such as `(a)(b)` or `(draft))` is now part of the path when a prerendered page is matched with its route, as in SvelteKit. Only a whole `(group)` is left out.
- 44888fb: The Vite plugin's build pass now reads SvelteKit's options from the Vite config file that Vite loaded, so a build run with `vite build --config <file>` is checked against that file, and a build that loads none is not checked against a `vite.config.*` it does not use. The live dashboard still reads the first `vite.config.*`, as the CLI does. It used to read the first `vite.config.*` of the project, which may not be in effect, for `paths.base`, the hash router, the aliases and the cross-site form check.
- Updated dependencies [8eed869]
- Updated dependencies [44888fb]
- Updated dependencies [3167948]
- Updated dependencies [3d11c6c]
- Updated dependencies [44888fb]
- Updated dependencies [719ff2e]
- Updated dependencies [3d11c6c]
- Updated dependencies [73971fc]
- Updated dependencies [3958ec8]
- Updated dependencies [70a997f]
- Updated dependencies [663fa44]
- Updated dependencies [4d29943]
- Updated dependencies [ea67592]
- Updated dependencies [a15940a]
- Updated dependencies [759f07f]
- Updated dependencies [3d11c6c]
- Updated dependencies [b179f4e]
- Updated dependencies [24abbe1]
  - svelte-vitals@0.58.0
  - @svelte-vitals/core@0.58.0

## 0.57.2

### Patch Changes

- Updated dependencies [ea0beac]
- Updated dependencies [435df2d]
- Updated dependencies [1d53b91]
- Updated dependencies [12d2afd]
- Updated dependencies [5e6e4ca]
- Updated dependencies [0d122ab]
- Updated dependencies [1eee7ec]
- Updated dependencies [6391afa]
- Updated dependencies [3d8dfe4]
- Updated dependencies [0b43de5]
- Updated dependencies [b705657]
- Updated dependencies [6779b80]
- Updated dependencies [98a7c42]
- Updated dependencies [3852cc6]
- Updated dependencies [37bb0fc]
- Updated dependencies [ca366ac]
- Updated dependencies [b1281c1]
- Updated dependencies [16c3ded]
- Updated dependencies [605eef3]
- Updated dependencies [c43cc9b]
- Updated dependencies [122e21a]
- Updated dependencies [2fe189a]
- Updated dependencies [403b65a]
- Updated dependencies [d9e44ea]
- Updated dependencies [924538b]
- Updated dependencies [8d2bbb3]
- Updated dependencies [4b160f8]
- Updated dependencies [e8c347b]
- Updated dependencies [39c07bb]
- Updated dependencies [5326355]
- Updated dependencies [38ed617]
- Updated dependencies [af169da]
- Updated dependencies [1b22f72]
- Updated dependencies [f0ed9c8]
- Updated dependencies [6249a1c]
- Updated dependencies [c82b793]
- Updated dependencies [d4b6c08]
- Updated dependencies [46d68d8]
- Updated dependencies [3542441]
- Updated dependencies [1a1717f]
- Updated dependencies [825c0ed]
- Updated dependencies [660c85f]
- Updated dependencies [5ee49bc]
- Updated dependencies [e3fe94a]
- Updated dependencies [c620f15]
- Updated dependencies [e51851f]
- Updated dependencies [db9be13]
- Updated dependencies [d21172e]
- Updated dependencies [62e3cbe]
- Updated dependencies [097d1fa]
  - svelte-vitals@0.57.2
  - @svelte-vitals/core@0.57.2

## 0.57.1

### Patch Changes

- Updated dependencies [c68ae98]
- Updated dependencies [821799d]
  - svelte-vitals@0.57.1
  - @svelte-vitals/core@0.57.1

## 0.57.0

### Patch Changes

- Updated dependencies [86da06d]
- Updated dependencies [86da06d]
  - svelte-vitals@0.57.0
  - @svelte-vitals/core@0.57.0

## 0.56.1

### Patch Changes

- Updated dependencies [523d42a]
- Updated dependencies [a73b85f]
  - svelte-vitals@0.56.1
  - @svelte-vitals/core@0.56.1

## 0.56.0

### Patch Changes

- Updated dependencies [208b1d9]
  - svelte-vitals@0.56.0
  - @svelte-vitals/core@0.56.0

## 0.55.5

### Patch Changes

- a71a437: `correctness/base-path-navigation` now names the SvelteKit 3 spelling next to the SvelteKit 2 one. SvelteKit 3 reads a leading `/` as a route ID, so `resolve('/blog/hello-world')` does not type-check there, while SvelteKit 2 requires the slash. The message gives both (`resolve('/blog/hello-world')`, and `resolve('blog/hello-world')` in SvelteKit 3), and the texts say `paths.base` instead of `kit.paths.base`. Detection is unchanged.
- 9d7e618: The fix hints of `correctness/server-browser-global` and `correctness/instance-browser-global` now name `$app/env`, the module SvelteKit 3 moved `browser` to, next to `$app/environment`.
- badaa20: The build-time analysis now runs under SvelteKit 3. SvelteKit 3 prerenders in Vite's `buildApp` phase, after every `closeBundle`, so the plugin found no prerendered pages there and printed no report, wrote no `outFile` and never failed the build.
- badaa20: `@svelte-vitals/vite` now accepts SvelteKit 3 as a peer, and `svelteVitalsHandle()` type-checks against both SvelteKit 2's and 3's `Handle`.
- 27862fb: The options passed to `sveltekit()` in the Vite config are now read for `alias`, `files.lib` and `router.type`. That is SvelteKit 3's only config home, and SvelteKit 2.62+ accepts it too. `dev` and `building` are recognized from `$app/env` as well as from `$app/environment`.
  
  In an app that passes options to `sveltekit()`, this changes three things. Modules behind an alias declared there are followed, so rules can report in files they did not reach before. A `$lib` alias declared there, which is how a SvelteKit 3 app keeps `$lib`, is used in place of the `src/lib` default. And `svelte.config.js` is no longer read for the hash router, since SvelteKit ignores that file once the plugin has options.
- 5dd52b6: `security/handler-state-write` now treats SvelteKit 3's other server-only locations like `src/lib/server`: any `server` directory outside `src/routes` and `static`, and any file with a `server` segment in its name (`db.server.ts`). A handler's `.set()`/`.update()` on an export from one is reported only when that export is positively a store kept in memory. This applies to SvelteKit 2 projects too, although SvelteKit 2 itself knows only `$lib/server` and `*.server.*`: a finding on a write into one of these locations disappears there unless the export is such a store. When the target is a `.svelte.ts` module with module-scope `$state`, the import can then show up as a `security/shared-state-import` warning instead, which a recorded `handler-state-write` suppression does not cover.
  
  Two readings changed with it.
  
  - An export initialized with `writable(…)` from `svelte/store` counts as a store kept in memory, so a handler writing to one in a server-only location, `src/lib/server` included, is now reported. This is a new finding of an existing rule, so a project's recorded suppressions for it can already cover it.
  - A write through a namespace import (`stores.user.set(…)` on `import * as stores`) is matched against the member it writes to, everywhere. In a server-only location that can add a finding; outside one, a write to a member that is a persistence client is no longer reported.
- Updated dependencies [a71a437]
- Updated dependencies [c139bfe]
- Updated dependencies [9d7e618]
- Updated dependencies [27862fb]
- Updated dependencies [5dd52b6]
  - @svelte-vitals/core@0.55.5
  - svelte-vitals@0.55.5

## 0.55.4

### Patch Changes

- Updated dependencies [c5013e0]
- Updated dependencies [434c131]
- Updated dependencies [179e322]
- Updated dependencies [254fa3e]
- Updated dependencies [0c2e5d4]
- Updated dependencies [0fafa1e]
- Updated dependencies [aaf5749]
- Updated dependencies [de3335c]
- Updated dependencies [557e969]
- Updated dependencies [7247e11]
- Updated dependencies [394fe8b]
- Updated dependencies [1beaefe]
- Updated dependencies [ddcd8af]
- Updated dependencies [75207c2]
  - svelte-vitals@0.55.4
  - @svelte-vitals/core@0.55.4

## 0.55.3

### Patch Changes

- ebd7b12: `seo/heading-level-skip` reads an element with `role="heading"` as a heading of its `aria-level` (any positive integer; 2 without one), in source analysis and in the Vite plugin's rendered pass; one whose `aria-level` is an expression holds its place without a level. `seo/single-h1` does not count it as an `<h1>`.
- f5b892c: `performance/sequential-awaits` reads a method of an object the load created itself, awaited for its effect alone (`const auth = getAuth(); await auth.initialize()`), as filling that object, so a later await that reads it is dependent rather than reported as independent. In a universal load, `performance/load-waterfall` now reports such a chain as dependent.
- 40212ba: `correctness/base-path-navigation` follows `paths: { base }` to a top-level `const base = ''` and stays silent, as it does for an explicit `base: ''`.
- 45cce07: `correctness/base-path-navigation` no longer treats a `paths.base` branch SvelteKit refuses to load as a base: a literal that does not start with `/`, or ends with `/` (`base: process.env.TAURI ? './' : ''`). Such a config fails to load in that branch. In the example neither branch can produce a served base, so the app is only ever served at the root and its root-relative links are not reported; a valid branch beside a refused one (`tauri ? './' : '/repo'`) is still checked.
- ebd7b12: `correctness/prop-mutation` reads a prop declared `x = $bindable() as T` as bindable, like `x = $bindable()`.
- db81d4d: `seo/single-h1`, `a11y/id-duplication` and `a11y/duplicate-landmark` decide a component's `{#if}` that joins prop tests with `&&` or `||` (`{#if showcase && layout === 'cover'}`) when the use decides each of them, as they already did for a single prop's test.
- f5b892c: A heading whose own conditions leave only one arm of an earlier `{#if}…{:else}` block now renders with that arm, so `seo/heading-level-skip` judges it against the heading that arm renders (after `{#if !rule}…{:else}<CardTitle />{/if}`, a heading in `{#if open && rule}` follows that title). Findings this moves can already be pre-suppressed in projects with recorded entries for that rule.
- fcfc4ef: `correctness/each-key` and `correctness/each-index-key` keep the imported-constant-list exemption when the exporting module reads the list through a `const` alias (`const labels = custom ?? DAYS`, or one branch of `?:`); a write through the alias still keeps the list keyed.
- edaec99: A component's `{#if}` on a `$derived` that only trims or defaults a prop (`$derived(title?.trim() ?? '')`) is decided by that prop like `{#if title}`, and a call given a non-empty string literal (a translation call such as `t('Title')`) counts as non-empty text for such a test. Findings this moves can already be pre-suppressed in projects with recorded entries for the heading and a11y rules.
- 187a636: `seo/single-h1`, `a11y/id-duplication` and `a11y/duplicate-landmark` decide a component's `{#if}` on a `$derived` that holds a prop test (`const embedded = $derived(variant === 'embedded')`, `{#if embedded}`) like the test itself, when the use passes the prop literally.
- edaec99: Imports from `'.'` and `'..'` now resolve to the index module of the directory they name, so the components and constant lists it re-exports are followed.
- dace645: An import from a module whose name contains a dot (`$lib/dua.model`) now resolves to its `.ts`/`.js` file, so `correctness/each-key` exempts a constant list it exports like any other.
- d282d4d: `correctness/each-key` and `correctness/each-index-key` read a member access through a type assertion (`(LIST as readonly string[]).includes(x)`) as a read, so a constant list its module casts keeps its exemption; a mutating call through one (`(list as string[]).push(x)`) still counts.
- fd8a873: `correctness/each-key` and `correctness/each-index-key` keep the exemption for a constant list a module exports and hands to an imported or built-in function (`export const KINDS = [...] as const; z.enum(KINDS)`). Handing it to a function the module declares still takes the exemption away, since that function could reorder it.
- 1a04230: `correctness/each-key` and `correctness/each-index-key` no longer lose a constant list's exemption when a parameter or an `{#each}` item elsewhere in the component has the same name.
- f871df0: `correctness/effect-as-derived` no longer reports an `$effect` that assigns a state from its own previous value (`name = name.trim()`, `level = levels[i] ?? level`), which a `$derived` cannot read, as it already skips `+=`.
- 2fe6b3b: `seo/single-h1` counts a heading below `{#if}` blocks without an `{:else}` as part of the one arm its conditions leave in a block with an `{:else}` (`{#if signedIn}<h1>…{/if}` against an `<h1>` in the `{:else}` of `{#if signedIn}`), so the two are no longer reported as multiple `<h1>`s.
- 1a04230: `seo/single-h1` and `seo/heading-level-skip` read `{#if}` blocks without an `{:else}` in one arm (no other block, `{#each}` or component between them) whose conditions contradict each other on one value (`{#if pitch}` and `{#if !pitch}`, `{#if step === 0}` and `{#if step === 1}`, also as one condition of an `&&`) as arms of one block, so an `<h1>` in each no longer counts as two.
- d282d4d: `seo/single-h1` and `seo/heading-level-skip` also read `{#if}` blocks comparing one value with `==` to different numbers (`{#if step == 0}`, `{#if step == 2}`) as arms of one block; loose comparisons to strings can both hold (`x == '0'`, `x == '00'`) and are not.
- f5b892c: `security/handler-state-write` no longer reports a `.set()` on an export under `$lib/server` that is an object literal whose properties are all functions (`export const data = { get, set }`): such a facade holds no data, and `.set()` calls its own method.
- 057acff: `seo/canonical-url` and `seo/description-presence` report as `info` instead of `warning` on a route whose server `load` (its own, or a layout's above it) sends a request without a session away first, e.g. `if (!locals.user) redirect(302, '/login')` or `error(401)`: a crawler never gets past that redirect or error. The finding's recommendation says why. Gates in `hooks.server.ts` or in the browser are not read, and a severity set for either rule in `rules` still applies. Source analysis only; the Vite plugin's rendered pass reads prerendered pages, which have no session gate.
- 45cce07: `security/handler-state-write` and `security/shared-state-import` no longer report a write only the browser reaches: one after an early return such as `if (!browser) return;` in a universal `load`, inside `if (browser)`, or on the right of `browser && …`. In the browser each visitor has their own copy of the module, so such a write is not shared across requests. A write on the server side of the guard (`if (!browser) user.set(…)`) is still reported.
- d282d4d: `security/handler-state-write` and `security/shared-state-import` count `.update(…)` as a store write only when its argument is an updater function (a function literal, or a name the module binds to a function). A database client's `update` — `prisma.post.update({ … })`, `db.update(table).set({ … })` — writes no module state and is no longer reported, wherever the client is imported from.
- ebd7b12: `security/handler-state-write` no longer reports a handler's `.set()`/`.update()` on a repo-local import outside `src/lib/server` when the target module exports that binding as a client: `new` of a class imported from an installed package, or of a class the module declares that extends nothing and keeps no `Map`/`Set`/`WeakMap`/`WeakSet` field (`export const kv = new KvService()`), or a call into an installed package (`drizzle(url)`, `createClient(…)`) after resolving the app's `kit.alias` entries. Store factories from `svelte/store` or a `*store*` package stay reported.
- 06335c6: An app whose `svelte.config.js` sets `kit.router.type: 'hash'` is read as never server-rendering, as with a root `ssr = false`, so the rules about code running during SSR no longer report it, and the Vite plugin skips its prerendered app shell as it does an `ssr = false` route's. A page whose component script, or a layout's above it, throws on every render (a top-level `throw`, `redirect()` or `error()`) is read as never rendering, and route-level checks skip it. The Vite plugin no longer fails its analysis on a large prerendered site: a rule returning hundreds of thousands of results overflowed the stack, and a JSON report longer than the longest string V8 can hold is now written route by route.
- 6697e00: `seo/heading-level-skip` reads a route's headings in document order in source analysis: the page where its layout renders its children (a layout heading after `{@render children()}` no longer comes before the page's), a snippet's heading at its `{@render}`, and a heading a child component renders at the component's tag. A component's heading closes a gap before a route file's heading where it renders whenever that heading does (not from a closed dialog or menu), and is never reported itself. A `<svelte:element>` of an undetermined level holds its place without a level, and the heading after it is not judged. A page heading that skips from a component's heading (a `PageHeader` `<h1>`, then the page's `<h3>`) is now reported; one a component's heading closes the gap before is not. When the heading before sits in an `{#if}` arm, the last heading of every arm counts (not inside a loop the flagged heading is outside), and an `{#each}` body counts as possibly empty. The new findings keep the rule's `route` and `location` key, so a project's recorded `seo/heading-level-skip` suppressions may already cover some of them.
- 45cce07: `seo/single-h1` now also decides a component's `{#if typeof prop === 'string'}` and `{#if prop.length > 0}` (and `>=`, `<`, `<=`, `===`, `!==` against a number) from the use: a literal value, an object or array literal (for `typeof`), or the prop's default. A table card whose `<h1>` renders only when a `title` is passed no longer counts as an extra `<h1>` on pages that pass none, and such a page can now be reported as missing one.
- 45cce07: `seo/json-ld` now counts `{@html item}` inside an `{#each}` over a list the source names for JSON-LD (`{#each metadata.jsonLdScripts as script}{@html script}{/each}`) as a JSON-LD block, in `<svelte:head>` and in the body. The block counts as present even when the list may be empty on a route.
- 1a04230: `seo/json-ld` now also reads `{@html}` as JSON-LD when the source calls it structured data (`{#each structuredData as ld}{@html ld}{/each}`), or when it renders a script binding built by a function named for JSON-LD (`const siteLd = jsonLd(data)`).
- fd8a873: A layout that renders `{@render children()}` (or `<slot />`) in several arms of one `{#if}` now places the page in each of those arms instead of above the block. Its other arms are then exclusive with the page: `seo/single-h1`, `a11y/id-duplication` and the landmark rules no longer count a heading, id or landmark that only the arm without the page renders. `seo/heading-level-skip` also judges the page against each arm's own headings, so it can report a skip that only one arm has. A `seo/single-h1` finding on such a route may now name a different extra `<h1>`, so a suppression recorded for the old location no longer matches it.
- dace645: A layout `{#if}` whose test is an imported binding (`{#if FLAG}`, `{#if !FLAG}`) that one of the app's own modules exports as the literal `false` now renders only the arm that value selects. When no place the layout renders its children is left, the page and the layouts below it contribute no landmarks, ids, headings or images on that route (`a11y/duplicate-landmark`, `a11y/top-level-landmark`, `a11y/id-duplication`, `seo/single-h1`, `seo/heading-level-skip`); its head still counts. Findings this moves can already be pre-suppressed in projects with recorded entries for those rules.
- f871df0: `performance/lcp-image` places a page's images at its layout's `{@render children()}` when the layout renders its children in one place, so a layout image after the page content is no longer read as the route's first image.
- fcfc4ef: `correctness/instance-browser-global` treats a name a legacy component's `$: name = …` declares as the component's own binding, so `$: history = state.history` is no longer read as `window.history`.
- 45cce07: Analysis no longer slows down quadratically on very large source files. Every recorded line number was computed by counting newlines from the start of the file, so a project with generated components of a few megabytes each took minutes, and one did not finish within a CI job's time limit; line numbers now come from a per-file index, and that project is analyzed in seconds. Reported lines are unchanged.
- ebd7b12: A page whose `load` first exits on `if (!FLAG)`, where `FLAG` (or `FLAGS.member` of an object literal) is exported as the literal `false` by one of the app's own modules, is read as never rendering, so the route-level rules skip it like a page whose load always redirects.
- 809549e: A page whose `load` an imported factory builds (`export const load = createRedirect(…)`) is read as never rendering when the function the factory returns redirects or errors on every call, and a guard that returns a redirect (`if (!user) return redirect(…)`) no longer stops a `load` from being read as always redirecting. Route-level checks skip such pages, as they already did for a `load` that redirects in its own body.
- edaec99: `performance/sequential-awaits` and `performance/load-waterfall` read a container that a callback over an earlier await's result fills (`lists.forEach((l) => ids.add(l.id))`) as carrying that result, so a later await that reads it is dependent.
- fcfc4ef: `seo/single-h1` and `seo/heading-level-skip` follow a markdown module rendered as a component (an mdsvex `.md` or `.svx` import) and read its ATX headings. A component held in a `let` with `$derived` or assigned by a legacy `$: Content = …` is followed like one in a `const`; when it holds one of several modules that each always render a heading, `seo/heading-level-skip` places one of an undetermined level there and does not judge the heading after it.
- 2fe6b3b: `seo/title-presence` counts a title set by an exported function of a repo-local module that a page or layout script calls (`$effect(() => syncTitle())`, where `syncTitle` assigns `document.title`), on a route nothing else titles. Like a `document.title` in the component's own script, it counts only on routes that are never server-rendered.
- db81d4d: `performance/namespace-import` treats `@/…` and `~/…` specifiers as local aliases, not packages, and no longer reads an aliased named import of the same name (`import { Dialog as Primitive }`) as a whole use of the namespace.
- 7b5521b: `export const ssr = dev` and `export const csr = dev` (with `dev` from `$app/environment`) are read as `false`, their value in every production build. Rules that exempt routes never rendered on the server (`security/server-module-state`, `security/shared-state-import`, `security/handler-state-write`, the browser-global checks) now exempt them. The Vite plugin now skips their prerendered app shells instead of reporting each as a page missing its `<title>`. `seo/ssr-disabled` reports `ssr = dev`: projects may see a new finding for it, and recorded suppressions for that rule may already cover it. A file exporting `ssr = dev` still has its module scope checked by `correctness/server-browser-global`, since SvelteKit imports it on the server to read the option. `performance/load-waterfall` now also exempts loads whose route turns `csr` off through a layout, following the nearest `csr` export as SvelteKit does; a layout's load is exempt only when every page under it has `csr` off. Where a node's universal and server modules both export `ssr` or `csr`, the universal one now wins, as in SvelteKit.
- f871df0: A component that declares a local without an initializer under the name of one of its `$state`s (`let err = $state();` and, in a function, `let err;`) no longer fails to parse, so its findings are reported instead of being skipped.
- 40212ba: `performance/load-waterfall` and `performance/sequential-awaits` no longer count `await Promise.all([a.json(), b.json()])`, which only reads the bodies of responses already received, as a hop.
- dace645: An `{#if}` in a component that one prop decides now counts, for landmarks and ids, only the arm the use selects when it passes that prop literally or not at all, as it already did for headings (`a11y/id-duplication`, `a11y/duplicate-landmark`, `a11y/top-level-landmark`). Findings this moves can already be pre-suppressed in projects with recorded entries for those rules.
- 9089303: `correctness/prop-mutation` no longer reports a mutating method name (`clear`, `delete`, `set`, …) called with `await` or chained with `.then`/`.catch`/`.finally`: the array, Set and Map methods are synchronous, so such a call is a client's own API (`await db.items.clear()`), not a mutation of the prop.
- db81d4d: `correctness/prop-mutation` no longer reports a legacy-mode mutating call that the same `$:` statement reassigns the prop with (`$: data = data.sort(…)`), as it already did within one function.
- ebd7b12: `performance/render-blocking-script` no longer reports a `<svelte:head>` script on a route that is never server-rendered (`ssr = false` along its layout chain), where the client adds it after parsing; a script in `src/app.html` is still reported.
- 7b5521b: `performance/responsive-image` reads a quoted lone expression (`src="{logo}"`) like `src={logo}`, so an imported `.svg` is exempt in both forms.
- dace645: `correctness/unmutated-state` and `performance/state-raw` no longer report a `$state` that a function returns (`return live`), since its caller holds the reference and may mutate it.
- edaec99: Any `{#if}` in a layout or page, not only one around `{@render children()}`, is now decided per route by its request test, and the test may also be `page.route.id` against a literal or in an array literal (`[...].includes(page.route.id)`), a regex literal's `.test()` of the path, or the path's `===` against a template literal (each `${…}` taken as the route parameter in its place). Headings, landmarks and ids of an arm a route cannot render are no longer counted there (`a11y/id-duplication`, `a11y/duplicate-landmark`, `a11y/top-level-landmark`, `seo/single-h1`, `seo/heading-level-skip`); a section heading that renders only on another route can now leave a route without an `<h1>`. Findings this moves can already be pre-suppressed in projects with recorded entries for those rules.
- 1a04230: `security/server-module-state` no longer reports a reassignment only the browser reaches (inside `if (browser)`, on the right of `browser && …`, or after `if (!browser) return;`), the same guard `security/handler-state-write` already honours.
- 7b5521b: `seo/single-h1` and `seo/heading-level-skip` read two headings in one file as never rendering together when both sit below `{#if}` blocks without an `{:else}` and their conditions cannot all hold, such as `{#if (open && !hide) || always}` against `{#if (!open || hide) && !always}`, or `{#if a || b}` against `{#if !a}` with `{#if !b}` inside it.
- b102e0f: `seo/sitemap-xml` now counts a `+server` endpoint whose route name takes an optional parameter, such as `src/routes/sitemap[[page]].xml/+server.ts`, as serving `/sitemap.xml`: SvelteKit answers the bare name through it too. It no longer reports such a project as missing a sitemap.
- f871df0: `correctness/unmutated-state` no longer reports a `$state` that a getter hands out (`{ get rows() { return rows; } }`) unless it holds a primitive, since whoever reads the getter can write through it. Writes through a type assertion or a non-null assertion (`(data as T).x = 1`, `bind:value={q.limit!}`, `game!.decks = …`) now count as writes wherever a rule tracks them, so `correctness/prop-mutation` can report such writes to a prop; projects with recorded suppressions for that rule may already have these findings suppressed.
- ebd7b12: `seo/single-h1` and `seo/heading-level-skip` no longer read anything inside an `<svg>` (without a `<foreignObject>`) as a possible heading. An icon component that draws its shapes with `<svelte:element this={tag}>` (lucide's `Icon.svelte`) no longer makes every route that renders it skip the "Missing `<h1>`" check, so a route with icons and no `<h1>` is reported again.
- f871df0: `seo/title-presence` counts a title the script sets with `document.title = …` on routes that are never server-rendered (`ssr = false`), as it already does for a component mounted with `import()`. A script that also reads `document.title` only rewrites a title set elsewhere and is not counted, and a server-rendered route's HTML still has no such title.
- ebd7b12: A layout that renders its children in several arms of one `{#if}` now leaves out, per route, the arms whose test reads `page.url.pathname` (`$page` too, directly or through `$derived`) with `startsWith`, `endsWith`, `includes` or `===` against a string literal and cannot hold on that route's path. Landmarks, ids and headings of an arm the route never renders are no longer counted with its page (`a11y/duplicate-landmark`, `a11y/top-level-landmark`, `a11y/id-duplication`, `seo/single-h1`, `seo/heading-level-skip`). Findings this moves can already be pre-suppressed in projects with recorded entries for those rules.
- 577cee6: The build-mode HTML check now reads prerendered pages from `kit.outDir`. It used to look only in `.svelte-kit/output/prerendered/pages`, so an app that sets `kit.outDir` (directly, or computed in `svelte.config.js` from an environment variable) had its prerendered pages skipped with "no prerendered pages found". The plugin takes the directory from SvelteKit's own resolved build output (`${kit.outDir}/output/server`), so a computed `outDir` is read as SvelteKit resolved it. The `prerenderDir` option still overrides it.
- b295bef: The build-mode HTML check no longer skips a prerendered page that sets `ssr = true` under a layout with `ssr = false`. It used to treat every route under such a layout as the empty app shell, so a site whose root layout turns SSR off for an app dashboard while its landing, legal and docs pages turn it back on had none of those pages checked. Each page now takes the nearest `ssr` export along its own files and its layout chain, as the CLI reads it. Only a literal `ssr = true` turns SSR back on there; an `ssr` export the analyzer cannot evaluate (an imported value) is read as inheriting, so the page is skipped as a shell under a disabled layout. A route with no matching source page is still skipped when an `ssr = false` `+page` or `+layout` module covers it.
- 1c78785: `seo/single-h1`, `a11y/id-duplication` and `a11y/duplicate-landmark` decide a component's `{#if}` on a member of an undestructured `$props()` binding (`let props = $props()`, `{#if props.withHeading}`) like one on a destructured prop.
- Updated dependencies [ebd7b12]
- Updated dependencies [bec25f3]
- Updated dependencies [f5b892c]
- Updated dependencies [40212ba]
- Updated dependencies [45cce07]
- Updated dependencies [ebd7b12]
- Updated dependencies [fb6d618]
- Updated dependencies [db81d4d]
- Updated dependencies [f5b892c]
- Updated dependencies [fcfc4ef]
- Updated dependencies [edaec99]
- Updated dependencies [187a636]
- Updated dependencies [edaec99]
- Updated dependencies [dace645]
- Updated dependencies [d282d4d]
- Updated dependencies [fd8a873]
- Updated dependencies [1a04230]
- Updated dependencies [f871df0]
- Updated dependencies [2fe6b3b]
- Updated dependencies [22d84fd]
- Updated dependencies [1a04230]
- Updated dependencies [d282d4d]
- Updated dependencies [3684392]
- Updated dependencies [6fe1b26]
- Updated dependencies [f5b892c]
- Updated dependencies [057acff]
- Updated dependencies [45cce07]
- Updated dependencies [d282d4d]
- Updated dependencies [ebd7b12]
- Updated dependencies [06335c6]
- Updated dependencies [6697e00]
- Updated dependencies [45cce07]
- Updated dependencies [a2cecee]
- Updated dependencies [45cce07]
- Updated dependencies [1a04230]
- Updated dependencies [fd8a873]
- Updated dependencies [dace645]
- Updated dependencies [9fe2dec]
- Updated dependencies [bc8a197]
- Updated dependencies [f871df0]
- Updated dependencies [fcfc4ef]
- Updated dependencies [45cce07]
- Updated dependencies [e6d1d31]
- Updated dependencies [ebd7b12]
- Updated dependencies [809549e]
- Updated dependencies [edaec99]
- Updated dependencies [fcfc4ef]
- Updated dependencies [2fe6b3b]
- Updated dependencies [db81d4d]
- Updated dependencies [1b9a6ff]
- Updated dependencies [7b5521b]
- Updated dependencies [f871df0]
- Updated dependencies [40212ba]
- Updated dependencies [dace645]
- Updated dependencies [9089303]
- Updated dependencies [db81d4d]
- Updated dependencies [aee2613]
- Updated dependencies [23fa775]
- Updated dependencies [b6f52d3]
- Updated dependencies [ebd7b12]
- Updated dependencies [7b5521b]
- Updated dependencies [dace645]
- Updated dependencies [edaec99]
- Updated dependencies [627fb73]
- Updated dependencies [fb6d618]
- Updated dependencies [7e39da6]
- Updated dependencies [1a04230]
- Updated dependencies [7b5521b]
- Updated dependencies [b102e0f]
- Updated dependencies [4ad3d99]
- Updated dependencies [f871df0]
- Updated dependencies [ebd7b12]
- Updated dependencies [4ad3d99]
- Updated dependencies [f871df0]
- Updated dependencies [5bb872d]
- Updated dependencies [3f7634a]
- Updated dependencies [fb6d618]
- Updated dependencies [ebd7b12]
- Updated dependencies [b295bef]
- Updated dependencies [1c78785]
  - @svelte-vitals/core@0.55.3
  - svelte-vitals@0.55.3

## 0.55.2

### Patch Changes

- 3ae5bd5: Source analysis reads more of `src/app.html`'s `<head>`, which renders on every route. A `<script type="application/ld+json">` there now counts as the route's JSON-LD (`seo/json-ld` no longer reports it missing), with a dynamic value when its body holds a `%…%` placeholder, and a `<link rel="preconnect">` or `rel="dns-prefetch"` counts as the hint `performance/preconnect` looks for. A tag carrying a `%…%` placeholder (SvelteKit's own, such as `%sveltekit.assets%`, or one a `transformPageChunk` hook replaces, such as `%title%`) now counts as present with a dynamic value, judged by `treatDynamicAs`, instead of being ignored or read as the literal placeholder text. So a `<title>%title%</title>` is no longer measured by `seo/title-length` as seven characters, and a `<meta property="og:image" content="%sveltekit.assets%/og.png">` is no longer reported missing; a shell title or description filled by a hook is no longer reported by `seo/duplicate-title` or `seo/duplicate-description`, because its value is unknown.
- 951e7dc: `correctness/each-key` and `correctness/each-index-key` no longer report an `{#each}` over a constant list imported from a module in the project: an `export const LIST = [ … ]` array literal (`as const` and `satisfies` included) that the module never writes, imported through `$lib` or another `kit.alias`, a relative path or a barrel, and iterated as `LIST` or `ns.LIST` of a namespace import. The component itself is held to the same reads a same-file constant list is. Lists from packages or JSON files, and exports that are not array literals, are still reported. Writes to the list from other modules that import it are not checked.
- ff2d4e5: `correctness/each-key` and `correctness/each-index-key` now skip `{#each}` over a constant list imported as `./state.svelte` from a `state.svelte.ts`/`.svelte.js` runes module, and over a constant list that its module or component also iterates with `for (… of LIST)`.
- 4b233ff: `correctness/each-key` and `correctness/each-index-key` now treat copying a constant list into a new array literal (`[...tabs, extra]`) as a read, in the component and in the module an imported list comes from. Such a copy cannot reorder the original, so an `{#each}` over the list is no longer reported. Passing the list, or spreading it anywhere else, still keeps it reported.
- 3ae5bd5: Source analysis now reads a `<title>` written at the top level of a component that a page or layout renders inside `<svelte:head>` (`<svelte:head><MetaTag title={…} /></svelte:head>` with `<title>{title}</title>` in `MetaTag.svelte`). Its `<meta>` and `<link>` tags were already read; the title was dropped, so every route using such a component was reported as missing a `<title>` (`seo/title-presence`, critical).
- 4b233ff: `seo/single-h1` now counts, in a component's `{#if}` that one prop decides (`{#if isHome}`, `{#if !title}`, `{#if variant === 'detail'}`), only the arm that prop selects, when the use passes the prop literally or not at all (its default, or `undefined`). A navigation bar whose `<h1>` renders only on the home page is no longer counted as a second `<h1>` on every other page. A prop passed as an expression or spread, bound, or written by the component itself still leaves every arm counted. A page whose only `<h1>` sat in such an arm can now be reported as missing one.
- d280047: Source analysis now follows components from npm packages when the checkout is installed. It covers the Svelte packages that the app's `package.json` declares from a registry, meaning any range other than `workspace:`, `link:`, `file:` or `portal:`. A package counts as a Svelte package when it publishes a `svelte` export condition or a `svelte` field. svelte-vitals finds each package as Node does, in the first `node_modules/<name>` from the app's directory upward, and stops at the directory holding `.git`. It reads through pnpm's links, and resolves the import through the package's `exports` (conditions in declaration order over `svelte`/`import`/`module`/`default`), or its `svelte` field when there is no `exports`. The `<title>`, meta tags, JSON-LD and headings such a component renders (`import { Head } from '@acme/ui'`) now count for the routes that render it, which removes false "Missing" findings. An `<h1>` inside the package can also produce a new `seo/single-h1` finding located in `node_modules`. Known libraries keep their adapters (`svelte-meta-tags`, `svelte-seo`, `svead`), and `metaComponents` still applies when a component cannot be followed. A package file that does not parse leaves that component unfollowed instead of failing the run. Accessibility rules, `correctness/each-key` and the import-following rules do not look inside these packages. An uninstalled checkout behaves as before. A workspace package without `exports` now resolves its bare name through its `svelte` field as well.
- 3ae5bd5: `{@html NAME}` in `<svelte:head>` now counts as a JSON-LD block when the script binding `NAME` is built from a string holding a `<script type="application/ld+json">` tag (``let ld = $derived(`${LT}script type="application/ld+json">…`)``), not only when the `{@html}` expression itself names JSON-LD. Routes that emit their structured data this way are no longer reported by `seo/json-ld`.
- 4b233ff: `seo/json-ld` now counts JSON-LD in `<body>` as well as `<head>`, since search engines read it anywhere in the document. Source analysis counts a JSON-LD `<script>` or `{@html}` the markup renders outside `<svelte:head>` as a dynamic block, and the build pass reads `<script type="application/ld+json">` in the rendered `<body>`. A `{@html NAME}` binding is also recognised when its opening tag is assembled from fragments (`"<scr" + 'ipt type="application/ld+json">'`) or built from another such binding. A block under a condition counts as present on every route that renders its component, so a route that renders the component without the condition holding is no longer reported as missing JSON-LD.
- 3ae5bd5: A page whose own `load` throws SvelteKit's `error()` on every path, like one that always redirects, now counts as never rendering: the route shows its `+error` page instead, so the route-level checks skip it (the component rules still read its files). A route under maintenance (`error(503)`) was reported as missing its title, description, social tags and `<h1>`.
- 667cd93: The `svelte-meta-tags` adapter now reads `additionalMetaTags`: each inline `{ property | name, content }` entry counts as that `<meta>`, so an `og:image` or `twitter:image` passed there is no longer reported missing. An entry or list it cannot read inline counts as a meta of any name, which only keeps meta tags from being reported missing.
- 667cd93: `performance/namespace-import` no longer reads an interface or type-literal member named like the namespace (`interface Props { toast: toast.Options }`) as a whole-namespace use, so a namespace used only through static member access and type positions is not reported.
- 44d2c09: Components imported through a package.json `imports` entry (`#lib/*`, as svelte.dev and many SvelteKit apps use) are now followed like `$lib` imports. They were treated as unresolvable, so their headings, head tags and landmarks were invisible: a page whose `<h1>` came from `#lib/ui/heading.svelte` was reported as "Missing `<h1>`".
- 8ea1804: A page whose own `load` always redirects no longer gets route-level findings. Such a page never renders a document, yet it used to be reported as missing its `<title>`, description, `<h1>` and the rest. The CLI now recognises a `redirect()` or `throw redirect()` sitting directly in the body of the `load` exported from the page's `+page.ts` or `+page.server.ts`, with no earlier `return` and not inside a condition, `try` or helper function, and skips the route's head, heading, image and landmark checks; component-level rules still read its files. This holds under `--route` as well. The Vite plugin skips the redirect stub SvelteKit writes for a route that redirected during prerendering.
- 188400c: `performance/responsive-image` no longer reports the fallback `<img>` of a `<picture>` whose `<source>` elements carry a `srcset`: the browser picks from those candidates.
- 8ea1804: `performance/responsive-image` no longer reports an SVG `<img>`: a vector image scales to any size from one file, so a `srcset` has nothing to choose between. An image counts as SVG when its `src` path ends in `.svg` (query and fragment ignored) or is an inline `data:image/svg+xml` URI, and, in source analysis, when `src={logo}` names a binding imported from a `.svg` file or the literal tail of a mixed value ends in `.svg` (`src="{base}/rss.svg"`). The other image rules still check SVG images as before.
- 4e25000: Source analysis now understands the `svead` meta package, as it already does `svelte-meta-tags` and `svelte-seo`. `<Head seo_config={…}>` counts for `<title>`, the description, the canonical link, `og:title`, `og:description`, `og:url` and `twitter:card`, and for `og:image` when the config sets `open_graph_image`. A config it cannot read inline (a variable, or an object with a spread) counts for all of them as dynamic. `<SchemaOrg>` counts as a dynamic JSON-LD block. Routes that render svead's `<Head>` no longer report these tags as missing. The model follows svead 0.0.12 and later, where the Open Graph tags and `twitter:card` render whether or not `open_graph_image` is set; the per-prop `<Head title url image>` API from before 0.0.10 is read too, with its Open Graph tags and `twitter:card` counted as dynamic when `image` is passed. Because svead is now read directly, a `Head` entry in `metaComponents` no longer applies to it.
- b9aa87f: A `vite build` that prerenders no pages (an SPA served from a fallback page, or an app with nothing opted into prerendering) no longer finishes silently with nothing checked. The plugin now prints one warning that route analysis was skipped, and still runs the project-wide source scan, reports it, and fails the build when its findings reach `failOn`. Such a build can therefore start failing on source findings it never checked before. `seo/html-lang` is not reported in that case, since there is no rendered `<html>` to read.
- 1614339: Build-time analysis now matches `<meta name>` case-insensitively (`name="Robots"` is read as a robots meta) and finds a `sitemap.xml`/`robots.txt` `+server` endpoint inside a route group such as `src/routes/(marketing)/sitemap.xml/+server.ts`, as source analysis does.
- b9aa87f: The plugin's `vite` and `@sveltejs/kit` peer ranges no longer follow the versions this repository develops against. They had tightened to `vite ^8.3.0` and `@sveltejs/kit ^2.70.3`, so npm refused to install the plugin into an app on Vite 8.1 or any earlier major without `--force`. The peers are now `vite ^5.0.3 || ^6.0.0 || ^7.0.0 || ^8.0.0` (SvelteKit's own Vite range) and `@sveltejs/kit ^2.0.0`.
- 3ae5bd5: `performance/sequential-awaits` and `performance/load-waterfall` now follow a result through a `for…of`/`for…in` loop variable and into a list filled with `push()` (or `unshift`, `splice`, `add`, `set`). An await that uses such a list, built from an earlier await's data, is recognised as dependent on it: `performance/sequential-awaits` no longer reports it as needlessly sequential, and in a universal `load` `performance/load-waterfall` now counts it as a step of a request chain.
- f685521: A workspace package whose `exports` pattern target adds a suffix after `*` (`"./*": "./src/lib/*.js"`) now resolves: `@repo/core/client/ui` reads `src/lib/client/ui.js`, or the `ui.ts` source behind it. Such subpaths used to stay unresolved, so a route that renders its `<h1>`, `<title>` or meta tags through a component imported that way was reported as missing them. Those components' tags and headings now count toward every head and heading rule, which can surface findings from them.
- ca2884b: Source analysis now follows components an app imports from a package of the same monorepo. It covers a package the app's `package.json` declares with a `workspace:` range, or with a `link:`/`file:` path inside the repository. svelte-vitals finds the package through the nearest `pnpm-workspace.yaml` or `package.json` `workspaces` above the app, matches it by `name`, and resolves the import through its `exports` (its file layout when it has none). A `kit.alias` into `node_modules/<that package>` reads the package's directory whether or not the checkout was installed. The `<title>`, meta tags, JSON-LD and headings these components render now count for the routes that render them, which removes false "Missing" findings; components that were invisible before can also produce new findings. npm packages in `node_modules` and anything outside the repository are still not read, and the import-following rules (`architecture/private-scope-import`, `architecture/route-component-import`, `security/shared-state-import`, `security/handler-state-write`) resolve imports as before.
- 667cd93: Source analysis now follows a workspace package whose `exports` or `svelte` field name its build output in `dist/` when the checkout has not built it yet: the component is read from the same path under the package's `src/` or `src/lib/` (`./dist/components/SEO.svelte` → `src/components/SEO.svelte`). A head component from such a package was not followed, so every route rendering it was reported as missing its title, description and social tags. A built checkout still reads `dist/`. Tags the component renders only under a condition now count as may-render on those routes, so a "Missing JSON-LD" on a page that does not pass the component's JSON-LD prop is no longer reported.
- Updated dependencies [9c19428]
- Updated dependencies [19ae8f1]
- Updated dependencies [1614339]
- Updated dependencies [1614339]
- Updated dependencies [3ae5bd5]
- Updated dependencies [1614339]
- Updated dependencies [f685521]
- Updated dependencies [f685521]
- Updated dependencies [0fabbba]
- Updated dependencies [9c19428]
- Updated dependencies [1614339]
- Updated dependencies [b9aa87f]
- Updated dependencies [9c19428]
- Updated dependencies [f685521]
- Updated dependencies [5c3150b]
- Updated dependencies [c820cf7]
- Updated dependencies [951e7dc]
- Updated dependencies [f685521]
- Updated dependencies [9c19428]
- Updated dependencies [b9aa87f]
- Updated dependencies [ff2d4e5]
- Updated dependencies [4b233ff]
- Updated dependencies [1614339]
- Updated dependencies [f685521]
- Updated dependencies [1614339]
- Updated dependencies [b9aa87f]
- Updated dependencies [1614339]
- Updated dependencies [1614339]
- Updated dependencies [f685521]
- Updated dependencies [9c19428]
- Updated dependencies [3ae5bd5]
- Updated dependencies [1614339]
- Updated dependencies [8ea1804]
- Updated dependencies [4b233ff]
- Updated dependencies [8ea1804]
- Updated dependencies [8ea1804]
- Updated dependencies [19ae8f1]
- Updated dependencies [d280047]
- Updated dependencies [3ae5bd5]
- Updated dependencies [4b233ff]
- Updated dependencies [b9aa87f]
- Updated dependencies [62758cf]
- Updated dependencies [b9aa87f]
- Updated dependencies [44d2c09]
- Updated dependencies [1614339]
- Updated dependencies [1614339]
- Updated dependencies [3ae5bd5]
- Updated dependencies [b9aa87f]
- Updated dependencies [f685521]
- Updated dependencies [9c19428]
- Updated dependencies [1614339]
- Updated dependencies [667cd93]
- Updated dependencies [1614339]
- Updated dependencies [c820cf7]
- Updated dependencies [44d2c09]
- Updated dependencies [667cd93]
- Updated dependencies [cf03539]
- Updated dependencies [b9aa87f]
- Updated dependencies [44d2c09]
- Updated dependencies [44d2c09]
- Updated dependencies [1614339]
- Updated dependencies [44d2c09]
- Updated dependencies [8ea1804]
- Updated dependencies [188400c]
- Updated dependencies [8ea1804]
- Updated dependencies [1614339]
- Updated dependencies [b9aa87f]
- Updated dependencies [b9aa87f]
- Updated dependencies [1614339]
- Updated dependencies [4e25000]
- Updated dependencies [b9aa87f]
- Updated dependencies [b9aa87f]
- Updated dependencies [f685521]
- Updated dependencies [1614339]
- Updated dependencies [9c19428]
- Updated dependencies [1614339]
- Updated dependencies [3ae5bd5]
- Updated dependencies [f685521]
- Updated dependencies [ca2884b]
- Updated dependencies [667cd93]
  - svelte-vitals@0.55.2
  - @svelte-vitals/core@0.55.2

## 0.55.1

### Patch Changes

- Updated dependencies [fcc3d94]
- Updated dependencies [d4ac401]
  - @svelte-vitals/core@0.55.1
  - svelte-vitals@0.55.1

## 0.55.0

### Minor Changes

- 16cd36a: New config switch `seo: { indexable: false }` for projects that never appear in a search result. It turns off `seo/canonical-url`, `seo/og-title`, `seo/og-description`, `seo/og-image`, `seo/og-url`, `seo/twitter-card`, `seo/json-ld`, `seo/sitemap-xml`, `seo/sitemap-in-robots`, `seo/title-length`, and `seo/description-length`, replacing the block of `'off'` entries a private app writes by hand. `seo/single-h1` and `seo/robots-txt` stay on, and an explicit `rules` entry still wins over the switch.

### Patch Changes

- 16cd36a: The plugin no longer runs its analysis, or prints rule notices, during a Vitest run. Vitest resolves the project's Vite config and starts a dev server to run tests, which used to start the dashboard's whole-project analysis and log into the test output. `vite dev` and `vite build` are unaffected.
- Updated dependencies [16cd36a]
- Updated dependencies [2b1599e]
- Updated dependencies [16cd36a]
- Updated dependencies [16cd36a]
  - svelte-vitals@0.55.0
  - @svelte-vitals/core@0.55.0

## 0.54.7

### Patch Changes

- 5c87ff9: `@svelte-vitals/vite` now applies `svelte-vitals-suppressions.json` (written by `svelte-vitals --update-suppressions`) the way the CLI does: the build gate loads the file from the project root, drops matching findings before scoring and `failOn`, and prints how many were suppressed; the live dashboard's whole-project layer applies it too and re-analyzes when the file changes. A malformed file fails `vite build` as it exits 2 in the CLI (the dashboard warns and ignores it instead). Only source-scan entries apply: route-level entries are skipped on every plugin surface (rendered route findings anchor to the built HTML, and the dashboard's live layer would re-surface them) and the plugin prints how many it skipped, so route-level accepts still go through `overrides`. `svelte-vitals` exports `loadSuppressions`, `applySuppressions`, `SUPPRESSIONS_FILE` and the `SuppressionEntry` type for this.
- Updated dependencies [5c87ff9]
  - svelte-vitals@0.54.7
  - @svelte-vitals/core@0.54.7

## 0.54.6

### Patch Changes

- c6e5f39: `vite build` no longer reports a route with `ssr = false` as missing its `<title>`, description, `<h1>` and landmarks. SvelteKit prerenders such a route as the empty app shell, so the rendered pass now skips it (a `+layout` with `ssr = false` skips its whole subtree, the root layout skips every route) and prints one warning listing the skipped routes, pointing at `npx svelte-vitals` for their source analysis. The source-level rules still run over the whole project, and an all-shell SPA still writes its report and goes through the `failOn` gate.
- Updated dependencies [8ea34c4]
  - svelte-vitals@0.54.6
  - @svelte-vitals/core@0.54.6

## 0.54.5

### Patch Changes

- 4630838: Release all packages in lockstep. `svelte-vitals`, `@svelte-vitals/core` and `@svelte-vitals/vite` now always share one version number; this release only aligns them.
- Updated dependencies [4630838]
  - @svelte-vitals/core@0.54.5
  - svelte-vitals@0.54.5

## 0.36.4

### Patch Changes

- 0e20a04: Re-evaluate `svelte-vitals.config.{js,ts}` when it changes instead of serving Node's ESM module cache. In `vite dev` the dashboard re-analysis now runs with the edited config, and the dashboard's own scoring config (weights, overrides) follows the edit too; an edit that fails validation is warned about and the previous config is kept. Modules the config file imports are still cached until the dev server process restarts.
- 3d96e0c: `svelteVitalsHandle` now drops a route's ingest signature when the dashboard does not acknowledge the POST, so a route whose first ingest was lost (dev server restarting, a transient socket error, a rejected request) is retried on its next render instead of staying `static` for the rest of the session. POSTs for the same route are sent in render order, so a slow earlier ingest can no longer overwrite a newer one, and a render whose findings change back while an older POST is still in flight is sent rather than deduplicated. With `SVELTE_VITALS_DEBUG` set, a rejected or failed ingest is logged. An ingest the dashboard never answers is abandoned after 10 seconds so later renders of that route are not blocked behind it.
- 7e39487: `svelte-vitals` now exports `createNodeRuntime`, the Node adapter behind its own analysis, and `@svelte-vitals/vite` uses it instead of carrying a copy, so this `@svelte-vitals/vite` release requires this `svelte-vitals` release. `@svelte-vitals/core`'s `./internal` entry adds `isPlainObject`, which the CLI now imports. No findings change.
- ddfe6c8: The dev dashboard's whole-project runner now forwards `analyzeProject`'s warnings (for example an `overrides` glob that matched nothing, an unknown inline-directive id, a file that could not be read or parsed, a rule that crashed and was skipped, or a config-file validation notice) to the terminal, the same way `vite build` already does. An unchanged warning set is not repeated on the next re-analysis. Config-file warnings already printed when the file was loaded are not printed a second time by the runner. The build path's crashed-rule warning is now pinned by a test.
- Updated dependencies [0e20a04]
- Updated dependencies [7e39487]
- Updated dependencies [8be4aaf]
- Updated dependencies [49ab437]
- Updated dependencies [fe919d0]
  - svelte-vitals@0.54.4
  - @svelte-vitals/core@0.51.2

## 0.36.3

### Patch Changes

- d3828d9: The dev dashboard's `/__svelte-vitals/ingest` endpoint now rejects a request whose `Origin` header does not match the dashboard's own host and port (requests without an `Origin`, such as the server-side handle's own POSTs, are accepted as before), and answers 413 as soon as a body exceeds 4 MiB. Previously a page served from any other localhost port could inject findings — including fix snippets that reach "Copy AI prompt" — into the dashboard.
- Updated dependencies [4eb21d1]
  - @svelte-vitals/core@0.51.1
  - svelte-vitals@0.54.3

## 0.36.2

### Patch Changes

- 263d80c: Move the landmark-resolution and classic-script-type policies into core as a single implementation. The CLI's source provider and the Vite plugin's rendered provider now apply the same decision procedure instead of maintaining mirrored copies. Three narrow detection fixes land with the unification: mixed-case landmark tags (`<heaDer>`) are now matched case-insensitively like the rendered document, a `<svelte:element this="…">` with a literal tag now contributes its landmark instead of only demoting its children, and script-`type` matching now follows the HTML spec's ASCII-whitespace rules — a whitespace-only or U+00A0-wrapped `type` is a data block, no longer flagged as render-blocking.
- 55071ab: Replace `tinyglobby` with Node's built-in `fs.glob`, dropping three production dependencies (`tinyglobby`, `fdir`, `picomatch`) from both packages. Results are still files only, dotfile-free, and POSIX-separated on every platform, and symlinks to files still match. One behavior change: symlinked directories are no longer traversed.
- 52a9247: Add `runAnalysis` to core: rule execution plus the correction sequence (configured severities, overrides, inline directives, failed-rule weight correction) as one function. The CLI, the Vite build analysis, and the dev-server handle all run it instead of each replaying the sequence; findings do not change. `applyRuleSeverities`, `applyOverrides`, and `applyInlineDirectives` leave the `./internal` entry — no consumer imports them any more; each stays exported from its source module. `./internal` carries no semver guarantee, but the removals ship as a core minor so an already-installed plugin built against the old surface surfaces as a peer-dependency conflict at install time (a warning or resolution failure, depending on the package manager) instead of failing at import.
- Updated dependencies [3df0604]
- Updated dependencies [263d80c]
- Updated dependencies [55071ab]
- Updated dependencies [e9fd01e]
- Updated dependencies [88ebf6e]
- Updated dependencies [52a9247]
  - svelte-vitals@0.54.2
  - @svelte-vitals/core@0.51.0

## 0.36.1

### Patch Changes

- aca531d: Landmark collection now resolves ARIA fallback role lists (`role="section main"`) the way user agents do — the first token naming a concrete role — instead of taking the first token unconditionally. A list whose first token is abstract or unrecognized (`role="section main"`) now resolves to `main` in both the source and rendered providers, matching browser behavior, so `a11y/duplicate-landmark` and `a11y/top-level-landmark` no longer miss or misreport landmarks introduced through such lists.
- Updated dependencies [bfba619]
- Updated dependencies [7083231]
- Updated dependencies [b714e49]
- Updated dependencies [3acf640]
- Updated dependencies [aca531d]
- Updated dependencies [4a77313]
- Updated dependencies [32e066b]
  - @svelte-vitals/core@0.50.1
  - svelte-vitals@0.54.1

## 0.36.0

### Minor Changes

- 4baf64c: Add the warning-level `a11y/aria-hidden-focus` rule: a keyboard-focusable element hidden from assistive technology by a literal `aria-hidden="true"` — on the element itself or an ancestor. A screen reader user can tab onto such a control while their reader announces nothing for it, and the author cannot see the defect because `aria-hidden` changes nothing visually; WAI-ARIA forbids hiding focusable content this way.
  
  Focusable uses the same element classification as `a11y/interactive-nesting`. An expression-valued `aria-hidden` is unknowable and stays silent, so the legitimate toggle pattern (`aria-hidden={!open}`) never triggers the rule. Consistently-hidden states are exempt as not focusable: a negative or expression `tabindex` (`<button tabindex="-1" aria-hidden="true">` is the documented remediation), a `disabled` form control, and anything at or under an `inert` element. The recommendation points at `inert` for hiding inactive regions such as modal backdrops.

### Patch Changes

- Updated dependencies [4baf64c]
- Updated dependencies [7b7a446]
  - @svelte-vitals/core@0.50.0
  - svelte-vitals@0.54.0

## 0.35.0

### Minor Changes

- ebff12a: `a11y/accessible-name` now also checks `<iframe>`: a frame with none of `title`, `aria-label`, or `aria-labelledby` is announced by screen readers as an unnamed frame. A blank `title=""` computes no name and is reported; hidden or presentational frames (`aria-hidden="true"`, `hidden`, `role="presentation"`/`"none"`) and SVG-namespace iframes are skipped, and expression-valued attributes resolve to silence as everywhere in this rule.
  
  Because this is a new arm on an existing rule, its findings share the rule's `id::route::location` suppression keys — a committed suppressions entry already recorded for `a11y/accessible-name` at the same route and file keeps matching, so iframe findings there can be pre-suppressed in projects with existing entries.
  
  Also, the shared element-facts channel now records a blank literal attribute value (`title=""`) as an empty string instead of folding it into "expression": `a11y/no-autofocus` consequently reports `autofocus=""` (browsers treat it as set), which it previously skipped as unknowable.
- 8ba6790: Add two a11y rules for focus-hijacking global attributes.
  
  `a11y/no-accesskey` flags any element carrying an `accesskey` attribute — the actual shortcut combination varies by browser and OS, is undiscoverable, and conflicts with screen reader and browser keyboard bindings. Unlike most attribute rules, an expression-valued `accesskey` is also flagged: presence is the problem, the value never matters.
  
  `a11y/no-autofocus` flags a literal `autofocus` attribute unless the element is a `<dialog>`, or sits inside a `<dialog>` or a popover container in the same component template — their focusing steps run on show, not at page load, so autofocus there is the correct tool. Expression-valued `autofocus` is unknowable and passes. The dialog/popover carve-out cannot see through component boundaries, so an autofocus inside a component rendered into a dialog is a known false positive — the docs page names the inline-suppression escape hatch.
- 431ef7e: Add three info-level a11y rules for small markup-conformance gaps.
  
  `a11y/no-duplicate-dt` flags a `<dt>` whose static text duplicates an earlier `<dt>` in the same `<dl>` — the spec says one name should not appear twice, and a duplicate is usually a copy-paste error where two descriptions were meant to share one term. Names under logic blocks, with non-static content, or in nested lists' own scopes are exempt.
  
  `a11y/abbr-title` flags an `<abbr>` with no `title` (blank included) giving the expansion. This is a best-practice nudge, not a conformance check: an expansion given in the surrounding prose is correct markup this rule cannot see — that known false-positive class is silenced with the inline `svelte-vitals-disable-next-line` directive, which the docs page shows.
  
  `a11y/pattern-title` flags an `<input pattern>` with no `title` (blank included) describing the expected format — browsers surface the title in the validation error, so without it a failed submit says only that the value is wrong. Only judged where `pattern` is effective (no `type`, or a literal type in the spec's applies-to set).
  
  All three treat expression-valued attributes as unknowable and stay silent, matching the other element rules.

### Patch Changes

- Updated dependencies [ebff12a]
- Updated dependencies [8ba6790]
- Updated dependencies [431ef7e]
  - @svelte-vitals/core@0.49.0
  - svelte-vitals@0.53.0

## 0.34.0

### Minor Changes

- 29d620e: Add `correctness/autoplay-muted`: flags `<video autoplay>` without `muted`. Chrome and Safari block autoplay with audio, and a blocked autoplay does not error — the video silently never starts playing for real visitors while appearing to work in development. Only a literal `autoplay` is flagged; `muted` in any form (bare attribute, `muted={expr}`, `bind:muted`, or a spread) passes. The recommendation is to add `muted` (and typically `playsinline` for iOS).
- f986615: Add `performance/iframe-loading`: recommends `loading="lazy"` on `<iframe>` elements. An offscreen iframe typically loads an entire third-party document — scripts, fonts, media — so eager-loading one usually costs more than an offscreen image, and iframes rarely are the LCP element. Severity is `info`: an above-the-fold iframe is legitimately eager and position is statically unknowable. Any literal `loading` value passes (the author made a choice), as do an expression-valued `loading` and a spread attribute.
- e01d64a: Add `a11y/positive-tabindex`: flags elements with a literal `tabindex` whose value parses to a finite number above 0. A positive tabindex puts the element ahead of every naturally-ordered element on the page, so a single `tabindex="1"` reorders keyboard navigation globally — only `0` (join the natural order) and `-1` (programmatically focusable) are safe values. Expression-valued `tabindex` is unknowable and is skipped.

### Patch Changes

- Updated dependencies [29d620e]
- Updated dependencies [f986615]
- Updated dependencies [e01d64a]
  - @svelte-vitals/core@0.48.0
  - svelte-vitals@0.52.0

## 0.33.0

### Minor Changes

- a657d2f: `svelte-vitals` and `@svelte-vitals/core` are now peer dependencies instead of exact-pinned regular dependencies. Previously the plugin bundled its own copy of the rule engine, so a project that also installed the `svelte-vitals` CLI directly ran two independent cores — a config the newer CLI accepted could hard-fail `vite build` against the plugin's older registry, with no warning from any package manager.
  
  With peers, a compatible install resolves one shared copy: the plugin validates and analyzes with the same rule registry the CLI runs, and installing versions outside the plugin's supported range surfaces as an install-time peer warning. npm and pnpm auto-install missing peers; if you install with yarn, add both `svelte-vitals` and `@svelte-vitals/core` as devDependencies alongside `@svelte-vitals/vite` (classic yarn hoists core transitively, but Plug'n'Play resolves only declared packages).

### Patch Changes

- Updated dependencies [96847d4]
- Updated dependencies [a657d2f]
  - svelte-vitals@0.51.1

## 0.32.3

### Patch Changes

- 0283d20: Scoping notices now say what to do next: an unmatched `--route` or `overrides` glob names the glob form it expects and where the routes/files are listed, a `--rules` id that `--route` cannot examine says why and how to check it, an inline directive naming an unknown rule points at `svelte-vitals explain --list`, and the Vite plugin's warnings share the CLI's `svelte-vitals:` prefix.
- Updated dependencies [4b6a07b]
- Updated dependencies [1ff00b1]
- Updated dependencies [1ff00b1]
- Updated dependencies [5f7fd3f]
- Updated dependencies [0283d20]
- Updated dependencies [1ff00b1]
- Updated dependencies [94a77be]
  - @svelte-vitals/core@0.47.2
  - svelte-vitals@0.51.0

## 0.32.2

### Patch Changes

- a6ee36a: Build the packages with tsdown instead of tsup. Public entry points and type surface are unchanged; only the internal chunk layout of `dist/` differs.
- Updated dependencies [eb82bb4]
- Updated dependencies [a6ee36a]
  - svelte-vitals@0.50.1
  - @svelte-vitals/core@0.47.1

## 0.32.1

### Patch Changes

- Updated dependencies [a1aca37]
- Updated dependencies [eb8c568]
- Updated dependencies [986e33a]
  - @svelte-vitals/core@0.47.0
  - svelte-vitals@0.50.0

## 0.32.0

### Minor Changes

- d1f5916: Add `a11y/disallowed-aria-props` and `a11y/deprecated-aria`, judged against the ARIA 1.3 role tables in the vendored HTML spec data. `disallowed-aria-props` (warning) reports an `aria-*` attribute the element's role prohibits — most often `aria-label` on a bare `<div>`/`<span>`, which the Svelte compiler does not warn about — or does not own; for elements whose implicit role depends on context (`<a>`, `<img>`, `<input>`, …) it judges only what holds under every role the element could have. `deprecated-aria` (info) reports `role="directory"`, `aria-dropeffect`/`aria-grabbed`, and an attribute deprecated on its role (`aria-haspopup` on `checkbox`, `aria-disabled` on `generic`). Both overlap the compiler's `a11y_role_supports_aria_props` on explicit roles and never disagree with it: the ten (role, attribute) pairs where the ARIA 1.3 tables and the compiler's data differ are exempted, and `<address>`/`<hgroup>` follow the ARIA-in-HTML specification rather than the dataset.
  
  `a11y/deprecated-element` now reports `<marquee>` and `<blink>` as well — they were excluded because the compiler warns on them, which left the score blind to two of the 29 obsolete elements while it counted `<font>`. The two never disagree; the overlap is the same deliberate one every ARIA rule already has.
- 298e86f: Add two declaration-driven rules, `a11y/disallowed-element` and `a11y/required-element`. Both are inert until a project declares tag names in their `elements` option (`{ options: { elements: ['iframe'] } }`); an `overrides` entry adds to the list for the routes or files it matches. `disallowed-element` reports every occurrence of a declared tag in component source. `required-element` judges the composed route — layout chain, page, resolved components, and `app.html`'s `<body>` — so a layout's `<main>` counts; presence passes in any world, and a missing element is reported only where the route is closed for elements (build mode always; static mode where every component resolved and there is no `{@html}` or `<svelte:element>`).
  
  The `elements` declaration is a bare tag name — letters, digits, hyphens — and selector syntax is rejected when the config loads, so a later attribute-qualified form can be added without changing what today's configs mean. `string-list` rule options can now declare a `pattern` for this.
- 6c22500: New rule `a11y/permitted-contents`: every literal child element must be permitted content of its literal parent, per the HTML content models (membership only — order and count are unjudgeable statically). Severity is split by consequence: broken structure (a non-`<li>` child of `<ul>`, a heading inside a `<button>`, a `<li>` outside any list) is `warning`; category mismatches (`<button><div>`) are `info`. `<option>` rich content follows the compiler (allowed), and interactive nesting stays `a11y/interactive-nesting`'s verdict, so one defect is never two findings. Measured on eleven real apps before building: 351 adjudicated-true findings, 0 false positives.
  
  `ElementFact` (internal surface) gains `parent`, `attrs[*].value`, `hasSpread`, and `unknownContent`.
- 0cdf097: Add `a11y/deprecated-element` and `a11y/deprecated-attr`, the first two rules on the vendored HTML spec data. `deprecated-element` reports the elements in the HTML standard's obsolete-features list (`<center>`, `<font>`, `<strike>`, …), leaving `<marquee>`/`<blink>` to the Svelte compiler; `deprecated-attr` reports an attribute the spec data marks deprecated on that element (`iframe[frameborder]`, `td[width]`, `hr[size]`), consulting the element's own attribute table only, so SVG sprites' `xlink:href` are never reported. Both are `info`, skip the SVG namespace, and yield one finding per element — several deprecated attributes on one element are listed in a single finding anchored at the start tag, so one inline directive silences it.
  
  `@svelte-vitals/core` now embeds a projection of `@markuplint/html-spec` (MIT) as generated data; the notice ships in the built output. There is no new runtime dependency.
- 5c63cd8: Apply `svelte-vitals-disable-next-line` to every finding the report anchors to a file and a line, route-level ones included — a duplicate landmark, a second `<h1>`, an image missing dimensions. Previously the directive was read only by the file-scoped rules, so a comment above a route-level finding did nothing and said nothing.
  
  A suppressed finding becomes a pass for that rule and route rather than disappearing, so the route stays in the category average. A directive inside a component silences the finding on every route composing that component; per-route suppression remains the suppressions file's job.
  
  A directive naming a rule id that no rule declares is now reported as a warning instead of silently suppressing nothing — on full runs, gated like the stale-suppressions report, since a `--route` run parses files it never analyses.
  
  Report selections that matched nothing, so a run cannot look clean because it checked nothing: a `--route` glob matching no route, an `overrides` entry whose `route` or `files` glob matches nothing (full runs only), and a rule named by `--rules` whose facts a `--route` run does not collect.
- 1271aa6: Known-limitation sweep for the a11y rules:
  
  - `a11y/use-list` now needs **two or more** bullet items under one parent (sibling text nodes, or sibling elements each opening with a bullet) before it reports — a lone `- note` line is a dash, not a list (WCAG H48 is about sequences). Projects with a single planted bullet line lose that finding.
  - `a11y/unknown-aria-attribute` and `a11y/invalid-aria-value` anchor their findings at the element's start tag instead of the attribute's line, so one `svelte-vitals-disable-next-line` above a multi-line element now reaches them. Recorded suppressions-file entries are unaffected (the key carries no line).
  - `a11y/invalid-aria-value` rejects an empty token list (`aria-relevant=""`): a token list is one or more tokens.
  - `a11y/required-aria-props` no longer asks a native combobox for `aria-expanded`/`aria-controls` — the host supplies both (HTML-AAM). That is a `<select role="combobox">` without `multiple`/`size > 1` and an `<input list role="combobox">` whose type is omitted or text/search/tel/url/email; `<select multiple>`, `<select size="2">`, and other input types still owe them.
  - `a11y/no-missing-id-ref` now follows every ARIA id-reference property (`aria-owns`, `aria-details`, `aria-errormessage`, `aria-flowto`) and HTML's `list`, `headers`, `form`, `popovertarget`, `commandfor`, not only `for`/`aria-labelledby`/`aria-describedby`/`aria-controls`/`aria-activedescendant`.
  - `svelte-vitals explain` prints a `string-list` option's entry grammar where one is declared (`each entry a bare tag name …`).
  
  Two of these widen an existing rule rather than adding one, and a rule's findings are suppressed by `id::route::location` without a line — so a project with a recorded suppressions entry for `a11y/no-missing-id-ref` or `a11y/invalid-aria-value` at a location will find the new idref attributes and the empty-token-list case already silenced there.

### Patch Changes

- 805d30a: The dev dashboard's live layer (`svelteVitalsHandle`) now runs only the route-scoped rules a single rendered page can answer. `seo/duplicate-title` and `seo/duplicate-description` used to pass on every visited route — one page's head has nothing to collide with — and that pass replaced the static finding in the dashboard, hiding a real duplicate once both routes were visited. Project-scope rules (`seo/robots-txt`, `seo/sitemap-xml`, `seo/html-lang`) no longer run in the live layer either; they used to add a per-visited-route copy of a site-wide result. Core gains `Rule.crossRoute` (internal surface) for the uniqueness rules.
- Updated dependencies [d1f5916]
- Updated dependencies [298e86f]
- Updated dependencies [805d30a]
- Updated dependencies [6c22500]
- Updated dependencies [0cdf097]
- Updated dependencies [5c63cd8]
- Updated dependencies [1271aa6]
  - @svelte-vitals/core@0.46.0
  - svelte-vitals@0.49.0

## 0.31.1

### Patch Changes

- Updated dependencies [4cc8011]
  - @svelte-vitals/core@0.45.0
  - svelte-vitals@0.48.1

## 0.31.0

### Minor Changes

- b778267: Raise the minimum supported Node.js to 24.16.0 (`engines.node: >=24.16.0`) and require ESM config files. Breaking:

  - Node 22/23 are no longer supported. Every supported Node loads `svelte-vitals.config.ts` natively, so the CLI's "this Node cannot load a .ts config" guidance error is gone.
  - The config loader now searches `svelte-vitals.config.{js,ts}` only — a `svelte-vitals.config.mjs` is **no longer loaded**; rename it to `.js` (or `.ts`). A leftover `.mjs` fails the run loudly with a rename hint (exit 2) rather than silently analyzing with defaults. `.js` configs are parsed as ESM, so the project must be `"type": "module"` (SvelteKit's default); CommonJS projects are not supported — a `.js` config that parses as CJS now fails with a guided "config files are ESM" error, and `install --force` no longer regenerates a `.js` config as `module.exports`.
  - `svelte-vitals install --client config-file` scaffolds `.ts` or `.js` (never `.mjs`), no longer consulting the running Node version.

- 2bd7d37: Recognise `<aside>` as a `complementary` landmark, in both analysis modes.

  Only `main`, `header` and `footer` mapped to landmarks, so the scenario `a11y/top-level-landmark`
  exists for — a layout rendering its children inside `<main>` while the page contributes a
  complementary region — was undetectable in the markup people write. The docs even taught
  `<aside role="complementary">`, which Svelte's own compiler flags as a redundant role.

  Following the HTML accessibility mapping: an `<aside>` scoped to `<body>` or `<main>` is a
  `complementary` landmark; inside sectioning content (`<article>`, `<aside>`, `<nav>`, `<section>`)
  it is one only when it carries an `aria-label` or `aria-labelledby`.

  **This widens detection** — a route with a layout `<main>` and a page `<aside>` newly reports
  `a11y/top-level-landmark`. Projects with recorded suppressions for that rule may need a new entry;
  `--update-suppressions` records it.

  Also fixed while here: the per-file top-level approximation that decides whether a `<header>` or
  `<footer>` is a landmark was being applied to every non-`main` tag, so a landmark nested below the
  top level of its own file was dropped. It now applies to `<header>` and `<footer>` only, which is
  what it was always meant to mean.

### Patch Changes

- adf3283: Two more corrections from the a11y rule-validity review.

  - **`a11y/no-missing-id-ref` read a text fragment as an id reference.** `href="#:~:text=hello%20world"`
    is a shipped web-platform feature — everything from `:~:` on instructs the user agent to find
    text, and names no element — so the rule reported a missing id, printing the percent-decoded form
    and sending the reader to look for a string that is not in their source. The directive is now
    stripped in both modes, and any element fragment before it is still checked: `#section:~:text=hi`
    resolves against `id="section"` exactly as `#section` would.
  - **`a11y/interactive-nesting` did not say which element it meant.** A finding read
    `<button> is nested inside interactive <div>`, which is unactionable on a page with many divs.
    When the container is a container because of its `role`, the message now names it:
    `<button> is nested inside interactive <div role="button">`.

- 0aa48a4: Stop a low open-file limit from silently shrinking the analysis.

  Every `.svelte` file in a project was read in parallel with no bound, so on a large project the
  process ran out of descriptors. `EMFILE` was raised on `open`, but each read sits inside the
  per-file `try`/`catch` that exists for malformed components — so the file was recorded as a parse
  failure, dropped, and the run carried on. Measured on a real 1 681-route project:

  | `ulimit -n` | routes analysed | findings | files skipped | reported health |
  | ----------- | --------------- | -------- | ------------- | --------------- |
  | 256         | 232             | 93       | 1 450         | 94              |
  | 1 024       | 1 000           | 150      | 682           | 94              |
  | 4 096       | 1 681           | 191      | 0             | 94              |

  At 1 024 — a common container default — 40% of the project went unexamined, 41 findings vanished,
  and **the score did not move**. Nothing in the report said how much had been skipped.

  Reads are now capped at 64 in flight, in both the CLI and the Vite plugin. The same project at
  `ulimit -n 256` now analyses all 1 681 routes and reports all 191 findings, and the cap costs
  nothing measurable (1 000 routes: 406ms capped vs 403ms unbounded) because reads are ~3% of the
  work.

  A file that could not be **read** is also now distinguished from one that could not be **parsed**,
  for components and SvelteKit modules alike. The two shared a message, which is how a descriptor
  limit read as hundreds of broken components; an unreadable file now says so and points at
  permissions and `ulimit -n`.

  The Vite plugin reports skipped files too. It previously warned about config problems and crashed
  rules but never about files a collector dropped, so an `EACCES` during `vite build` was scored as
  empty facts in silence. Both packages now format the warning with one shared function.

- 202fda8: Split `@svelte-vitals/core` into two entry points.

  `@svelte-vitals/core` now exports only what an outside caller needs: `defineConfig` with the
  config types, and the `JsonReport` types for reading a report. Everything else — the engine,
  the rule set, fact collection, reporters, scoring — moved to `@svelte-vitals/core/internal`,
  which carries **no semver guarantee and may change in any release, including a patch**.

  The stable entry is deliberately type-closed: no export there may reference a type that only
  `/internal` exports, so internal reshaping can never break the promised surface. Nothing was
  deleted, and `svelte-vitals` / `@svelte-vitals/vite` behaviour is unchanged. Code importing
  engine internals from the package root should move those imports to `/internal`; if something
  there is what you actually need long-term, open an issue — promoting a name into the stable
  entry is an additive change.

- Updated dependencies [02e6b89]
- Updated dependencies [51c25c6]
- Updated dependencies [57c0376]
- Updated dependencies [adf3283]
- Updated dependencies [9747d6e]
- Updated dependencies [0aa48a4]
- Updated dependencies [b778267]
- Updated dependencies [b93b50a]
- Updated dependencies [e7eec47]
- Updated dependencies [6096a01]
- Updated dependencies [c14ae17]
- Updated dependencies [202fda8]
- Updated dependencies [2bd7d37]
- Updated dependencies [48e3144]
- Updated dependencies [14d271b]
  - svelte-vitals@0.48.0
  - @svelte-vitals/core@0.44.0

## 0.30.1

### Patch Changes

- 2a2cf37: Treat `<link>` `rel` and `as` keywords as case-insensitive, as the HTML spec does. `<link rel="Canonical">` is now recognised by seo/canonical-url (and overrides a layout canonical instead of being added alongside it), and `rel="Preload"` is now seen by the preload rules, in both source and rendered-HTML analysis.
- 048478f: Fix `performance/minify-disabled` never reporting during a real SvelteKit `vite build`. The plugin captured `build.minify` only from the client build's resolved config, but SvelteKit runs the client build as a separate `vite.build()` with a fresh plugin instance, so the instance that analyzes the prerendered output never saw it. The plugin now reads the user's `build.minify` in its `config` hook — the same value SvelteKit forwards to the client build — so a `minify: false` in `vite.config.*` is reported (and gated) in build mode again, including projects whose routes are all `csr: false`.
- Updated dependencies [4cdce87]
- Updated dependencies [2a2cf37]
- Updated dependencies [9ba4223]
- Updated dependencies [172377f]
  - @svelte-vitals/core@0.43.1
  - svelte-vitals@0.47.1

## 0.30.0

### Minor Changes

- fd997bd: Build mode and the dev dashboard now collect landmarks, ids, and id references from the actual **rendered HTML** for the cross-component Accessibility rules, mirroring how they already re-verify SEO/Performance against the shipped output rather than trusting source.

### Patch Changes

- Updated dependencies [fd997bd]
- Updated dependencies [fd997bd]
  - @svelte-vitals/core@0.43.0
  - svelte-vitals@0.47.0

## 0.29.7

### Patch Changes

- ae80f05: `@svelte-vitals/core` now exports `formatFailedRuleWarning`, the "rule … failed and was skipped" message formatter shared by the CLI, build mode, and (now) the dev dashboard.

  `svelte-vitals`'s `analyzeProject` now also returns `failedRuleIds`, the ids of rules that crashed during the run (already folded into its returned `config` via `withFailedRulesOff`, exposed separately so a caller with its own base config can apply the same correction without adopting `analyzeProject`'s config).

  The dev dashboard now scores a crashed rule as not-run (matching the CLI and build mode) instead of silently inflating Health, without disturbing plugin-option `weights`/`overrides`; plugin warnings strip terminal escape sequences.

- Updated dependencies [329de70]
- Updated dependencies [ae80f05]
- Updated dependencies [7ca8bd2]
- Updated dependencies [29f78c7]
- Updated dependencies [471d465]
- Updated dependencies [3edb4ff]
  - svelte-vitals@0.46.0
  - @svelte-vitals/core@0.42.0

## 0.29.6

### Patch Changes

- ddcf62d: A rule that throws no longer kills the analysis: the run completes without it, its id and error surface as a warning, and its weight is removed from that run's Health denominator so the score is not silently inflated — in both the CLI and the vite plugin's build mode. Previously the CLI died with exit 2 and the vite plugin skipped the entire analysis (and its build gate) with a single "analysis failed" warning; both now finish with real results for every other rule.
- Updated dependencies [5c7dc63]
- Updated dependencies [6cfef97]
- Updated dependencies [27e3b71]
- Updated dependencies [ddcf62d]
  - @svelte-vitals/core@0.41.1
  - svelte-vitals@0.45.1

## 0.29.5

### Patch Changes

- Updated dependencies [04df077]
- Updated dependencies [3965688]
- Updated dependencies [6d62572]
- Updated dependencies [d855a8c]
- Updated dependencies [f581398]
- Updated dependencies [117931b]
  - svelte-vitals@0.45.0

## 0.29.4

### Patch Changes

- Updated dependencies [c550db7]
- Updated dependencies [3beca66]
  - svelte-vitals@0.44.4
  - @svelte-vitals/core@0.41.0

## 0.29.3

### Patch Changes

- 38ed0fb: The independent collection passes (routes, components, Kit modules, source files) now run concurrently instead of sequentially, shortening analysis wall time on larger projects. Same file reads, same results — only the awaiting overlaps.
- Updated dependencies [417e7af]
- Updated dependencies [49fbb19]
- Updated dependencies [38ed0fb]
- Updated dependencies [8c256e3]
- Updated dependencies [ecd3192]
  - svelte-vitals@0.44.3
  - @svelte-vitals/core@0.40.1

## 0.29.2

### Patch Changes

- 59869b4: `performance/minify-disabled`: the rule's rationale claimed "Vite minifies with esbuild by default" — false since Vite 8, which defaults to its own Oxc minifier and made `esbuild` an optional peer dependency. The machine `fix.snippet` wrote `minify: 'esbuild'`, which an agent applying it verbatim would ship as a build newly requiring an undeclared dependency. The description and snippet now describe removing/scoping the override without naming a minifier; docs (en/ja) drop the stale esbuild-default claim and add `'oxc'` to the not-flagged list.

  `performance/preconnect`: the machine `fix.snippet` preconnected only `fonts.googleapis.com`. Google Fonts serves the actual font files from `fonts.gstatic.com` under anonymous CORS, so the canonical fix — already shown in the rule's own docs — is the two-link pair, the second carrying `crossorigin`. The snippet now matches the docs.

  `performance/render-blocking-script`: both collectors (`svelte-vitals`'s static parse and `@svelte-vitals/vite`'s rendered-HTML parse) marked a `<script src>` render-blocking whenever it lacked `defer`/`async`/`type="module"`, which false-positived on non-executing script types — most notably `type="text/partytown"`, SvelteKit's own recommended way to offload third-party scripts off the main thread, plus `type="importmap"` and `type="speculationrules"`. None of these execute as a classic script, so none can block HTML parsing. Both collectors now flag only a script whose `type` is absent, empty, or a JavaScript MIME type (a classic script) and that lacks `defer`/`async` — a strict narrowing of detection, removing this false positive without adding any new one.

- Updated dependencies [578f4c8]
- Updated dependencies [090f5d7]
- Updated dependencies [72d908d]
- Updated dependencies [f09c015]
- Updated dependencies [59869b4]
- Updated dependencies [369f0b1]
- Updated dependencies [20d6f16]
- Updated dependencies [5e89a45]
- Updated dependencies [fe4e575]
- Updated dependencies [2d0bae3]
  - @svelte-vitals/core@0.40.0
  - svelte-vitals@0.44.2

## 0.29.1

### Patch Changes

- f0798b0: Update the registry-visible package descriptions and keywords, which still described svelte-vitals as an SEO-only checker. `svelte-vitals`'s description now matches its own `--help` text — a deterministic SvelteKit code-health scanner across SEO, performance, correctness, security, and architecture — and adds `performance`, `security`, `code-quality`, `static-analysis` keywords. `@svelte-vitals/vite`'s description now also mentions the live dev dashboard alongside the build-time prerendered-HTML analysis. No behavior change.
- Updated dependencies [a9fba45]
- Updated dependencies [ac41349]
- Updated dependencies [a3dffb3]
- Updated dependencies [8e8bd5c]
- Updated dependencies [bd946e2]
- Updated dependencies [ac41349]
- Updated dependencies [65ce0c1]
- Updated dependencies [acee3c6]
- Updated dependencies [7c5a11b]
- Updated dependencies [f0798b0]
- Updated dependencies [ab41e48]
- Updated dependencies [28d22ae]
  - svelte-vitals@0.44.1
  - @svelte-vitals/core@0.39.0

## 0.29.0

### Minor Changes

- ce5fdf7: An invalid `svelte-vitals.config.*` (unknown rule id, invalid `weights`, malformed `overrides[]`) now fails `vite build` instead of being caught and skipped with a `svelte-vitals: skipped — analysis failed` warning — matching the CLI's exit-2 stance on the same validation errors. In `vite dev`, the same invalid config no longer crashes the dev server at startup: the dashboard now warns and falls back to plugin options/defaults.

### Patch Changes

- Updated dependencies [87d5d62]
- Updated dependencies [d07739c]
- Updated dependencies [b80d133]
- Updated dependencies [003e56c]
- Updated dependencies [ca4ff54]
- Updated dependencies [1859d24]
  - svelte-vitals@0.44.0
  - @svelte-vitals/core@0.38.0

## 0.28.0

### Minor Changes

- cd79b62: The JSON report gains a top-level `examined` map: per rule, per declaration, how many places that declaration
  judged.

  A glob-configured rule reporting zero findings could not be told apart from one whose declarations matched
  nothing, and verifying a real project meant planting a deliberate violation to see whether anything fired.
  `architecture/reserved-name-placement` now reports this count for each of its declarations, keyed by the same
  label its own diagnostic uses, so the two can be read together.

  Four exported shapes change. `runRules` now returns `{ results, examined }` instead of a bare `Result[]`.
  `RuleContext` gains an optional `recordExamined(counts)`, which the engine supplies so a rule can report its
  counts without every caller having to thread a sink through by hand. `JsonReport` gains an optional top-level
  `examined: Record<string, Record<string, number>>`. `AnalyzeResult`, the return type of `svelte-vitals`'s
  `analyzeProject`, gains a required `examined` member of the same shape, carrying the counts unfiltered by
  `--diff`, `--baseline` or suppressions.

  The map has three states. A rule that reports no counts has no entry — which is every rule but
  `architecture/reserved-name-placement` today, so a consumer that does not know the field sees an unchanged
  report. A rule that counts but whose configuration declares nothing has an empty entry. A declaration that
  judged nothing is present with `0`.

  `RuleEvidence` — the shape of `rules[id]` — is unchanged. The count deliberately does not go there: `rules`
  describes what survived into the report (baseline, suppression and `--diff` narrow it), while `examined`
  describes what the analysis looked at, unaffected by any of that filtering. Putting both under one key would
  give one object two different scopes with nothing marking the difference.

### Patch Changes

- Updated dependencies [cd79b62]
  - @svelte-vitals/core@0.37.0
  - svelte-vitals@0.43.0

## 0.27.1

### Patch Changes

- 767525a: Fix `architecture/reserved-name-placement`'s dead-declaration diagnostic naming a correct
  declaration while staying silent about a broken one. Its unit-map reason judged a declaration by
  whether its glob had happened to govern a directory, not by whether the glob could reach one: a
  convention permitting a position no directory occupies yet was reported as dead even though it was
  correct, while a unit-map glob that could never match anything (a bare glob such as
  `capitalisedUnitPlacements: { parts: 'src/lib' }`, matched against the unit itself rather than an
  ancestor of it) reported nothing at all. The excluded-directory reason had the same defect for the
  same reason: it fired on any declaration whose glob matched at least one excluded directory, even
  one that also reached a live, correctly-placed unit.

  All three reasons now ask what a declaration's glob can reach, against the same live-directory and
  live-unit sets: `matched no directory`, `matched only excluded directories`, and the unit reason —
  now `reaches no unit` — are unaffected when a glob's only matches are directories that don't yet
  exist for that name, but fire when a glob structurally cannot reach a unit of the required case or
  a directory `exclude` leaves live. The rule's findings do not change; only which declarations the
  aggregated diagnostic names.

- Updated dependencies [cb394ce]
- Updated dependencies [298849d]
- Updated dependencies [767525a]
  - svelte-vitals@0.42.0
  - @svelte-vitals/core@0.36.1

## 0.27.0

### Minor Changes

- e25e890: Add architecture/reserved-name-placement: a reserved directory name may appear only in the places declared for it.

  Its sibling, `architecture/reserved-directory-names`, says which names a position allows; this rule says which
  positions a name allows, for names permitted in more than one kind of place at once — under a unit, under a
  grouping directory, under a route directory. It is off until you configure it: all three placement maps
  default to `{}`.

### Patch Changes

- Updated dependencies [e25e890]
- Updated dependencies [1020227]
  - @svelte-vitals/core@0.36.0
  - svelte-vitals@0.41.0

## 0.26.0

### Minor Changes

- 8f4da14: A less severe finding now costs less than a more severe one **within the same (category, scope) pair**, and
  the report says how much of a project each category touched.

  A key's category score is the share of that category's severity weight that survived, checks grouped by
  category and scope — the keys of the new `inventories` map, like `seo::route`. **Within one pair** a
  `warning` costs five times an `info` and a `critical` fifteen times, so a more severe finding always costs
  more, there. **Across pairs it does not**: a pair that checks very little is scored against a floor of 25, so
  a `warning` there can cost more than a `critical` in a large pair — a `warning` in a floored pair costs 20
  while a `critical` in `seo::route` costs 13.64. A key is now never scored against less than 25 points of
  checks: in a one-rule pair the three severities give **96** (`info`), **80** (`warning`) and **40**
  (`critical`), where a lone `warning` used to score **0**.

  Scores rise wherever a category checks few things. **A `--min-health` gate calibrated on the previous release
  will pass more easily; recalibrate it.**

  Because a score is a mean over every key, forty affected keys and one affected key can display alike. Each
  category in the JSON report now carries `keys` and `affectedKeys`, which distinguish them exactly, and
  an `inventories` map giving the divisor behind every key of a pair, so a route's per-category score can be
  checked by hand (a route's own `score`, which can span more than one pair, cannot).

### Patch Changes

- Updated dependencies [8f4da14]
  - @svelte-vitals/core@0.35.0
  - svelte-vitals@0.40.0

## 0.25.0

### Minor Changes

- 28d51e9: Each entry in the JSON report's `routes` array now carries a `categories` map of category name to score.

  A category's score is an average over its keys, so a category that looks wrong gives no clue which routes
  produced it. The report listed each route's findings but not what each route scored per category, and since a
  key's score became a ratio against the severity-weighted inventory of the checks it was measured against, that
  number is no longer something a reader can reconstruct by hand.

  Only the categories that produced a result on a route appear, so an absent category means "not measured here"
  rather than "perfect here". A route's `categories` values are **not guaranteed** to average to its `score`:
  `score` is one ratio over everything the route was measured against, while each category score uses that
  category's own inventory. They agree whenever every category on the route scores the same ratio — including
  every route with no findings — and can differ by several points otherwise.

### Patch Changes

- Updated dependencies [28d51e9]
- Updated dependencies [872cf85]
  - @svelte-vitals/core@0.34.0
  - svelte-vitals@0.39.0

## 0.24.0

### Minor Changes

- 6174836: Add `architecture/doc-link-target`, which reports a documentation link inside a component comment whose
  target no longer exists.

  Such a link has nothing to resolve it — no type refers to it, no module imports it, no test renders it — so
  a rename leaves it silently broken and only human review notices. A reorganisation that renames many units
  can break every one of them at once.

  **Off until configured.** Declare `urlRoots` with the URL prefixes that stand for your project's root; a
  link under one of them has that prefix stripped and the remainder looked up among the files under `src/`. A
  URL under no declared prefix is ignored, which is what keeps external links and documentation slugs out of
  the results — as is a remainder that lands outside `src/` (a root-level `CONTRIBUTING.md`, a `static/`
  asset), since the file inventory has no opinion there. A directory link written with its ordinary trailing
  slash resolves the same as one without.

  `ComponentFacts` gains a required `commentLinks` array carrying these links; anyone constructing a
  `ComponentFacts` directly (custom tooling, tests) needs to supply it.

- 3e3234b: `--reporter json` gains a top-level `rules` map of rule id to `{ findings, passed }`, listing every rule
  that ran.

  It answers a question the report could not: `issues` lists only failing findings, so a rule that found
  nothing left no trace — indistinguishable from a rule that was never selected. A rule present in `rules`
  ran; a rule missing from it was not selected. `passed` is also unavailable elsewhere, since `summary` is
  project-wide.

  The counts describe the report rather than the tree: baseline, suppression and `--diff` filtering are
  applied first, so a rule whose findings were all suppressed shows `findings: 0` and stays present.

- f9390f0: Category scores now reflect **how much** is wrong, not merely whether anything is.

  A key — a route or a source file — used to start at 100 and lose a fixed number of points per failing rule.
  That capped what a category could express: `architecture` is eight `info` rules, so no amount of bad code
  moved it below 92, and three more scopes bottomed out above 90. It also erased magnitude, because one
  finding moves a mean of N keys by `1/N`: on a large project, one finding and several hundred displayed the
  same score.

  A key now scores the share of what it was measured against that is intact, weighted by severity. Every
  category can reach 0, and the score moves with the number of findings.

  **Any category carrying a finding changes, most of them downward and by more than a point; a clean 100 stays 100.** `seo` and `correctness` stay within a point of their old values; `architecture`, `security` and
  `performance` move further, because their scales were the most compressed. A `--min-health` gate calibrated
  against the old numbers will start failing — recalibrate it against the new scale. `routes[].score` in the
  JSON report changes meaning the same way. Stored baselines are unaffected, since they key on findings rather
  than scores.

  Unchanged: the site-wide penalty stays in absolute points, a `critical` still caps a category at 79, and a
  displayed 100 still means no finding among the checks that ran.

### Patch Changes

- Updated dependencies [6174836]
- Updated dependencies [3e3234b]
- Updated dependencies [f9390f0]
  - @svelte-vitals/core@0.33.0
  - svelte-vitals@0.38.0

## 0.23.3

### Patch Changes

- Updated dependencies [091ec2f]
  - @svelte-vitals/core@0.32.0
  - svelte-vitals@0.37.1

## 0.23.2

### Patch Changes

- Updated dependencies [4beaea9]
  - svelte-vitals@0.37.0

## 0.23.1

### Patch Changes

- 47e025d: Scores are now floored rather than rounded to nearest, so a displayed 100 means the deduction was exactly
  zero. Previously a category could print a perfect 100 while carrying hundreds of findings: with 585 score
  keys it took 293 `info` findings to move the number off 100, and a finding on every single key still showed 99.

  **Every score moves down by 0 or 1 point.** If you gate CI with `--min-health` at or just above your
  current score, lower the threshold by one. `--min-health 100` now fails on any finding at all, which is the
  honest reading of 100.

  Health is also computed differently, though the change is invisible on most projects: it averages the
  unrounded category scores and floors once, instead of averaging scores that had each already been rounded.
  The old double rounding could move Health two points where the parts moved one.

  `architecture/unit-entry-file` no longer adds a score key for each conforming unit. Its pass is still
  reported — it is the only evidence the rule ran at all — but it no longer inflates the denominator that
  every other finding is averaged against.

- Updated dependencies [2a16e62]
- Updated dependencies [47e025d]
  - svelte-vitals@0.36.0
  - @svelte-vitals/core@0.31.1

## 0.23.0

### Minor Changes

- d12fd54: Add `architecture/directory-naming`, which checks that a directory is named in the casing its
  location declares. Like the other Architecture convention rules it is off until configured: set
  `directories` to a map of directory glob to casing set (`camelCase`, `PascalCase`, `kebab-case`,
  `snake_case`, or several joined by `|`). SvelteKit route syntax is decoded before the check, so
  `[itemId=integer]` is judged as `itemId` and `(app)` as `app`.
- 2e60244: Add `architecture/reserved-directory-names`, which holds a directory's immediate subdirectories to a
  closed set of names you declare for that position. Like the other Architecture convention rules it is
  off until configured: `scopes` maps a directory glob to the names its children may take, and
  `unitScopes` maps a root glob to the names a unit's children may take — a unit being a directory whose
  name begins with a capital and which holds a file named after it.

  Where `architecture/directory-naming` checks a directory's casing, this checks its name, so it reports
  the correctly-cased `helpers/` that no casing declaration objects to.

- 67f5035: Add `architecture/route-component-import`, which reports a component importing a SvelteKit route entry
  (`+page.svelte`, `+layout.svelte`, `+error.svelte`, and their `@` breakout forms).

  This is the first Architecture rule that is **on by default**, so a project that changes nothing may see
  new findings at `info`. Kit renders a route entry with the data it supplies; imported elsewhere the
  component renders without it. Stories, tests and specs are exempt by default, and `exemptImporters`
  extends that list for a project whose satellite files are named another way.

- 2ce2288: New rule `architecture/unit-entry-file`: a directory you have declared to be a unit must contain a
  file named after it — `Card/` without `Card.svelte`, `getFoo/` without `getFoo.ts`. It is **inert
  until configured**, so nothing changes for projects that do not set it.

  Declare units by position with `units` (directory glob → the entry file's extension), by name with
  `pascalCaseUnits` (root glob → extension, applying to every directory under it whose name begins with
  an uppercase letter), and declare what is never a unit with `exclude`. Both identification styles
  exist because a camelCase directory may be a unit or a grouping — only position tells them apart —
  while a PascalCase unit nests to arbitrary depth, where no path glob reaches it.

  A filename-pattern check cannot express this: a file that does not exist has no path to validate. For
  the same reason, a declaration that matches no directory at all is reported, so a glob typo cannot
  leave the rule silently checking nothing — and so is a declaration whose every match is removed by
  `exclude`, with the message saying which of the two it was.

### Patch Changes

- 1a8d6ac: `performance/heavy-import` no longer reports a type-only import. The rule's claim is bundle weight, and
  `import type { Moment } from 'moment'` — or a declaration whose every specifier is inline-typed — is
  erased at build and adds nothing, so reporting it was a false positive.

  Projects using type-only imports of a configured heavy package will see **fewer** findings, and a health
  score that rises accordingly. No configuration change is needed.

  `architecture/private-scope-import` deliberately keeps reporting type-only imports: that rule is about
  coupling between parts of a tree, which a type import creates just the same.

- 19de7e0: Resolve import specifiers through the aliases a project declares in `svelte.config.{js,ts}` (`kit.alias`,
  and `kit.files.lib` when `$lib` has been moved), in SvelteKit's own order and with its first-match-wins
  semantics.

  Projects that import through their own aliases will see findings that were previously invisible —
  `security/shared-state-import` in particular was inert for them, since every import it examines has to
  resolve to a project-local path first. `$lib` now honours `kit.files.lib` instead of assuming `src/lib`.

  An alias whose value is not a plain string, and a project whose SvelteKit options are passed to the
  `sveltekit()` Vite plugin, are left unresolved rather than guessed at.

- Updated dependencies [d12fd54]
- Updated dependencies [1a8d6ac]
- Updated dependencies [19de7e0]
- Updated dependencies [2e60244]
- Updated dependencies [67f5035]
- Updated dependencies [ca2388b]
- Updated dependencies [2ce2288]
  - @svelte-vitals/core@0.31.0
  - svelte-vitals@0.35.0

## 0.22.0

### Minor Changes

- 0b2fd98: Recalibrate the Architecture thresholds against real Svelte code: `architecture/prop-count` now flags more than 6 props (was 10) and `architecture/component-size` flags components longer than 200 lines (was 400).

  Both numbers were previously guesses. They now come from surveying real Svelte 5 codebases with the same benchmark-based method ReactSniffer uses for React. `prop-count`'s 6 is the median per-repository 90th percentile; `component-size`'s 200 is set deliberately above the measured 90th and 95th percentiles, because length is a weaker signal than a wide prop surface. Both held when the survey was widened. At the old values these rules almost never fired on a typical Svelte project.

  Expect new `info` findings on existing projects. The Architecture score itself will barely move: component-scoped rules score per file (each flagged file loses 1 point for an `info` finding, then per-file scores are averaged across the project), so more than half of a project's components would have to be flagged before the Architecture score drops by even a single point. Nothing fails by default, since `failOn` defaults to `'critical'` — but if you run with `--fail-on info` or `failOn: 'info'` in `svelte-vitals.config.mjs` (including the Vite plugin's build mode, where it fails the `vite build`), components that passed before this change will now fail. Turn a rule off in `svelte-vitals.config.mjs` (`rules: { 'architecture/prop-count': 'off' }`) if its default does not suit your codebase — per-rule thresholds are not configurable yet.

- b1c6f80: Add `correctness/base-path-navigation`: in projects that configure `kit.paths.base`, flags hardcoded root-relative navigation — `<a href="/about">`, `goto('/about')`, `redirect(303, '/login')` — which resolves against the domain root, lands outside the app, and 404s in production while working fine locally. The base path is read from the `sveltekit()` Vite plugin config, else `svelte.config.{js,ts}`, following SvelteKit's own precedence; projects without a base path are never flagged. Detection is literal-only, so `resolve()`-wrapped and `base`-prefixed paths are never reported.
- 15e0874: Add `correctness/checkable-bind-value`: flags `<input type="checkbox" bind:value={x}>` and `<input type="radio" bind:value={x}>` — `bind:value` binds the DOM `value` property, which checkbox/radio interaction never changes, so the bound state silently never updates. Verified against Svelte 5 directly: the compiler accepts this pattern with zero warnings. Use `bind:checked` (single checkbox) or `bind:group` (checkbox list / radio group) instead.
- 314a19a: Rule settings now accept an object form, `{ severity?, options? }`, alongside the existing
  `'off' | Severity` strings. Options let a project move a rule's thresholds or extend its
  built-in lists, globally or per path via `overrides`.

  Configurable rules: `architecture/prop-count` and `architecture/component-size` (`max`),
  `seo/title-length` and `seo/description-length` (`min`, `max`), `performance/heavy-import`
  (`packages`), `performance/preconnect` (`origins`). List and map options are **added** to the
  built-in set rather than discarding it, so new built-in entries keep reaching every project; in a
  map, a key that already exists built-in keeps its entry and takes the configured value.

  Two notes for existing setups. Values in the config file's `rules` map are now validated —
  an invalid severity that was previously passed through unchecked is now a fatal config error.
  And the `RuleSetting` union has gained a member, which can make an exhaustive `switch` over it
  in external TypeScript code non-exhaustive.

  The `svelteVitals()` Vite plugin's `rules` and `overrides` options get the same validation as
  the config file — both funnel through core's `validateRuleSetting`: an unknown rule id, an
  invalid `severity`, an unrecognized key in the object form, an unknown option key, or an option
  value outside its declared type/bounds is now a fatal, synchronous error at plugin construction,
  instead of being silently ignored (an unknown id) or silently dropped (an invalid option). A
  `vite.config.js` gets no help from TypeScript, so a typo there previously left the rule at its
  built-in severity with no signal at all.

  `explain_rule` (`@svelte-vitals/mcp`) now reports a rule's configurable options — name, kind,
  default, bounds, and whether the value replaces or extends the default — in both its text and
  `structuredContent`. An agent that reads a finding as a threshold disagreement rather than a
  defect can name the knob without leaving the tool loop.

  In an `overrides[].rules` entry, a rule-id key and a category key are resolved independently:
  a rule-id key that carries no `severity` (an options-only object, e.g.
  `'architecture/prop-count': { options: { max: 4 } }`) does not shadow a category key's
  severity in the same entry — the category's severity still applies, alongside the rule's
  options. Only a rule-id key that _does_ specify a `severity` beats the category key, as before.

- 0603539: New rule `architecture/private-scope-import`: a unit inside a directory you have declared private
  must not be imported from outside that directory's owner. It is **inert until configured** — set
  `scopes` to a list of globs naming your private directories, and nothing changes for projects that
  do not.

  Each glob matches a private directory and its parent becomes the boundary, so the same directory
  name can mean different things in different places: with `scopes: ['src/routes/**/components']`, a
  route's `components/` is private to that route while `src/lib/components` stays shared. When private
  directories nest, the innermost one wins.

  Only imports written in a `.svelte` component are checked, and only when the specifier is `$lib/` or
  relative. An import resolved through a custom `svelte.config.js` alias, one written in a
  `.svelte.ts` / `.svelte.js` module or a Kit module (`+page.ts`, `+server.ts`, `hooks.*.ts`), and one
  naming a directory rather than a file are all unchecked for now. Each rule page lists the same set.
  Type-only imports **are** checked — the coupling they create survives into source even though the
  import is erased at build.

### Patch Changes

- 59bd0d6: Scope resolution now treats template declaration tags — `{@const ...}` and the newer `{let ...}` / `{const ...}` — as shadowing bindings for their enclosing fragment, so a write to such a template-local alias is no longer misattributed to a same-named top-level `$state` (fewer false positives across the component-analysis rules).
- Updated dependencies [0b2fd98]
- Updated dependencies [b1c6f80]
- Updated dependencies [15e0874]
- Updated dependencies [59bd0d6]
- Updated dependencies [314a19a]
- Updated dependencies [0603539]
  - @svelte-vitals/core@0.30.0
  - svelte-vitals@0.34.0

## 0.21.1

### Patch Changes

- Updated dependencies [77065e2]
  - svelte-vitals@0.33.0

## 0.21.0

### Minor Changes

- 40a6dc6: Add `correctness/nonreactive-builtin-state`: flags plain `Map`/`Set`/`Date`/`URL`/`URLSearchParams` in `$state` whose mutations are observed — `$state`'s deep proxy covers plain objects and arrays only, so such mutations are untracked and the UI silently stops updating. Precision-first: only type-specific mutating operations count, and mutate-then-reassign usage (which works) is not flagged.

### Patch Changes

- 48f6d24: Scope resolution now treats `var` declarations and nested `function`/`class` declaration names as shadowing bindings, so writes to such locals are no longer misattributed to a same-named top-level `$state` (fewer false positives across the component-analysis rules).
- 2ed7450: `correctness/unmutated-state` no longer flags `$state` passed to a `use:`/`transition:`/`animate:` directive — the receiving code holds the proxy reference and may mutate it invisibly, so the previous `$state.raw` suggestion could break it.
- Updated dependencies [3389594]
- Updated dependencies [40a6dc6]
- Updated dependencies [48f6d24]
- Updated dependencies [74d871f]
- Updated dependencies [2ed7450]
  - @svelte-vitals/core@0.29.0
  - svelte-vitals@0.32.0

## 0.20.1

### Patch Changes

- Updated dependencies [a8a8d4a]
  - svelte-vitals@0.31.1

## 0.20.0

### Minor Changes

- 4c58609: Add `correctness/each-index-key`: flags `{#each}` blocks keyed by their own index (`{#each items as item, i (i)}`) — position-based identity, the same failure mode as an unkeyed block, masked by the visible key.

  Also widens the no-identity exemption shared with correctness/each-key: length-only placeholder lists (Array(n), [...Array(n)], Array.from({length: n})) are no longer flagged by either rule.

- e41512f: Add PERF011 (Load waterfall) and PERF013 (Sequential independent awaits): a forward-taint analysis of `load` functions flags dependent await chains in universal loads (move them to a server load) and independent sequential awaits in any load (parallelize with `Promise.all`).
- da8ff85: Add PERF012 (Minification disabled): flags a `build.minify: false` left in `vite.config.*`. The CLI detects the literal form statically; the Vite plugin reads the resolved config during `vite build`, catching conditional configs exactly.
- b05fe4f: Rule IDs now use an ESLint-style `category/kebab-case` form (e.g. `seo/ssr-disabled`) instead of `CATEGORY123` (e.g. `SEO031`), so the id itself tells you what a rule checks when disabling it in config or a suppression comment.

  This is a breaking change with no backward-compat aliasing:

  - Update `svelte-vitals.config.mjs`/`.js`/`.json` `rules` overrides to the new ids (keys now contain a slash, so they must be quoted: `rules: { 'seo/ssr-disabled': 'off' }`).
  - Update `// svelte-vitals-disable-next-line <ID>` suppression comments to the new lowercase ids.
  - If you have a `.svelte-vitals-suppressions.json` baseline file, every entry is keyed by the old id and will no longer match after upgrading — regenerate it (re-run your suppression-baseline command, e.g. `svelte-vitals --update-suppressions`, after upgrading) rather than hand-editing the old ids.
  - The `explain_rule` MCP tool and the `--rules`/`--ignore` CLI/MCP options now expect the new ids.
  - The per-rule exports of `@svelte-vitals/core` are renamed to the camelCase form of the new id (e.g. `seo031SsrDisabled` → `seoSsrDisabled`, `sec003LoadStateWrite` → `securityHandlerStateWrite`).

  See the full old-id → new-id mapping in [docs/superpowers/specs/2026-07-22-rule-id-eslint-style-design.md](../docs/superpowers/specs/2026-07-22-rule-id-eslint-style-design.md).

- edaaa94: Add SEO031 (warning): flag SvelteKit route files that disable server-side rendering with `export const ssr = false` — per the official SEO guidance, server-rendered content indexes more reliably, and SPA mode adds a round trip before first paint. The root-layout (app-wide) case gets a dedicated message; deliberate SPAs can turn the rule off or suppress inline.
- cfbaa49: Add `correctness/stale-prop-derivation`: flags top-level values computed from `$props()` props without `$derived` and rendered in the template — they evaluate once at init and silently stop tracking the parent. Conservative by design: eager references only, call-free initializers, never-reassigned bindings, template-rendered. Also tweaks `correctness/unmutated-state`'s recommendation to point at `$derived` for prop-computed state.
- 68e7923: Add `performance/state-raw` (info): suggests `$state.raw` for object/array-literal `$state` bindings that are reassigned but never mutated, escaped, aliased, or item-edited — deep-proxy overhead with no consumer. Conservative by design; editable `{#each}` lists and any aliasing disqualify.

### Patch Changes

- df5ac18: Fix a false negative in `performance/minify-disabled` (`findMinifyDisabled`): a `satisfies`/`as`-wrapped object literal reached only on the 4th (final) identifier/call-argument resolution hop was left unwrapped and silently treated as unresolvable.
- Updated dependencies [4c58609]
- Updated dependencies [e41512f]
- Updated dependencies [da8ff85]
- Updated dependencies [b05fe4f]
- Updated dependencies [edaaa94]
- Updated dependencies [cfbaa49]
- Updated dependencies [68e7923]
- Updated dependencies [df5ac18]
  - @svelte-vitals/core@0.28.0
  - svelte-vitals@0.31.0

## 0.19.0

### Minor Changes

- 840121a: Add route-/file-scoped rule overrides via a new `overrides` option in `svelte-vitals.config.*` (also available as a Vite plugin option). Each entry scopes rule settings with `route` globs (matched against route ids) and/or `files` globs (matched against source paths — the way to target a `(group)` directory, since group segments are dropped from route ids): `overrides: [{ files: 'src/routes/(app)/**', rules: { seo: 'off' } }]` turns all SEO rules off for an auth-only route group, durably — routes added under the glob later are excluded too, unlike the snapshot-style suppressions file. Keys in an entry's `rules` may be rule ids or category names; values are `'off'` (the finding is removed entirely) or a severity. Applied in `analyzeProject`, so the CLI, MCP server, GitHub Action, and Vite build gate all honor it.

### Patch Changes

- Updated dependencies [840121a]
- Updated dependencies [840121a]
  - @svelte-vitals/core@0.27.0
  - svelte-vitals@0.30.0

## 0.18.0

### Minor Changes

- b10c26a: Add CORRECT006 (critical): flag orphan `$effect` calls that throw `effect_orphan` at runtime — a top-level `$effect` in a `.svelte.ts`/`.svelte.js` runes module or a `.svelte` `<script module>`, and a module-scope `new` of a class whose constructor creates a bare `$effect`. `.svelte.ts`/`.svelte.js` runes modules are now analyzed by the component-facts pipeline.
- e38ea4d: Add CORRECT007 (critical): flag Svelte lifecycle/context calls (`onMount`, `getContext`, `setContext`, …) that run outside component initialisation and throw `lifecycle_outside_component` at runtime — at module scope in runes modules and `<script module>`, in constructors of module-scope-instantiated classes, and inside SvelteKit load/action/endpoint handlers (the classic `getContext`-in-`load` trap).
- b0c2040: Add CORRECT008 (critical) and CORRECT009 (warning): flag browser-only globals (`window`, `document`, `localStorage`, …) read in server-executed code — module scope of runes modules and `<script module>`, SvelteKit load/handler/`init` bodies and file top levels (CORRECT008), and component instance-script top levels that run during SSR (CORRECT009). Recognises `browser`/`typeof` guards, respects same-file `export const ssr = false`, and never descends into `onMount`/`$effect`/function bodies.
- d6511a7: Add SEC003–005: SSR shared-state leak detection for SvelteKit server/universal route files. SEC003 (critical) flags load/action/endpoint handlers writing to imported module state; SEC004 (warning) flags module-scope `let`/`var` reassigned from functions in Kit server files; SEC005 (warning) flags server-side imports of `.svelte.ts` modules holding module-scope `$state`. Kit route/hooks files are now analyzed via a new `KitModuleFacts` channel.

### Patch Changes

- Updated dependencies [b10c26a]
- Updated dependencies [e38ea4d]
- Updated dependencies [b0c2040]
- Updated dependencies [c4ef9d8]
- Updated dependencies [76701e0]
- Updated dependencies [d6511a7]
- Updated dependencies [15f0b61]
  - @svelte-vitals/core@0.26.0
  - svelte-vitals@0.29.0

## 0.17.0

### Minor Changes

- 28e92c0: `svelte-vitals --reporter html` and the vite live dashboard now share one renderer (core's new `renderAppShell`), so the two surfaces can't drift apart again. The static HTML report gets the dashboard's full UI — master/detail layout with a searchable, sortable route list, severity/category filters, dark mode, and the per-finding copy-to-clipboard AI Prompt — while staying fully self-contained and offline; the only difference is that the live-update machinery (SSE connection, `measured` refinement, the connection/analyzing indicators) is absent when there is no dev server behind the page. `@svelte-vitals/core` gains `renderAppShell`/`AppSnapshot`/`RouteBadge`/`APP_SCRIPT`/`APP_STYLE` exports; `buildHtmlDocument`/`formatHtmlReport` keep their signatures but emit the new document. The dashboard itself is unchanged, now served from the shared shell.

### Patch Changes

- Updated dependencies [2cd25d8]
- Updated dependencies [28e92c0]
  - svelte-vitals@0.28.0
  - @svelte-vitals/core@0.25.0

## 0.16.0

### Minor Changes

- 02b4d98: The live dashboard's finding cards now have a collapsed **AI Prompt** disclosure. Expand it and hit **Copy** to get a ready-to-paste prompt for a coding agent, built instantly from that finding's rule id, location, recommendation, fix, and docs link — no AI call generates it, so it can't hallucinate a fix that isn't the rule's actual recommendation.

### Patch Changes

- Updated dependencies [d243f01]
- Updated dependencies [25efcde]
- Updated dependencies [0bb628d]
- Updated dependencies [f1cbfd0]
  - svelte-vitals@0.27.0

## 0.15.1

### Patch Changes

- Updated dependencies [7fb7d55]
  - svelte-vitals@0.26.0

## 0.15.0

### Minor Changes

- 8db0caa: The Vite plugin now reads `svelte-vitals.config.{mjs,js,ts}` automatically, in both build mode (`vite build`) and the dev-time live dashboard (`vite dev`) — matching the CLI/MCP server's per-field precedence (explicit `svelteVitals({ ... })` option > config file > built-in default). This includes a new `weights` plugin option, which now flows into the plugin's Health score the same way it already does for the CLI. Previously the plugin ignored `svelte-vitals.config.*` entirely, even though the file already existed as a recognized re-analysis trigger for the dev dashboard's file watcher — a project could set `weights`/`rules`/etc. once and have the CLI honor it while the Vite plugin silently used its own defaults. No action needed if you don't have a config file; if you do, double-check the plugin's effective config now matches what you expect (non-fatal config-file issues are logged to the console with a `svelte-vitals:` prefix).

### Patch Changes

- 43be9f2: `analyzeProject` accepts an optional `parseCache` (exported as `ParseCache`) that lets a caller re-analyzing the same project repeatedly reuse read+parse results across calls instead of starting fresh each time. The vite dev dashboard now keeps one `ParseCache` alive for the lifetime of the dev server and invalidates only the entry for the file that actually changed on each debounced re-analysis, so saving an unrelated file no longer re-reads and re-parses every route and layout in the project.
- Updated dependencies [4ebb756]
- Updated dependencies [43be9f2]
- Updated dependencies [fda64dd]
- Updated dependencies [58ccebc]
- Updated dependencies [ab55482]
- Updated dependencies [bf6932d]
- Updated dependencies [f14fc4e]
- Updated dependencies [9802586]
  - svelte-vitals@0.25.0
  - @svelte-vitals/core@0.24.0

## 0.14.0

### Minor Changes

- 5d9f0d1: Live dashboard: `svelteVitals()`'s `ui` option now defaults to `true` — the dashboard at `/__svelte-vitals/` is on during `vite dev` unless you pass `ui: false`. `svelteVitalsHandle` no longer prints findings to the terminal (the dashboard supersedes that output); it still feeds the dashboard's per-route accuracy when enabled.

  CLI: the `install` wizard's `vite-dev-overlay` target is renamed `vite-hooks`, with copy describing its real effect (dashboard accuracy) instead of terminal warnings.

### Patch Changes

- c2ee668: Live dashboard: the "Overview" pane now lists every finding across the whole project (all routes plus site-wide checks) instead of only site-wide checks, and the severity/category filter chips actually filter that list. Previously the chips rendered on Overview but had nothing to act on for most projects (no site-wide findings), which made them look broken. Each finding now shows its route, clickable to jump straight to that route's detail pane.
- c2ee668: Live dashboard: replace the plain bolt-glyph brand mark with the same wordmark used on the docs site, for visual consistency.

  CLI mascot: give the `happy`/`ecstatic` reaction faces a cleaner rounded-bracket smile (`╰──╯`/`╰───╯`) instead of a repeated `◡` arc, which read as a wavy scallop rather than one smile.

- Updated dependencies [ca6d1af]
- Updated dependencies [c2ee668]
- Updated dependencies [7da8bb7]
- Updated dependencies [085c622]
- Updated dependencies [08aa27e]
- Updated dependencies [5d9f0d1]
  - svelte-vitals@0.24.0

## 0.13.1

### Patch Changes

- Updated dependencies [7acad5a]
  - @svelte-vitals/core@0.23.0
  - svelte-vitals@0.23.0

## 0.13.0

### Minor Changes

- a3b4eff: Redesign the live UI dashboard (`ui: true`) into a searchable, sortable master/detail layout with dark mode, syntax-highlighted fix snippets, and a live analysis-in-progress indicator.
- 45ec323: `svelteVitals({ ui: true })` now prints the live dashboard's URL right after Vite's own `Local:`/`Network:` lines every time `vite dev` starts, so the dashboard is discoverable without knowing the `/__svelte-vitals/` path in advance.

## 0.12.2

### Patch Changes

- Updated dependencies [2652572]
- Updated dependencies [2652572]
  - svelte-vitals@0.22.1
  - @svelte-vitals/core@0.22.1

## 0.12.1

### Patch Changes

- Updated dependencies [d9efc77]
  - svelte-vitals@0.22.0

## 0.12.0

### Minor Changes

- 7e3b423: The dev dashboard (`svelteVitals({ ui: true })`) now runs whole-project static analysis: from the moment `vite dev` starts it shows all routes across every category (SEO, Performance, Correctness, Security, Architecture) with a real project Health — no page visit required. Saving a source file triggers a debounced re-analysis, and visiting a page refines that route with live (rendered) results. Route headings show a `measured` (live) or `static` provenance badge. If the analysis fails, the dashboard falls back to the previous live-only behavior without breaking the dev server. To support the badges, core's `buildHtmlDocument` gains an optional third argument (`opts?: { routeBadges?: Record<string, 'measured' | 'static'> }`); output is unchanged when it is omitted.
- f0af627: Surface the resolved `@svelte-vitals/core` version so it's possible to tell whether the CLI and the Vite dev overlay are running the same rule engine. `svelte-vitals --version` now prints `<cli version> (core <core version>)`, and the dev overlay's dashboard footer (`/__svelte-vitals/`) shows `core v<version>` alongside its own version. `svelte-vitals` and `@svelte-vitals/vite` are versioned independently and can end up depending on different `@svelte-vitals/core` releases (e.g. a package-manager cooldown like pnpm's `minimumReleaseAge` resolving `@latest` down to an older release) — previously there was no way to notice this without diffing lockfiles, so the two surfaces could silently disagree on findings. See the "Version drift" section in the dev overlay docs.

### Patch Changes

- Updated dependencies [7e3b423]
- Updated dependencies [f0af627]
- Updated dependencies [ea90a6d]
  - @svelte-vitals/core@0.22.0
  - svelte-vitals@0.21.0

## 0.11.1

### Patch Changes

- Updated dependencies [8dc631c]
  - @svelte-vitals/core@0.21.0

## 0.11.0

### Minor Changes

- 3b33e4c: Raise the supported Node.js floor from 18.20.8 (EOL) to >=22.13.0 — the oldest maintained LTS line the pinned pnpm can run on. CI now exercises Node 22 (floor), 24, and 26.

### Patch Changes

- e476a2e: Deduplicate `collectComponentFacts` into `@svelte-vitals/core`; behavior is unchanged.
- aa1e0a4: Harden the dev UI middleware: reject non-loopback origins/hosts, fully validate ingested findings against what the dashboard renderer dereferences, and never let a malformed payload crash the dashboard.
- Updated dependencies [18b11af]
- Updated dependencies [7f1697d]
- Updated dependencies [e476a2e]
- Updated dependencies [6b2d0a7]
- Updated dependencies [3b33e4c]
- Updated dependencies [4513f97]
  - @svelte-vitals/core@0.20.0

## 0.10.0

### Minor Changes

- 2f94444: Build mode now additionally scans `.svelte` source under `src/` and runs Correctness, Security, Architecture, and the two component-scoped Performance rules (PERF009/PERF010) — the same rules the CLI and MCP already run — enabled by default alongside the existing rendered-HTML SEO/Performance checks. The dev overlay is unchanged (still SEO/Performance-only, rendered-HTML-based). Use the existing `rules` option to opt individual rules out, e.g. `{ CORRECT002: 'off' }`.

### Patch Changes

- Updated dependencies [19e304c]
- Updated dependencies [2f94444]
  - @svelte-vitals/core@0.19.0

## 0.9.2

### Patch Changes

- Updated dependencies [32712e2]
- Updated dependencies [54c77d8]
- Updated dependencies [bc6fa86]
  - @svelte-vitals/core@0.18.0

## 0.9.1

### Patch Changes

- Updated dependencies [90e3e7e]
- Updated dependencies [32698e0]
- Updated dependencies [382c397]
  - @svelte-vitals/core@0.17.0

## 0.9.0

### Minor Changes

- 660f040: Collect `<img>` elements in rendered (vite) mode so the image rules — PERF001,
  PERF002, PERF005, PERF006, and SEO025 — now run during build analysis and in the
  dev hook, not only in static (CLI) mode (#61). Previously the vite plugin
  silently skipped every image/alt check.
- 6ee3d04: Add SEO028–SEO030 (#61), reusing existing capture (no parser changes):

  - **SEO028** Duplicate title: flags routes that share an identical static `<title>`.
  - **SEO029** Duplicate description: flags routes that share an identical static
    meta description.
  - **SEO030** Heading order: flags a skipped heading level (e.g. `<h2>` straight
    to `<h4>`); single-`<h1>` presence stays SEO027.

### Patch Changes

- Updated dependencies [4dc7773]
- Updated dependencies [7cabf35]
- Updated dependencies [6ee3d04]
  - @svelte-vitals/core@0.16.0

## 0.8.0

### Minor Changes

- 9fb4622: Add PERF005–PERF008, four static Performance checks (#60):

  - **PERF005** LCP image eager loading: flags the first `<img>` (likely LCP) when
    it is `loading="lazy"` (static/CLI mode).
  - **PERF006** Responsive image: flags an `<img>` without `srcset` (info; static/CLI mode).
  - **PERF007** Render-blocking script: flags a `<head>` `<script src>` without
    `defer`/`async`/`type="module"`, in app.html (rendered) or `<svelte:head>` (static).
  - **PERF008** Preconnect third-party origin: flags a well-known third-party
    origin (Google Fonts) referenced without a `preconnect`/`dns-prefetch` (info).

  The head model gains `kind: 'script'`, `href`, and `blocking`; `<img>` capture
  gains `lazy` and `hasSrcset`.

### Patch Changes

- Updated dependencies [9fb4622]
  - @svelte-vitals/core@0.15.0

## 0.7.0

### Minor Changes

- 0fbc25d: Validate JSON-LD content, not just its presence (SEO008): SEO016 (valid JSON with @context/@type),
  SEO017 (deprecated/restricted rich-result type), SEO018 (relative URLs under known keys), SEO019
  (non-ISO-8601 dates under known keys), SEO020 (placeholder text), and SEO021 (required properties for
  recognized @types). Only static, parseable JSON-LD is checked — a dynamically-built script is skipped.
- 069e0db: Add SEO024–SEO027, the remaining statically-analyzable SEO checks:

  - **SEO024** — Character encoding: flags a rendered page with no `<meta charset>`
    (lives in app.html, so rendered-only, like the viewport rule).
  - **SEO025** — Image alt text: flags an `<img>` with no `alt` attribute (empty
    `alt=""` is valid decorative; static/CLI mode only, like the perf image rules).
  - **SEO026** — hreflang validity: opt-in check of `<link rel="alternate"
hreflang>` alternates — malformed codes, or 2+ alternates without an x-default.
  - **SEO027** — Heading hierarchy: flags zero or multiple `<h1>` per page (exactly
    one passes; layout-chain headings count). Introduces a page-body headings
    channel collected by both providers.

- 8aeeabb: Add SEO022 (title length, 30–60 chars) and SEO023 (meta description length,
  70–160 chars). Both check only static text — the literal title/description is now
  captured onto the head model — and flag both too-short and too-long values; a
  dynamic title/description is skipped (presence stays owned by SEO001/SEO002).
  Static literal `title`/`description` props on `svelte-meta-tags` and `svelte-seo`
  components are measured too (a `titleTemplate` correctly suppresses title
  measurement). Length is counted by grapheme cluster, so emoji (ZWJ/flag/skin-tone
  sequences) count as one character.

### Patch Changes

- 67a5a0e: Refine the JSON-LD rules to cut false positives: SEO018 no longer flags `@id`
  (a node identifier, often a relative fragment) and now accepts any URI scheme
  (`data:`/`mailto:`/`urn:`) and protocol-relative URLs; SEO019 accepts schema.org
  reduced-precision dates (`2026`, `2026-06`); SEO021 treats empty/blank required
  values as missing. Rendered-mode capture reads `<script>` via `rawText` so HTML
  entities (e.g. `&quot;`) are no longer decoded and the JSON stays intact.
- Updated dependencies [67a5a0e]
- Updated dependencies [0fbc25d]
- Updated dependencies [069e0db]
- Updated dependencies [8aeeabb]
  - @svelte-vitals/core@0.14.0

## 0.6.0

### Minor Changes

- e627343: Add six SEO checks decidable from the resolved `<head>` and project facts: SEO010 surfaces a
  route set to `noindex` (verify intentional), SEO011 Twitter Card, SEO012 Open Graph description,
  SEO013 Open Graph URL, SEO014 viewport, and SEO015 (robots.txt should reference your sitemap).
  SEO010 only fires on a statically-resolvable `noindex`/`none` (never a dynamic value); robots/
  viewport tags placed in `app.html` are covered in plugin/rendered mode.

### Patch Changes

- Updated dependencies [e627343]
  - @svelte-vitals/core@0.13.0

## 0.5.0

### Minor Changes

- ef895c1: Add two static resource-hint Performance checks: PERF003 flags a `<link rel="preload">`
  with no `as` attribute (the browser ignores or double-fetches it), and PERF004 flags a
  `<link rel="preload" as="font">` with no `crossorigin` (the font preload is wasted and the
  file downloads twice). Both surface in the CLI, the static report, and the vite plugin /
  dev UI. Static mode evaluates hints in `<svelte:head>`; resource hints in `app.html` are
  covered in plugin/rendered mode.

### Patch Changes

- Updated dependencies [ef895c1]
  - @svelte-vitals/core@0.12.0

## 0.4.0

### Minor Changes

- 22127fc: Add a live UI dashboard: `svelteVitals({ ui: true })` serves a svelte-vitals report at
  `/__svelte-vitals/` during `vite dev`, fed by `svelteVitalsHandle`, that updates live as you
  navigate. It reuses the same renderer as the CLI's `--reporter html`. Dev-only and
  rendered-based (SEO `<head>` rules for visited routes); the dev overlay's behavior is
  unchanged when the UI is not enabled.

## 0.3.5

### Patch Changes

- Updated dependencies [e6ee630]
  - @svelte-vitals/core@0.11.0

## 0.3.4

### Patch Changes

- Updated dependencies [0555127]
  - @svelte-vitals/core@0.10.1

## 0.3.3

### Patch Changes

- Updated dependencies [d86ced5]
  - @svelte-vitals/core@0.10.0

## 0.3.2

### Patch Changes

- Updated dependencies [31904f9]
  - @svelte-vitals/core@0.9.0

## 0.3.1

### Patch Changes

- Updated dependencies [2857e16]
  - @svelte-vitals/core@0.8.0

## 0.3.0

### Minor Changes

- 6f3aeec: Formalize the ESM-only stance (#20): drop the legacy top-level `main`/`types` from
  `@svelte-vitals/core` and `@svelte-vitals/vite` so every package is `exports`-only,
  add `sideEffects: false` across all packages for consistent tree-shaking, declare
  `"engines": { "node": ">=18" }` on every package so the documented runtime floor is
  machine-enforceable, and document the ESM-only (Node 18+, `require()` unsupported by
  design) requirement in each README. CI now guards type-resolution with
  `@arethetypeswrong/cli` (esm-only profile) alongside publint.

  `core` and `vite` get a `minor` bump because dropping top-level `main`/`types` can
  affect consumers/tools that resolve entry points without `exports` support (e.g.
  `moduleResolution: node`); `svelte-vitals` and `@svelte-vitals/mcp` only gain the
  additive `sideEffects: false` and `engines` declaration, so they stay `patch`.

### Patch Changes

- Updated dependencies [6f3aeec]
  - @svelte-vitals/core@0.7.0

## 0.2.1

### Patch Changes

- Updated dependencies [396a783]
  - @svelte-vitals/core@0.6.0

## 0.2.0

### Minor Changes

- 3c7c36e: Add a dev-time SvelteKit handle, `svelteVitalsHandle` (exported from `@svelte-vitals/vite/hooks`). Added to `src/hooks.server.ts`, it analyzes each visited page's rendered `<head>` in dev and prints SEO warnings for the current route to the terminal — request-driven, dev-only, and never mutates the response.

## 0.1.2

### Patch Changes

- Updated dependencies [762d4d1]
  - @svelte-vitals/core@0.5.0

## 0.1.1

### Patch Changes

- Updated dependencies [eb97f09]
- Updated dependencies [e60d033]
  - @svelte-vitals/core@0.4.0

## 0.1.0

### Minor Changes

- fcb0494: Plugin mode: `@svelte-vitals/vite` analyzes prerendered HTML during `vite build` and runs the full SEO rule set (library-agnostic), gating the build via `failOn`. Console/JSON reports with a per-route score; only prerendered routes are covered. `outFile` is resolved against the project root (parent directories are created), and an internal analysis failure is reported as a warning rather than failing the build (distinct from a real finding). The core console reporter gained an optional `mode` label for the header line, and now exports the shared `ROBOTS_SOURCE_PATHS` / `SITEMAP_SOURCE_PATHS` project-rule path lists used by both modes.

### Patch Changes

- Updated dependencies [fcb0494]
  - @svelte-vitals/core@0.3.0
