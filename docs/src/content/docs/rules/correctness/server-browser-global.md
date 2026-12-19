---
title: correctness/server-browser-global · Browser global in server module code
description: Reads of window, document or localStorage in code the server runs (module scope, a load, an action, an endpoint or a hook) fail or behave differently on the server.
---

**Severity:** critical, or warning for some reads of a `navigator` member (see below) · **Category:** correctness

## What it checks

Flags reads of browser-only globals (`window`, `document`, `localStorage`, `sessionStorage`, `navigator`, `location`, `history`, `screen`, `matchMedia`, `requestAnimationFrame`, `cancelAnimationFrame`, `IntersectionObserver`, `ResizeObserver`, `MutationObserver`, `alert`, `confirm`, `prompt`) in code that always runs on the server:

- module scope of a `.svelte.ts`/`.svelte.js` runes module or a `.svelte` `<script module>` block (runs when the module is imported on the server), and
- SvelteKit route and hooks files: top level, `load`/action/endpoint handler bodies, and the `init` hook (run at import, on every request, or at server startup). A handler, the `actions` object or the `init` hook exported as a name bound at the top level of the same file (`export const GET = handler`), and an action given by such a name (`{ default: save }`), count too; an imported name is not followed.

Not flagged:

- Code guarded by `browser` from `$app/environment` (or SvelteKit 3's `$app/env`; aliases included) or a `typeof` check such as `typeof window !== 'undefined'` or `typeof matchMedia === 'function'` (early-return guards included). A `typeof` check on `navigator` or `sessionStorage` is no guard: Node defines `navigator` (and, from version 25, `sessionStorage`), so the code it guards still runs on the server. Right of `typeof G === 'undefined' ||` with any other `G`, only `G` itself counts as guarded (`typeof localStorage === 'undefined' || localStorage.getItem('t')`), since a server may define `G` too, unless `G` is `window` or `document`.
- Code inside `onMount`, `$effect`, or ordinary functions, since none of them run at module evaluation.
- A bare `typeof window`, which never throws.
- Names you imported or declared yourself (`const document = …`), a snippet at the top level of a component's template (`{#snippet history()}`) included. From `<script module>`, only a snippet that reads nothing from `<script>` but its imports, and no store, counts: the compiler moves only that kind to module scope.
- Closures nested inside handlers, typically client callbacks.
- A handler exported as the result of a call rather than as a function: the functions passed to the call are not read as handlers. The exception is `export const handle = sequence(…)`, with `sequence` from `@sveltejs/kit/hooks`: a function written in the call or declared at the top level of the same file is read as a handler, in a nested `sequence(…)` too; one that is imported or returned by another call is not. A function passed to `query`, `command`, `form` or `prerender` from `$app/server` is read as a handler too.
- Universal `+page.ts`/`+layout.ts` files that SvelteKit (2.21 or later) never imports on the server. It reads the page options from the source of the file and the server file beside it, then of the layouts above. When the nearest `ssr` export is `false`, it skips the import, even if a page under a layout turns SSR back on. Every `ssr`, `csr`, `prerender`, `trailingSlash`, `config` and `entries` export in the files up to that point must be a bare literal. With `ssr = dev`, `ssr = false as const` or a `config` object, SvelteKit imports the universal file there on the server, and those below that find no nearer `ssr` export, so their module scope is checked.
- The `load` functions of other universal `+page.ts`/`+layout.ts` files whose route never renders on the server (their module scope is still checked). A route never renders on the server when the nearest `ssr` export, looking first at the page's own `+page` files and then up its layout chain (following `+page@`/`+layout@` resets), is `ssr = false`. With `kit.router.type: 'hash'` in `svelte.config.js`, or `router.type: 'hash'` in the options passed to `sveltekit()` in the Vite config, no route renders on the server. `ssr = dev` (with `dev` from `$app/environment` or SvelteKit 3's `$app/env`) counts as `false`, its value in every production build; an `ssr` exported as anything else counts as turning SSR back on. Where a node's universal module (`+page.ts`/`+layout.ts`) and its server module both export it, the universal one wins, as in SvelteKit. A layout qualifies only when every page under it does, and the root layout only when it exports `ssr = false` itself.

Server files (`+page.server.ts`, `+server.ts`, `hooks.server.ts`, `*.remote.ts`) and runes modules are still checked, even when they export `ssr = false`: SvelteKit always imports a server file on the server, and runs its `load` and actions there.

## Why it matters

`window`, `document` and most of the other globals listed above do not exist in Node, so reading one throws `ReferenceError: window is not defined`, which the compiler never warns about. Unless the error is caught:

- A module-scope read in a `+page.ts`, `+layout.ts`, `+page.server.ts`, `+layout.server.ts` or `+server.ts` file (or its `.js` form) usually fails `vite build`, which imports those files to read their exports.
- A module-scope read in a runes module or a `<script module>` block fails every request that renders a component using it, and the build when the page is prerendered. When one of the files above or `hooks.server.ts` imports it, it fails as a module-scope read there would.
- A read in a `load`, action, endpoint or `handle` hook fails every request that runs it.
- A read at the top level of `hooks.server.ts` or in its `init` hook stops a production server from starting. It fails the build of an app that prerenders a page.

Node does define `navigator` and, in recent versions, `localStorage` and `sessionStorage`, but not as a browser does: `navigator` describes the server, and `sessionStorage` is one in-memory store per process (and per worker thread), so visitors share it. `localStorage` is unusable unless Node runs with `--localstorage-file`, and how it fails without the flag differs between Node versions; with the flag, every visitor shares one store.

A read of a `navigator` member that Node 24 defines (`hardwareConcurrency`, `language`, `languages`, `locks`, `platform` or `userAgent`) does not throw: it returns the value for the server, not for the visitor. A read of any other member, such as `onLine`, `share` or `serviceWorker`, does not throw either: the member is `undefined` on Node. Either read is reported as a warning when its value is used up where it is read:

- compared (`navigator.language === 'en'`, `navigator.onLine === false`), negated with `!` (`!navigator.onLine`), or tested (`if (navigator.share)`, `while`, `for`, a ternary's test, `switch`)
- for `language`, `platform` or `userAgent`, turned into a boolean or a number by `includes`, `startsWith`, `endsWith`, `indexOf` or `lastIndexOf`, optionally after `toLowerCase`, `toUpperCase`, `trim`, `slice` or `substring`, as in `navigator.userAgent.includes('Mac')`

Such a read can still steer the code wrong, so it is not dropped. On the server, code that reads a member Node lacks always takes the branch for a missing value: `!navigator.onLine` reads as offline on every server render. If that branch throws (`if (!navigator.serviceWorker) throw new Error('unsupported')`), it throws on every server render, and the read is still reported as a warning.

A value that is stored, returned or passed on stays critical, because it can reach code that throws on the server's value. `navigator.userAgent.match(/Chrome\/(\d+)/)[1]` throws on Node, where the match is `null`, and so does `const ua = navigator.userAgent` followed by `ua.match(/Chrome\/(\d+)/)[1]`. Some of these never throw, such as `const ua = navigator.userAgent` used only with `includes`; they stay critical all the same. So does a member Node lacks that is dereferenced or called, which throws a `TypeError` there (`navigator.clipboard.writeText('x')`, `navigator.vendor.includes('Apple')`); through `?.` it does not throw (`navigator.clipboard?.writeText('x')`), and it stays critical all the same. So do a computed member, destructuring `navigator`, and a member that is written to (`navigator.userAgent = 'x'` throws in a module).

## How to fix

```ts +page.ts
export function load() {
  const stored = localStorage.getItem('filters'); // ❌ fails on the server

  return {};
}
```

Move the browser access to the client side, into `onMount`, which never runs on the server:

```svelte +page.svelte
<script>
  import { onMount } from 'svelte';

  let stored = $state(null);
  onMount(() => {
    stored = localStorage.getItem('filters'); // ✅ onMount never runs on the server
  });
</script>
```

Or guard it explicitly:

```ts
import { browser } from '$app/environment';

const stored = browser ? localStorage.getItem('filters') : null; // ✅
```

## Mode differences

None. This rule reads source, the same `.svelte` and `.ts` files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

Silence a single occurrence with `// svelte-vitals-disable-next-line correctness/server-browser-global` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/server-browser-global': 'off'
  }
};
```
