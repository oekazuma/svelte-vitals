# svelte-vitals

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

## 0.69.0

### Minor Changes

- 0da9cc9: The same findings now score a little higher in categories that check little. The least severity weight a route or a component is scored against goes from 27 to 28, so one `warning` there scores 82 instead of 81. The new correctness rule requires it: this floor keeps an `info` in a small category from costing more than a `warning` in a large one.
- 0da9cc9: New rule `correctness/unmatched-invalidate` (warning): reports `invalidate('app:items')` when no `load` of the app calls `depends('app:items')`. SvelteKit then reruns nothing and reports nothing, so the page keeps showing the data from before the change. Only custom keys are judged, not paths or http URLs.

### Patch Changes

- Updated dependencies [0da9cc9]
- Updated dependencies [0da9cc9]
  - @svelte-vitals/core@0.69.0

## 0.68.0

### Minor Changes

- 8523af1: `correctness/unmutated-state` now reports a `$state` that the component only reads through methods such as `includes`, `has`, `split`, `trim` or `getHours`. Before, any method call on the state counted as a possible write. Methods that return an element, such as `find`, `filter` or `at`, still count, because the element can be written through.
  
  If you have recorded suppressions for this rule, they can already cover these findings in the same file.

### Patch Changes

- Updated dependencies [8523af1]
  - @svelte-vitals/core@0.68.0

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

## 0.66.1

### Patch Changes

- 3d81603: An `{#if}` on a `$derived` that trims a prop, or falls back to an empty string, is decided by the value the `$derived` holds. With `const name = $derived(title?.trim() ?? '')`, `{#if name === 'Intro'}` renders for `<Card title=" Intro " />`, and `{#if name === ''}` for `<Card />`. Both used to be compared with the prop as it was passed, so headings, ids and landmarks could be counted in the wrong arm (`seo/single-h1`, `seo/heading-level-skip`, `a11y/id-duplication`, `a11y/duplicate-landmark`). A blank string passed to a prop now decides an `{#if}` too: it is truthy until something trims it.
- @svelte-vitals/core@0.66.1

## 0.66.0

### Minor Changes

- d79dcb6: New rule `correctness/pattern-quantifier` (warning): reports a `pattern` such as `[0-9]{6}` on an `<input>` or a component. Svelte reads `{6}` as an expression, so the browser gets `[0-9]6` and rejects the values the field asks for. Write it as a string in braces, `pattern={'[0-9]{6}'}`.

### Patch Changes

- Updated dependencies [d79dcb6]
  - @svelte-vitals/core@0.66.0

## 0.65.0

### Minor Changes

- a73c730: An attribute whose value is one string, number or template literal in braces is read like the plain attribute: `tabindex={5}`, `pattern={'[0-9]{6}'}`, `<option value={0}>`, `alt={''}`, ``id={`main`}``. These used to count as unknown, so a rule stayed silent about them, or took `rel={'canonical'}` for a missing canonical link. The same goes for the props of a component. Values that have to be computed are still left alone, and so are `true`, `false`, `null`, and a `0` or `''` on `autofocus`, `autoplay` and `required`.
  
  Rules that judge attribute values can report more on existing code, mostly `a11y/pattern-title` and `a11y/placeholder-label-option`. A suppression already recorded for such a rule in a component covers these findings too.

### Patch Changes

- Updated dependencies [a73c730]
  - @svelte-vitals/core@0.65.0

## 0.64.2

### Patch Changes

- 052e82a: A child in a named slot is read outside the `let:` directives and `{@const}` tags of the component around it, as Svelte compiles it. In `<List let:items><button slot="footer" onclick={() => items.push(1)}>`, the button writes to the component's own `items`, so `correctness/unmutated-state` no longer reports that `$state` as never mutated, and `correctness/nonreactive-builtin-state` sees a write to a `Map` or `Set` there. The attributes of an element that has a `slot` attribute now see that element's own `let:`, so in `<button slot="footer" let:items onclick={() => items.add(1)}>` the write is no longer taken for one to the component's own `items`.
- Updated dependencies [052e82a]
  - @svelte-vitals/core@0.64.2

## 0.64.1

### Patch Changes

- 5c201ff: `security/handler-state-write` and `security/shared-state-import` read through a type assertion around the stored value: `export const seen = new Map() as Map<string, number>` in a server module that a `load` or action writes to, and `export const counter = new Counter() as Counter` in a `.svelte.ts` module, are reported like the same line without the assertion.
- c5b8df8: The `improve-svelte` skill now says which of a project's own commands it may run. On a project you already run, it may use the typecheck and lint scripts or read pages from the dev server to confirm a finding, but not build, test, seed, migration or deploy scripts. On a checkout you only want inspected, it runs none of the checkout's code and scans it from outside.
- 06c9411: `seo/single-h1` and `seo/heading-level-skip` no longer count two headings as rendering together when one sits in the `{:else}` of a block that is itself inside another `{#if}`, as in `{#if signedIn}<h1>…{/if}` beside `{#if ready}{#if signedIn}…{:else}<h1>…{/if}{/if}`. The outer block used to hide that the two tests rule each other out.
- 5c201ff: A `let:` directive that destructures more than one level, or with a rest element (`let:row={{ data: { items }, ...rest }}`), binds every name in it. A use of one of those names inside the tag is no longer read as a use of an import or `$state` variable of the same name.
- a42ac5b: The route tests that decide a layout's or page's `{#if}` (`seo/single-h1`, `seo/heading-level-skip`, `a11y/id-duplication`, `a11y/duplicate-landmark`) follow `page` through its import. A renamed import (`import { page as appPage } from '$app/state'`) is now read, so a layout heading shown on `/` only is no longer counted beside another page's own `<h1>`. A local variable, prop or `{#each}` item that is merely called `page` is no longer read as SvelteKit's.
  
  A `$derived`, `$state` or component binding with a type assertion around it (`$derived(…) as boolean`, `$derived(…) satisfies boolean`) is read like one without.
- 5c201ff: Two more ways of writing a test that decides an `{#if}` are read, so headings, ids and landmarks in the arm it rules out are no longer counted (`seo/single-h1`, `seo/heading-level-skip`, `a11y/id-duplication`, `a11y/duplicate-landmark`):
  
  - a list search whose callback has a body: `PUBLIC.some((r) => { return page.url.pathname.startsWith(r); })`, also with `function (r) {…}`
  - a prop given a translation or message function imported under another name: `import { t as tr } from '$lib/i18n'` and `<Card title={tr('Details')}>`
- Updated dependencies [5c201ff]
- Updated dependencies [06c9411]
- Updated dependencies [5c201ff]
  - @svelte-vitals/core@0.64.1

## 0.64.0

### Minor Changes

- 3093c78: The `improve-svelte` skill now covers unused exports and dependencies, which svelte-vitals has no rule for. When the project has Knip installed, the skill runs that copy read-only, checks each entry against the code, and reports what remains as one low-priority finding. It never installs Knip. Without it, the skill asks before a one-off `npx knip` run.

### Patch Changes

- @svelte-vitals/core@0.64.0

## 0.63.1

### Patch Changes

- a95715f: `ci install` no longer takes a single-package project for a workspace root because it has a `pnpm-workspace.yaml` with settings such as `catalog` and no `packages`. When `package.json` does not declare `svelte-vitals`, such a project now gets the note that says how to add it.
  
  A `packages` list in `pnpm-workspace.yaml` written as `[…]` over several lines, or under a quoted key, is now read, so the packages it names are found during analysis too.
- f403d52: Under GitHub Actions, the `github` reporter prints the note about routes that `a11y/no-missing-id-ref` skipped as a `::notice` instead of a `::warning`, so a project with such a route no longer gets a warning annotation on every pull request. Other warnings, such as a rule that crashed or a config problem, stay `::warning`.
- @svelte-vitals/core@0.63.1

## 0.63.0

### Minor Changes

- d5e558f: `correctness/missing-cleanup` also reports a store subscription that nothing ends: `store.subscribe(…)` on an imported store whose return value is thrown away. The function stays in the store after the component is gone, and each new mount adds another. Read the store as `$store`, or return what `subscribe` gives you from `onMount` or `$effect`. A suppression already recorded for this rule in a component covers these findings too. A type import, or an import of names that `<script module>` exports, no longer counts as a use of a component, so one that only the root layout renders is left out in that case too. A timer or a page-wide listener is also found when the block of a function returns the call, like `onMount(() => { return setInterval(…); })`, where nothing uses the id. The message about a timer now speaks of the server only when a page that the server renders uses the component.

### Patch Changes

- @svelte-vitals/core@0.63.0

## 0.62.0

### Minor Changes

- 6aa6b01: New rule `correctness/missing-cleanup` (warning): reports a `setInterval` whose id is thrown away, and a listener on `window`, `document` or another page-wide object that nothing in the component can remove or does remove. Both stay after the component is gone, and each new mount adds another. The root layout and components only it uses are left out.

### Patch Changes

- @svelte-vitals/core@0.62.0

## 0.61.0

### Minor Changes

- 1d4f9a4: New rule `correctness/async-onmount-cleanup` (warning): reports a function returned from an `async` callback passed to `onMount`. Svelte calls only a function the callback returns directly, so the cleanup never runs and its listeners and timers stay behind.
- 1d4f9a4: New rule `correctness/swallowed-throw` (warning): reports a `redirect()` or `error()` called in a `try` whose `catch` does not pass it on. Both work by throwing, so the `catch` takes the throw: the redirect does not happen, or the visitor gets another status. A `catch` that rethrows, checks `isRedirect` / `isHttpError`, or hands what it caught to a helper is not reported, and neither is an `error()` with a status of 500 or more.

### Patch Changes

- @svelte-vitals/core@0.61.0

## 0.60.0

### Minor Changes

- b0377f7: The console report lists the rules of each severity by category: Correctness, Accessibility, Performance, Security, Architecture, then SEO. It used to rank them by count alone, so a tag missing from every route filled the five shown rules and hid the findings about the code. The category scores follow the same order, and the closing line says how many rules were left out per category. Severities still come first, so a missing `<title>` is still listed above every warning. Scores, exit codes and the other reporters are unchanged.

### Patch Changes

- c2cbbb6: `svelte-vitals install` keeps tab indentation when it edits `vite.config` and `hooks.server`. It used to rewrite each leading tab as four. The imports it adds have no semicolons when the file has none.
- 5939005: The commands the `svelte-vitals` skill and the Cursor rules hand to an agent no longer name `.` as the path. An explicit path turns off app detection, so at the root of a repository whose SvelteKit app lives in a subfolder they exited `2` instead of finding it. To update an installed copy, run `npx skills add oekazuma/svelte-vitals` for the skill and `svelte-vitals install --refresh` for the Cursor rules.
- f3f1ac9: The package description and README now lead with what the rules look for in Svelte code, and say plainly that the scan never runs your app. The README's pre-1.0 warning is shorter: rule IDs, scoring and output formats can still change in a minor release.
- Updated dependencies [b0377f7]
  - @svelte-vitals/core@0.60.0

## 0.59.1

### Patch Changes

- 8f71e0b: The rules read `$state.deep` and `$derived.deep` (Svelte 5.63) as the state and derived declarations they are. `correctness/effect-as-onmount` no longer reports an effect whose only reactive read is one of them. `correctness/unmutated-state`, `correctness/effect-as-derived`, `correctness/nonreactive-builtin-state` and `security/shared-state-import` report `$state.deep` as they do `$state`. `performance/state-raw` leaves it alone, since the form asks for the deep proxy. The fix that `correctness/effect-as-derived` suggests now names `$derived.deep` for a value the component edits in place.
  
  A project that has suppressions recorded for one of those four rules may already hide its new findings in the same file.
- @svelte-vitals/core@0.59.1

## 0.59.0

### Minor Changes

- 2f69885: New rule `correctness/effect-browser-guard` (info): reports an `if` inside an `$effect` or `$effect.pre` that checks `browser` from `$app/environment` (or `$app/env`), `typeof window` or `typeof document`. An effect runs only in the browser, so the check does nothing, and code written for the server there never runs.

### Patch Changes

- @svelte-vitals/core@0.59.0

## 0.58.1

### Patch Changes

- Updated dependencies [a13c328]
  - @svelte-vitals/core@0.58.1

## 0.58.0

### Minor Changes

- 44888fb: New rule `security/csrf-disabled` (warning): reports a SvelteKit config that turns off the cross-site form check, with `csrf.checkOrigin: false` or `'*'` in `csrf.trustedOrigins`. It is silent for an app that takes no form submissions, and for one whose `src/hooks.server` checks the request's origin itself.

### Patch Changes

- 8eed869: A layout that renames its children (`let { children: content } = $props()`) is now read the same way as one that renders `{@render children()}`. Two readings missed the new name: the `page.url.pathname` test around `{@render content()}`, and which of the layout's images come before it. Findings can change in both directions:
  
  - `{#if page.url.pathname === '/login'}{@render content()}{:else}<main>{@render content()}</main>{/if}` no longer makes `a11y/top-level-landmark` report a `<main>` in the `/login` page as nested inside the layout's `<main>`. `a11y/duplicate-landmark`, `seo/single-h1` and `seo/heading-level-skip` can change with it.
  - `performance/lcp-image` no longer takes an image after `{@render content()}` as the first image of a page that has one of its own. A page whose own first image is `loading="lazy"` is now reported where the layout's image hid it.
- 44888fb: When the first `vite.config.*` exists but cannot be read, the CLI no longer reads SvelteKit's options from `svelte.config` either, since the `sveltekit()` options in the Vite config would take precedence. `paths.base`, the hash router, the aliases and the cross-site form check are then left unread.
- 3167948: `performance/sequential-awaits` now also reads the top level of a component's `<script>`: an `await` there that uses nothing from the awaits before it is reported, `await import(…)` included. `$derived(await …)`, `await untrack(() => query)`, `await tick()` and `await settled()` are left out.
  
  In a `load` too, an await is no longer reported when it may depend on an earlier one through a function, a callback or a `$derived` next to it. An example is `await loadUser(); await loadPosts()`, where `loadPosts` reads the user that `loadUser` assigned. The same goes for an await that reads an object after a method of it was awaited for its effect alone (`await session.load()`), or uses one that was given an earlier result (`api.setToken(token)`). `await untrack(() => query)`, `await tick()` and `await settled()` are no longer reported there either.
  
  Its advice now also says to keep the order when a later request relies on something an earlier one sets up, which the rule cannot see.
- 3d11c6c: A server file with a handler whose concise body is a function, such as `export const GET = () => () => …`, is now read. It used to be skipped as a file that could not be parsed.
- 719ff2e: `{const …}` and `{let …}` tags (Svelte 5.56) are now read like the script's own declarations in two places where they were missed:
  
  - `{const C = Heading}<C />` renders `Heading`, as `{@const C = Heading}` already did. A page whose `<h1>` or `<title>` came from such a component was reported as having none. A `{let C = …}` is followed only when it holds `$derived`, as in the script.
  - `correctness/unmutated-state`, `correctness/nonreactive-builtin-state` and `performance/state-raw` report a `$state` declared by a tag, and `correctness/stale-prop-derivation` reports a tag that copies a prop without `$derived`. A tag is told apart from a script variable, or a tag of another block, with the same name.
  
  A suppression already recorded for one of these rules in a file also covers the new findings in that file.
  
  Two readings of the bindings around them are corrected, for the script's declarations too. The list and the `{:else}` of an `{#each}`, the pending branch of an `{#await}` and the attributes next to a `let:` directive no longer see the names the block or directive binds, and `{:then}` and `{:catch}` each see only their own. A component in a `let` that holds `$derived` is no longer followed when the template assigns it, by destructuring or `bind:` included.
  
  Two more writes and loads are read correctly, in the script too. An assignment through a type assertion (`(n as number) = 1`) counts as a write, so `correctness/unmutated-state` no longer calls such a state constant. Two functions that each load a component into a local of the same name (`const m = await import('./A.svelte')`) are told apart, and an assignment to a function's own variable no longer counts as one to the script's `let` of that name.
  
  A component that renders only in the browser, one loaded with `import()` included, and may take its heading level from a prop (`<C tag="h1" />`), or is listed in `metaComponents`, no longer counts as a heading or as head tags the server renders, when the component cannot be read. A `let` that a function fills with `import()` is also followed to the component it starts with, which is what the server renders.
  
  A component tag whose name an `{#each}`, a snippet parameter or another block binds is no longer taken for the import of that name.
- 3d11c6c: `correctness/server-browser-global` and `correctness/instance-browser-global` read a browser guard in the scope that declares it. A `const live = typeof window !== 'undefined'` inside a nested block now guards the code of that block unless it is assigned again there (`(live as boolean) = …` counts too), and a parameter or local that only shares its name with a guard around it no longer hides a `window` read. A name declared in a `switch` case, such as `const document = …`, is no longer taken for the browser global in the other statements of the cases. `typeof window` no longer guards anything where `window` is a name the code binds itself. A handler's own name, as in `async function location() {…}`, is no longer taken for the browser global either.
- 73971fc: A heading inside content passed to a component is now read against the file's `{#if}` blocks the same way as one inside a plain element. The place a component renders that content could share a number with an `{#if}` block of the same file, which mixed the two up. Findings can change in both directions:
  
  - After an `<h1>`, `{#if !rule}<h2>…{:else}<h2>…<h3>…{/if}<Box>{#if rule}<h4>…{/if}</Box>` no longer reports `seo/heading-level-skip` from `<h2>` to `<h4>`: the `<h4>` renders only after the `<h3>`.
  - `{#if a}<h1>…{/if}<Box>{#if !a}<h1>…{/if}</Box>` no longer reports `seo/single-h1` for two `<h1>`: the two blocks exclude one another.
  - `seo/heading-level-skip` can now report a skip it missed, such as `<h1>…{#if a}<h2>…{/if}<Box>{#if !a}<h3>…{/if}</Box>` from `<h1>` to `<h3>`.
- 3958ec8: The vendored HTML spec data moves to `@markuplint/html-spec` 5.11.0, which adds proposed elements such as `<menubar>`, `<menulist>`, `<toolbar>`, `<model>` and `<geolocation>`.
  
  - `a11y/permitted-contents` knows these elements, so it now judges them like any other: `<ul><model>` and `<p><toolbar>` are reported. A heading in an `<optgroup>`'s `<legend>` is reported too.
  - `a11y/deprecated-element` no longer reports `<menuitem>`, which the menu proposal brings back.
  - `a11y/accessible-name` now reports a link that holds nothing but one of the new elements without text, such as `<a href="/"><model></model></a>`.
  
  Findings of `a11y/permitted-contents` and `a11y/accessible-name` can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for that rule has them suppressed too.
- 70a997f: Small fixes to `install`, `docs` and the reading of `src/app.html`:
  
  - Tag names in `src/app.html` are read in any case. A JSON-LD block written as `<SCRIPT>…</SCRIPT>`, or closed with `</script >`, no longer makes the CLI ignore everything else in the shell's `<head>`, such as its title and description.
  - `install` now goes by where a name is imported from. When `svelteVitals`, `svelteVitalsHandle` or a `sequence` it has to add is already imported from another module, it prints lines to add by hand that use other names, instead of generating a call to that import or saying "already configured". An import of ours under another name (`svelteVitals as vitals`) is recognised, so the plugin is not added a second time, and a type-only import of ours is left as it is, with a value import added beside it.
  - `install` asks you to restart your agent only when it wrote the Cursor rules, and calls them rules.
  - On Windows, installing `@svelte-vitals/vite` through `install` no longer prints Node's `DEP0190` deprecation warning.
  - `svelte-vitals docs docs bogus` prints the list of subcommands instead of `Command not found: bogus`, and `docs docs list` is no longer accepted as `docs list`.
  - The warning for `--route` with several `--rules` that read no route now speaks of those rules in the plural.
- 663fa44: `{@html name}` is no longer read as a JSON-LD block when `name`'s initializer only spells the name of a JSON-LD binding without reading that binding: as a class member, object key or label name, a part of `import.meta`, a type, or a parameter or local binding of a function inside the initializer that shadows it (`const html = class { open() {} }` next to `const open = '<script type="application/ld+json">'`). Such a page no longer counts as having JSON-LD, so `seo/json-ld` reports it when it has none.
- 4d29943: A prop given a message whose name has letters outside ASCII (`title={m.título()}`) is now read as text, the same way as `title={m.title()}`. A component's `{#if title}<h2>…</h2>{/if}` then counts as rendered, so an `<h1>`, that component and an `<h3>` no longer report `seo/heading-level-skip` from `<h1>` to `<h3>`. A translation call on an object whose name has such letters (`übersetzung.t('title')`) is read the same way.
- ea67592: The accessibility rules no longer place a page in a named slot of its layout. With `<aside><slot name="side" /></aside><slot />`, a `<main>` in the page was reported by `a11y/top-level-landmark` as nested inside the layout's `<aside>`. A `<main>` beside a named slot, in a branch that does not render the page, is no longer counted by `a11y/duplicate-landmark` either. When an imported constant rules out the only unnamed slot, the page is now read as never rendered, as it already was in a layout without a named slot.
- a15940a: Two checks now match a parameter that is only part of a directory name (`a[...b]`, `a[[b]]`) as SvelteKit does.
  
  - The Vite plugin recognises `/a` and `/a/b/c`, as well as `/ab`, as pages of `src/routes/a[...b]`, and `/a` and `/ab` as pages of `src/routes/a[[b]]`. Such a route with `ssr = false` is now treated as the app shell it is, instead of being reported as a page without a title or an `<h1>`. One with `ssr = true` below a layout with `ssr = false` is now analyzed.
  - The CLI no longer takes a comparison of `page.url.pathname` with a one-segment template literal (`/${id}`) as certainly true on a route whose segment holds more than the parameter, such as `src/routes/a[b]` or `src/routes/a[...b]`. A layout's `<h1>` shown when the two differ was then reported as missing.
- 759f07f: Props taken in these forms are now followed like `let { children } = $props()`:
  
  - `let { children } = $props() as Props`
  - `const { children } = props` or `$derived(props)`, after `let props = $props()`
  - `{@render props.children()}` and `const children = $derived(props.children)`, after `let props = $props()`
  
  Findings can appear or disappear in projects that use them, for the first image, headings, landmarks, and the head tags a component writes from its props. For example, an image in the footer of such a layout was reported by `performance/lcp-image` as the first image of the page.
  
  An `{#if}` on a `$derived` alias of a prop (`const shown = $derived(title)`) is no longer decided from what the parent passes when the component assigns that prop itself, as was already the case for an `{#if}` on the prop.
- 3d11c6c: Read `*.remote.ts` files as server code: `security/server-module-state`, `security/handler-state-write` and `security/shared-state-import` now cover remote functions, and so do `correctness/server-browser-global`, `correctness/orphan-lifecycle` and, for `redirect()`, `correctness/base-path-navigation`. SvelteKit 3's `QUERY` endpoint is read as a handler too.
  
  A suppressions entry already recorded for one of these rules in a `+server.ts` file also matches what is now reported in its `QUERY` handler.
- b179f4e: Landmarks and ids in the content of a component are no longer counted when a prop of the use rules out every place the component renders that content. `<Shell open={false}><main>…</main></Shell>` over a `Shell` that renders its children only when `open` is true could report `a11y/duplicate-landmark`, `a11y/id-duplication` or `a11y/top-level-landmark` for content that is not on the page.
  
  `a11y/no-missing-id-ref` and `a11y/unverified-id-ref` list a reference once per line, id and attribute. A reference in a page that its layout renders in more than one `{#if}` arm was listed once for each arm.
- 24abbe1: A `{@render name()}` is now matched with the `{#snippet name()}` in its scope, as Svelte does, instead of the first one of that name in the file.
  
  - With `<Card>{#snippet children()}…{/snippet}</Card>{@render children()}` in a layout, the card's images and headings were placed where the layout renders its page. Findings of `performance/lcp-image`, `seo/heading-level-skip`, `seo/single-h1` and the landmark rules can appear or disappear there.
  - A file's own snippet named `children`, or a snippet parameter, `{#each}` item or `{@const}` of that name, is no longer taken for the page, rendered or handed to a component (`content={children}`).
  - A snippet called only from a recursive snippet that is handed to a component is now read where that snippet calls it, not a second time on its own.
- @svelte-vitals/core@0.58.0

## 0.57.2

### Patch Changes

- ea0beac: `a11y/accessible-name` now matches a `<label for>` to an `id` exactly, as browsers do. Spaces around either value were trimmed before, so `<label for="go">` was taken to name `<input id=" go " type="image">`, which a browser leaves unlabelled, and the input went unreported.
- 435df2d: A `var` declared in a nested block (`if (c) { var items = []; }`) now binds its name for the whole function, as JavaScript hoists it, in every check that tells a local from an outer `$state`, prop or import of the same name. Code after the block that used the local was read as using the outer binding: `correctness/prop-mutation` and `security/handler-state-write` could report a write to the local, and `correctness/unmutated-state` took it as a write to the `$state` and stayed silent. A `var` in a nested function or class `static` block still binds only that scope. An `unmutated-state` finding can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for that rule has it suppressed too.
- 1d53b91: A class's static blocks, static field initializers and computed keys now count as code that runs where the class is defined, in `.svelte` scripts, `<script module>` blocks and `.svelte.ts`/`.svelte.js` modules, as they already did in SvelteKit server and universal modules. Only methods, the constructor and instance field initializers wait for a call or `new`. At module scope, `correctness/orphan-effect` now reports an `$effect` in such a static block, and `correctness/orphan-lifecycle` a lifecycle or context call there; both rules can also report a class instantiated by a static field initializer (`static s = new Store()`, including a class's own `static instance = new Store()`) when its constructor makes the call. `correctness/nonreactive-builtin-state` no longer counts a mutation in a static block, static field initializer or computed key of a top-level class as one made after the first render. The `orphan-effect` and `orphan-lifecycle` findings can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for one of these rules has the new findings suppressed too.
- 12d2afd: In a Kit route or hooks file, a class's static block and static field initializers now count as top-level code, since they run once where the class is defined. `security/server-module-state` no longer reports a module-scope `let` they reassign, such as `static { instances++ }`, as it already does not for other top-level initialisation; a method, an instance field initializer, and a class built inside a function still count as a function body. `correctness/orphan-lifecycle` now reports a lifecycle or context call (`onMount`, `getContext`, …) in a static block or static field initializer of a top-level class, which throws at module evaluation. Those findings can already be pre-suppressed in projects with recorded entries for that rule. A variable a static block declares now shadows an outer binding of the same name, as one any other block declares already does.
- 5e6e4ca: A `kit.alias` or `kit.files.lib` value now has its `.` and `..` segments folded the way SvelteKit's `path.resolve` folds them, so an alias such as `path.resolve('src/../node_modules/@acme/ui/src')` is pointed at the workspace package's own directory, as `node_modules/@acme/ui/src` already was. `path.join(__dirname, '/src/ui')` is now read as `src/ui` under the project root, as Node joins it, and no longer as the absolute path `/src/ui`, so imports through such an alias are followed.
- 0d122ab: A `kit.alias` or `kit.files.lib` value built with `path.join` or `path.resolve` no longer keeps a doubled slash or an empty part. `path.resolve('node_modules/', '@acme/ui/src')` was read as `node_modules//@acme/ui/src`, so an alias into a workspace package's `node_modules` link was not pointed at the package's own directory. It now is.
- 1eee7ec: `correctness/each-key` and `correctness/each-index-key` no longer report an `{#each}` over a `const` array nothing reorders when a class in the same file has a method or field of the same name (`const tabs = ['a', 'b']; class Store { tabs = []; }`). The member name was read as a use of the array, so it was no longer taken for a constant list.
- 6391afa: `correctness/orphan-effect` now reports an `$effect` called as the argument of `$effect.root` (`$effect.root($effect(() => {}))`), which runs at module evaluation like any other top-level `$effect`. An `$effect` inside an `$effect.root(() => …)` callback is still not reported.
- 3d8dfe4: `a11y/permitted-contents` now names the exclusion that rejected a child whose content category the parent otherwise admits. A `<div>` holding a `<header>` inside `<footer>` is reported with "it contains `<header>`, which `<footer>`'s content model excludes", and a `<header>` directly inside `<footer>` with "`<footer>`'s content model excludes `<header>`", where both used to say only "`<footer>`'s content model is flow content". Which children are reported, and at which severity, is unchanged.
- 0b43de5: A `load`, request handler, `actions` object, `init` hook or hooks `handle` exported inline under a name the file assigns again (`export let load = …; load = …`, or `export function GET` followed by `GET = …`) is no longer read from its initializer or declaration, as an export of a name bound elsewhere and assigned again already was not. So such a `load` no longer counts as never rendering or as gated and `performance/load-waterfall` no longer reads it, the paths such a `handle` answers before `resolve` are no longer read, and such a handler or `init` hook is no longer read as one by `correctness/server-browser-global`, `correctness/orphan-lifecycle`, `security/handler-state-write` and `security/server-module-state`. A factory module that exports its factory this way (`export let createRedirect = …; createRedirect = …`) no longer has the `load` it builds read as always exiting. So findings can also be new in your project: a route whose `load` no longer counts as never rendering or as gated is analysed again, and `security/server-module-state` reports a reassignment in an `init` hook that is no longer read as one as a reassignment from a function.
- b705657: A `load` that starts with `if (!FLAGS.beta) redirect(…)`, where `FLAGS` is an imported object literal with `beta: false`, is no longer read as sending every request away when the module exporting `FLAGS` also writes to that member, as in `if (env.BETA) FLAGS.beta = true;`. Every form of write counts: an assignment, `++`, `delete`, a destructuring or `for…of` target. A write through a computed key (`FLAGS[name] = true`) counts for every member. The routes such a `load` covers are checked as rendering again, so their route-level findings come back. A write from another module is still not seen. Inside a named function or class expression, its own name now counts as a local binding, so a write to that name there is no longer read as a write to an outer binding of the same name.
- 6779b80: A `load` that starts with `if (!FLAGS.beta) redirect(…)`, where `FLAGS` is an imported object literal with `beta: false`, is now read as sending every request away even when a quoted key (`'new-ui': true`) follows `beta` in that object. The quoted key used to drop the `false` members written before it. When that `load` is in a `+page` file or in a `+layout` file other than the root one, the routes it covers are no longer checked as if they rendered: their route-level findings are left out, as they already were for an object without quoted keys.
- 98a7c42: A `for…of` or `for…in` loop whose head declares nothing now counts as a write to its target, as an `=` assignment already did. On an imported binding (`for (state.x of rows)`, `for ([state.a] of rows)`), `security/handler-state-write` reports the write when it is in a handler, which takes that import out of `security/shared-state-import` as any handler write does, and `security/shared-state-import` reads one outside handlers as mutating the import rather than only reading it. On a module-scope `let`/`var` (`for (last of rows)`), `security/server-module-state` reports it. A loop that declares its variable (`for (const r of rows)`) is not a write. These findings can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for one of these rules has the new findings suppressed too.
- 3852cc6: A path test in the `handle` of `src/hooks.server.ts` is no longer read as answering the request when an earlier statement hands `event` or `event.url` to something else that may rewrite the path: an alias (`const e = event`, `const { url } = event`), a call (`normalize(event)`), or a `throw`. So a route that counted as never rendering only through such a test is analysed again, and its findings can be new in your project.
- 37bb0fc: A path test in the `handle` of `src/hooks.server.ts` is no longer read as answering the request when its branch, or an earlier statement, hands `resolve` on instead of calling it: `return api({ event, resolve })`, `const r = resolve`. So a route that counted as never rendering only through such a test is analysed again, and its findings can be new in your project. A `resolve` that a nested function binds for itself, such as the one `new Promise((resolve) => …)` passes, no longer ends the reading, so a path test after it can now count as answering and drop that route's findings.
- ca366ac: A handler, the `actions` object or the `init` hook exported as a name bound at the top level of the same file (`export const GET = handler`, `export const handle = authHandle`) is now read as one, through names bound to other names too, as an alias export (`export { handler as GET }`) already was. The same holds for an action given by such a name (`{ default: save }`) and a function passed to `sequence(…)` by one. Inside such a handler or `init` hook, `correctness/server-browser-global` now reports a browser global and `correctness/orphan-lifecycle` a lifecycle or context call, and inside such a handler `security/handler-state-write` reports a write to imported state, all critical. `security/shared-state-import` no longer reports a binding `security/handler-state-write` now reports, and `security/server-module-state` says a reassignment there happens in a request handler and no longer reports one in such an `init` hook. A function exported both as a handler and as `init` is read as a handler, so `security/server-module-state` reports a reassignment in it as one in a request handler, in an alias export too. An imported name is still not followed, and neither is a name the file assigns again. The findings can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for one of these rules has the new findings suppressed too.
- b1281c1: A `load` that calls a function of the same file the file assigns again (`let helper = () => redirect(307, '/'); helper = …`) is no longer read as redirecting or erroring on every call through that function, and neither is the function an imported factory returns when it calls one. So a route whose `load` counted as never rendering only through such a function is analysed again, and its findings can be new in your project.
- 16c3ded: The vendored HTML spec data moves to `@markuplint/html-spec` 5.9.0, which adds the customizable `<select>`. The rules that read it decide its new conditions from the markup:
  
  - `a11y/permitted-contents` accepts a leading `<button>` in a drop-down `<select>` (no `multiple`, and no literal `size` above 1), and `<div>`/`<noscript>` around a `<select>`'s options. A `<div>` inside `<select>`, `<optgroup>` or `<option>` takes its content from that ancestor. Where no literal ancestor shows whether a `<div>` is inside one (at the template root, or under a component or snippet boundary), the `<div>` still reports what neither it nor those elements admit (`<div><li>`), but no longer reports an `<option>` or `<optgroup>` child. An ancestor none of them admits, such as `<section>` or `<fieldset>`, rules that out. `<selectedcontent>` is now a known element and judged like any other: as a child of a `<div>`, or of a `<button>` that is not a `<select>`'s leading one, it is reported.
  - `a11y/disallowed-aria-props` no longer reports an unsupported `aria-*` attribute on a `<button>` with no explicit role when its literal parent is not visible (the button sits at the template root, or directly under a component or snippet boundary): there it may be a `<select>`'s leading button, which has no role.
  - `a11y/deprecated-attr` follows the data: it now also reports attributes such as `iframe[allowtransparency]` and `align` on `<div>`, `<p>` and headings, and no longer reports `col[bgcolor]`, `colgroup[bgcolor]` or `pre[wrap]`.
  
  Findings of these rules can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for that rule has them suppressed too.
- 605eef3: `correctness/instance-browser-global`'s message calls only `window` and `document` undefined on the server. Every other global, such as `navigator`, `localStorage` and `history`, is said to be missing or to behave differently there, as `correctness/server-browser-global` already says, since a server runtime may define it. The rationale no longer says `localStorage` does not exist on the server. No finding or suppression key changes.
- c43cc9b: `seo/json-ld-date-format` no longer rejects a full date in the years 0000–0099 (`0099-01-01`). The calendar check read those years as 1900–1999, so a valid date failed it, and `0000-02-29` was checked against 1900, which has no 29 February.
- 122e21a: `correctness/server-browser-global`, `security/handler-state-write`, `security/server-module-state` and `security/shared-state-import` now check a universal `+layout.ts` that exports `ssr = false` when a page under it turns SSR back on, since the layout's `load` runs on the server for that page. Such a layout can now be reported where it was skipped before. A layout every page under it inherits `ssr = false` from is still skipped.
- 2fe189a: A server `load` that starts with `if (!locals.user || …) redirect(…)` is now read as sending visitors without a session away, as `if (!locals.user) redirect(…)` already was: every such visitor takes the branch, whatever the other side of the `||` reads. `seo/description-presence` and `seo/canonical-url` findings on the routes below it are reported as `info`.
- 403b65a: A `load` or the hooks `handle` exported as a name bound at the top level of the same file (`export const load = redirectHome`) is now read as one, through names bound to other names too, as an alias export (`export { redirectHome as load }`) already was. The same holds for a `load` an imported factory builds through such a name (`const go = createRedirect('/x'); export const load = go`), and for a factory whose own module exports it this way (`export const createRedirect = make`). So a route whose `load` is exported this way and always redirects or errors, or whose path such a `handle` answers before calling `resolve`, is taken never to render, and one whose `load` sends a request without a session away counts as gated, as with an inline export. `performance/load-waterfall` now reads such a `load` too, so its findings can be new in your project. Suppression entries are keyed by rule, route and file, so a route and file that already has an entry for `performance/load-waterfall` has its new findings suppressed too. An exported name is no longer followed to a binding the file assigns again, in an alias export too, and an imported name is still not followed. A name a `load` binds itself — in its body, in the branch that calls it, or as its own function name — is no longer read as the Kit `redirect` or `error` or as an imported flag, so such a `load` no longer counts as gated or as never rendering behind a flag, whichever way it is exported. Likewise, a path the hooks `handle` sends away through such a name of its own is no longer read as answered before `resolve`, nor is a path it tests after writing `event.url` or assigning `event` again. Nor is the function a factory returns read as always exiting when the name it calls is bound by the factory (`(redirect) => () => redirect()`).
- d9e44ea: `a11y/permitted-contents` now describes a `<video>` or `<audio>` that has `src` by the content model the spec gives it then. A media element nested in `<video src>` is reported with "`<video>` admits only `<track>`", where the message used to list `<source>` too, which a media element with `src` does not admit. Which children are reported is unchanged.
- 924538b: `security/handler-state-write` now reads an export built with `new` of a class reached through an installed package's import, such as `export const cluster = new Redis.Cluster([…])` after `import Redis from 'ioredis'`, as a client, as it already did for `new PrismaClient()`. A handler's `cluster.set(…)` on that export of a repo-local module outside the server-only locations was reported as a write to shared module state.
- 8d2bbb3: `correctness/server-browser-global` now also reports a read of a `navigator` member that Node lacks, such as `onLine`, `share` or `serviceWorker`, as a warning rather than critical when its value is used up where it is read: compared, negated or tested, as in `!navigator.onLine` or `if (navigator.share)`. The member is `undefined` on Node, so such a read never throws; the message names the member and says it is undefined on the server, where the code always takes the branch for a missing value (`!navigator.onLine` reads as offline on every server render), so a branch taken that way that throws (`if (!navigator.serviceWorker) throw …`) throws on every server render, and is reported as a warning too. Such a finding no longer fails a run at the default `--fail-on critical` and no longer caps Health as a critical finding does, and it costs a warning's weight in the score. Dereferencing or calling such a member (`navigator.clipboard.writeText()`), or calling a string method on it, still throws a `TypeError` on Node and stays critical, as does a stored, returned or passed-on value. Suppression keys do not change, so recorded suppressions keep matching.
- 4b160f8: `correctness/server-browser-global` now reports a read of a `navigator` member that Node defines (`hardwareConcurrency`, `language`, `languages`, `locks`, `platform`, `userAgent`) as a warning rather than critical when its value is used up where it is read: compared, negated, tested, or, for `language`, `platform` and `userAgent`, turned into a boolean or number by `includes`, `startsWith`, `endsWith`, `indexOf` or `lastIndexOf` (such as `navigator.userAgent.includes('Mac')`). What is left is a boolean or number of the same type the browser gets; the message names the member and says it reads the server's value. Such a finding no longer fails a run at the default `--fail-on critical` and no longer caps Health as a critical finding does, and it costs a warning's weight in the score. A value that is stored, returned or passed on stays critical, since it can reach code that throws on the server's value (`const ua = navigator.userAgent; ua.match(re)[1]`); so do a computed member, a write to a member, and every other global, `sessionStorage` included. Suppression keys do not change, so recorded suppressions keep matching.
- e8c347b: A `var` anywhere in a `load`, or in a helper it calls, now counts as a binding of the whole function, as JavaScript hoists it, and not only a `var` at the top of the body. So `{ var redirect = log; } redirect(307, '/')` is no longer read as sending every request away, an `if (building)` or `while (building)` after `{ var building = true; }` is no longer read as the `$app/environment` flag, and a leading `if (!FLAG) error(404)` guard is no longer read as one on the imported `FLAG` when the `load` declares its own `var FLAG` in a nested block. The routes such a `load` covers are checked as rendering again, so their route-level findings come back.
- 39c07bb: `a11y/permitted-contents` no longer reports content that only `<option>` or `<optgroup>` rejects when it sits inside a transparent element there. `<option><a href="/x"><span>y</span></a></option>` reported the `<span>`, though `<option><span>y</span></option>` was not reported, because the Svelte compiler allows rich `<option>` content. A child that a non-transparent element inside `<option>` rejects, such as a `<div>` in a `<b>`, is still reported.
- 5326355: A destructuring assignment that writes into more than one import (`[first.x, second.y] = rows`, also as a `for…of` target) now counts as a write to each of them, not only to the first. In a handler, `security/handler-state-write` reports each import written, which takes them all out of `security/shared-state-import` as any handler write does. Outside handlers, `security/shared-state-import` reads each one as mutated rather than only read. These findings can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for one of these rules has the new findings suppressed too.
- 38ed617: In `export const handle = sequence(…)`, with `sequence` from `@sveltejs/kit/hooks`, the functions `sequence` runs are now read as hooks handlers: one written in the call or declared at the top level of the same file, in a nested `sequence(…)` too. Inside them, `correctness/server-browser-global` now reports a browser global, `correctness/orphan-lifecycle` a lifecycle or context call, and `security/handler-state-write` a write to imported state, all critical. `security/shared-state-import` no longer reports a binding `security/handler-state-write` now reports, and `security/server-module-state`, which already reported a reassignment there, says it happens in a request handler. The findings can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for one of these rules has the new findings suppressed too.
- af169da: `correctness/server-browser-global` no longer says a browser global read in a server file's `load` or handler runs "during SSR". A server file (`+page.server.ts`, `+layout.server.ts`, `+server.ts`, `hooks.server.ts`) always runs on the server, endpoints and actions included, so its finding now reads "server files always run on the server". A universal `+page.ts`/`+layout.ts` `load` keeps the SSR wording. Suppression entries are keyed by rule, route and file, so recorded entries still match.
- 1b22f72: `correctness/server-browser-global` now checks a server file (`+page.server.ts`, `+layout.server.ts`, `+server.ts`, `hooks.server.ts`) that exports `ssr = false`. The file was skipped whole, yet SvelteKit always imports a server file on the server and runs its `load` and actions there, so a `window` or `localStorage` read in it still crashes with a `ReferenceError`. Only a universal `+page.ts`/`+layout.ts` with a literal `ssr = false` stays off the server, as before. Findings can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for that rule has them suppressed too.
- f0ed9c8: `correctness/server-browser-global` no longer reports a browser global read inside the `init` hook of `hooks.server.ts` as a module-scope read that "crashes SSR" on import. `init` runs once on the server at startup, so the finding now reads "is accessed in the init hook — it runs on the server at startup". Suppression entries are keyed by rule, route and file, so recorded entries still match.
- 6249a1c: `correctness/server-browser-global`'s messages no longer claim outcomes that do not happen. A module-scope read in a `+page.server`, `+layout.server` or `+server` file says server files always run on the server, and one in `hooks.server` says it runs at server startup, instead of "importing this file crashes SSR". Only `window` and `document` are called undefined on the server; every other global, such as `navigator`, `localStorage` and `sessionStorage`, is said to be missing or to behave differently there, since a server runtime may define it. The rationale and the rule page say which of these reads fail the build, a request or server startup. No finding or suppression key changes.
- c82b793: `correctness/server-browser-global`'s rationale, shown by `svelte-vitals explain` and in the installed skill's rule digest, no longer says every read "crashes SSR". Reads in server `load` functions, actions, endpoints and hooks fail requests that never render a page, and a read at the top level of `hooks.server.ts` or in its `init` hook stops the server from starting; the rationale and the rule page now say so. The rule page also notes that Node defines `navigator` and `localStorage` differently from a browser, and that a `handle` built with `sequence(…)` is not checked. No finding, message or suppression key changes.
- d4b6c08: The workflow `ci install` scaffolds for an npm project now pins `actions/setup-node` at v7.2.0. Existing workflows: re-run `svelte-vitals ci install --force` to regenerate.
- 46d68d8: `correctness/server-browser-global` now decides as SvelteKit does whether a universal `+page.ts`/`+layout.ts` is imported on the server: never, when the nearest `ssr` export, in the file, the server file beside it or the layouts above, is `false` and every page option up to there is a bare literal. It no longer reports a layout's own `ssr = false` file when a page under it turns SSR back on, or module scope that inherits a literal `ssr = false`. `security/handler-state-write`, `security/server-module-state` and `security/shared-state-import` no longer report such a layout either. `correctness/server-browser-global` now reports (critical) the module scope of a file SvelteKit does import to read its options, such as one that exports `ssr = false as const`, or a `config` object next to `ssr = false`. Those findings can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for this rule has the new findings suppressed too.
- 3542441: `correctness/unmutated-state`, `performance/state-raw` and `correctness/stale-prop-derivation` no longer read a template binding as the script name it shadows. An `{#each}` item, an `{#await}` value, a snippet parameter or an arrow function's parameter that takes the name of a state, or of a script local holding it, no longer counts as handing that state out when it is passed to a component, bound or given to a directive (`{#each xs as s}<Child item={s} />`, `bind:value={s.n}`, `use:act={s}`), so a state that is otherwise left untouched is now reported. A component's `let:` no longer hides the state from a child with a `slot` attribute, which it does not reach.
  
  An `{#each}` item handed only to a directive, and a nested `{#each}` over an item's member, are still not followed, so neither keeps the state from being reported. This now holds when the item reuses the state's or the outer item's name too (`{#each s as s}<div use:act={s}></div>{/each}`, `{#each s as item}{#each item.kids as item}<Child {item} />{/each}{/each}`), as it already did for a new name.
- 1a1717f: `correctness/instance-browser-global` and `correctness/server-browser-global` read a snippet declared at the top level of a component's template as the component's own binding. `const parts = [{ body: history }]` beside `{#snippet history()}` no longer reports `history` as the browser global. `<script module>` sees such a snippet only when it reads nothing from `<script>` but its imports, and no store, since only then does the compiler move it to module scope. A snippet nested in a block is visible only inside that block, so a script read of its name is still reported.
- 825c0ed: `a11y/permitted-contents` now names what a transparent element's filter excludes when it rejects a child. `<noscript><noscript>` reads "`<noscript>`'s content model excludes `<noscript>`" instead of "`<noscript>` admits no element children", and a media element inside `<video>` or `<audio>`, as the child or deeper in its subtree, is named instead of the `<source>`/`<track>` list.
- 660c85f: `correctness/server-browser-global` and `correctness/instance-browser-global` no longer count a `typeof` test on `navigator` or `sessionStorage` as a browser guard, since Node defines `navigator` (and, from version 25, `sessionStorage`), so the code the test guards still runs on the server: `typeof navigator !== 'undefined' && !navigator.onLine` is `true` there. This covers every form the rules read as a guard: an `if`, a ternary, `&&`, an early return, a `const` derived from the test, and the right side of `typeof navigator === 'undefined' || …`. In `a || b`, a `typeof navigator === 'undefined'` side leaves the guard to the other one, so `if (typeof window === 'undefined' || typeof navigator === 'undefined') return;` still guards what follows. A `typeof` test on any other listed global, `localStorage` included, still counts. These findings can be new in your project, and a new `server-browser-global` finding is critical unless it is a read of a `navigator` member the rule reports as a warning, so a run that passed can now fail at the default `--fail-on critical`. In a file that already has a suppression entry recorded for the rule, that entry suppresses them too. The recommendation and the rule page no longer suggest a `typeof` check for those two globals.
- 5ee49bc: `correctness/unmutated-state` now follows a chain of locals holding a `$state` however many of its links are declared after the code that reads them, as when a nested function reads a local its enclosing function declares below it. A chain running backwards more than once was cut short, so a mutation through it was missed and the state reported as never mutated.
- e3fe94a: `correctness/unmutated-state` no longer reports a `$state` that is handed out through a local holding it or part of it. Passing such a local to a function, binding it, handing it out from a getter, or passing it to a component or a directive in the template (`const list = items; save(list)`, `<Child items={list} />`) now counts as handing out the state, and so does a write to an `{#each}` item over it. Returning such a local, or placing it in an object or array, counts when it is bound to the whole state and never rebound to a part of it (`const list = items; return list`), as for the state itself.
  
  A template handler now reads what it returns, places in an object or array, or hands out from a getter the way the script does. Placing a state that holds an object (`onclick={() => setContext('k', { items })}`) counts as handing it out, so that state is no longer reported. Returning a state that may hold a primitive, or handing it out from a getter, hands out a copy, so a handler that only does that no longer keeps the state from being reported.
- c620f15: `correctness/unmutated-state` now tells two bindings of one name apart. A parameter or local named like a `$state`, or like a local holding one, is its own binding and no longer stands in for the state:
  
  - Writing through it, passing it, returning it or placing it no longer counts as using the state (`function use(s) { const d = s[0]; d.push(1); }`, or `const list = items; function f(list) { list.push(1); }`), so a state used only that way is now reported.
  - Rebinding a local in one function no longer stops a same-named local elsewhere from carrying its state's writes (`const d = s[0]; d.n = 1; function f() { let d = []; d = [1]; }`), so `s` is no longer reported.
  - Locals of one name that hold different states keep their writes apart, so a local named like one state that holds another (`function f() { const s = other[0]; s.x = 1; }`) mutates `other`, not `s`. A local declared in a template handler is no longer matched against an `{#each}` item of the same name.
  - A `$state` declared in a function is no longer written by a top-level variable of its name, in the script or in a template handler (`let count = 0; function make() { let count = $state(0); … } count++;`), so it is now reported when nothing else writes it.
- e51851f: `correctness/unmutated-state` reads two more uses of a `$state` correctly:
  
  - A method call on a state whose initial value is a literal primitive (`0`, `''`, `null`) or is left out no longer counts as a mutation, since that value cannot be changed. A state used only that way is now reported, whether the call is on the state itself, on a local holding it, or in the template: `let n = $state(0); n.toFixed(2)`, or an element reference nothing binds, `let el = $state<HTMLElement>(); el.focus()`.
  - A loop that rebinds the state without declaring it (`for (s of rows)`, `for ([s] of rows)`) now counts as a write, so such a state is no longer reported.
- db9be13: `correctness/unmutated-state` follows a local holding part of a `$state` up to where the code rebinds it, instead of dropping the local everywhere once any rebinding takes it elsewhere:
  
  - A write made through the local before such a rebinding now counts, so the state is no longer reported: `let d = s.items; d.push(1); d = [];`. So does a write after a rebinding that may not have run: one under an `if`, one in a loop the write comes after, or one inside a function while the write is at the top level. A write inside a function is still not followed when another scope rebinds the local, since a handler may run after it.
  - A destructuring or a loop that rebinds the local (`[d] = [[]]`, `for (d of rows)`) now ends it like an assignment, for the rest of its block or for the loop's body, so a state written only through the rebound local is now reported: `for (d of [[]]) d.push(1)`. A loop or destructuring over the same state (`for (d of s.items)`, `[d] = s`) keeps following it, as a part of it. One over a new array reads as leaving the state even when the elements come from it (`[a, b] = [b, a]`, `for (d of [...s.items])`), so such a state is now reported.
  - A write in a loop counts when an earlier pass may have rebound the local back into the state, so `d = []; while (ok()) { d.push(1); d = s.items; }` no longer reports `s`. A local bound to the whole `$state` hands it out, when returned or placed in an object or array, up to where a rebinding to a part has certainly run, so `let list = items; save({ list }); list = items[0];` no longer reports `items`.
- d21172e: `correctness/unmutated-state` no longer reports a `$state` mutated through a local that is reassigned to another part of the same state (`let h = hours[0]; h = hours[1]; h.n = 1`, or `node = node.next` while walking a list), in the script or in a template handler. A local reassigned to anything else is still not followed.
- 62e3cbe: `correctness/unmutated-state` no longer reports a `$state` that is mutated through a local bound to the whole of it, as in `let items = $state([]); const list = items; list.push(x);`. Such a local was followed only when it held part of the state (`const row = items[i]`) or a `for…of` item. A local declared at the top level of the script, whole or part, is now also followed into template handlers, so `<button onclick={() => list.push(x)}>` counts as a mutation, unless a template binding of the same name, such as an `{#each}` item, shadows it there. A local that is reassigned (`list = …`) is still not followed, since it may hold something else by the time it is written through. Template handlers also skip a local rebound in the script or in a handler, including by destructuring or as a loop target (`[list] = …`, `for (list of …)`).
- 097d1fa: A `+page` `load` that starts with `while (building) return …;` and then redirects or errors is now read like one that starts with `if (building) return …;`: on a request the loop never runs, so the `load` always sends the visitor away. When nothing on the route's chain exports `prerender`, that route's route-level findings are left out, as they already were for the `if` form.
- @svelte-vitals/core@0.57.2

## 0.57.1

### Patch Changes

- c68ae98: The workflow `ci install` scaffolds for a pnpm project now uses the same `pnpm/setup` release this repo pins (v3.2.0). Existing workflows: re-run `svelte-vitals ci install --force` to regenerate.
- 821799d: The workflow `ci install` and `install --client ci-workflow` scaffold now runs the installed CLI through the package manager: `npx --no -- svelte-vitals` for npm and `pnpm exec svelte-vitals` for pnpm, in place of `./node_modules/.bin/svelte-vitals`, which the commented-out shapes (Yarn, Bun, older or undeclared pnpm, no lockfile) keep. `--no` makes npx refuse to download, so without an install the npm step still fails, now with exit `1` and `npx canceled due to missing packages` instead of exit `127`. The pnpm step sets `pnpm_config_verify_deps_before_run: error` in its `env:`, so `pnpm exec` fails with exit `1` rather than installing first, which would run the project's lifecycle scripts. A workflow already written is left as it is; re-run with `--force` to regenerate it.
- @svelte-vitals/core@0.57.1

## 0.57.0

### Minor Changes

- 86da06d: `svelte-vitals ci install` and `svelte-vitals install --client ci-workflow` scaffold a workflow that runs the `svelte-vitals` installed in the project instead of `oekazuma/svelte-vitals-action`: checkout, a Node.js setup (`actions/setup-node` for npm, `pnpm/setup` with `runtime: node` for pnpm 11 or newer), the install, and one `./node_modules/.bin/svelte-vitals --reporter github --diff "origin/$BASE_REF" --baseline "origin/$BASE_REF"` step. The workflow requests only `contents: read` and posts no PR comment; the job summary carries the report. The step never downloads a CLI, so the project must declare `svelte-vitals` and install it in the workflow, or the step fails. For Yarn, Bun, older or undeclared pnpm, or a project without a lockfile, the install stays commented out, with a comment telling you to set up Node.js 24.16.0 or newer and the package manager, and the step fails until you complete it. With `install`, the app's path goes into the step: the one `--app <dir>` names, or the one `install` resolves for its Vite or config targets in the same run.
  
  Under GitHub Actions (`GITHUB_ACTIONS=true`), `--reporter github` now also appends the `--reporter md` report to the job summary (`GITHUB_STEP_SUMMARY`), writes `file=` paths relative to the repository root (`GITHUB_WORKSPACE`), so annotations attach to the diff when the app is in a subdirectory, and prints analysis warnings, such as a crashed rule, as `::warning` annotations. Outside GitHub Actions its output is unchanged.
  
  `svelte-vitals ci upgrade` is removed and fails with the usage error (exit `2`). Re-run `svelte-vitals ci install --force` to regenerate the workflow; it discards your edits to the file. Without `--force`, `ci install` leaves an existing workflow alone and says so when it still calls the action. When either command writes the workflow, it also prints the command that adds `svelte-vitals` when `package.json` does not declare it, a note instead at a workspace root whose `package.json` does not declare it, a note when the installed `svelte-vitals` is older than 0.57.0, which runs the step without the job summary or the repository-relative paths, and a note when the step has no app path and several SvelteKit apps are found, which makes it exit `2`.
  
  A workflow still on the action keeps its output when the project upgrades `svelte-vitals`: run by the action, the CLI writes no job summary or path prefix of its own, and prints one line saying the action is retired, which the action shows as a warning annotation. This lasts until 1.0.

### Patch Changes

- Updated dependencies [86da06d]
  - @svelte-vitals/core@0.57.0

## 0.56.1

### Patch Changes

- 523d42a: `svelte-vitals ci install` and `ci upgrade` now pin `oekazuma/svelte-vitals-action` at v0.15.2, which attaches annotations to the right file when the step's `path` is a subdirectory of the repository. Its bundled analyzer moves to `svelte-vitals` 0.56.0, whose analysis matches the 0.55.5 that v0.15.0 bundled, so findings do not change. Run `svelte-vitals ci upgrade` to move an existing workflow.
- Updated dependencies [a73b85f]
  - @svelte-vitals/core@0.56.1

## 0.56.0

### Minor Changes

- 208b1d9: `svelte-vitals ci install` and `svelte-vitals install --client ci-workflow` write an install step between checkout and the action step: `npm ci --ignore-scripts` for an npm project, and `pnpm/setup` followed by `pnpm install --frozen-lockfile --ignore-scripts` for a pnpm project that declares pnpm 11 or newer in `packageManager` or `devEngines.packageManager`. For Yarn, Bun, older or undeclared pnpm, or a project without a lockfile, the step is written commented out, and both commands print why and ask you to complete it. `ci install` also prints the command that adds `svelte-vitals` when `package.json` does not declare it and is not a workspace root.
  
  The bundled pin moves to `oekazuma/svelte-vitals-action` v0.15.0. That release runs the `svelte-vitals` installed in the project (0.44.0 or newer) instead of its bundled analyzer, so CI analyzes with the version in your lockfile and its findings match a local run. On that path the action analyzes twice (and the baseline side twice when `baseline` is set), so the step takes longer. An installed CLI that cannot produce a report, for example because of an invalid config, fails the step. Without a usable install, the action analyzes with its bundled analyzer (svelte-vitals 0.55.5) and says so in a message beginning `svelte-vitals: using the bundled svelte-vitals 0.55.5.`
  
  For an existing workflow, `svelte-vitals ci upgrade` moves the pin; it does not add the install step. Add the step by hand before the action step, or regenerate the file with `ci install --force`, which discards your edits to it. Until the workflow has an install step, it runs the bundled analyzer and prints that message. The bundled analyzer is 0.55.5 where v0.13.1 bundled 0.55.2, so findings can change in both directions on the upgrade alone; with an install step, they follow the version in your lockfile.

### Patch Changes

- @svelte-vitals/core@0.56.0

## 0.55.5

### Patch Changes

- a71a437: `correctness/base-path-navigation` now names the SvelteKit 3 spelling next to the SvelteKit 2 one. SvelteKit 3 reads a leading `/` as a route ID, so `resolve('/blog/hello-world')` does not type-check there, while SvelteKit 2 requires the slash. The message gives both (`resolve('/blog/hello-world')`, and `resolve('blog/hello-world')` in SvelteKit 3), and the texts say `paths.base` instead of `kit.paths.base`. Detection is unchanged.
- c139bfe: `ci upgrade` no longer says "already up to date" when the workflow matches the pin this CLI bundles. That pin can trail the action's latest release, so the line now reads `already on the pin bundled with this CLI (@svelte-vitals/action@x.y.z)`.
- 9d7e618: The fix hints of `correctness/server-browser-global` and `correctness/instance-browser-global` now name `$app/env`, the module SvelteKit 3 moved `browser` to, next to `$app/environment`.
- 27862fb: The options passed to `sveltekit()` in the Vite config are now read for `alias`, `files.lib` and `router.type`. That is SvelteKit 3's only config home, and SvelteKit 2.62+ accepts it too. `dev` and `building` are recognized from `$app/env` as well as from `$app/environment`.
  
  In an app that passes options to `sveltekit()`, this changes three things. Modules behind an alias declared there are followed, so rules can report in files they did not reach before. A `$lib` alias declared there, which is how a SvelteKit 3 app keeps `$lib`, is used in place of the `src/lib` default. And `svelte.config.js` is no longer read for the hash router, since SvelteKit ignores that file once the plugin has options.
- 5dd52b6: `security/handler-state-write` now treats SvelteKit 3's other server-only locations like `src/lib/server`: any `server` directory outside `src/routes` and `static`, and any file with a `server` segment in its name (`db.server.ts`). A handler's `.set()`/`.update()` on an export from one is reported only when that export is positively a store kept in memory. This applies to SvelteKit 2 projects too, although SvelteKit 2 itself knows only `$lib/server` and `*.server.*`: a finding on a write into one of these locations disappears there unless the export is such a store. When the target is a `.svelte.ts` module with module-scope `$state`, the import can then show up as a `security/shared-state-import` warning instead, which a recorded `handler-state-write` suppression does not cover.
  
  Two readings changed with it.
  
  - An export initialized with `writable(…)` from `svelte/store` counts as a store kept in memory, so a handler writing to one in a server-only location, `src/lib/server` included, is now reported. This is a new finding of an existing rule, so a project's recorded suppressions for it can already cover it.
  - A write through a namespace import (`stores.user.set(…)` on `import * as stores`) is matched against the member it writes to, everywhere. In a server-only location that can add a finding; outside one, a write to a member that is a persistence client is no longer reported.
- Updated dependencies [a71a437]
- Updated dependencies [9d7e618]
- Updated dependencies [27862fb]
- Updated dependencies [5dd52b6]
  - @svelte-vitals/core@0.55.5

## 0.55.4

### Patch Changes

- c5013e0: `a11y/duplicate-landmark` and `a11y/id-duplication` now place content a layout or component passes to another component (`<Shell>{@render children()}</Shell>`) in the `{#if}` arm where that component renders its children, so a `<main>` or id the component renders only in another arm (a loading or sign-in screen) is no longer counted together with the page's. A component that also hands `children` to another component as a prop keeps the content beside its arms, as before.
- 434c131: Read bits-ui's `Dialog.Title` and `AlertDialog.Title` as ARIA headings of their `level` (2 without one) in `seo/heading-level-skip`, directly or through a component that wraps them. They render only while the dialog is open, so a title no longer leaves a skip reported on the content inside the dialog, and a closed dialog's title closes no gap on the page. A dialog that jumps from its title to an `<h4>` is now reported.
- 179e322: `a11y/disallowed-aria-props` no longer flags a name on a child element of a svelte-dnd-action zone (`use:dndzone` or `use:dragHandleZone`), since the zone gives each child `role="listitem"` at runtime. A zone whose options set `autoAriaDisabled: true` is judged as before.
- 254fa3e: In source analysis, a component's `{#if}` whose test is a double negation of a prop test (`$derived(!!(title || heading))`) is decided by the use as the test it wraps, as `{#if title || heading}` already was. `seo/single-h1`, `seo/heading-level-skip`, `a11y/duplicate-landmark` and `a11y/id-duplication` used to count both arms there, so a section title rendered by `<Section title="…">` was missed and the `<h3>` passed into it was reported as a skip from the page's `<h1>`.
- 0c2e5d4: `a11y/id-duplication` and `a11y/duplicate-landmark` now decide each `{:else if}` arm of a component on the props its use passes, so `<Limits section="spend" />` and `<Limits section="authority" />` no longer count each other's arms. A test joining a prop test with something else (`section === 'authority' && view`) is decided when the prop test settles it.
- 0fafa1e: In source analysis, `seo/json-ld` reads `{@html open + json + close}` as JSON-LD when one part of the string concatenation or template literal is a script binding already read as building a JSON-LD block (`const open = '<script type="application/ld+json">'`). Such a page used to be reported for missing JSON-LD, since only `{@html x}` of a single binding was followed. A call given such a binding (`{@html ldTag(item)}`) is still not followed.
- aaf5749: In source analysis, `seo/json-ld` reads `{@html x}` as JSON-LD when `x` is built by a call given an object literal with an `@context` key (`const faq = scriptTag({ '@context': 'https://schema.org', '@type': 'FAQPage', … })`), whatever the function is named; `JSON.stringify` stays excluded. Such a page used to be reported for missing JSON-LD unless the helper's or the binding's name said JSON-LD.
- de3335c: `seo/single-h1` no longer reports "Missing `<h1>`" on a route that renders a component its `load` data provides (`<data.post.component />`, or `<svelte:component this={data.content}>`, through the `data` prop under any local name), typically a markdown module chosen with `import.meta.glob`, since the source does not show which headings it renders. "Multiple `<h1>`" is reported on such a route as before.
- 557e969: Read a message function passed to a prop (`title={m.title()}`, `title={m.nav.title({ count })}`) as non-empty text, the way a translation call given a string literal already was: `{#if title}` in the component is decided, so its heading counts in `seo/single-h1` and `seo/heading-level-skip`, and no longer leaves a skip reported on the content after it.
- 7247e11: Read the head tags of a component placed in an `{#if}` arm that opens only once a script `let` declared `false` (`let ready = $state(false)`) is set to `true` inside `onMount`, `$effect` or `$effect.pre` as rendered only in the browser: they count on a route with `ssr = false`, and no longer on a server-rendered route, whose HTML has none. Such a route can now report a missing `<title>`, description, canonical, Open Graph or JSON-LD that the component used to supply, and a title or description length is judged on the tags the server renders.
- 394fe8b: `seo/heading-level-skip` places a heading of a snippet rendered only from inside another snippet at that inner `{@render}`, after the outer snippet's own headings before it. It used to sit at its definition's place within the outer snippet's render, so an `<h4>` in a snippet defined above the one that renders it after an `<h3>` was compared with the heading before the outer snippet instead, and reported as a skip.
- 1beaefe: `performance/responsive-image` no longer reports a QR code: in source analysis, an `<img>` whose `src` is a plain name or a dot-access member whose name holds `qr`, in any case (`src={qrDataUrl}`, `src={totpSetupData.qrCode}`). A QR code is drawn at one fixed size, so a `srcset` has nothing to choose between, and one built at runtime (often an inline SVG data URI from a TOTP setup) is invisible to static analysis. A bracket access (`src={setup[qrKey]}`), a URL built in the template or a call (`src={qrUrl(address)}`) is still checked.
- ddcd8af: `svelte-vitals install --help` and the setup skill describe the `config-file` scaffold as holding its basic options commented out, rather than every option: `overrides` and `seo` are not in the template.
- Updated dependencies [179e322]
- Updated dependencies [1beaefe]
- Updated dependencies [75207c2]
  - @svelte-vitals/core@0.55.4

## 0.55.3

### Patch Changes

- ebd7b12: `seo/heading-level-skip` reads an element with `role="heading"` as a heading of its `aria-level` (any positive integer; 2 without one), in source analysis and in the Vite plugin's rendered pass; one whose `aria-level` is an expression holds its place without a level. `seo/single-h1` does not count it as an `<h1>`.
- bec25f3: A component's `{#if prop.length > 0}` (and the other `.length` comparisons) is now decided when the prop holds an array literal, passed (`keys={['a']}`) or as its default (`let { keys = [] } = $props()` on a use that omits it), as it already was for a string. `a11y/id-duplication`, `a11y/duplicate-landmark`, `seo/single-h1` and `seo/heading-level-skip` no longer count the arm such a test rules out.
- f5b892c: `performance/sequential-awaits` reads a method of an object the load created itself, awaited for its effect alone (`const auth = getAuth(); await auth.initialize()`), as filling that object, so a later await that reads it is dependent rather than reported as independent. In a universal load, `performance/load-waterfall` now reports such a chain as dependent.
- 40212ba: `correctness/base-path-navigation` follows `paths: { base }` to a top-level `const base = ''` and stays silent, as it does for an explicit `base: ''`.
- 45cce07: `correctness/base-path-navigation` no longer treats a `paths.base` branch SvelteKit refuses to load as a base: a literal that does not start with `/`, or ends with `/` (`base: process.env.TAURI ? './' : ''`). Such a config fails to load in that branch. In the example neither branch can produce a served base, so the app is only ever served at the root and its root-relative links are not reported; a valid branch beside a refused one (`tauri ? './' : '/repo'`) is still checked.
- ebd7b12: `correctness/prop-mutation` reads a prop declared `x = $bindable() as T` as bindable, like `x = $bindable()`.
- fb6d618: A `.svelte` file saved with a byte order mark is read at the right offsets. Svelte drops the mark before parsing, so every expression read from such a file was off by one character, and a layout's `{#if}` on `page.route.id` through a `$derived` was not decided by the route.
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
- 22d84fd: A layout's or page's `{#if}` on `page.url.pathname.endsWith('…')` is now decided on a route with a parameter before the literal end, such as `/invoices/[id]/print`, by that literal end, as the rule docs describe. Before, such a test was left undecided there, so `a11y/duplicate-landmark`, `a11y/top-level-landmark`, `a11y/id-duplication`, `seo/single-h1` and `seo/heading-level-skip` counted the arms it rules out.
- 1a04230: `seo/single-h1` and `seo/heading-level-skip` read `{#if}` blocks without an `{:else}` in one arm (no other block, `{#each}` or component between them) whose conditions contradict each other on one value (`{#if pitch}` and `{#if !pitch}`, `{#if step === 0}` and `{#if step === 1}`, also as one condition of an `&&`) as arms of one block, so an `<h1>` in each no longer counts as two.
- d282d4d: `seo/single-h1` and `seo/heading-level-skip` also read `{#if}` blocks comparing one value with `==` to different numbers (`{#if step == 0}`, `{#if step == 2}`) as arms of one block; loose comparisons to strings can both hold (`x == '0'`, `x == '00'`) and are not.
- 3684392: `seo/single-h1` and `seo/heading-level-skip` now read sibling `{#if}` blocks whose tests contradict pairwise on different values as arms of one block, as their docs describe: `{#if gone}`, `{#if !gone && step === 1}` and `{#if !gone && step === 2}` count one `<h1>`, not two. Strict equality to literals of different types (`step === 1`, `step === 'done'`) is read as contradicting too.
- 6fe1b26: An `{#if}` whose test an imported literal-`false` flag decides through `&&` or `||` (`{#if FLAG && data.ok}`, `{#if !FLAG || …}`) is now decided as a bare `{#if FLAG}` already is, so `a11y/id-duplication`, `a11y/duplicate-landmark`, `seo/single-h1` and `seo/heading-level-skip` no longer count the arm it rules out.
- f5b892c: `security/handler-state-write` no longer reports a `.set()` on an export under `$lib/server` that is an object literal whose properties are all functions (`export const data = { get, set }`): such a facade holds no data, and `.set()` calls its own method.
- 057acff: `seo/canonical-url` and `seo/description-presence` report as `info` instead of `warning` on a route whose server `load` (its own, or a layout's above it) sends a request without a session away first, e.g. `if (!locals.user) redirect(302, '/login')` or `error(401)`: a crawler never gets past that redirect or error. The finding's recommendation says why. Gates in `hooks.server.ts` or in the browser are not read, and a severity set for either rule in `rules` still applies. Source analysis only; the Vite plugin's rendered pass reads prerendered pages, which have no session gate.
- 45cce07: `security/handler-state-write` and `security/shared-state-import` no longer report a write only the browser reaches: one after an early return such as `if (!browser) return;` in a universal `load`, inside `if (browser)`, or on the right of `browser && …`. In the browser each visitor has their own copy of the module, so such a write is not shared across requests. A write on the server side of the guard (`if (!browser) user.set(…)`) is still reported.
- d282d4d: `security/handler-state-write` and `security/shared-state-import` count `.update(…)` as a store write only when its argument is an updater function (a function literal, or a name the module binds to a function). A database client's `update` — `prisma.post.update({ … })`, `db.update(table).set({ … })` — writes no module state and is no longer reported, wherever the client is imported from.
- ebd7b12: `security/handler-state-write` no longer reports a handler's `.set()`/`.update()` on a repo-local import outside `src/lib/server` when the target module exports that binding as a client: `new` of a class imported from an installed package, or of a class the module declares that extends nothing and keeps no `Map`/`Set`/`WeakMap`/`WeakSet` field (`export const kv = new KvService()`), or a call into an installed package (`drizzle(url)`, `createClient(…)`) after resolving the app's `kit.alias` entries. Store factories from `svelte/store` or a `*store*` package stay reported.
- 06335c6: An app whose `svelte.config.js` sets `kit.router.type: 'hash'` is read as never server-rendering, as with a root `ssr = false`, so the rules about code running during SSR no longer report it, and the Vite plugin skips its prerendered app shell as it does an `ssr = false` route's. A page whose component script, or a layout's above it, throws on every render (a top-level `throw`, `redirect()` or `error()`) is read as never rendering, and route-level checks skip it. The Vite plugin no longer fails its analysis on a large prerendered site: a rule returning hundreds of thousands of results overflowed the stack, and a JSON report longer than the longest string V8 can hold is now written route by route.
- 6697e00: `seo/heading-level-skip` reads a route's headings in document order in source analysis: the page where its layout renders its children (a layout heading after `{@render children()}` no longer comes before the page's), a snippet's heading at its `{@render}`, and a heading a child component renders at the component's tag. A component's heading closes a gap before a route file's heading where it renders whenever that heading does (not from a closed dialog or menu), and is never reported itself. A `<svelte:element>` of an undetermined level holds its place without a level, and the heading after it is not judged. A page heading that skips from a component's heading (a `PageHeader` `<h1>`, then the page's `<h3>`) is now reported; one a component's heading closes the gap before is not. When the heading before sits in an `{#if}` arm, the last heading of every arm counts (not inside a loop the flagged heading is outside), and an `{#each}` body counts as possibly empty. The new findings keep the rule's `route` and `location` key, so a project's recorded `seo/heading-level-skip` suppressions may already cover some of them.
- 45cce07: `seo/single-h1` now also decides a component's `{#if typeof prop === 'string'}` and `{#if prop.length > 0}` (and `>=`, `<`, `<=`, `===`, `!==` against a number) from the use: a literal value, an object or array literal (for `typeof`), or the prop's default. A table card whose `<h1>` renders only when a `title` is passed no longer counts as an extra `<h1>` on pages that pass none, and such a page can now be reported as missing one.
- a2cecee: A route that the `handle` in `src/hooks.server.ts` answers on every request before calling `resolve` (an `if` on `event.url.pathname` alone, `=== '/x'` or `.startsWith('/x')`, whose body returns or throws) is now read as never rendering, like a page whose `load` always redirects, so the route-level checks such as `seo/title-presence` no longer report it. Apps with `kit.paths.base` or a `src/hooks.ts` (whose `reroute` may serve the route at other paths) are left as before.
- 45cce07: `seo/json-ld` now counts `{@html item}` inside an `{#each}` over a list the source names for JSON-LD (`{#each metadata.jsonLdScripts as script}{@html script}{/each}`) as a JSON-LD block, in `<svelte:head>` and in the body. The block counts as present even when the list may be empty on a route.
- 1a04230: `seo/json-ld` now also reads `{@html}` as JSON-LD when the source calls it structured data (`{#each structuredData as ld}{@html ld}{/each}`), or when it renders a script binding built by a function named for JSON-LD (`const siteLd = jsonLd(data)`).
- fd8a873: A layout that renders `{@render children()}` (or `<slot />`) in several arms of one `{#if}` now places the page in each of those arms instead of above the block. Its other arms are then exclusive with the page: `seo/single-h1`, `a11y/id-duplication` and the landmark rules no longer count a heading, id or landmark that only the arm without the page renders. `seo/heading-level-skip` also judges the page against each arm's own headings, so it can report a skip that only one arm has. A `seo/single-h1` finding on such a route may now name a different extra `<h1>`, so a suppression recorded for the old location no longer matches it.
- dace645: A layout `{#if}` whose test is an imported binding (`{#if FLAG}`, `{#if !FLAG}`) that one of the app's own modules exports as the literal `false` now renders only the arm that value selects. When no place the layout renders its children is left, the page and the layouts below it contribute no landmarks, ids, headings or images on that route (`a11y/duplicate-landmark`, `a11y/top-level-landmark`, `a11y/id-duplication`, `seo/single-h1`, `seo/heading-level-skip`); its head still counts. Findings this moves can already be pre-suppressed in projects with recorded entries for those rules.
- 9fe2dec: Pages under a layout whose `load` redirects or errors on every call (other than the root layout) are read as never rendering, and route-level checks skip them, as they already did for a page's own `load`. An imported constant list handed to a built-in constructor in its module (`new Set(LIST)`) still counts as read there, so `{#each}` over it is no longer reported for a missing key. A heading behind an `{#if}` on a prop that a component in between passes on unchanged (`<Media {view} />`) is decided by the literal the outer use passed, as when the prop is passed directly.
- bc8a197: `a11y/duplicate-landmark` and `a11y/top-level-landmark` read a layout's and a page's arms on the same field of the `load` data together: a layout that wraps the page in `<main>` only under `{#if data.user}`, and a page whose own `<main>` is under `{#if !data.user}`, no longer count two `<main>`s or a nested one. The `data` prop, `page.data` from `$app/state`, `$page.data` from `$app/stores` and a `$derived` holding one of them are read as one value across the route's files.
- f871df0: `performance/lcp-image` places a page's images at its layout's `{@render children()}` when the layout renders its children in one place, so a layout image after the page content is no longer read as the route's first image.
- fcfc4ef: `correctness/instance-browser-global` treats a name a legacy component's `$: name = …` declares as the component's own binding, so `$: history = state.history` is no longer read as `window.history`.
- 45cce07: Analysis no longer slows down quadratically on very large source files. Every recorded line number was computed by counting newlines from the start of the file, so a project with generated components of a few megabytes each took minutes, and one did not finish within a CI job's time limit; line numbers now come from a per-file index, and that project is analyzed in seconds. Reported lines are unchanged.
- e6d1d31: A page whose `load` redirects or throws `error()` on every request, apart from an `if (building)` (with `building` from `$app/environment`) that returns during a build, is now read as never rendering when nothing on its route's chain exports `prerender`: the build never renders it, and no request reaches that branch. Its route-level checks (head tags, headings, landmarks and the rest) no longer report it.
- ebd7b12: A page whose `load` first exits on `if (!FLAG)`, where `FLAG` (or `FLAGS.member` of an object literal) is exported as the literal `false` by one of the app's own modules, is read as never rendering, so the route-level rules skip it like a page whose load always redirects.
- 809549e: A page whose `load` an imported factory builds (`export const load = createRedirect(…)`) is read as never rendering when the function the factory returns redirects or errors on every call, and a guard that returns a redirect (`if (!user) return redirect(…)`) no longer stops a `load` from being read as always redirecting. Route-level checks skip such pages, as they already did for a `load` that redirects in its own body.
- edaec99: `performance/sequential-awaits` and `performance/load-waterfall` read a container that a callback over an earlier await's result fills (`lists.forEach((l) => ids.add(l.id))`) as carrying that result, so a later await that reads it is dependent.
- fcfc4ef: `seo/single-h1` and `seo/heading-level-skip` follow a markdown module rendered as a component (an mdsvex `.md` or `.svx` import) and read its ATX headings. A component held in a `let` with `$derived` or assigned by a legacy `$: Content = …` is followed like one in a `const`; when it holds one of several modules that each always render a heading, `seo/heading-level-skip` places one of an undetermined level there and does not judge the heading after it.
- 2fe6b3b: `seo/title-presence` counts a title set by an exported function of a repo-local module that a page or layout script calls (`$effect(() => syncTitle())`, where `syncTitle` assigns `document.title`), on a route nothing else titles. Like a `document.title` in the component's own script, it counts only on routes that are never server-rendered.
- db81d4d: `performance/namespace-import` treats `@/…` and `~/…` specifiers as local aliases, not packages, and no longer reads an aliased named import of the same name (`import { Dialog as Primitive }`) as a whole use of the namespace.
- 1b9a6ff: When the `handle` in `src/hooks.server.ts` replaces a whole comment in `src/app.html`'s `<head>` through `transformPageChunk` (`html.replace('<!--seo-head-->', …)`), every route is now read as carrying the title, description, canonical, `og:*`, `twitter:card` and robots tags such a block may hold, with values the source does not fix. `seo/canonical-url`, `seo/description-presence`, `seo/og-*` and `seo/twitter-card` no longer report them missing; JSON-LD is not assumed.
- 7b5521b: `export const ssr = dev` and `export const csr = dev` (with `dev` from `$app/environment`) are read as `false`, their value in every production build. Rules that exempt routes never rendered on the server (`security/server-module-state`, `security/shared-state-import`, `security/handler-state-write`, the browser-global checks) now exempt them. The Vite plugin now skips their prerendered app shells instead of reporting each as a page missing its `<title>`. `seo/ssr-disabled` reports `ssr = dev`: projects may see a new finding for it, and recorded suppressions for that rule may already cover it. A file exporting `ssr = dev` still has its module scope checked by `correctness/server-browser-global`, since SvelteKit imports it on the server to read the option. `performance/load-waterfall` now also exempts loads whose route turns `csr` off through a layout, following the nearest `csr` export as SvelteKit does; a layout's load is exempt only when every page under it has `csr` off. Where a node's universal and server modules both export `ssr` or `csr`, the universal one now wins, as in SvelteKit.
- f871df0: A component that declares a local without an initializer under the name of one of its `$state`s (`let err = $state();` and, in a function, `let err;`) no longer fails to parse, so its findings are reported instead of being skipped.
- 40212ba: `performance/load-waterfall` and `performance/sequential-awaits` no longer count `await Promise.all([a.json(), b.json()])`, which only reads the bodies of responses already received, as a hop.
- dace645: An `{#if}` in a component that one prop decides now counts, for landmarks and ids, only the arm the use selects when it passes that prop literally or not at all, as it already did for headings (`a11y/id-duplication`, `a11y/duplicate-landmark`, `a11y/top-level-landmark`). Findings this moves can already be pre-suppressed in projects with recorded entries for those rules.
- 9089303: `correctness/prop-mutation` no longer reports a mutating method name (`clear`, `delete`, `set`, …) called with `await` or chained with `.then`/`.catch`/`.finally`: the array, Set and Map methods are synchronous, so such a call is a client's own API (`await db.items.clear()`), not a mutation of the prop.
- db81d4d: `correctness/prop-mutation` no longer reports a legacy-mode mutating call that the same `$:` statement reassigns the prop with (`$: data = data.sort(…)`), as it already did within one function.
- aee2613: `correctness/prop-mutation` no longer flags a method called directly on a prop whose `$props()` type annotation is not a collection, such as `queryClient.clear()` on a `QueryClient` or `roster.add(…)` on an interface of the app's own: the call is that type's own API, not an array, Set or Map mutation. A built-in collection type, a same-file alias of one, a named type with type arguments, and a call whose result is assigned back to the prop are still flagged.
- 23fa775: A component `{#if}` that one prop decides is now also decided when the use passes a ternary whose two arms each decide it alike (`<Modal title={editing ? 'Edit' : 'New'}>` for `{#if title}<h2>{title}</h2>{/if}`). The heading, id or landmark in that arm then counts on the route, so `seo/heading-level-skip` no longer reports the `<h3>` a modal's content opens with as skipping from the page's `<h1>`.
- b6f52d3: A `<link>`'s `rel` is now read as a list of space-separated keywords, as HTML defines it. `<link rel="dns-prefetch preconnect">` counts as a preconnect for `performance/preconnect` (which reported the hint itself as an un-preconnected third-party origin), and `seo/canonical-url`, `seo/hreflang`, `performance/preload-missing-as` and `performance/font-preload-crossorigin` match their keyword inside such a list too.
- ebd7b12: `performance/render-blocking-script` no longer reports a `<svelte:head>` script on a route that is never server-rendered (`ssr = false` along its layout chain), where the client adds it after parsing; a script in `src/app.html` is still reported.
- 7b5521b: `performance/responsive-image` reads a quoted lone expression (`src="{logo}"`) like `src={logo}`, so an imported `.svg` is exempt in both forms.
- dace645: `correctness/unmutated-state` and `performance/state-raw` no longer report a `$state` that a function returns (`return live`), since its caller holds the reference and may mutate it.
- edaec99: Any `{#if}` in a layout or page, not only one around `{@render children()}`, is now decided per route by its request test, and the test may also be `page.route.id` against a literal or in an array literal (`[...].includes(page.route.id)`), a regex literal's `.test()` of the path, or the path's `===` against a template literal (each `${…}` taken as the route parameter in its place). Headings, landmarks and ids of an arm a route cannot render are no longer counted there (`a11y/id-duplication`, `a11y/duplicate-landmark`, `a11y/top-level-landmark`, `seo/single-h1`, `seo/heading-level-skip`); a section heading that renders only on another route can now leave a route without an `<h1>`. Findings this moves can already be pre-suppressed in projects with recorded entries for those rules.
- 627fb73: A layout or page `{#if}` that tests the route id with `startsWith`, `endsWith` or `includes` against a string literal (`page.route.id?.startsWith('/admin') ?? false`, also through a `$derived`) is now decided per route, as the same tests on `page.url.pathname` were. Headings, ids and landmarks in an arm that cannot hold on a route no longer count there, so `a11y/top-level-landmark`, `a11y/duplicate-landmark`, `a11y/id-duplication`, `seo/single-h1` and `seo/heading-level-skip` stop reporting a root layout's `<main>` on the routes it hands to another shell.
- fb6d618: The route tests that decide a layout's or page's `{#if}` (`seo/single-h1`, `seo/heading-level-skip`, `a11y/id-duplication`, `a11y/duplicate-landmark`) also read a `.some` over a list of path strings, testing each with `startsWith`, `endsWith` or `includes` (`PUBLIC.some((r) => page.url.pathname.startsWith(r))`), and a `const` list of strings the file never changes wherever an array literal was read.
- 7e39da6: A layout or page `{#if}` that tests the route with `.has` on a `new Set([…])` of route ids the file never changes (`FULL.has(page.route.id ?? '')`, also through a `$derived`) is now decided per route, as the same test with `.includes` on an array was. Headings, ids and landmarks in an arm that cannot hold on a route no longer count there, so `a11y/top-level-landmark`, `a11y/duplicate-landmark`, `a11y/id-duplication`, `seo/single-h1` and `seo/heading-level-skip` stop reporting a layout's `<main>` or heading on routes the Set leaves it out of.
- 1a04230: `security/server-module-state` no longer reports a reassignment only the browser reaches (inside `if (browser)`, on the right of `browser && …`, or after `if (!browser) return;`), the same guard `security/handler-state-write` already honours.
- 7b5521b: `seo/single-h1` and `seo/heading-level-skip` read two headings in one file as never rendering together when both sit below `{#if}` blocks without an `{:else}` and their conditions cannot all hold, such as `{#if (open && !hide) || always}` against `{#if (!open || hide) && !always}`, or `{#if a || b}` against `{#if !a}` with `{#if !b}` inside it.
- b102e0f: `seo/sitemap-xml` now counts a `+server` endpoint whose route name takes an optional parameter, such as `src/routes/sitemap[[page]].xml/+server.ts`, as serving `/sitemap.xml`: SvelteKit answers the bare name through it too. It no longer reports such a project as missing a sitemap.
- f871df0: `correctness/unmutated-state` no longer reports a `$state` that a getter hands out (`{ get rows() { return rows; } }`) unless it holds a primitive, since whoever reads the getter can write through it. Writes through a type assertion or a non-null assertion (`(data as T).x = 1`, `bind:value={q.limit!}`, `game!.decks = …`) now count as writes wherever a rule tracks them, so `correctness/prop-mutation` can report such writes to a prop; projects with recorded suppressions for that rule may already have these findings suppressed.
- ebd7b12: `seo/single-h1` and `seo/heading-level-skip` no longer read anything inside an `<svg>` (without a `<foreignObject>`) as a possible heading. An icon component that draws its shapes with `<svelte:element this={tag}>` (lucide's `Icon.svelte`) no longer makes every route that renders it skip the "Missing `<h1>`" check, so a route with icons and no `<h1>` is reported again.
- 4ad3d99: `performance/responsive-image` reads an `<img>` whose `src` is a call given a `.svg` path as a string literal (`src={asset('/icons/x.svg')}`) as an SVG, which it does not report.
- f871df0: `seo/title-presence` counts a title the script sets with `document.title = …` on routes that are never server-rendered (`ssr = false`), as it already does for a component mounted with `import()`. A script that also reads `document.title` only rewrites a title set elsewhere and is not counted, and a server-rendered route's HTML still has no such title.
- 5bb872d: `correctness/instance-browser-global` and `correctness/server-browser-global` no longer report `G` read on the right side of `typeof G === 'undefined' || …` (with `G` a browser global they track), which only runs where `G` is defined: `Boolean(user) && (typeof localStorage === 'undefined' || Boolean(localStorage.getItem('token')))` in a component's `<script>`. Other globals there are still reported, since a server may define `G` too (Node defines `localStorage`), unless `G` is `window` or `document`.
- 3f7634a: `correctness/unmutated-state` now counts a mutation through a local that holds part of the state — a `for…of` variable over it (`for (const day of days) day.blocks = []`) or a `const` taken from a member or element of it (`const day = days[i]; day.blocks.push(…)`, also through another such local) — as mutating the state, and no longer reports it as never mutated.
- fb6d618: A component that does not parse no longer stops the run with exit 2 when a route imports it: it is skipped and listed with the other files that could not be parsed, as it already was when no route reached it. A `+page.svelte` or `+layout.svelte` that does not parse still exits 2.
- ebd7b12: A layout that renders its children in several arms of one `{#if}` now leaves out, per route, the arms whose test reads `page.url.pathname` (`$page` too, directly or through `$derived`) with `startsWith`, `endsWith`, `includes` or `===` against a string literal and cannot hold on that route's path. Landmarks, ids and headings of an arm the route never renders are no longer counted with its page (`a11y/duplicate-landmark`, `a11y/top-level-landmark`, `a11y/id-duplication`, `seo/single-h1`, `seo/heading-level-skip`). Findings this moves can already be pre-suppressed in projects with recorded entries for those rules.
- 1c78785: `seo/single-h1`, `a11y/id-duplication` and `a11y/duplicate-landmark` decide a component's `{#if}` on a member of an undestructured `$props()` binding (`let props = $props()`, `{#if props.withHeading}`) like one on a destructured prop.
- Updated dependencies [ebd7b12]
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
- Updated dependencies [f5b892c]
- Updated dependencies [057acff]
- Updated dependencies [45cce07]
- Updated dependencies [d282d4d]
- Updated dependencies [ebd7b12]
- Updated dependencies [06335c6]
- Updated dependencies [6697e00]
- Updated dependencies [a2cecee]
- Updated dependencies [dace645]
- Updated dependencies [9fe2dec]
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
- Updated dependencies [b6f52d3]
- Updated dependencies [ebd7b12]
- Updated dependencies [dace645]
- Updated dependencies [edaec99]
- Updated dependencies [7e39da6]
- Updated dependencies [1a04230]
- Updated dependencies [b102e0f]
- Updated dependencies [4ad3d99]
- Updated dependencies [f871df0]
- Updated dependencies [f871df0]
- Updated dependencies [5bb872d]
- Updated dependencies [3f7634a]
- Updated dependencies [ebd7b12]
- Updated dependencies [b295bef]
- Updated dependencies [1c78785]
  - @svelte-vitals/core@0.55.3

## 0.55.2

### Patch Changes

- 9c19428: Source analysis now composes a route's page (and each inner layout) at the branch where its parent layout renders `{@render children()}` or `<slot />`. An id or landmark in a layout's other `{#if}` arm — for example a set-up form shown only while the page is not rendered — no longer counts as rendering together with the page's copy in `a11y/id-duplication` and `a11y/duplicate-landmark`.
- 19ae8f1: A `kit.alias` whose value climbs above the project root (`$plugins: '../../plugins'` in a monorepo app) now resolves, for files inside the directory it names and relative imports between them. Source analysis used to stop at the project root, so a route that renders its `<title>`, meta tags or `<h1>` through such an alias was reported as missing them, including critical `seo/title-presence` findings. Those components' tags and headings now count toward every head and heading rule, which can surface findings such as `seo/title-length` or `seo/indexability` from them, and the import-following rules (`architecture/private-scope-import`, `architecture/route-component-import`, `security/shared-state-import`, `security/handler-state-write`) now see modules there too. Nothing else above the project root is read.
- 1614339: Source analysis now reads the literal `<title>`, `<meta name|property>` and `<link rel="canonical">` written in `src/app.html`'s `<head>`, which render on every route. A project that sets its title only in `app.html` was reported as missing it on every route (`seo/title-presence` critical); these tags now count as inherited by each route, and any `<svelte:head>` tag of the same kind in a layout or page, or a declared meta component, takes precedence. Tags holding a `%sveltekit.*%` placeholder are ignored, as are charset and viewport.
  
  Because those tags now count, a shell title shared by every route is reported by `seo/duplicate-title` and `seo/title-length`, and a `<meta name="robots" content="noindex">` in `app.html` is reported by `seo/indexability` on every route.
- 3ae5bd5: Source analysis reads more of `src/app.html`'s `<head>`, which renders on every route. A `<script type="application/ld+json">` there now counts as the route's JSON-LD (`seo/json-ld` no longer reports it missing), with a dynamic value when its body holds a `%…%` placeholder, and a `<link rel="preconnect">` or `rel="dns-prefetch"` counts as the hint `performance/preconnect` looks for. A tag carrying a `%…%` placeholder (SvelteKit's own, such as `%sveltekit.assets%`, or one a `transformPageChunk` hook replaces, such as `%title%`) now counts as present with a dynamic value, judged by `treatDynamicAs`, instead of being ignored or read as the literal placeholder text. So a `<title>%title%</title>` is no longer measured by `seo/title-length` as seven characters, and a `<meta property="og:image" content="%sveltekit.assets%/og.png">` is no longer reported missing; a shell title or description filled by a hook is no longer reported by `seo/duplicate-title` or `seo/duplicate-description`, because its value is unknown.
- 9c19428: `seo/single-h1` and `seo/heading-level-skip` read a `<svelte:boundary>`'s `failed` and `pending` snippets as alternatives to its content, not as rendering beside it. An error-page `<h1>` in a root layout's `{#snippet failed()}` no longer adds a second `<h1>` to every page, and no longer stands before the page's first heading as a level skip.
- b9aa87f: Source analysis now follows a component a route renders when it is imported through a barrel module (`export { default as SeoHead } from './SeoHead.svelte'` in an `index.ts`, `export *`, nested barrels, `export default` of an imported component), through a namespace import (`import * as Page from '$lib/page'` then `<Page.Title>`), or through a local holding it (`const C = $derived(cond ? A : B)`, `{@const C = …}`, `<svelte:component this={X}>`). Such a component's `<title>`, meta tags, JSON-LD and `<h1>` were invisible, so routes that set them this way were reported as missing them — including critical `seo/title-presence` findings. When a local may hold one of several components, their head tags count as dynamic and an `<h1>` in any of them keeps `seo/single-h1` from reporting the route as missing one. What those components render now also counts toward the other head and heading rules, so a shared literal description can surface `seo/duplicate-description` and a component's `<h1>` next to the page's can surface a `seo/single-h1` "Multiple <h1>" finding. The a11y composition follows the same components, so fewer routes are skipped by `a11y/no-missing-id-ref` and newly visible ids, landmarks and elements can surface findings from those components.
- 9c19428: `seo/single-h1` now counts a component's `<h1>` as part of the `{#if}`/`{:else if}`/`{:else}` or `{#await}` arm the component is placed in, instead of as if it always rendered. A page that shows its own `<h1>` in one arm and a `<Header />` with an `<h1>` in another, or the same component once per arm, is no longer reported as having multiple `<h1>`s. A page also renders inside the arm of its layout's `<slot />`/`{@render children()}`, so a layout that shows its own `<h1>` only in place of the page no longer adds it to the page's. When a folded `<h1>` was where a remaining "Multiple `<h1>`" finding pointed, the finding now points at the next one, so a suppression recorded for the old location no longer matches it.
- f685521: Source analysis now places content passed to a component — its children, or a `{#snippet}` in its tag — in the arm where that component renders it. A layout that wraps the page in an error-boundary component (`{@render children()}` and an error screen in one `<svelte:boundary>`), or in a guard component that renders `children` or a `fallback` snippet in exclusive `{#if}` arms, no longer has the wrapper's `<h1>` counted together with the page's in `seo/single-h1`. A snippet a file renders is now read at each `{@render}` of it instead of where it is defined, so a snippet's `<h1>` rendered from exclusive `{#if}` arms counts once, and `seo/heading-level-skip` reads its headings in their rendered position: a skip can now be reported at a snippet's heading, and one rendered twice counts twice.
- 5c3150b: Source analysis now treats a `<svelte:head>` `<meta>` whose `name` or `property` is an expression, such as `<meta {property} {content} />` inside `{#each Object.entries(ogTags) as [property, content]}`, as possibly any meta of that attribute. Such a head was reported as missing every Open Graph and Twitter tag it renders. Now a dynamic `property` counts as a `dynamic` `og:title`, `og:description`, `og:image`, `og:url` and `twitter:card`, and a dynamic `name` counts as a `dynamic` `description` and `twitter:card`, unless the route already sets that tag literally. A tag with any literal key (a component's bound `property="og:title"`) keeps that key.
  
  A tag the list-building code only sometimes emits, such as an `og:image` set only when a page has an image, is no longer reported as missing on routes that render such a head.
- 951e7dc: `correctness/each-key` and `correctness/each-index-key` no longer report an `{#each}` over a constant list imported from a module in the project: an `export const LIST = [ … ]` array literal (`as const` and `satisfies` included) that the module never writes, imported through `$lib` or another `kit.alias`, a relative path or a barrel, and iterated as `LIST` or `ns.LIST` of a namespace import. The component itself is held to the same reads a same-file constant list is. Lists from packages or JSON files, and exports that are not array literals, are still reported. Writes to the list from other modules that import it are not checked.
- ff2d4e5: `correctness/each-key` and `correctness/each-index-key` now skip `{#each}` over a constant list imported as `./state.svelte` from a `state.svelte.ts`/`.svelte.js` runes module, and over a constant list that its module or component also iterates with `for (… of LIST)`.
- 4b233ff: `correctness/each-key` and `correctness/each-index-key` now treat copying a constant list into a new array literal (`[...tabs, extra]`) as a read, in the component and in the module an imported list comes from. Such a copy cannot reorder the original, so an `{#each}` over the list is no longer reported. Passing the list, or spreading it anywhere else, still keeps it reported.
- b9aa87f: Headings in the arms of one `{#if}`/`{:else if}`/`{:else}` or `{#await}` block are no longer counted as if they all render. `seo/single-h1` no longer reports "Multiple `<h1>`" for a page that shows a different `<h1>` per state, and `seo/heading-level-skip` no longer reports a skip between headings from sibling arms (an `<h1>` in one arm followed by an `<h3>` in the `{:else}`). Separate `{#if}` blocks still count together.
  
  When a folded arm was where a "Multiple `<h1>`" finding pointed, the finding now points at the next `<h1>` that still counts, so a suppression recorded for the old location no longer matches it.
- 1614339: `seo/sitemap-xml` and `seo/robots-txt` now find a `sitemap.xml` or `robots.txt` `+server` endpoint inside a route group, such as `src/routes/(marketing)/sitemap.xml/+server.ts`. Groups add no URL segment, so the endpoint serves `/sitemap.xml`, but the CLI reported the file as missing.
- f685521: `security/handler-state-write` no longer treats an object literal built from spreads under `src/lib/server` (`export const DatabaseWrites = { ...models, ...handlers }`) as a hand-rolled in-memory store, so `.set()`/`.update()` calls through such a database facade (`DatabaseWrites.stores.update(...)`) are no longer reported as critical findings. A spread literal that declares its own container property (`{ ...defaults, hits: new Map() }`) is still reported.
- 9c19428: Source analysis now reads the markup of a repo-local component placed inside `<svelte:head>`, since all of it renders into the head. An attribute written as a bare prop (`<meta {name} {property} content={…} />`, `name={name}`) takes the literal the call site passes (`<Meta name="description" />`); a prop passed as an expression, left out, or given alongside a spread stays unknown. A layout that sets its description and Open Graph tags through such a wrapper was reported as missing them on every route (`seo/description-presence`, `seo/og-title`, `seo/og-description`, `seo/og-image`). What those wrappers render now also counts toward the other head rules, so a literal they emit can surface length or duplicate findings.
  
  A component placed in an `{#if}`, `{#each}` or `{#await}` block may not render, so the head tags it sets are now read as dynamic, the same way as a tag written directly in such a block. A `<title>` from a login modal's `{:else if}` arm had defined the title of every route under the layout, producing `seo/title-length` and `seo/duplicate-title` findings about a value those routes never render. The tags still count as present, and the component's headings still count toward `seo/single-h1` as before. A literal title or description that only such a component sets is no longer measured, even when every arm of an `{:else}` chain sets one.
- 3ae5bd5: Source analysis now reads a `<title>` written at the top level of a component that a page or layout renders inside `<svelte:head>` (`<svelte:head><MetaTag title={…} /></svelte:head>` with `<title>{title}</title>` in `MetaTag.svelte`). Its `<meta>` and `<link>` tags were already read; the title was dropped, so every route using such a component was reported as missing a `<title>` (`seo/title-presence`, critical).
- 1614339: Source analysis now reads `<svelte:head>` tags nested in `{#if}`, `{#each}`, `{#await}` and `{#key}` blocks. They were dropped, so a page that sets its `<title>` or description in an `{#if}`/`{:else}` was reported as missing them (`seo/title-presence` critical), or inherited its layout's description and was flagged by `seo/duplicate-description`. A tag inside `{#if}`, `{#each}` or `{#await}` counts as dynamic, because which branch renders is only known at runtime; a tag inside `{#key}` keeps its literal value.
- 8ea1804: `seo/single-h1` no longer reports "Missing `<h1>`" for a route whose `<h1>` comes from a component the CLI cannot follow, such as one from `node_modules`, when that component is given `tag`, `as`, `element` or `is` set to the literal `h1` (`<Heading tag="h1">`). Like an undeterminable `<svelte:element>`, such a component may render the page's `<h1>`, so the route is left unreported. Components the CLI can resolve are still followed and judged by what they render.
- 4b233ff: `seo/single-h1` now counts, in a component's `{#if}` that one prop decides (`{#if isHome}`, `{#if !title}`, `{#if variant === 'detail'}`), only the arm that prop selects, when the use passes the prop literally or not at all (its default, or `undefined`). A navigation bar whose `<h1>` renders only on the home page is no longer counted as a second `<h1>` on every other page. A prop passed as an expression or spread, bound, or written by the component itself still leaves every arm counted. A page whose only `<h1>` sat in such an arm can now be reported as missing one.
- 8ea1804: Source analysis now counts an `{@html}` inside `<svelte:head>` as a `dynamic` JSON-LD block when its expression names JSON-LD (`jsonld`, `json-ld` or `ld+json`, e.g. `{@html serializeJsonLd(data.breadcrumbs)}`). A layout that emits its structured data this way was reported by `seo/json-ld` as missing JSON-LD on every route. Other `{@html}` injections, such as inline styles, are still not counted.
- 19ae8f1: Source analysis now follows a component a function loads with `import()` into a `let` and renders from it (`onMount(async () => { Meta = (await import('$lib/Meta.svelte')).default })`, a module local from `await import(…)` or `Promise.all([import(…)])`, or a destructured export). It renders only in the browser, so its `<title>`, meta tags and JSON-LD count as dynamic on routes with `ssr = false` and not at all on server-rendered routes, whose HTML lacks them. On a route with `ssr = false`, an `<h1>` in it likewise keeps `seo/single-h1` from reporting the route as missing one. A component from a package, including a workspace package, is still not followed.
- d280047: Source analysis now follows components from npm packages when the checkout is installed. It covers the Svelte packages that the app's `package.json` declares from a registry, meaning any range other than `workspace:`, `link:`, `file:` or `portal:`. A package counts as a Svelte package when it publishes a `svelte` export condition or a `svelte` field. svelte-vitals finds each package as Node does, in the first `node_modules/<name>` from the app's directory upward, and stops at the directory holding `.git`. It reads through pnpm's links, and resolves the import through the package's `exports` (conditions in declaration order over `svelte`/`import`/`module`/`default`), or its `svelte` field when there is no `exports`. The `<title>`, meta tags, JSON-LD and headings such a component renders (`import { Head } from '@acme/ui'`) now count for the routes that render it, which removes false "Missing" findings. An `<h1>` inside the package can also produce a new `seo/single-h1` finding located in `node_modules`. Known libraries keep their adapters (`svelte-meta-tags`, `svelte-seo`, `svead`), and `metaComponents` still applies when a component cannot be followed. A package file that does not parse leaves that component unfollowed instead of failing the run. Accessibility rules, `correctness/each-key` and the import-following rules do not look inside these packages. An uninstalled checkout behaves as before. A workspace package without `exports` now resolves its bare name through its `svelte` field as well.
- 3ae5bd5: `{@html NAME}` in `<svelte:head>` now counts as a JSON-LD block when the script binding `NAME` is built from a string holding a `<script type="application/ld+json">` tag (``let ld = $derived(`${LT}script type="application/ld+json">…`)``), not only when the `{@html}` expression itself names JSON-LD. Routes that emit their structured data this way are no longer reported by `seo/json-ld`.
- 4b233ff: `seo/json-ld` now counts JSON-LD in `<body>` as well as `<head>`, since search engines read it anywhere in the document. Source analysis counts a JSON-LD `<script>` or `{@html}` the markup renders outside `<svelte:head>` as a dynamic block, and the build pass reads `<script type="application/ld+json">` in the rendered `<body>`. A `{@html NAME}` binding is also recognised when its opening tag is assembled from fragments (`"<scr" + 'ipt type="application/ld+json">'`) or built from another such binding. A block under a condition counts as present on every route that renders its component, so a route that renders the component without the condition holding is no longer reported as missing JSON-LD.
- 62758cf: `a11y/top-level-landmark` no longer reports a landmark as nested inside `banner`/`contentinfo` when the `<header>`/`<footer>` around it sits inside sectioning content, whether in its own file (e.g. a `<section>`) or through the layout above rendering the file inside `<main>` or `<aside>`. Such a header or footer is not a landmark, so the inner landmark is reported against the landmark around it, if any: an `<aside>` in a page's `<section><header>` rendered inside the layout's `<main>` now reads "nested inside main", under a new finding key.
  
  The key such a finding is suppressed by (`id::route::location`) does not include the message, so an entry recorded for the old "nested inside banner" finding at the same location also suppresses the new one; check those entries after upgrading.
- b9aa87f: `performance/lcp-image` no longer treats an image inside a `{#snippet}` as the page's first image because of where the snippet is defined. The image is ordered where the file first `{@render}`s the snippet, so a lazy thumbnail rendered further down the page is no longer reported as the LCP image.
- 3ae5bd5: A page whose own `load` throws SvelteKit's `error()` on every path, like one that always redirects, now counts as never rendering: the route shows its `+error` page instead, so the route-level checks skip it (the component rules still read its files). A route under maintenance (`error(503)`) was reported as missing its title, description, social tags and `<h1>`.
- 1614339: Source analysis now matches `<meta name>` case-insensitively, as HTML does. A route with `<meta name="Description" …>` was reported as missing its description, and `<meta name="Robots" content="noindex">` was not seen by `seo/indexability`.
- 667cd93: The `svelte-meta-tags` adapter now reads `additionalMetaTags`: each inline `{ property | name, content }` entry counts as that `<meta>`, so an `og:image` or `twitter:image` passed there is no longer reported missing. An entry or list it cannot read inline counts as a meta of any name, which only keeps meta tags from being reported missing.
- 667cd93: `performance/namespace-import` no longer reads an interface or type-literal member named like the namespace (`interface Props { toast: toast.Options }`) as a whole-namespace use, so a namespace used only through static member access and type positions is not reported.
- 44d2c09: Components imported through a package.json `imports` entry (`#lib/*`, as svelte.dev and many SvelteKit apps use) are now followed like `$lib` imports. They were treated as unresolvable, so their headings, head tags and landmarks were invisible: a page whose `<h1>` came from `#lib/ui/heading.svelte` was reported as "Missing `<h1>`".
- 1614339: Source analysis no longer counts a page's (or nested layout's) top-level `<header>`/`<footer>` as a `banner`/`contentinfo` landmark when the layout above renders it inside `<main>` or `<aside>`. `a11y/top-level-landmark` reported "banner nested inside main" and `a11y/duplicate-landmark` could count a second banner for markup whose rendered DOM has no such landmark, disagreeing with `@svelte-vitals/vite`'s build-time result.
- 8ea1804: A page whose own `load` always redirects no longer gets route-level findings. Such a page never renders a document, yet it used to be reported as missing its `<title>`, description, `<h1>` and the rest. The CLI now recognises a `redirect()` or `throw redirect()` sitting directly in the body of the `load` exported from the page's `+page.ts` or `+page.server.ts`, with no earlier `return` and not inside a condition, `try` or helper function, and skips the route's head, heading, image and landmark checks; component-level rules still read its files. This holds under `--route` as well. The Vite plugin skips the redirect stub SvelteKit writes for a route that redirected during prerendering.
- 188400c: `performance/responsive-image` no longer reports the fallback `<img>` of a `<picture>` whose `<source>` elements carry a `srcset`: the browser picks from those candidates.
- 8ea1804: `performance/responsive-image` no longer reports an SVG `<img>`: a vector image scales to any size from one file, so a `srcset` has nothing to choose between. An image counts as SVG when its `src` path ends in `.svg` (query and fragment ignored) or is an inline `data:image/svg+xml` URI, and, in source analysis, when `src={logo}` names a binding imported from a `.svg` file or the literal tail of a mixed value ends in `.svg` (`src="{base}/rss.svg"`). The other image rules still check SVG images as before.
- 1614339: Source analysis keeps every `<meta name="robots">` a route renders (from `app.html`, each layout and the page) instead of letting a later one replace an earlier one. Crawlers apply the most restrictive directive, so a `noindex` in `app.html` or a layout is now reported by `seo/indexability` even when the page sets `index`.
- 4e25000: Source analysis now understands the `svead` meta package, as it already does `svelte-meta-tags` and `svelte-seo`. `<Head seo_config={…}>` counts for `<title>`, the description, the canonical link, `og:title`, `og:description`, `og:url` and `twitter:card`, and for `og:image` when the config sets `open_graph_image`. A config it cannot read inline (a variable, or an object with a spread) counts for all of them as dynamic. `<SchemaOrg>` counts as a dynamic JSON-LD block. Routes that render svead's `<Head>` no longer report these tags as missing. The model follows svead 0.0.12 and later, where the Open Graph tags and `twitter:card` render whether or not `open_graph_image` is set; the per-prop `<Head title url image>` API from before 0.0.10 is read too, with its Open Graph tags and `twitter:card` counted as dynamic when `image` is passed. Because svead is now read directly, a `Head` entry in `metaComponents` no longer applies to it.
- b9aa87f: Head tags written as `<svelte:element this="script">` (or `this={"script"}`, and likewise `meta`/`link`) inside `<svelte:head>` are now read like the element they render, so a JSON-LD block emitted that way no longer makes `seo/json-ld` report the route as missing structured data.
- 1614339: Warn on stderr when an unknown long flag is passed (with a did-you-mean hint), instead of ignoring it silently. A typo such as `--rule` for `--rules` no longer lets a run report success as if the flag had applied. The flag is still ignored and the exit code is unchanged.
- 3ae5bd5: `performance/sequential-awaits` and `performance/load-waterfall` now follow a result through a `for…of`/`for…in` loop variable and into a list filled with `push()` (or `unshift`, `splice`, `add`, `set`). An await that uses such a list, built from an earlier await's data, is recognised as dependent on it: `performance/sequential-awaits` no longer reports it as needlessly sequential, and in a universal `load` `performance/load-waterfall` now counts it as a step of a request chain.
- f685521: A workspace package whose `exports` pattern target adds a suffix after `*` (`"./*": "./src/lib/*.js"`) now resolves: `@repo/core/client/ui` reads `src/lib/client/ui.js`, or the `ui.ts` source behind it. Such subpaths used to stay unresolved, so a route that renders its `<h1>`, `<title>` or meta tags through a component imported that way was reported as missing them. Those components' tags and headings now count toward every head and heading rule, which can surface findings from them.
- ca2884b: Source analysis now follows components an app imports from a package of the same monorepo. It covers a package the app's `package.json` declares with a `workspace:` range, or with a `link:`/`file:` path inside the repository. svelte-vitals finds the package through the nearest `pnpm-workspace.yaml` or `package.json` `workspaces` above the app, matches it by `name`, and resolves the import through its `exports` (its file layout when it has none). A `kit.alias` into `node_modules/<that package>` reads the package's directory whether or not the checkout was installed. The `<title>`, meta tags, JSON-LD and headings these components render now count for the routes that render them, which removes false "Missing" findings; components that were invisible before can also produce new findings. npm packages in `node_modules` and anything outside the repository are still not read, and the import-following rules (`architecture/private-scope-import`, `architecture/route-component-import`, `security/shared-state-import`, `security/handler-state-write`) resolve imports as before.
- 667cd93: Source analysis now follows a workspace package whose `exports` or `svelte` field name its build output in `dist/` when the checkout has not built it yet: the component is read from the same path under the package's `src/` or `src/lib/` (`./dist/components/SEO.svelte` → `src/components/SEO.svelte`). A head component from such a package was not followed, so every route rendering it was reported as missing its title, description and social tags. A built checkout still reads `dist/`. Tags the component renders only under a condition now count as may-render on those routes, so a "Missing JSON-LD" on a page that does not pass the component's JSON-LD prop is no longer reported.
- Updated dependencies [19ae8f1]
- Updated dependencies [1614339]
- Updated dependencies [1614339]
- Updated dependencies [f685521]
- Updated dependencies [f685521]
- Updated dependencies [0fabbba]
- Updated dependencies [1614339]
- Updated dependencies [9c19428]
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
- Updated dependencies [f685521]
- Updated dependencies [8ea1804]
- Updated dependencies [19ae8f1]
- Updated dependencies [d280047]
- Updated dependencies [b9aa87f]
- Updated dependencies [44d2c09]
- Updated dependencies [1614339]
- Updated dependencies [1614339]
- Updated dependencies [3ae5bd5]
- Updated dependencies [b9aa87f]
- Updated dependencies [f685521]
- Updated dependencies [9c19428]
- Updated dependencies [1614339]
- Updated dependencies [c820cf7]
- Updated dependencies [44d2c09]
- Updated dependencies [667cd93]
- Updated dependencies [cf03539]
- Updated dependencies [b9aa87f]
- Updated dependencies [44d2c09]
- Updated dependencies [44d2c09]
- Updated dependencies [8ea1804]
- Updated dependencies [8ea1804]
- Updated dependencies [b9aa87f]
- Updated dependencies [b9aa87f]
- Updated dependencies [1614339]
- Updated dependencies [b9aa87f]
- Updated dependencies [f685521]
- Updated dependencies [1614339]
- Updated dependencies [9c19428]
- Updated dependencies [3ae5bd5]
- Updated dependencies [f685521]
- Updated dependencies [ca2884b]
  - @svelte-vitals/core@0.55.2

## 0.55.1

### Patch Changes

- Updated dependencies [fcc3d94]
- Updated dependencies [d4ac401]
  - @svelte-vitals/core@0.55.1

## 0.55.0

### Minor Changes

- 16cd36a: New config switch `seo: { indexable: false }` for projects that never appear in a search result. It turns off `seo/canonical-url`, `seo/og-title`, `seo/og-description`, `seo/og-image`, `seo/og-url`, `seo/twitter-card`, `seo/json-ld`, `seo/sitemap-xml`, `seo/sitemap-in-robots`, `seo/title-length`, and `seo/description-length`, replacing the block of `'off'` entries a private app writes by hand. `seo/single-h1` and `seo/robots-txt` stay on, and an explicit `rules` entry still wins over the switch.

### Patch Changes

- 16cd36a: The static a11y walk now resolves a `<svelte:element>` whose `this` is a string literal, or a conditional whose branches are both literals, to the element(s) it renders, and credits them to the route's element set. Such an element previously left the set open whatever its `this`, which made `a11y/required-element` skip the route rather than report a missing element. A `this` that still cannot be resolved keeps the old, conservative behaviour.
- 16cd36a: `seo/single-h1` now reads a `<svelte:element this={…}>` as the element it resolves to when the tag expression is a string literal, or a conditional whose branches are both literals naming one heading level. A tag it cannot determine that way may be the page's `<h1>`, so the route is left unreported instead of flagged `Missing <h1>` — which is what the CLI used to do while `@svelte-vitals/vite` passed the same route.
- Updated dependencies [2b1599e]
- Updated dependencies [16cd36a]
- Updated dependencies [16cd36a]
  - @svelte-vitals/core@0.55.0

## 0.54.7

### Patch Changes

- 5c87ff9: `@svelte-vitals/vite` now applies `svelte-vitals-suppressions.json` (written by `svelte-vitals --update-suppressions`) the way the CLI does: the build gate loads the file from the project root, drops matching findings before scoring and `failOn`, and prints how many were suppressed; the live dashboard's whole-project layer applies it too and re-analyzes when the file changes. A malformed file fails `vite build` as it exits 2 in the CLI (the dashboard warns and ignores it instead). Only source-scan entries apply: route-level entries are skipped on every plugin surface (rendered route findings anchor to the built HTML, and the dashboard's live layer would re-surface them) and the plugin prints how many it skipped, so route-level accepts still go through `overrides`. `svelte-vitals` exports `loadSuppressions`, `applySuppressions`, `SUPPRESSIONS_FILE` and the `SuppressionEntry` type for this.
- @svelte-vitals/core@0.54.7

## 0.54.6

### Patch Changes

- 8ea34c4: `ci install` and `ci upgrade` now pin `svelte-vitals-action` at its latest release (v0.12.1) instead of v0.4.0. Run `svelte-vitals ci upgrade` to move an existing workflow to the new pin.
- @svelte-vitals/core@0.54.6

## 0.54.5

### Patch Changes

- 4630838: Release all packages in lockstep. `svelte-vitals`, `@svelte-vitals/core` and `@svelte-vitals/vite` now always share one version number; this release only aligns them.
- Updated dependencies [4630838]
  - @svelte-vitals/core@0.54.5

## 0.54.4

### Patch Changes

- 0e20a04: Re-evaluate `svelte-vitals.config.{js,ts}` when it changes instead of serving Node's ESM module cache. In `vite dev` the dashboard re-analysis now runs with the edited config, and the dashboard's own scoring config (weights, overrides) follows the edit too; an edit that fails validation is warned about and the previous config is kept. Modules the config file imports are still cached until the dev server process restarts.
- 7e39487: `svelte-vitals` now exports `createNodeRuntime`, the Node adapter behind its own analysis, and `@svelte-vitals/vite` uses it instead of carrying a copy, so this `@svelte-vitals/vite` release requires this `svelte-vitals` release. `@svelte-vitals/core`'s `./internal` entry adds `isPlainObject`, which the CLI now imports. No findings change.
- fe919d0: Sanitize the two remaining output sinks that carried analyzed-repo strings raw. The interactive app picker and the install plan confirmation now pass directory names and plan text through `terminalSafe` before `@clack/prompts` renders them (the selected value is still the raw path). The SARIF reporter now URI-encodes `artifactLocation.uri`, so a path with `#`, `?`, `%`, spaces or non-ASCII characters attaches the alert to the right file in code scanning. Dynamic route segments are encoded in their RFC 3986 form (`src/routes/[slug]/+page.svelte` becomes `src/routes/%5Bslug%5D/+page.svelte`); `/` and `+` are left as they are, so `src/routes/+page.svelte` is unchanged. `partialFingerprints` are unchanged.
- Updated dependencies [7e39487]
- Updated dependencies [8be4aaf]
- Updated dependencies [49ab437]
- Updated dependencies [fe919d0]
  - @svelte-vitals/core@0.51.2

## 0.54.3

### Patch Changes

- 4eb21d1: Refresh the text that reaches an agent: the `agent` reporter's preamble no longer describes warning/info findings as SEO-only and points at each finding's Accept line instead of "confirm each rule passes"; the `improve-svelte` skill's rule catalog states that it reflects the source the skill was generated from (`svelte-vitals explain --list` is the authority for the installed version) and drops its numeric cap on missed opportunities.
- Updated dependencies [4eb21d1]
  - @svelte-vitals/core@0.51.1

## 0.54.2

### Patch Changes

- 3df0604: Monorepo app discovery's depth cap now matches its design doc: configs at most 4 path segments deep are found. The previous implementation drifted one level deeper.
- 263d80c: Move the landmark-resolution and classic-script-type policies into core as a single implementation. The CLI's source provider and the Vite plugin's rendered provider now apply the same decision procedure instead of maintaining mirrored copies. Three narrow detection fixes land with the unification: mixed-case landmark tags (`<heaDer>`) are now matched case-insensitively like the rendered document, a `<svelte:element this="…">` with a literal tag now contributes its landmark instead of only demoting its children, and script-`type` matching now follows the HTML spec's ASCII-whitespace rules — a whitespace-only or U+00A0-wrapped `type` is a data block, no longer flagged as render-blocking.
- 55071ab: Replace `tinyglobby` with Node's built-in `fs.glob`, dropping three production dependencies (`tinyglobby`, `fdir`, `picomatch`) from both packages. Results are still files only, dotfile-free, and POSIX-separated on every platform, and symlinks to files still match. One behavior change: symlinked directories are no longer traversed.
- 52a9247: Add `runAnalysis` to core: rule execution plus the correction sequence (configured severities, overrides, inline directives, failed-rule weight correction) as one function. The CLI, the Vite build analysis, and the dev-server handle all run it instead of each replaying the sequence; findings do not change. `applyRuleSeverities`, `applyOverrides`, and `applyInlineDirectives` leave the `./internal` entry — no consumer imports them any more; each stays exported from its source module. `./internal` carries no semver guarantee, but the removals ship as a core minor so an already-installed plugin built against the old surface surfaces as a peer-dependency conflict at install time (a warning or resolution failure, depending on the package manager) instead of failing at import.
- Updated dependencies [263d80c]
- Updated dependencies [e9fd01e]
- Updated dependencies [88ebf6e]
- Updated dependencies [52a9247]
  - @svelte-vitals/core@0.51.0

## 0.54.1

### Patch Changes

- b714e49: Fix a boolean flag's last-wins resolution to see every `--flag=<value>` spelling, not just bare `--flag` and `--flag=false`. Previously `--flag=true --flag=false` left the flag on instead of turning it off, because the surviving `--flag=true` token reached the parser unnoticed.
- aca531d: Landmark collection now resolves ARIA fallback role lists (`role="section main"`) the way user agents do — the first token naming a concrete role — instead of taking the first token unconditionally. A list whose first token is abstract or unrecognized (`role="section main"`) now resolves to `main` in both the source and rendered providers, matching browser behavior, so `a11y/duplicate-landmark` and `a11y/top-level-landmark` no longer miss or misreport landmarks introduced through such lists.
- 32e066b: Sanitize terminal escape sequences from analyzed-repo strings that reach the terminal outside the analyze report: every subcommand's stderr (`consoleIO.errorLog`), the `install` command's stdout/stderr and its `runCommand` failure messages, and the CLI's last-resort error path. The `analyze` command's own stdout is unchanged — its console reporter already sanitizes tainted substrings at interpolation points and still emits its own deliberate ANSI color codes.
- Updated dependencies [bfba619]
- Updated dependencies [7083231]
- Updated dependencies [3acf640]
- Updated dependencies [aca531d]
- Updated dependencies [4a77313]
  - @svelte-vitals/core@0.50.1

## 0.54.0

### Minor Changes

- 4baf64c: Add the warning-level `a11y/aria-hidden-focus` rule: a keyboard-focusable element hidden from assistive technology by a literal `aria-hidden="true"` — on the element itself or an ancestor. A screen reader user can tab onto such a control while their reader announces nothing for it, and the author cannot see the defect because `aria-hidden` changes nothing visually; WAI-ARIA forbids hiding focusable content this way.
  
  Focusable uses the same element classification as `a11y/interactive-nesting`. An expression-valued `aria-hidden` is unknowable and stays silent, so the legitimate toggle pattern (`aria-hidden={!open}`) never triggers the rule. Consistently-hidden states are exempt as not focusable: a negative or expression `tabindex` (`<button tabindex="-1" aria-hidden="true">` is the documented remediation), a `disabled` form control, and anything at or under an `inert` element. The recommendation points at `inert` for hiding inactive regions such as modal backdrops.

### Patch Changes

- 7b7a446: Reword the guides `svelte-vitals docs show` prints. Same topics and same facts, with em dashes replaced by sentence breaks and colons. No behaviour change.
- Updated dependencies [4baf64c]
  - @svelte-vitals/core@0.50.0

## 0.53.0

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

## 0.52.0

### Minor Changes

- 29d620e: Add `correctness/autoplay-muted`: flags `<video autoplay>` without `muted`. Chrome and Safari block autoplay with audio, and a blocked autoplay does not error — the video silently never starts playing for real visitors while appearing to work in development. Only a literal `autoplay` is flagged; `muted` in any form (bare attribute, `muted={expr}`, `bind:muted`, or a spread) passes. The recommendation is to add `muted` (and typically `playsinline` for iOS).
- f986615: Add `performance/iframe-loading`: recommends `loading="lazy"` on `<iframe>` elements. An offscreen iframe typically loads an entire third-party document — scripts, fonts, media — so eager-loading one usually costs more than an offscreen image, and iframes rarely are the LCP element. Severity is `info`: an above-the-fold iframe is legitimately eager and position is statically unknowable. Any literal `loading` value passes (the author made a choice), as do an expression-valued `loading` and a spread attribute.
- e01d64a: Add `a11y/positive-tabindex`: flags elements with a literal `tabindex` whose value parses to a finite number above 0. A positive tabindex puts the element ahead of every naturally-ordered element on the page, so a single `tabindex="1"` reorders keyboard navigation globally — only `0` (join the natural order) and `-1` (programmatically focusable) are safe values. Expression-valued `tabindex` is unknowable and is skipped.

### Patch Changes

- Updated dependencies [29d620e]
- Updated dependencies [f986615]
- Updated dependencies [e01d64a]
  - @svelte-vitals/core@0.48.0

## 0.51.1

### Patch Changes

- 96847d4: `metaComponents` is now a fallback, not an override: a declared component is only credited as a broad meta source when the analyzer cannot resolve it (bare specifier, missing file, depth limit, cycle). Declaring a resolvable local wrapper no longer discards its transitively resolved tags — previously it silently lost `seo/json-ld` (and the wrapper's subtree dropped out of a11y composition), so adding the option could make results strictly worse.
  
  Behavior change: a project that declared a resolvable local component whose head tags are statically invisible was previously granted broad credit for it; those routes' findings now reappear. Declare only components the analyzer cannot follow.
- a657d2f: Unknown-rule-id errors from the config file now name the `svelte-vitals` and core versions whose registry produced the known-ids list. When two copies of svelte-vitals coexist in one tree (e.g. the Vite plugin's and a directly installed CLI), the version tag turns a registry mismatch from stack-trace archaeology into a visible version skew.

## 0.51.0

### Minor Changes

- 1ff00b1: Add `--config <path>`: analyze under the config file at that path instead of the one discovered in the analyzed directory. Discovery is skipped rather than merged, a relative path resolves against the directory the command runs in rather than the analyzed one (so `svelte-vitals apps/web --config shared/sv.config.js` works from a repo root), `.js` and `.ts` are the only accepted extensions, and a missing or unreadable file exits `2`.
- 1ff00b1: Add the `setup-svelte-vitals` agent skill, distributed alongside the other two via `npx skills add oekazuma/svelte-vitals`. Where `install` scaffolds a config file with every option commented out, this one derives the config from the project: it first makes `svelte-vitals` a devDependency with the project's own package manager, so every command it runs afterwards resolves the local, lockfile-pinned binary; then it reads an existing markuplint or eslint-plugin-check-file config, infers the conventions a project without either already follows, measures each candidate rule with `--config` before anything is written, and decides adoption per rule. It exists mainly for the rules that ship inert — the ones that examine nothing until a project fills their options in.

### Patch Changes

- 4b6a07b: Stop the agent reporter from asking for an acceptance it just said was unreachable. A rule like `security/raw-html` reports a construct that survives its own fix — a sanitized `{@html}` is still an `{@html}` — and its `Fix:` line says so, while the `Accept:` line underneath asked for the rule to pass on re-run, sending an agent round the same edit twice. Findings that carry a line now name the other exit too: a reviewed `svelte-vitals-disable-next-line` comment above them. That line is also rendered — on the finding's heading and again where the directive has to go — so two findings of one rule in one file are no longer told apart only by their message, and so the directive lands on the right construct. Findings with no line to annotate (the `<head>` metadata rules) are unchanged.
- 1ff00b1: Point the ESM config-load hint at the package.json nearest the config file. The old wording ("a CommonJS project needs \"type\": \"module\"") sent users to the project's package.json, which is the wrong file when a `--config` file lives outside the project tree — the scope that governs a config file is the nearest package.json above it.
- 5f7fd3f: Make the `a11y/no-missing-id-ref` skip notice self-explanatory: it now says the rule only checks routes it can fully resolve and that a skip is not a failure, drops the per-cause counts when a single route is skipped, points at `--reporter json` for the per-route detail, and links to the rule's docs page.
- 0283d20: Scoping notices now say what to do next: an unmatched `--route` or `overrides` glob names the glob form it expects and where the routes/files are listed, a `--rules` id that `--route` cannot examine says why and how to check it, an inline directive naming an unknown rule points at `svelte-vitals explain --list`, and the Vite plugin's warnings share the CLI's `svelte-vitals:` prefix.
- 94a77be: Point the scaffolded agent skills at the fix text that actually exists. Both skills told the agent to take a finding's fix from `svelte-vitals explain <rule-id> --json`, which never returns `recommendation` and returns no `fix` for a rule that words its fix per finding — a dead end on more than half the registry, criticals included. They now read `recommendation` off the finding in the report, and the rule digest says so where a `Fix:` line is absent. The `svelte-vitals` skill also gained the inline-suppression directive (the only way to clear a correct-by-design finding) and the exit-code contract, and the bundled `docs show scoping` guide now documents `svelte-vitals-disable-next-line`.
- Updated dependencies [4b6a07b]
- Updated dependencies [0283d20]
  - @svelte-vitals/core@0.47.2

## 0.50.1

### Patch Changes

- eb82bb4: Drop the `log-update` dependency. The spinner, greeting, and score animation now repaint through a small in-house frame writer that counts wrapped rows and clips to the terminal height the same way, so narrow- and short-terminal behaviour is unchanged while the CLI's install pulls in 16 fewer packages.
- a6ee36a: Build the packages with tsdown instead of tsup. Public entry points and type surface are unchanged; only the internal chunk layout of `dist/` differs.
- Updated dependencies [a6ee36a]
  - @svelte-vitals/core@0.47.1

## 0.50.0

### Minor Changes

- a1aca37: `a11y/no-missing-id-ref` no longer skips silently. The JSON report gains an optional
  top-level `skipped` map (rule id → skipped routes, each with its literal id-reference count
  and the located causes — unresolved component, spread, `{@html}`, or dynamic id — that
  broke the route's closed world), and the CLI prints one warning line with the
  skipped/analyzed ratio whenever the rule is selected and at least one analyzed route was
  skipped. Scores and findings are unchanged: a skipped route still produces no result.
- eb8c568: `a11y/id-duplication` now detects a route id colliding with an id in the `src/app.html`
  shell in source mode (rendered mode always did): the finding sits on the route-side
  occurrence and its message names the shell line. This is a new arm of an existing rule:
  `findingKey` is `id::route::location` with no line component, so a project with an
  existing suppressed `a11y/id-duplication` entry for the same route and file already has
  the new finding pre-suppressed; projects without one will see new findings, and
  `--update-suppressions` adopts them in one run. Diff-scoped runs (`--diff`/`--staged`)
  only surface the finding when the route file changes — an edit to `src/app.html` alone
  shows up on full runs.
- 986e33a: New opt-in rule `a11y/unverified-id-ref`: on routes `a11y/no-missing-id-ref` must skip
  (composition not fully resolved), it reports id references that match no literal id
  anywhere analyzed as unverifiable — never as missing — naming the unresolved component,
  spread, `{@html}`, or dynamic id that blocks verification. Off by default: enable it via
  `rules: { 'a11y/unverified-id-ref': 'info' }` or `--rules a11y/unverified-id-ref`. Scores
  are unchanged for every project that does not enable it. In a nine-app measurement (`docs/superpowers/specs/2026-08-21-unverified-id-ref-precision-measured.md`), 8 of 31 sampled finding sites (49 of 72 findings) were real defects. Source mode only; the vite
  plugin prints a notice if it is enabled in rendered mode.

### Patch Changes

- Updated dependencies [a1aca37]
- Updated dependencies [eb8c568]
- Updated dependencies [986e33a]
  - @svelte-vitals/core@0.47.0

## 0.49.0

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

- Updated dependencies [d1f5916]
- Updated dependencies [298e86f]
- Updated dependencies [805d30a]
- Updated dependencies [6c22500]
- Updated dependencies [0cdf097]
- Updated dependencies [5c63cd8]
- Updated dependencies [1271aa6]
  - @svelte-vitals/core@0.46.0

## 0.48.1

### Patch Changes

- Updated dependencies [4cc8011]
  - @svelte-vitals/core@0.45.0

## 0.48.0

### Minor Changes

- 02e6b89: Agent Skills moved to skills.sh: the `/svelte-vitals` and `/improve-svelte` skills are now distributed from the repository's `skills/` directory and installed with `npx skills add oekazuma/svelte-vitals` (see https://www.skills.sh/), instead of being generated by the installer. `svelte-vitals install` no longer offers the `claude-skill` / `claude-skill-improve` targets, and `install --refresh` now only regenerates the Cursor rules file (`cursor-rules`). SKILL.md files previously written by the installer are left on disk untouched — reinstall them once via `npx skills add` and update them from then on with `npx skills update`.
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

- b93b50a: Fix `--route` selecting nothing when the glob is written with a leading slash.

  Routes were matched with their leading slash stripped but the glob was not, so
  `--route "/blog/**"` — the form the CLI guide documents, and the form every route the tool
  prints is written in — matched no route at all. The run reported zero findings and exited 0,
  so a CI job scoped to a subtree looked green while checking nothing. The glob is now
  normalized the same way the route is; both `/blog/**` and `blog/**` select the same routes.

- 6096a01: Drop the "not a runtime Web Vitals reporter" clause from the registry-visible package description.
  The disclaimer led with what the tool is not, which is a weak first line in a search result. The
  description now states the six categories it scores and nothing else. No behavior change.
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

- 48e3144: Fix analysis aborting on any project that writes its component styles in a CSS dialect.

  Svelte parses a `<style>` body as CSS whatever its `lang` attribute says, so a single
  `<style lang="scss">` block made a component unparseable — and one unparseable route file
  fails the whole run with exit 2. Projects using SCSS, Less, or Stylus could not be analyzed
  at all. Style bodies with a `lang` attribute are now blanked before parsing, preserving every
  byte offset so reported lines are unchanged; nothing in the analysis reads CSS. Genuinely
  malformed components still fail as before.

  The rewrite is a retry, not a preprocessing step: a component that parses is never touched, so
  only sources that are already a hard failure can reach it.

- Updated dependencies [51c25c6]
- Updated dependencies [57c0376]
- Updated dependencies [adf3283]
- Updated dependencies [9747d6e]
- Updated dependencies [0aa48a4]
- Updated dependencies [b778267]
- Updated dependencies [e7eec47]
- Updated dependencies [c14ae17]
- Updated dependencies [202fda8]
- Updated dependencies [2bd7d37]
- Updated dependencies [48e3144]
- Updated dependencies [14d271b]
  - @svelte-vitals/core@0.44.0

## 0.47.1

### Patch Changes

- 2a2cf37: Treat `<link>` `rel` and `as` keywords as case-insensitive, as the HTML spec does. `<link rel="Canonical">` is now recognised by seo/canonical-url (and overrides a layout canonical instead of being added alongside it), and `rel="Preload"` is now seen by the preload rules, in both source and rendered-HTML analysis.
- 9ba4223: Source mode no longer collapses `<link>` tags that share a `rel`. The composed `<svelte:head>` used to keep only the last `<link>` per `rel` across the layout chain, so a page with two `rel="preload"` (font + stylesheet), both Google Fonts `rel="preconnect"` origins, or several `rel="alternate" hreflang` entries was analyzed with only one of them — a false "un-preconnected origin" finding for a correctly configured site, and skipped preload/hreflang checks. Every `<link>` except `rel="canonical"` (still page-overrides-layout) is now kept, like JSON-LD. Projects with baselines or recorded suppressions may see new Performance/SEO findings on links that were previously invisible.
- 172377f: Source mode no longer collapses `<script src>` tags that share a `src`. The composed `<svelte:head>` used to keep only the last `<script>` per `src` across the layout chain, so a page's `defer` copy of a script the layout loads synchronously masked the layout's render-blocking one, and `performance/render-blocking-script` reported nothing. Every head `<script src>` is now kept in chain order, like JSON-LD, and each blocking occurrence is reported at its own file. Projects with baselines or recorded suppressions may see new `performance/render-blocking-script` findings on layout scripts that were previously invisible.
- Updated dependencies [4cdce87]
  - @svelte-vitals/core@0.43.1

## 0.47.0

### Minor Changes

- fd997bd: Collect Accessibility facts in source mode: a branch-aware walk of each component's template (tracking `{#if}`/`{#await}`/`{#each}` branches) folds landmark, `id`, and id-reference (`for`, `aria-labelledby`/`-describedby`/`-controls`/`-activedescendant`, `href="#…"`) occurrences across the resolved layout chain, so the new cross-component `a11y` rules see the same composed route the SEO rules already do. Also reads `src/app.html` for a `<!doctype html>` check.

### Patch Changes

- Updated dependencies [fd997bd]
  - @svelte-vitals/core@0.43.0

## 0.46.0

### Minor Changes

- ae80f05: `@svelte-vitals/core` now exports `formatFailedRuleWarning`, the "rule … failed and was skipped" message formatter shared by the CLI, build mode, and (now) the dev dashboard.

  `svelte-vitals`'s `analyzeProject` now also returns `failedRuleIds`, the ids of rules that crashed during the run (already folded into its returned `config` via `withFailedRulesOff`, exposed separately so a caller with its own base config can apply the same correction without adopting `analyzeProject`'s config).

  The dev dashboard now scores a crashed rule as not-run (matching the CLI and build mode) instead of silently inflating Health, without disturbing plugin-option `weights`/`overrides`; plugin warnings strip terminal escape sequences.

### Patch Changes

- 329de70: fix: shell completion now emits exactly one candidate per flag. Multi-line flag descriptions (e.g. `install --client`) no longer leak their continuation lines as bogus candidates, and `--no-color`/`--no-animation`/`--no-suppressions` now show their real descriptions instead of the bare stripped key.
- 7ca8bd2: fix: restore the terminal cursor when the analysis spinner stops. `--no-animation` runs (and error paths that lead into interactive prompts) previously left the cursor hidden until the process exited.
- 29f78c7: `ci install`'s scaffolded workflow now sets `persist-credentials: false` on checkout and uses the same `actions/checkout` release this repo pins (v7.0.1). Existing workflows: re-run `svelte-vitals ci install --force` to regenerate.
- 471d465: fix: an internal crash in the CLI's dispatch layer now exits 2 with a one-line `svelte-vitals:` diagnostic instead of exit 1 with a raw stack trace — exit 1 keeps meaning "a finding failed the gate".
- 3edb4ff: `@svelte-vitals/core` now exports `terminalSafe`, the ANSI/OSC/C0 escape stripper already used by the console reporter, for sinks outside the reporters.

  `svelte-vitals`'s stderr diagnostics (skipped files, failed rules, app detection, and other errors) now strip terminal escape sequences from analyzed-repo-derived strings before printing, matching the console reporter's existing protection.

- Updated dependencies [ae80f05]
- Updated dependencies [3edb4ff]
  - @svelte-vitals/core@0.42.0

## 0.45.1

### Patch Changes

- 27e3b71: The CLI's transitive `<head>`/heading resolution (the layer-3 walk that follows a component import to find the `<title>`/meta/JSON-LD/`<h1>` it contributes) now honours a project's `kit.alias`/`kit.files.lib` declared in `svelte.config`, matching the resolution already used by `architecture/private-scope-import`, `architecture/route-component-import`, `security/handler-state-write`, and `security/shared-state-import`. Previously only `$lib/…` (hard-coded to `src/lib/…`) and relative imports were followed; a component imported through a custom alias (`$components`, `$ui`, …) was invisible to this walk.

  Gate movement, both directions: a route whose `<title>`/meta/JSON-LD/`<h1>` lives in an alias-imported component no longer reports a false "Missing" finding, so Health can rise on projects using a custom alias. Conversely, content in those components — including defects (an empty `<title>`, multiple `<h1>`s, invalid JSON-LD) — is now analyzed by every consumer of the head/headings channels, so new findings can appear and a `--fail-on warning` run that was green can turn red on upgrade. Aliases are resolved with the same first-match, segment-boundary semantics the bundler uses (see the kit-alias-resolution design doc); an alias whose target file doesn't exist is skipped silently, same as an unresolvable `$lib` guess today. A bare custom-alias specifier (`import X from '$comp'`) now also gets the walk's existing `.svelte` extension guess (following `src/compdir.svelte` when it exists), matching Vite's `resolve.extensions` behaviour — bare `$lib` alone stays unfollowed as before. The vite plugin's rendered-HTML mode is unaffected — it already sees every component's contribution in the built output, which is what this change aligns the CLI's static mode with (same precedent as issue #425/#443).

- ddcf62d: A rule that throws no longer kills the analysis: the run completes without it, its id and error surface as a warning, and its weight is removed from that run's Health denominator so the score is not silently inflated — in both the CLI and the vite plugin's build mode. Previously the CLI died with exit 2 and the vite plugin skipped the entire analysis (and its build gate) with a single "analysis failed" warning; both now finish with real results for every other rule.
- Updated dependencies [5c7dc63]
- Updated dependencies [6cfef97]
- Updated dependencies [27e3b71]
- Updated dependencies [ddcf62d]
  - @svelte-vitals/core@0.41.1

## 0.45.0

### Minor Changes

- 04df077: The agent reporter's auto-selection now recognizes the major AI-agent harnesses (Cursor, Codex, Replit, and others alongside Claude Code) by delegating detection to gunshi's agent profile (std-env) instead of a two-entry allow-list. Agents that previously received console output will now get the agent reporter automatically; an explicit `--reporter` flag or `SVELTE_VITALS_REPORTER` still overrides, and `SVELTE_VITALS_AGENT=1` remains the universal opt-in for unrecognized harnesses. The recognized-agent list evolves with gunshi updates.
- 3965688: A mistyped sub-command or rule id now gets a `did you mean …?` hint appended after the existing error message, on four surfaces: `svelte-vitals <mistyped-subcommand>` falling through to the root analyzer as a path that doesn't exist on disk (e.g. `svelte-vitals isntall`), `docs <unknown-subcommand>`, `ci <unknown-subcommand>`, and `explain <unknown-rule-id>`. The hint only appears when the typed token is close to a real name and, for the root analyzer, when the explicit path does not exist on disk — an existing path is always analyzed as asked, never redirected. Nothing about the existing error wording, exit codes, or stdout/stderr split changes; the hint is a new, additional line.
- 6d62572: The CLI's argument parsing and dispatch now run on gunshi (the root analyzer joins `docs` and `explain`), and the root `--help` output's options section is generated from the argument declarations instead of hand-maintained — its formatting changes shape once. Everything else is pinned unchanged by the characterization suite: flags and their meanings, exit codes, error wording, `--version` output, and reporter stdout are all byte-identical.
- d855a8c: The CLI migration to gunshi is complete: `install` and `ci` join the analyzer, `docs`, and `explain`, and the legacy argument-parsing layer is removed. Two declared movements: the `--help` output of `docs`/`explain`/`install`/`ci` now generates its options section from the argument declarations (same hybrid format the root command adopted), and `ci <unknown-subcommand>` prints its guidance to stderr instead of stdout before exiting 2 — stdout is now empty on every exit-2 path without exceptions. All flags, exit codes, error wording, and reporter outputs are otherwise byte-identical, pinned by the characterization suite.
- f581398: `--help` (all five surfaces: the root analyzer, `docs`, `explain`, `install`, `ci`) now renders in Japanese when the resolved locale is `ja` — POSIX first-non-empty-wins across `SVELTE_VITALS_LANG` > `LC_ALL` > `LC_MESSAGES` > `LANG` (`ja`, `ja-JP`, and `ja_JP.UTF-8` all canonicalize to `ja`; anything else, including unset, stays English). Everything else is byte-identical to today when no ja locale applies: English output, error messages, warnings, reporter output, and shell completion are all unaffected by this env, pinned by the existing help goldens and new boundary-regression tests. There is no `--lang` flag — the environment already expresses this on every terminal.
- 117931b: Shell completion: `svelte-vitals complete <bash|zsh|fish|powershell>` prints a completion script — sub-command names, every flag, and values for the enum-ish flags (`--reporter`, `--fail-on`, `--category`, `--treat-dynamic-as`). Completions are generated from the same argument declarations that drive parsing and `--help`, so they stay in sync with the CLI automatically. `complete` is a new reserved top-level token, alongside `docs`/`explain`/`install`/`ci` — it wins over a same-named directory, same as those four. No existing command, flag, or output changes, except the root `--help` Usage block, which now lists the new sub-command.

## 0.44.4

### Patch Changes

- c550db7: The CLI's static mode now analyzes every `application/ld+json` script on a route — multiple tags in one head, tags split across the layout chain, and tags contributed by imported components — instead of silently keeping only the last one, matching what the vite plugin already does with rendered HTML. Gate movement: JSON-LD documents that were previously dropped are now checked by the whole json-ld rule family, so projects with defects in those documents will see new findings (warnings can turn a `--fail-on warning` run red, and Health can drop). Documents that were already the sole survivor are analyzed exactly as before.

  One movement in the head-tag presence rules: when multiple tags of the same kind match on a route — JSON-LD always can now, and rendered HTML can carry duplicate metas — the rule reports the strongest one (a satisfying tag beats an empty one, own beats inherited) instead of an arbitrary first/last survivor. A route with a valid document alongside an empty script now passes where it could (order-dependently) report 'Empty' before, so a previously-reported Empty finding can disappear; routes whose every script is empty still report Empty. Findings from layout- or component-contributed documents are attributed to the contributing file.

- Updated dependencies [c550db7]
- Updated dependencies [3beca66]
  - @svelte-vitals/core@0.41.0

## 0.44.3

### Patch Changes

- 417e7af: `--update-suppressions` now writes the suppressions file atomically (temp file + rename), so an interrupted run can no longer leave a corrupt `svelte-vitals-suppressions.json` that fails every later run.
- 49fbb19: `install` no longer hangs waiting for input when stdin is piped while stdout is a terminal — interactive prompts now require both stdin and stdout to be TTYs, matching the analyzer's existing gate.
- 38ed0fb: The independent collection passes (routes, components, Kit modules, source files) now run concurrently instead of sequentially, shortening analysis wall time on larger projects. Same file reads, same results — only the awaiting overlaps.
- 8c256e3: Files that fail to parse are no longer silently invisible: collectors mark them (`parseFailed` on the fact) and the CLI prints a stderr warning listing the skipped files. No finding, score, or exit-code movement — stderr diagnostics only; reporter stdout (json/sarif) is unchanged and still machine-parseable.
- ecd3192: Route globs (`--route`, config `routes`) containing a literal space now match that space literally. Previously an internal placeholder collision silently turned each space into `.*`, over-matching (e.g. `blog/my post` matched `/blog/my-post`).
- Updated dependencies [8c256e3]
  - @svelte-vitals/core@0.40.1

## 0.44.2

### Patch Changes

- 090f5d7: `docs show <rule-id>` now tells you the id is a rule and points at `svelte-vitals explain <rule-id>` (which already prints a rule's rationale, options, and docs URL offline) instead of only listing the workflow guide topics. The agent report's intro now mentions `explain` too, so agents can reach rule semantics without the network.
- 59869b4: `performance/minify-disabled`: the rule's rationale claimed "Vite minifies with esbuild by default" — false since Vite 8, which defaults to its own Oxc minifier and made `esbuild` an optional peer dependency. The machine `fix.snippet` wrote `minify: 'esbuild'`, which an agent applying it verbatim would ship as a build newly requiring an undeclared dependency. The description and snippet now describe removing/scoping the override without naming a minifier; docs (en/ja) drop the stale esbuild-default claim and add `'oxc'` to the not-flagged list.

  `performance/preconnect`: the machine `fix.snippet` preconnected only `fonts.googleapis.com`. Google Fonts serves the actual font files from `fonts.gstatic.com` under anonymous CORS, so the canonical fix — already shown in the rule's own docs — is the two-link pair, the second carrying `crossorigin`. The snippet now matches the docs.

  `performance/render-blocking-script`: both collectors (`svelte-vitals`'s static parse and `@svelte-vitals/vite`'s rendered-HTML parse) marked a `<script src>` render-blocking whenever it lacked `defer`/`async`/`type="module"`, which false-positived on non-executing script types — most notably `type="text/partytown"`, SvelteKit's own recommended way to offload third-party scripts off the main thread, plus `type="importmap"` and `type="speculationrules"`. None of these execute as a classic script, so none can block HTML parsing. Both collectors now flag only a script whose `type` is absent, empty, or a JavaScript MIME type (a classic script) and that lacks `defer`/`async` — a strict narrowing of detection, removing this false positive without adding any new one.

- 5e89a45: seo/single-h1 in the CLI's static mode now counts headings rendered by imported local components (followed transitively through the same depth-limited traversal head resolution already uses — no additional file reads). Extracting a page's `<h1>` into a `$lib` component no longer produces a false "Missing <h1>" warning, aligning the CLI with the vite plugin's rendered-HTML result. Two finding movements: false "Missing <h1>" warnings on such routes disappear (Health can rise), and routes whose chain plus components render more than one `<h1>` may gain a new info-level multiple-h1 finding (fails only under `--fail-on info`). Headings inside node_modules or dynamically chosen components remain invisible to static mode; the vite plugin stays the authoritative check there. seo/heading-level-skip is unchanged — component headings have no reliable document-order position, so the outline walk deliberately ignores them.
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

## 0.44.1

### Patch Changes

- a9fba45: Fix `--baseline` silently masking a genuine regression: for the SEO rules whose passing results already carry a file `location` (`seo/title-presence` and the ten `headTagRule`-backed ids — `canonical-url`, `og-title`, `og-image`, `charset`, `viewport`, `twitter-card`, `description-presence`, `og-description`, `json-ld`, `og-url`), a route that passed at the baseline ref and then regressed (e.g. a `<title>` deleted) produced identical comparison keys on both sides and was dropped as "not new" instead of being reported. `findingKey` comparison is now penalized-findings-only on both the current and baseline sides (matching the pattern `suppressions.ts` already uses), so a passing result can never key-collide with a penalized one.

  Behavior change as a result: passing results no longer appear in `--baseline` output at all — previously, a route that was penalized at the baseline and now passes could still surface its passing result. Under `--baseline --score`, Health is now computed over the new penalized findings only — pass-seeded routes and categories no longer raise it — so a `--baseline` run's Health/`--min-health` can report a lower (stricter) score than before. See `docs/superpowers/specs/2026-08-08-pass-result-location-design.md` ("`findingKey` / `filterToNewFindings`" section) for the design record.

- ac41349: Fix `files:`-scoped `severity: 'off'` overrides silently failing to remove a passing seed (issue #382), now that `@svelte-vitals/core` gives every rule's PASS result the same `location` its penalized counterpart would (see the linked design doc). Without a matching CLI-side fix, that alone would have broken `--diff`/`--staged`: `filterToChangedFiles` used to keep a result whenever it had _any_ `location` in the changed set, so once passing results uniformly carried one, an incidental pass on a changed file could survive scoping.

  `filterToChangedFiles` (and its one call site, `applyScope`) now takes the resolved `Config` (optional, defaulting like `filterToNewFindings` in `baseline.ts` already does) and keeps a result only when it's penalized, or is `architecture/unit-entry-file`'s deliberately route-less pass seed (PR #337) — every other route-carrying PASS is dropped even when its `location` is in the changed set.

  Behavior change as a result: for `seo/title-presence` and the ten `headTagRule`-backed rule ids (`canonical-url`, `og-title`, `og-image`, `charset`, `viewport`, `twitter-card`, `description-presence`, `og-description`, `json-ld`, `og-url`) — which already carried `location` on PASS before this change — a passing result on a changed file no longer survives `--diff`/`--staged` filtering. This was a live, undetected leak: a single incidental passing check on a changed file could promote its whole category from _absent_ to a fabricated 100, pulling `--diff` Health upward. Measured on the reference shape (one critical `correctness` finding plus one such SEO PASS, both on changed files, default config): Health moves from **89 to 79** — 79 is correct; 89 was the bug. A `--min-health` gate can now fail a run that previously passed only because of this leak. The three rules named in the design doc (`seo/title-length`, `seo/description-length`, `performance/preconnect`) newly gain `location` in this release too, but their PASS results are penalized-gated the same way, so they contribute no net `--diff` Health movement of their own — their `location` addition only matters for the `files:`-override fix above.

  `architecture/unit-entry-file`'s route-less pass seed is exempt from the drop above (PR #337) — this preserves pre-existing behavior, not a new exception: `main`'s `filterToChangedFiles` already kept this pass unconditionally (no `isPenalized` gate at all), so a changed conforming unit already promoted `architecture` to a fabricated 100 in `--diff` Health before this release, and still does after — the tradeoff (that pass staying visible under `--diff`, at that cost) is #337's, kept as-is, not something this PR introduces or removes.

  See `docs/superpowers/specs/2026-08-08-pass-result-location-design.md` for the full design record. The `svelte-vitals-action` repo bundles `applyScope`, so its `--diff` Health inherits this change on its next dependency bump — its own release notes should carry the same warning.

- bd946e2: Let `--out-file -` (space-separated) and `--out-file=-` stream to stdout again, matching the documented contract (`--help`, the reporters guide, and `svelte-vitals docs show output`). The flag-shaped/empty-value guard added in the previous release rejected the literal `-` along with every other dash-prefixed value; `-` is now the one allowed exception, exempted only for `--out-file`. Regular file paths (e.g. `--out-file report.html`) were never affected and remain valid; dash-prefixed values for every other flag — and any dash-prefixed `--out-file` value other than exactly `-` — still exit 2 as before.
- 7c5a11b: Exit 2 when `--rules` and `--category` are both passed and `--category` excludes every rule named in `--rules`. Previously `analyzeProject`'s category filter ran after rule selection, so a `--rules` id whose category wasn't in `--category` was dropped silently — the run exited 0 with zero rules examined and nothing on stderr (issue #384). The check mirrors the existing unknown-rule-id error: fatal, naming the excluded rule id(s) and the `--category` list. `--ignore` is unaffected — ignoring a rule that `--category` already excludes is harmless, not a conflict.
- f0798b0: Update the registry-visible package descriptions and keywords, which still described svelte-vitals as an SEO-only checker. `svelte-vitals`'s description now matches its own `--help` text — a deterministic SvelteKit code-health scanner across SEO, performance, correctness, security, and architecture — and adds `performance`, `security`, `code-quality`, `static-analysis` keywords. `@svelte-vitals/vite`'s description now also mentions the live dev dashboard alongside the build-time prerendered-HTML analysis. No behavior change.
- ab41e48: Scoped runs (`--diff`/`--staged`/`--baseline`) no longer report `svelte-vitals-suppressions.json` entries as stale just because the scope excluded their findings — staleness is now judged against the project-wide result set, so the documented CI recipe (`--diff origin/main --baseline origin/main`) no longer prints a misleading "N stale entries — re-run --update-suppressions to prune" on every run. `--route` runs, where even the project-wide set is collected route-narrowed, omit the stale count entirely rather than report an unreliable one. `--update-suppressions` combined with `--route` now refuses (exit 2) instead of silently pruning suppression entries outside that route.
- 28d22ae: Naming a rule in `--rules` that a config `overrides` entry scopes `'off'` (directly by rule id, or via its category key) now prints a startup warning naming the rule and the overrides entry's `files`/`route` scope, instead of silently reporting a compliant tree. The semantics — whether `--rules` should force-enable through a scoped `'off'` — are deliberately unchanged; only the silence is fixed (#385).
- Updated dependencies [a3dffb3]
- Updated dependencies [8e8bd5c]
- Updated dependencies [ac41349]
- Updated dependencies [65ce0c1]
- Updated dependencies [acee3c6]
  - @svelte-vitals/core@0.39.0

## 0.44.0

### Minor Changes

- b80d133: Replace the `mri` argument parser with Node's built-in `util.parseArgs` and remove the unused `buildRulesConfig` export (superseded by the rule-selection resolver).

  Flag names, aliases, boolean `--flag=false` handling, and unknown-flag passthrough are unchanged. Edge cases on malformed input differ slightly: a repeated string flag now takes the last value instead of being ignored, a string flag passed without a value now falls back to its default (or exits with a clear error for `--min-health`/`--baseline`) instead of being treated as an empty string, and a value following an unknown flag is now treated as a positional argument instead of being swallowed by that flag. `--baseline` additionally rejects values that start with `-`, so a following flag (e.g. `--baseline --force`) can never be silently consumed as the ref.

### Patch Changes

- 87d5d62: `--baseline` now analyzes the baseline ref under the current checkout's `svelte-vitals.config.*` instead of re-loading the config inside the temporary worktree. This fixes the gate reporting every finding as new when the config imports `svelte-vitals` (as the `install` wizard's `.ts` scaffold does) — the worktree has no `node_modules` in its ancestry, so the import used to throw and the baseline comparison silently degraded to "report everything". It also makes a config-only edit not count as an "introduced" finding, since both sides of the comparison now run under the same rules.
- d07739c: Fix `--diff`/`--staged` silently dropping findings in files whose paths contain non-ASCII characters (e.g. Japanese route directories). Git's default `core.quotePath=true` octal-escapes such paths in `--name-only` output, which never matched the raw UTF-8 `Result.location`; changed-file detection now reads NUL-separated (`-z`) output instead.
- ca4ff54: Reject flag-shaped and empty values on every CLI string flag (`--meta-components`, `--treat-dynamic-as`, `--route`, `--fail-on`, `--reporter`, `--rules`, `--ignore`, `--min-health`, `--out-file`, `--weights`, `--category`), matching the existing `--baseline` guard. Previously `--route --staged` silently consumed `--staged` as the route value (dropping it from the run), and `--min-health=` (e.g. from an unset CI environment variable) coerced to `0`, turning a health gate into one that could never fail. Both shapes now exit 2 with a clear error instead of silently proceeding. `--min-health` validation moved from `bin.ts` into `resolveArgs` alongside every other flag; `--diff` keeps its existing bare/empty-defaults-to-`HEAD` behavior.
- Updated dependencies [003e56c]
- Updated dependencies [1859d24]
  - @svelte-vitals/core@0.38.0

## 0.43.0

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

## 0.42.0

### Minor Changes

- 298849d: Fix `--rules` discarding a named rule's own severity and options from the config file. `--rules
<id>` previously ran the named rules at built-in defaults, so an option-configured rule (an integer
  `max`, a `packages`/`origins` list, a `directories` map, ...) could not be run alone — its
  configured thresholds and globs were gone for the run. For a rule that is inert until its
  convention is declared, this meant no convention at all: the rule reported nothing, at exit 0, with
  no warning.

  `--rules` now inherits that configuration while still narrowing the run to the rule ids it names,
  and still overriding a config-file `'off'` for those ids — turning a rule off is itself selection,
  so `--rules <that rule>` still force-enables it, only now under its declared severity and options
  instead of the built-in ones.

### Patch Changes

- cb394ce: Fix `--ignore` silently discarding a config file's per-rule settings and options for every other
  rule. `--ignore` was translated into a partial `rules` map containing nothing but `'off'` entries
  for the ids it named, and that map replaced the config file's `rules` field outright instead of
  layering on top of it — so `--ignore some/unrelated-rule-id` dropped severities and options (e.g.
  a configured `max` or `directories`) declared for every rule not named, and those rules ran with
  their built-in defaults instead.

  The failure was silent: exit 0, no warning, and the flag didn't even have to name the affected
  rule — ignoring one unrelated rule was enough to reset every other rule's options. A run narrowed
  with `--ignore` could report clean indefinitely while the config file's intent was being ignored.

  `--ignore` now only ever adds `'off'` entries for the rule ids it names, layered on top of
  whatever the config file (or `--rules`) already resolved `rules` to. `--rules` still means "run
  only these rules" and still overrides a config-file `'off'` for the ids it names, and it now
  inherits their severity and options instead of discarding them.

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

- Updated dependencies [767525a]
  - @svelte-vitals/core@0.36.1

## 0.41.0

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

## 0.40.0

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

## 0.39.0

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

- 872cf85: A large report is no longer truncated when the CLI's output is piped.

  `svelte-vitals --reporter json` writes the report and then exits, and a write to a pipe is asynchronous — so
  anything past the first buffer, 65,536 bytes on Linux and macOS, was discarded. The exit code was unaffected —
  it still reported the findings status the run warranted — so nothing distinguished a complete report from one
  cut mid-string. Any project whose report exceeds that size
  was affected, and `--reporter html` written to stdout the same way.

  The CLI now waits for stdout to drain before exiting. Piping to `jq`, to a file through a shell, or into
  another process delivers the whole report.

- Updated dependencies [28d51e9]
  - @svelte-vitals/core@0.34.0

## 0.38.0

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

## 0.37.1

### Patch Changes

- Updated dependencies [091ec2f]
  - @svelte-vitals/core@0.32.0

## 0.37.0

### Minor Changes

- 4beaea9: **The CLI now answers its own questions.** Two new read-only commands, and a pointer to them from
  everywhere an agent is likely to look. Nothing about analysis changes.

  ### `svelte-vitals docs list` / `docs show <name>`

  A curated set of guides is bundled **inside the CLI**. `docs list` prints each with a one-line description, `docs show <name>` prints one, and
  `--json` gives the listing in machine-readable form.

  ```bash
  npx svelte-vitals docs list
  npx svelte-vitals docs show scoping
  ```

  Because they ship with the binary, what you read always matches the version you are running and
  works offline. The docs site remains the complete reference; this set is deliberately small and
  written for a terminal.

  ### `svelte-vitals explain --list`

  Prints every rule grouped by category, with its default severity and title. Previously the only
  way to discover a rule id was to pass a wrong one and read the error — an accident, not an
  affordance. `--list --json` gives `id`/`category`/`severity`/`title` per rule.

  ### Discovery pointers

  - `--version` now prints a one-line pointer to `docs list` **on stderr**. stdout is unchanged —
    still exactly `<cli-version> (core <core-version>)` — so anything parsing it keeps working.
  - `--help` gains an "If you are an AI agent" section naming the bundled docs, `--reporter agent`
    and `--reporter json`, `--diff`/`--staged`, `explain`, and the fact that exit `2` is never a
    pass and that the CLI never prompts when stdout is not a TTY.
  - The generated Agent Skill's playbook now sends the agent to `docs list` for anything outside the
    rule catalog it already embeds. Re-run `npx svelte-vitals@latest install --refresh` to pick this
    up in an already-generated skill.

  An agent is probabilistic about which surface it looks at, so the same route to the documentation
  is worth repeating at every one of them.

## 0.36.0

### Minor Changes

- 2a16e62: **`@svelte-vitals/mcp` is removed.** The agent story is now two pieces instead of three: the generated
  Agent Skill carries the rule knowledge, and the CLI runs the analysis. Nothing that the MCP server could
  do is lost — but one thing it could do had no CLI equivalent, so this release adds it first.

  **New: `svelte-vitals explain <rule-id>`.** Prints a single rule's title, category, default severity,
  rationale, docs URL and fix template — plus, for a configurable rule, every option's default, bounds, and
  **how a configured value merges with the built-in default** (`integer` replaces it, `string-list` appends
  to it, `string-map` is spread over it, so a built-in key's value is overridden rather than duplicated).
  `--json` emits the same object the `explain_rule` tool returned as `structuredContent`. An unknown id
  lists every known id and exits `2`.

  ```bash
  npx svelte-vitals explain performance/heavy-import
  ```

  ### Why the server is going away

  - **`analyze` duplicated the CLI without reaching anywhere new.** Its input schema was a hand-maintained
    mirror of the CLI flags, and its transport was stdio-only — any host that can spawn
    `npx -y @svelte-vitals/mcp` can equally run `npx svelte-vitals`.
  - **A remote server would not have changed that.** svelte-vitals analyzes a whole route tree plus config
    and `package.json` on disk, so a hosted version would have to receive the source or clone the repo —
    which is the GitHub Action's job, not an MCP server's.
  - **Version skew.** `npx -y @svelte-vitals/mcp` resolved independently of the `svelte-vitals` your project
    pins; running the CLI from the project does not.
  - **The skill already knew the rules.** The generated `SKILL.md` embeds the full rule catalog. `explain`
    now covers the only part it didn't.

  ### Migration

  | Was                                           | Now                                                                                    |
  | --------------------------------------------- | -------------------------------------------------------------------------------------- |
  | `analyze` tool                                | `npx svelte-vitals . --reporter agent` (Markdown for agents) or `--reporter json`      |
  | `explain_rule` tool                           | `npx svelte-vitals explain <rule-id>` (`--json` for the same object)                   |
  | `install --client claude-code\|cursor\|codex` | `install --client claude-skill` — one skill file read by Claude Code, Codex and Cursor |

  `svelte-vitals install` no longer offers the MCP client targets, and `--scope` (which only ever chose
  between a project and a global client config) is gone with them. `--scope` is now only warned about and
  ignored. Each removed client id is warned about and skipped, so a `--client` list that also names a live
  target still installs that target — but a list of **only** removed ids leaves nothing to install and still
  exits `2`, so a script pinned to `--client claude-code,cursor,codex` needs updating to `claude-skill`.

  **Removing the leftover server entry is manual, by design:** `.mcp.json`, `.cursor/mcp.json` and
  `~/.codex/config.toml` are your files, shared with your other servers, so nothing rewrites them on your
  behalf. Delete the `svelte-vitals` key under `mcpServers` (or `[mcp_servers.svelte-vitals]` for Codex).

  If you generated an Agent Skill from an older release, re-run `npx svelte-vitals@latest install --refresh`
  — the old copy still tells your agent to call `explain_rule`.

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

- Updated dependencies [47e025d]
  - @svelte-vitals/core@0.31.1

## 0.35.0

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

## 0.34.0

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

## 0.33.0

### Minor Changes

- 77065e2: `ci install`/`ci upgrade` now scaffold and upgrade a reference to [oekazuma/svelte-vitals-action](https://github.com/oekazuma/svelte-vitals-action) instead of `oekazuma/svelte-vitals/packages/action` — the first-party GitHub Action moved out of this monorepo into its own dedicated repository (following the same pattern as `changesets/action`, `pnpm/action-setup`, and `renovatebot/github-action`). This fixes two structural problems: `packages/action/dist` no longer drifts on every unrelated core/cli commit, and Renovate can now discover and propose updates to the action's pin automatically (verified empirically — the monorepo's shared git-tag namespace previously made this impossible regardless of comment format).

  **Breaking:** if you have an existing generated workflow, run `npx svelte-vitals@latest ci upgrade` (or `ci install --force`) to rewrite the `uses:` line to the new repository — `ci upgrade` recognizes the old reference and migrates it automatically.

## 0.32.0

### Minor Changes

- 40a6dc6: Add `correctness/nonreactive-builtin-state`: flags plain `Map`/`Set`/`Date`/`URL`/`URLSearchParams` in `$state` whose mutations are observed — `$state`'s deep proxy covers plain objects and arrays only, so such mutations are untracked and the UI silently stops updating. Precision-first: only type-specific mutating operations count, and mutate-then-reassign usage (which works) is not flagged.
- 74d871f: Warn (stderr, non-blocking) when the analyzed project declares a `svelte` or `@sveltejs/kit` version below what rules assume (Svelte 5+ runes, SvelteKit 2+) — rules that key off runes syntax can't recognize the legacy (`export let` / `$:`) equivalent of the same bugs, so findings may be incomplete for components that haven't migrated to runes yet.

### Patch Changes

- 48f6d24: Scope resolution now treats `var` declarations and nested `function`/`class` declaration names as shadowing bindings, so writes to such locals are no longer misattributed to a same-named top-level `$state` (fewer false positives across the component-analysis rules).
- 2ed7450: `correctness/unmutated-state` no longer flags `$state` passed to a `use:`/`transition:`/`animate:` directive — the receiving code holds the proxy reference and may mutate it invisibly, so the previous `$state.raw` suggestion could break it.
- Updated dependencies [3389594]
- Updated dependencies [40a6dc6]
- Updated dependencies [48f6d24]
- Updated dependencies [2ed7450]
  - @svelte-vitals/core@0.29.0

## 0.31.1

### Patch Changes

- a8a8d4a: Fix `ci install`/`ci upgrade` generating a same-line version comment (`# @svelte-vitals/action@X.Y.Z`) that Renovate's github-actions manager can't parse as a version, silently hiding the pinned action from update PRs. The comment (and this repo's own release tag for `@svelte-vitals/action`) now use a Renovate-parseable `action-vX.Y.Z` format instead. `ci upgrade` still recognizes and rewrites the old format from existing installs, even when the pinned commit is already current.

## 0.31.0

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

## 0.30.0

### Minor Changes

- 840121a: Add route-/file-scoped rule overrides via a new `overrides` option in `svelte-vitals.config.*` (also available as a Vite plugin option). Each entry scopes rule settings with `route` globs (matched against route ids) and/or `files` globs (matched against source paths — the way to target a `(group)` directory, since group segments are dropped from route ids): `overrides: [{ files: 'src/routes/(app)/**', rules: { seo: 'off' } }]` turns all SEO rules off for an auth-only route group, durably — routes added under the glob later are excluded too, unlike the snapshot-style suppressions file. Keys in an entry's `rules` may be rule ids or category names; values are `'off'` (the finding is removed entirely) or a severity. Applied in `analyzeProject`, so the CLI, MCP server, GitHub Action, and Vite build gate all honor it.

### Patch Changes

- Updated dependencies [840121a]
- Updated dependencies [840121a]
  - @svelte-vitals/core@0.27.0

## 0.29.0

### Minor Changes

- b10c26a: Add CORRECT006 (critical): flag orphan `$effect` calls that throw `effect_orphan` at runtime — a top-level `$effect` in a `.svelte.ts`/`.svelte.js` runes module or a `.svelte` `<script module>`, and a module-scope `new` of a class whose constructor creates a bare `$effect`. `.svelte.ts`/`.svelte.js` runes modules are now analyzed by the component-facts pipeline.
- e38ea4d: Add CORRECT007 (critical): flag Svelte lifecycle/context calls (`onMount`, `getContext`, `setContext`, …) that run outside component initialisation and throw `lifecycle_outside_component` at runtime — at module scope in runes modules and `<script module>`, in constructors of module-scope-instantiated classes, and inside SvelteKit load/action/endpoint handlers (the classic `getContext`-in-`load` trap).
- b0c2040: Add CORRECT008 (critical) and CORRECT009 (warning): flag browser-only globals (`window`, `document`, `localStorage`, …) read in server-executed code — module scope of runes modules and `<script module>`, SvelteKit load/handler/`init` bodies and file top levels (CORRECT008), and component instance-script top levels that run during SSR (CORRECT009). Recognises `browser`/`typeof` guards, respects same-file `export const ssr = false`, and never descends into `onMount`/`$effect`/function bodies.
- d6511a7: Add SEC003–005: SSR shared-state leak detection for SvelteKit server/universal route files. SEC003 (critical) flags load/action/endpoint handlers writing to imported module state; SEC004 (warning) flags module-scope `let`/`var` reassigned from functions in Kit server files; SEC005 (warning) flags server-side imports of `.svelte.ts` modules holding module-scope `$state`. Kit route/hooks files are now analyzed via a new `KitModuleFacts` channel.

### Patch Changes

- c4ef9d8: Fix `ci install`/`ci upgrade` to never pin `@svelte-vitals/action` to a commit SHA that isn't actually on `origin/main` yet. The pin is generated at build time from `git rev-parse HEAD`; if a local build runs before that commit is pushed (e.g. testing against a `pnpm link`ed checkout), the generated GitHub Actions workflow referenced an unresolvable action and every PR's CI job failed. The generator now falls back to the nearest ancestor commit that is on `origin/main` when HEAD itself isn't reachable there.
- 76701e0: Fix monorepo app detection (`discoverApps`, and `install --app`) to recognize a SvelteKit app that has no `svelte.config.{js,ts}` — current `sv create` output folds SvelteKit's adapter/compiler config directly into the `sveltekit()` plugin call in `vite.config.ts` and no longer emits a separate `svelte.config` file. Detection now also accepts a `package.json` declaring `@sveltejs/kit`, mirroring `detectProject`'s existing rule. Previously such an app was silently invisible to `svelte-vitals` (from a monorepo root) or `svelte-vitals install --app <dir>` (explicit `--app` failed with "not a SvelteKit app").
- Updated dependencies [b10c26a]
- Updated dependencies [e38ea4d]
- Updated dependencies [b0c2040]
- Updated dependencies [d6511a7]
- Updated dependencies [15f0b61]
  - @svelte-vitals/core@0.26.0

## 0.28.0

### Minor Changes

- 2cd25d8: `svelte-vitals install` now understands monorepos. The app-scoped targets — `vite-plugin`, `vite-hooks`, and `config-file` — resolve the SvelteKit app directory the same way the analyzer does: an explicit `--app apps/web` wins, a cwd that is itself an app is used as-is, one detected app is used automatically with a notice, several prompt a picker on a TTY, and non-interactive runs exit 2 asking for `--app`. The `@svelte-vitals/vite` auto-install also runs inside the chosen app (with the package manager still detected from the workspace root's lockfile). Root-scoped targets (MCP client configs, agent skills/rules, `ci-workflow`) keep writing at the current directory, which is their correct home in a monorepo.
- 28e92c0: `svelte-vitals --reporter html` and the vite live dashboard now share one renderer (core's new `renderAppShell`), so the two surfaces can't drift apart again. The static HTML report gets the dashboard's full UI — master/detail layout with a searchable, sortable route list, severity/category filters, dark mode, and the per-finding copy-to-clipboard AI Prompt — while staying fully self-contained and offline; the only difference is that the live-update machinery (SSE connection, `measured` refinement, the connection/analyzing indicators) is absent when there is no dev server behind the page. `@svelte-vitals/core` gains `renderAppShell`/`AppSnapshot`/`RouteBadge`/`APP_SCRIPT`/`APP_STYLE` exports; `buildHtmlDocument`/`formatHtmlReport` keep their signatures but emit the new document. The dashboard itself is unchanged, now served from the shared shell.

### Patch Changes

- Updated dependencies [28e92c0]
  - @svelte-vitals/core@0.25.0

## 0.27.0

### Minor Changes

- d243f01: `svelte-vitals install --client config-file` now auto-picks the best extension for the environment instead of always scaffolding `.mjs`: `.ts` (using `defineConfig` for real type-checking/autocomplete) when the current Node supports loading it natively, the project looks TypeScript-oriented (a `tsconfig.json` or `vite.config.ts` present), and `svelte-vitals` is a declared dependency (the `defineConfig` import resolves at load time, so npx-only projects keep getting the dependency-free default); otherwise the safe `.mjs`. Detecting whether a config file already exists now checks all three candidate extensions (`.mjs`/`.js`/`.ts`), not just `.mjs` — a project with an existing `svelte-vitals.config.ts` no longer gets a redundant `.mjs` created alongside it. `--force` always regenerates whichever file is already there, never switching its extension or module syntax (a `.js` config in a CommonJS project is regenerated as `module.exports`, not ESM).
- 0bb628d: `svelte-vitals install`'s interactive picker now groups targets by category — MCP server, Vite integration, Agent Skills & rules, CI (GitHub Actions), Config file — instead of one flat list, making it easier to tell what each of the ten targets is for. The GitHub Actions workflow (previously only available via the standalone `svelte-vitals ci install`) is now also a selectable `ci-workflow` target inside `install`, so CI can be set up in the same pass as the MCP server/Vite/skills instead of a separate command. `svelte-vitals ci install`/`ci upgrade` remain available standalone.
- f1cbfd0: `svelte-vitals install --client claude-skill` and `claude-skill-improve` now write the same generated skill content to three conventional locations at once — `.claude/skills/`, `.agents/skills/`, and `.cursor/skills/` — instead of just `.claude/skills/`. Claude Code, Codex, and Cursor all read the same frontmatter-driven `SKILL.md` convention (directory name decides the invocable command), so a project that picks `claude-skill`/`claude-skill-improve` now gets a working skill in all three tools with no extra action. `--force` and `--refresh` apply per-file, so a project with only the old single-path install gets the two new destinations created without disturbing the existing one. `cursor-rules` (`.cursor/rules/*.mdc`) is unchanged.

### Patch Changes

- 25efcde: Fix `svelte-vitals install --client config-file`, which was rejected with "unknown --client 'config-file'" despite being documented in `--help` and `svelte-vitals install --help` — the CLI argument parser's list of valid `--client` ids never included the config-file target.

## 0.26.0

### Minor Changes

- 7fb7d55: Add a `claude-skill-improve` install target: `svelte-vitals install --client claude-skill-improve` writes a second, read-only Claude Code skill (`.claude/skills/improve-svelte/SKILL.md`). Where the existing `claude-skill` target is the every-edit regression-check playbook, this new skill audits the whole codebase as a senior Svelte/SvelteKit engineer — using svelte-vitals' own scan as evidence — and writes prioritized, self-contained implementation plans under `plans/` for another agent (or cheaper model) to execute later; it never edits source itself. It reuses the same rule-catalog generator the existing skill already renders, so every rule's canonical fix is inlined with no network fetch required. Supports `--force`/`--refresh` like the other agent targets.

## 0.25.0

### Minor Changes

- 4ebb756: Add `svelte-vitals ci upgrade`: rewrites only the pinned `@svelte-vitals/action` reference line(s) in an existing generated workflow to the pin bundled with the CLI, leaving everything else (other pins like `actions/checkout`, custom triggers/steps) untouched. Use `ci install --force` if you want to regenerate the whole file instead.
- ab55482: `install --refresh` regenerates whichever generated agent instruction files (`claude-skill`, `cursor-rules`) already exist on disk with the current rule set, without needing to remember which `--client` ids were originally installed. It never creates a file that isn't already there, ignores `--scope`/`--yes`/`--force`, and cannot be combined with `--client`.
- f14fc4e: Add a `config-file` install target: `svelte-vitals install --client config-file` scaffolds `svelte-vitals.config.mjs` with every option commented out. Previously the only way to adopt a config file was to hand-write it from the docs example — `install` already generates the other four onboarding artifacts (MCP client config, Vite plugin/hooks wiring, agent skill/rules files) but left the config file out of that flow. Supports `--force` to regenerate.
- 9802586: Add a `svelte-vitals-suppressions.json` file: `--update-suppressions` records every currently-penalized finding once (a persistent adoption ramp, unlike the transient `--baseline <ref>` git-ref comparison), and the file is then applied automatically on every run — after `--diff`/`--staged` and `--baseline` — so gating (`--fail-on`, `--min-health`) can be turned on for an existing project without first fixing its whole backlog. `--no-suppressions` disables it for one run.

### Patch Changes

- 43be9f2: `analyzeProject` accepts an optional `parseCache` (exported as `ParseCache`) that lets a caller re-analyzing the same project repeatedly reuse read+parse results across calls instead of starting fresh each time. The vite dev dashboard now keeps one `ParseCache` alive for the lifetime of the dev server and invalidates only the entry for the file that actually changed on each debounced re-analysis, so saving an unrelated file no longer re-reads and re-parses every route and layout in the project.
- 58ccebc: CLI mascot: fix the ecstatic (100/100) face's mouth being off-center under the eyes — switched to the same 4-column mouth width the happy face already centers correctly (a 5-column mouth can never land exactly on the eyes' midpoint).
- Updated dependencies [fda64dd]
- Updated dependencies [bf6932d]
  - @svelte-vitals/core@0.24.0

## 0.24.0

### Minor Changes

- ca6d1af: Add a small mascot to the CLI's interactive terminal output: it replaces the analysis spinner with an idle loop, then reacts to the Health-score reveal (a perfect 100 gets a confetti bonus). A minimal, single-color line-art face in Svelte's brand orange, shown on terminals 20+ columns wide. Disable with `--no-animation`, same as the existing score-reveal animation.
- 085c622: Give the CLI's mascot a speech bubble: a random greeting line at startup, and a reaction line matching the Health-score band at the score reveal (on terminals wide enough for both, 55+ columns). Falls back to the mascot alone on narrower terminals, same as before. The Health-score reveal's pulse waveform is now colored in the same Svelte orange as the mascot — dim while counting, solid once the score settles.
- 08aa27e: Remove the `--json` and `--fail-on-warning` CLI flags. Both were pure aliases for `--reporter=json` and `--fail-on=warning` respectively — use those instead. No deprecation period (pre-1.0).
- 5d9f0d1: Live dashboard: `svelteVitals()`'s `ui` option now defaults to `true` — the dashboard at `/__svelte-vitals/` is on during `vite dev` unless you pass `ui: false`. `svelteVitalsHandle` no longer prints findings to the terminal (the dashboard supersedes that output); it still feeds the dashboard's per-route accuracy when enabled.

  CLI: the `install` wizard's `vite-dev-overlay` target is renamed `vite-hooks`, with copy describing its real effect (dashboard accuracy) instead of terminal warnings.

### Patch Changes

- c2ee668: Live dashboard: replace the plain bolt-glyph brand mark with the same wordmark used on the docs site, for visual consistency.

  CLI mascot: give the `happy`/`ecstatic` reaction faces a cleaner rounded-bracket smile (`╰──╯`/`╰───╯`) instead of a repeated `◡` arc, which read as a wavy scallop rather than one smile.

- 7da8bb7: Fix `--no-color` and `--no-animation`, which silently had no effect regardless of whether they were passed — the CLI's argument parser (`mri`) auto-negates `--no-X` flags into `{X: false}`, not a `'no-X'` key, so the code reading `argv['no-color']`/`argv['no-animation']` was always reading `undefined`.

## 0.23.0

### Minor Changes

- 7acad5a: Console output now groups findings by rule and caps what's shown by default (top 5 rules per severity, the Passed section collapsed to a count, `--by-route` capped to the worst 10 routes) — pass `--verbose` for the old uncapped listing. The Health score also gets a short pulse-line reveal animation on an interactive terminal (disable with `--no-animation`).

### Patch Changes

- Updated dependencies [7acad5a]
  - @svelte-vitals/core@0.23.0

## 0.22.1

### Patch Changes

- 2652572: `ci install`'s generated workflow now pins `actions/checkout` to a commit SHA with a same-line version comment (`actions/checkout@<sha> # v7.0.0`), matching this repo's own convention, instead of a floating `@v4` tag.
- Updated dependencies [2652572]
  - @svelte-vitals/core@0.22.1

## 0.22.0

### Minor Changes

- d9efc77: `svelte-vitals ci install` now scaffolds a short workflow that calls the new `@svelte-vitals/action` GitHub Action instead of generating a ~60-line inline template. The generated workflow no longer includes a `setup-node` step, a duplicate scan pass, or an inline sticky-comment script — the Action owns annotations, the job summary, and the sticky PR comment internally. The Action reference is pinned to a commit SHA with a version comment, matching this repo's own pinning convention. Already-installed workflows are untouched until `ci install --force` is re-run.

## 0.21.0

### Minor Changes

- f0af627: Surface the resolved `@svelte-vitals/core` version so it's possible to tell whether the CLI and the Vite dev overlay are running the same rule engine. `svelte-vitals --version` now prints `<cli version> (core <core version>)`, and the dev overlay's dashboard footer (`/__svelte-vitals/`) shows `core v<version>` alongside its own version. `svelte-vitals` and `@svelte-vitals/vite` are versioned independently and can end up depending on different `@svelte-vitals/core` releases (e.g. a package-manager cooldown like pnpm's `minimumReleaseAge` resolving `@latest` down to an older release) — previously there was no way to notice this without diffing lockfiles, so the two surfaces could silently disagree on findings. See the "Version drift" section in the dev overlay docs.

### Patch Changes

- ea90a6d: `svelte-vitals install` now logs the actually-resolved `@svelte-vitals/vite` version after auto-installing it (e.g. `installed @svelte-vitals/vite@0.11.1`), so a lockfile/registry cooldown (e.g. pnpm's `minimumReleaseAge`) silently resolving the install to an older release than expected is visible instead of hidden.
- Updated dependencies [7e3b423]
- Updated dependencies [f0af627]
  - @svelte-vitals/core@0.22.0

## 0.20.0

### Minor Changes

- fa0bd8a: Add `claude-skill` and `cursor-rules` targets to `svelte-vitals install`, generating a Claude Code skill (`.claude/skills/svelte-vitals/SKILL.md`) and a Cursor rules file (`.cursor/rules/svelte-vitals.mdc`) from the current rule set (ids, titles, severities, and rationale grouped by category) so an agent has the rule knowledge and a run playbook before it writes code. Unlike the Vite targets, these files are fully regenerated, so `--force` overwrites them with a fresh copy.
- afd31ce: Add `--baseline <ref>` to report only findings newly introduced compared to a git ref (e.g. `--baseline origin/main`), unlike `--diff`/`--staged` which scope by changed file but still surface pre-existing findings in those files. Combine with `--diff origin/main --baseline origin/main` for a PR gate that fails only on issues the change actually introduced.
- 8dc631c: Add a `--reporter md` Markdown summary reporter (Health score, per-category scores, severity counts, and a findings table) and a `svelte-vitals ci install` command that scaffolds a GitHub Actions workflow gating pull requests on newly introduced findings — inline annotations, a job summary, and a sticky PR comment, using `--diff`/`--baseline`/`--reporter github`/`--reporter md` under the hood.
- d9cb3ba: Add `--category <cats>` to restrict analysis to rules in the given categories (intersects with `--rules`/`--ignore`/config-file selection), and `--score` to print only the combined Health score to stdout, suppressing reporter output — handy for shell prompts or scripts that just want the number, especially combined with `--min-health` for gating.
- 44c0384: Running `npx svelte-vitals` at a monorepo root with no path argument no longer dead-ends on "No SvelteKit project found": it detects SvelteKit apps underneath and either analyzes the only one found (with a stderr notice) or, in an interactive terminal, offers a single-select prompt to pick one. Non-interactive environments (CI, agents) still never prompt — they get exit `2` with the detected app list and a hint to pass a path explicitly. Passing an explicit path always skips detection, so existing invocations are unaffected.

### Patch Changes

- Updated dependencies [8dc631c]
  - @svelte-vitals/core@0.21.0

## 0.19.0

### Minor Changes

- 94ea510: Load `svelte-vitals.config.{mjs,js,ts}` from the analyzed directory (flags > config file > defaults, per field) and add `--weights` (e.g. `--weights seo=2,performance=1`) plus a `weights` argument on the MCP analyze tool. `.ts` configs work unflagged on Node 22.18+/23.6+; on older Node the CLI explains the upgrade / `--experimental-strip-types` / rename-to-`.mjs` options.
- 7f1697d: Add CORRECT005: flag mutation of a non-`$bindable` prop destructured from `$props()` (member writes, `delete`, or a mutating method call like `.push()`). Plain reassignment of the prop itself is not flagged — Svelte's docs explicitly sanction that pattern for ephemeral state; only mutation is prohibited. Catches a class of bug the compiler never reports: mutating a plain-object prop is a silent no-op, and mutating a reactive-state-proxy prop only warns at runtime if that code path is exercised.
- 3b33e4c: Raise the supported Node.js floor from 18.20.8 (EOL) to >=22.13.0 — the oldest maintained LTS line the pinned pnpm can run on. CI now exercises Node 22 (floor), 24, and 26.

### Patch Changes

- 18b11af: Fix CORRECT001 (keyed each block): stop flagging itemless `{#each}` blocks (the "render N times" pattern, e.g. a chess board) — there is no item identity to key on, so this was a false positive on an officially documented Svelte pattern. Also corrected the rule's rationale text, which described the unkeyed mechanism backwards.
- e476a2e: Deduplicate `collectComponentFacts` into `@svelte-vitals/core`; behavior is unchanged.
- 0be8d49: Fix `--diff`/`--staged` silently reporting zero findings when the analyzed project is not at the git repository root (monorepos): git paths are now resolved relative to the analyzed directory.
- b1f85ba: Detect Open Graph (`og:description`, `og:url`), `twitter:card`, and JSON-LD tags emitted by `svelte-meta-tags` (`MetaTags` / `JsonLd`) in static mode. Inline `openGraph` / `twitter` object literals are now introspected key-by-key, non-literal configs fall back to broad coverage, and the `JsonLd` component is recognized — resolving SEO008/011/012/013 false positives (#91). The same `openGraph`/`twitter` introspection applies to `svelte-seo`.
- 86aa6d6: Parse each source file at most once per static-mode run: shared layouts and components imported by many routes were previously re-parsed per route.
- 6b2d0a7: Fix PERF010 (namespace import) rationale: it previously claimed a namespace import always defeats tree-shaking, which over-states the real behavior — bundlers like Rollup/Vite do tree-shake statically-accessed namespace imports. The message now accurately describes when tree-shaking breaks (the namespace object escapes or is accessed dynamically). No detection or severity change.
- 4513f97: Fix a false-positive/false-negative source shared by CORRECT004 (unmutated `$state`) and CORRECT005 (mutated non-bindable prop): both matched writes by identifier name alone, so a local binding that reused a tracked `$state`/prop name — a function parameter, a block-scoped `let`/`const` redeclaration, a `for`/`for-of`/`for-in` loop variable, a `catch` clause's parameter, or an `{#each ... as x}` loop variable — was misattributed as a write to the outer binding. CORRECT005 now correctly skips flagging a mutation of such a shadowing local instead of raising a false positive; CORRECT004 now correctly still flags a `$state` as constable when only a shadowing local was ever written, instead of a false negative. `{#snippet}`/`{:then}`/`{:catch}` bindings are not yet tracked — a known, documented remaining gap.
- Updated dependencies [18b11af]
- Updated dependencies [7f1697d]
- Updated dependencies [e476a2e]
- Updated dependencies [6b2d0a7]
- Updated dependencies [3b33e4c]
- Updated dependencies [4513f97]
  - @svelte-vitals/core@0.20.0

## 0.18.0

### Minor Changes

- 19e304c: Add an inline `svelte-vitals-disable-next-line` comment to suppress a specific component-scoped rule's finding on the following line (`// ...` in `<script>`, `<!-- ... -->` in markup) — a targeted escape hatch for intentional patterns a rule can't infer statically, such as a mount-only `$effect` used to avoid a hydration mismatch. Covers CORRECT001–004, SEC001–002, ARCH001–002, and PERF009–010. Fixes #92.
- c16e7f9: `npx svelte-vitals install` can now also set up `@svelte-vitals/vite`: `--client vite-plugin` registers the build-mode plugin in `vite.config.{ts,js,mjs}`, and `--client vite-dev-overlay` wires the dev-overlay hook into `src/hooks.server.{ts,js}`. Both use a `magicast` codemod that only edits a file whose shape it confidently recognizes — anything else is left untouched and a snippet is printed instead. When either target is written and `@svelte-vitals/vite` isn't already a dependency, it's installed automatically via the detected package manager. `--force` does not apply to these two targets — an existing registration is always left as-is.

### Patch Changes

- 2f94444: Internal refactor: component-facts source parsing (`parseComponentFacts` and its shared AST utilities) moved to `@svelte-vitals/core` so `@svelte-vitals/vite` can reuse it. No user-facing behavior change.
- Updated dependencies [19e304c]
- Updated dependencies [2f94444]
  - @svelte-vitals/core@0.19.0

## 0.17.0

### Minor Changes

- a328974: Add an interactive `svelte-vitals install` command that sets up the svelte-vitals
  MCP server for Claude Code, Cursor, and Codex. It merges into your existing client
  config without touching other servers, prompts for the clients and scope
  (project/global) interactively, and supports `--client`, `--scope`, `--yes`,
  `--dry-run`, and `--force` for non-interactive use.
- 32712e2: Rich console output: the default `console` reporter now colorizes the Health/category
  scores, severity sections, and pass/fail markers, and shows an "Analyzing…" spinner
  during the scan. All of it auto-disables under `NO_COLOR`, a non-TTY stdout, a
  non-`console` reporter, or `--no-color` (and honors `FORCE_COLOR`). Color is an
  injected `Palette` (identity by default), so `@svelte-vitals/core` stays
  dependency-free and other reporters are unchanged.
- 54c77d8: Add **CORRECT003 (effect used as onMount)** — the Correctness/reactivity slice of
  #69. Flags an `$effect`/`$effect.pre` whose non-empty body reads no reactive value
  (no `$state`/`$derived`/`$props`, no store subscription, no bare function call), so
  it never re-runs and should be `onMount`. Reported under `correctness` (warning).
  `EffectFact` gains `mountOnly`.
- bc6fa86: Add **CORRECT004 (unmutated $state)** — a Correctness/reactivity rule from #69.
  Flags a `let x = $state(...)`that is never written or escaped anywhere in the
  component (no reassignment, member/method mutation, bind, call-arg, or
  component-prop pass), so its reactivity is unused — use`const`(or`$state.raw`if only reassigned wholesale). Reported under`correctness`(info).`ComponentFacts`gains`constableStates`.

### Patch Changes

- Updated dependencies [32712e2]
- Updated dependencies [54c77d8]
- Updated dependencies [bc6fa86]
  - @svelte-vitals/core@0.18.0

## 0.16.0

### Minor Changes

- 90e3e7e: Add an **Architecture** category — the third "Svelte Doctor" code-health category,
  reusing the component-body scan (CLI/static mode). Deterministic, high-precision
  size metrics that flag bloated "god components":

  - **ARCH001** Component size: flags a `.svelte` file over 400 lines (info).
  - **ARCH002** Prop count: flags a component destructuring more than 10 props from
    `$props()` (info).

  `ComponentFacts` gains `loc` and `propCount`; the console reporter shows an
  Architecture score line.

- 32698e0: Add **PERF009 (heavy dependency import)** — the Bundle slice of #69. Flags an
  `import` from a well-known heavy / non-tree-shakeable package (`lodash`, `moment`),
  matched by exact specifier so subpath imports like `lodash/debounce` pass.
  Reported under the `performance` category (info). `ComponentFacts` gains `imports`
  (module specifiers from the instance + module scripts).
- 382c397: Add **PERF010 (namespace import)** — the remaining Bundle slice of #69. Flags a
  value `import * as X from '<bare package>'`, which keeps the whole module in the
  bundle and defeats tree-shaking; named imports are preferred. Type-only and
  non-bare (relative / `$lib` / `$app` / `#…`) namespace imports are not flagged.
  Reported under `performance` (info). `ComponentFacts` gains `namespaceImports`.
- 0441cbb: Add `--diff` and `--staged` to scope findings to changed files (#69) — run
  svelte-vitals as a pre-commit hook or PR check that gates only what just changed:

  - `--staged` — report only findings in files staged for commit.
  - `--diff [ref]` — report only findings in files changed vs `ref` (default
    `HEAD`; e.g. `--diff main` for branch changes).

  Findings are filtered to those located in the changed files, then flow through
  scoring, the reporters, and the `--fail-on` / `--min-health` gates. If git can't
  answer (not a repo / unavailable), it warns and analyzes everything.

### Patch Changes

- Updated dependencies [90e3e7e]
- Updated dependencies [32698e0]
- Updated dependencies [382c397]
  - @svelte-vitals/core@0.17.0

## 0.15.0

### Minor Changes

- 4dc7773: Add a **Correctness** category — the first analysis of Svelte component bodies
  (not just `<head>`), broadening svelte-vitals toward a deterministic, agent-native
  code-health scanner. A new static (CLI) scan reads every `.svelte` under `src/`
  into a component-facts channel and adds two rules:

  - **CORRECT001** Keyed each block: flags an `{#each}` with no key (reordering an
    unkeyed list destroys/recreates DOM and loses element state).
  - **CORRECT002** Effect used to derive state: flags an `$effect` whose body only
    assigns to `$state` — the "useEffect → $effect" anti-pattern; use `$derived`.

  Correctness findings are scored per source file and surface under the new
  `correctness` category in the Health report. (CLI/static mode only.)

- d173e44: Resolve SvelteKit layout breakouts in static (CLI) mode (#12). `+page@.svelte` /
  `+page@segment.svelte` pages are now enumerated (previously skipped entirely),
  and the layout chain honors `+page@` / `+layout@` resets — so a route that breaks
  out inherits the correct layouts instead of the full ancestor chain. The route
  URL is unchanged (the `@segment` only affects layout inheritance).
- 7cabf35: Add a **Security** category — the second "Svelte Doctor" code-health category,
  reusing the component-body scan (CLI/static mode):

  - **SEC001** Raw HTML render: flags `{@html …}` (an unescaped-HTML XSS surface;
    sanitize the value).
  - **SEC002** javascript: URL: flags a literal `javascript:` URL in an
    `href`/`src`/`action`/`formaction` attribute.

  The component-rule factory is now shared between the Correctness and Security
  categories, and the console reporter shows a Security score line.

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

## 0.14.0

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

## 0.13.0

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

- Updated dependencies [67a5a0e]
- Updated dependencies [0fbc25d]
- Updated dependencies [069e0db]
- Updated dependencies [8aeeabb]
  - @svelte-vitals/core@0.14.0

## 0.12.0

### Minor Changes

- e627343: Add six SEO checks decidable from the resolved `<head>` and project facts: SEO010 surfaces a
  route set to `noindex` (verify intentional), SEO011 Twitter Card, SEO012 Open Graph description,
  SEO013 Open Graph URL, SEO014 viewport, and SEO015 (robots.txt should reference your sitemap).
  SEO010 only fires on a statically-resolvable `noindex`/`none` (never a dynamic value); robots/
  viewport tags placed in `app.html` are covered in plugin/rendered mode.

### Patch Changes

- Updated dependencies [e627343]
  - @svelte-vitals/core@0.13.0

## 0.11.0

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

## 0.10.0

### Minor Changes

- e6ee630: Add a visual HTML report: `svelte-vitals --reporter html` writes a self-contained,
  styled HTML page (Health score, per-category and per-route scores, findings with
  fixes) you can open in a browser. Output path defaults to `svelte-vitals-report.html`;
  override with `--out-file <path>` or `--out-file -` for stdout. The core gains
  `buildHtmlDocument` / `formatHtmlReport` for reuse by other surfaces.

### Patch Changes

- Updated dependencies [e6ee630]
  - @svelte-vitals/core@0.11.0

## 0.9.1

### Patch Changes

- 0555127: Add a documentation site (Starlight, bilingual en/ja) at
  https://oekazuma.github.io/svelte-vitals/ with rule references and guides, and point every
  finding's `docsUrl` (and the SARIF `informationUri`) at it — previously these linked to an
  unpublished domain. Rule doc slugs are lowercased (e.g. `/rules/seo001`).
- Updated dependencies [0555127]
  - @svelte-vitals/core@0.10.1

## 0.9.0

### Minor Changes

- d86ced5: **Remove the Accessibility (a11y) category.** svelte-vitals now focuses on SEO and
  Performance; accessibility is well covered by the Svelte compiler, eslint-plugin-svelte,
  and axe. This removes the a11y collector (the aggregated Svelte `a11y_*` compiler
  warnings), the `a11y` category from the score/Health breakdown and reporters, and the
  `--ignore a11y_*` / allow-list a11y handling. `Category` is now `'seo' | 'performance'`,
  and the Health score averages SEO + Performance. **Breaking:** a11y findings and the
  `categories.a11y` entry no longer appear in any reporter or the MCP `analyze` output.

### Patch Changes

- Updated dependencies [d86ced5]
  - @svelte-vitals/core@0.10.0

## 0.8.0

### Minor Changes

- 31904f9: Add the combined **Health Report** (#10): a single weighted Health score across the
  SEO, Performance, and Accessibility categories (equal weights by default, overridable
  via `Config.weights`), surfaced as the headline in the console/agent reporters and the
  MCP `analyze` output, with an optional `--min-health <0-100>` CI gate.

  **Breaking (JSON report):** the top-level `score` is now the combined Health score (it
  was the SEO score); the top-level `scoreModel` is removed; a `weights` field is added.
  Per-category scores remain under `categories` (e.g. `categories.seo.score` /
  `categories.seo.scoreModel`).

### Patch Changes

- Updated dependencies [31904f9]
  - @svelte-vitals/core@0.9.0

## 0.7.0

### Minor Changes

- a7bc1e6: Add the Accessibility category (v0.5, #10): aggregates the Svelte compiler's `a11y_*`
  warnings (e.g. `a11y_missing_attribute`, `a11y_label_has_associated_control`) into the
  report as a scored `a11y` category, reusing the Performance v0.4 multi-category
  foundation. Findings use the Svelte code as the rule id and link to Svelte's docs;
  `--ignore <a11y_code>` disables a specific code. Per-file compile results are cached, and
  a file that fails to compile is skipped rather than failing the run.

## 0.6.0

### Minor Changes

- 2857e16: Add the Performance category (v0.4, #10): static `<img>` checks — **PERF001** (missing
  `width`/`height`, CLS risk; warning) and **PERF002** (missing `loading` attribute; info
  advisory) — with dynamically-bound attributes counting as present. Introduces the
  multi-category foundation: `Result.category`/`line`, the `ImageInfo`/`ResolvedImages` IR,
  `RuleContext.images`, `imageRule`, `scoresByCategory`, and category-aware reporters
  (per-category scores; JSON `categories` map). Existing SEO findings, scores, and output
  are unchanged.

### Patch Changes

- Updated dependencies [2857e16]
  - @svelte-vitals/core@0.8.0

## 0.5.2

### Patch Changes

- 337c29d: Slice 1 polish (#13): capture the imported name from string-literal import
  specifiers (`import { 'a-b' as c }`) instead of falling back to the local alias,
  and warn instead of silently defaulting when `--treat-dynamic-as` or `--fail-on`
  gets an unknown value. Adds direct unit coverage for `attrValueOf` and for
  component detection inside `{#if}` branches.

## 0.5.1

### Patch Changes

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

- Updated dependencies [6f3aeec]
  - @svelte-vitals/core@0.7.0

## 0.5.0

### Minor Changes

- 396a783: Add `@svelte-vitals/mcp`, a Model Context Protocol server exposing `analyze` and `explain_rule` tools over stdio (#24). Core gains `buildJsonReport`, `explainRule`, `RuleInfo`, and `docsUrlFor`; the JSON report's per-finding objects now include `docsUrl`; the CLI gains `analyzeProject` for reuse.

### Patch Changes

- Updated dependencies [396a783]
  - @svelte-vitals/core@0.6.0

## 0.4.0

### Minor Changes

- 762d4d1: Add SARIF 2.1.0 (`--reporter sarif`) and GitHub Actions workflow-command (`--reporter github`) reporters. The `github` reporter is auto-selected under GitHub Actions for inline PR annotations; SARIF can be uploaded to GitHub code scanning.

### Patch Changes

- Updated dependencies [762d4d1]
  - @svelte-vitals/core@0.5.0

## 0.3.0

### Minor Changes

- e60d033: Agent-native output. Every rule now carries a structured `fix` (instruction + snippet), surfaced in the JSON report and in a new `--reporter agent` Markdown remediation document built for handing findings to an AI coding agent. The CLI auto-selects the agent reporter when run under a known AI-agent harness (`CLAUDECODE`), overridable via `SVELTE_VITALS_REPORTER` or `--reporter`.

### Patch Changes

- eb97f09: Agent reporter polish: an invalid `--reporter <value>` now fails fast with exit 2 instead of silently falling back to auto-detection; the agent Markdown report orders findings most-severe-first (critical-bearing files first, severity-sorted within each file) and tells the agent to prioritize critical issues; tag-like tokens (`<title>`, `<meta …>`, `<svelte:head>`) in the agent report are wrapped in inline code so Markdown renderers no longer strip them; rule `fix` templates are now copied per finding rather than shared by reference; and when the agent reporter is auto-selected from the environment (not requested explicitly), a one-line hint is printed to stderr explaining how to override.
- Updated dependencies [eb97f09]
- Updated dependencies [e60d033]
  - @svelte-vitals/core@0.4.0

## 0.2.1

### Patch Changes

- Updated dependencies [fcb0494]
  - @svelte-vitals/core@0.3.0

## 0.2.0

### Minor Changes

- 08b6d74: Static-mode finishing: scored SEO report.

  - New rules SEO002–SEO009 (description, canonical, og:image, og:title, robots.txt, sitemap.xml, JSON-LD, `<html lang>`).
  - Scoring model (§12): per-route scores, route average, site penalty, and a critical cap, surfaced in the console header and JSON.
  - JSON reporter (`--json` / `--reporter json`) and `--by-route` per-route tree.
  - New flags: `--fail-on`/`--fail-on-warning`, `--rules`/`--ignore`. `treatDynamicAs: 'warn'` now reports dynamic values as warnings.

### Patch Changes

- Updated dependencies [08b6d74]
  - @svelte-vitals/core@0.2.0

## 0.1.0

### Minor Changes

- e3228ca: Detection layers 2–4: resolve head metadata set via components, not just literal `<svelte:head>`.

  - Built-in adapters for `svelte-meta-tags` (`MetaTags`) and `svelte-seo`.
  - Transitive resolution of custom `src/` components (depth-limited, cycle-guarded).
  - `--meta-components` flag to declare opaque meta components, plus `--treat-dynamic-as` and `--route` flags.
  - Components recognized as meta sources suppress false "missing" verdicts; unknown components do not.

### Patch Changes

- Updated dependencies [e3228ca]
  - @svelte-vitals/core@0.1.0

## 0.0.1

### Patch Changes

- 4786248: Initial release: the static-mode SEO foundation.

  - `npx svelte-vitals` scans a SvelteKit project and checks `<title>` presence (SEO001) by statically parsing `<svelte:head>` with `svelte/compiler`, resolving the full layout chain (`+layout.svelte` → … → `+page.svelte`).
  - Two-axis detection (presence × value): a dynamic title such as `<title>{data.title}</title>` is recognized and never reported as missing; it passes with a `↯` marker. Only genuinely missing or empty metadata is flagged.
  - Runtime-agnostic `@svelte-vitals/core` (types, rule engine, reporter) with a `Runtime` I/O abstraction, plus a Node adapter in the CLI. Exit codes: `0` ok, `1` critical finding, `2` execution error.

- Updated dependencies [4786248]
  - @svelte-vitals/core@0.0.1
