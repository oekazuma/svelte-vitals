---
title: correctness/base-path-navigation · Root-relative navigation under a base path
description: 'A hardcoded root-relative link resolves against the domain root, not paths.base, so under a base path it lands outside the app and 404s in production.'
---

**Severity:** warning · **Category:** correctness

## What it checks

Only projects that configure a base path are checked, either through `sveltekit({ paths: { base } })` in the Vite config, which takes precedence, or `kit.paths.base` in `svelte.config.*`. In those, the rule flags navigation written as a hardcoded root-relative literal in three places:

```svelte
<a href="/about">About</a>
```

```js
goto('/dashboard');
redirect(303, '/login');
```

Under `base: '/docs'` these target `/about`, `/dashboard`, and `/login` on the domain root, outside the app, and 404 in production.

The base path is read the way SvelteKit reads it: from `sveltekit({ paths: { base } })` in your Vite config when present (which makes `svelte.config` irrelevant, as SvelteKit itself warns), otherwise from `kit.paths.base` in `svelte.config.js`/`.ts`.

A computed base, such as the common `base: dev ? '' : '/repo'` deploy form, still opens the gate, since the app is served under a base in at least one environment. The rule stays silent only when no branch can produce a served base: no base, an explicit `base: ''` (also when written as `paths: { base }` naming a top-level `const base = ''`), or a computed base whose every branch is either the literal `''` (`dev ? '' : ''`) or a value SvelteKit refuses to load (one not starting with `/`, or ending with `/`, such as `tauri ? './' : ''`), since no app is served under it. A valid branch beside a refused one (`tauri ? './' : '/repo'`) still opens the gate.

A literal that already starts with a literal base, such as `href="/docs/about"` under `base: '/docs'`, points inside the app and is not reported. It still breaks if the base ever changes, so `resolve()` remains the portable form. Under a computed base the prefix cannot be checked, so every root-relative literal is reported.

Detection is literal-only, which means the correct forms are never flagged: `href="{base}/about"`, `href={resolve('/about')}`, `goto(resolve('/about'))`, and ``goto(`${base}/about`)`` are all dynamic expressions, not string literals.

## Why it matters

The break is invisible where you develop it: a base path usually applies only in the deployed environment, so locally `base` is `''` and every hardcoded link works. Nothing else catches it either. The compiler sees an ordinary attribute, and `svelte-check` types the string, not what it resolves to. It surfaces as "every link 404s" after deploy.

## How to fix

Wrap the path in `resolve()` from `$app/paths`:

```svelte
<script>
  import { resolve } from '$app/paths';
</script>

<a href={resolve('/about')}>About</a>
```

```js
import { resolve } from '$app/paths';
import { goto } from '$app/navigation';
import { redirect } from '@sveltejs/kit';

goto(resolve('/dashboard')); // in a component or a .svelte.ts module
redirect(303, resolve('/login')); // in a load function, form action or remote function
```

`resolve()` (SvelteKit 2.26+) prefixes the base path for you, and also populates route parameters when you pass a route ID. It supersedes both `base` and `resolveRoute`, which SvelteKit 2 deprecates and SvelteKit 3 removes.

SvelteKit 3 reads a leading `/` as a route ID, and a path is written without it. `resolve('/about')` still type-checks there when `/about` is itself a route, but a path under a dynamic route does not:

```js
resolve('/blog/hello-world'); // SvelteKit 2
resolve('blog/hello-world'); // SvelteKit 3
resolve('/blog/[slug]', { slug: 'hello-world' }); // both
```

The rule does not read which major the project uses, so its message names both spellings.

## Limitations

Not covered:

- `<form action="/…">`, `fetch('/api/…')`, and static assets (`<img src="/logo.png">`, `<link href>`). Assets break the same way but are fixed with `asset()` rather than `resolve()`, so they are left to a future rule.
- Dynamic paths of any kind, `<svelte:element this="a">`, and namespace-imported `goto`/`redirect` (`import * as nav from '$app/navigation'`).
- Where the config is read [from source](#mode-differences), a `sveltekit()` argument that cannot be read statically, such as an imported config object. The rule stays silent rather than guessing.
- `goto()` in a plain `.ts`/`.js` module: only `.svelte`, `.svelte.ts` and `.svelte.js` are read for component facts.
- `redirect()` in `src/hooks.client.ts` or `src/hooks.ts`, which fall outside the Kit-module collector's file set.

## Mode differences

The links are read from source, the same `.svelte` and `.ts` files, everywhere the rule runs, and the rendered-HTML pass never re-evaluates them. The base differs: the CLI and the live dashboard's static baseline read it from the config files, while the Vite plugin's build pass takes the one SvelteKit runs the build with (SvelteKit 2.62+).

So the build knows the value of a computed base and does not report a literal that already starts with it, and it sees a base in options the CLI cannot read. When the config computes a base that is empty in this build, as `process.env.BASE_PATH ?? ''` is on a machine without the variable, the build still reports the links, as the CLI does.

Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/base-path-navigation': 'off'
  }
};
```
