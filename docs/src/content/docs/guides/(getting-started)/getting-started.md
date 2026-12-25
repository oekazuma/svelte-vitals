---
title: Getting started
description: Install svelte-vitals and run your first health check in seconds.
sidebar:
  order: 1
---

## What is svelte-vitals?

svelte-vitals is a static checker for SvelteKit. It reads your source and reports, per route and site-wide, what its rules find in six categories: Correctness, Accessibility, Performance, Security, Architecture, and SEO.

The CLI works entirely from source. It resolves every route's effective `<head>` by walking the layout chain and parsing `<svelte:head>` blocks, and it reads component bodies for the rules that live there. The shell's own `<head>` in `src/app.html` counts too, and where the `handle` in `src/hooks.server.ts` replaces a whole comment there through `transformPageChunk` (`<!--seo-head-->`), every route is taken to carry the title, description, canonical, `og:*`, `twitter:card` and robots tags such a block may hold, with values the source does not fix. A page whose own `load` always redirects or throws SvelteKit's `error()` (every path through `load` in its `+page.ts` or `+page.server.ts` reaches a `redirect()` or `error()`, counting both arms of an `if`/`else`, a `try` whose `catch` redirects or rethrows, a guard that returns a redirect (`if (!user) return redirect(…)`), and a call to a function in the same file that always does, and reading an `if (building)` on `building` from `$app/environment` or SvelteKit 3's `$app/env` as not taken, as on every request, when nothing on the route's chain exports `prerender`; a `load` an imported factory builds (`export const load = createRedirect(…)`) counts when the function the factory returns always does; or whose first exit is an `if (!FLAG)` on a flag the app's own module exports as the literal `false`, `FLAG` or `FLAGS.member` of an object literal), or whose component script or a layout's above it throws on every render (a top-level `throw`, or a top-level call to `redirect()` or `error()`), never renders itself, and neither do the pages under a layout (other than the root one) whose `load` does so on every call, so the route-level checks skip them. So does a route that the `handle` in `src/hooks.server.ts` answers on every request before calling `resolve` (an `if` on `event.url.pathname` alone, `=== '/x'` or `.startsWith('/x')`, whose body returns or throws), unless the app sets `kit.paths.base` or has a `src/hooks.ts`, whose `reroute` may serve the route at other paths. The component rules still read these files. No running site and no browser are involved. For prerendered pages, the [Vite plugin](/guides/plugin-mode) runs the same rules against the HTML your build actually ships. That is the more accurate of the two checks, since nothing is left dynamic.

## What it does not catch

svelte-vitals never runs your app. Problems like these can pass without a finding:

- a count in the header that stays old because the layout's `load` did not run again
- a form that clears itself after saving
- a new page that forgets one of your app's own rules, such as who may see an item

An empty report means no findings are left after your filters and suppressions. It does not mean the change is correct, and an AI agent should not take it as a reason to stop reviewing.

## Prerequisites

Node.js 24.16 or later is required.

## Installation

No install needed for a one-off run:

```bash
npx svelte-vitals@latest
```

To add it as a dev dependency:

```bash
npm install --save-dev svelte-vitals
# or
pnpm add -D svelte-vitals
```

## First run

Run inside the root of any SvelteKit project:

```bash
npx svelte-vitals@latest --verbose
```

To target a sub-directory:

```bash
npx svelte-vitals@latest ./apps/web --verbose
```

Example output (`--verbose` shows every passed check individually rather than just a count):

```text
Svelte Vitals  ·  static mode

Health: 79/100
SEO Score: 79/100   (route avg 96 · capped at 79: critical present)

Critical (1)
────────────────────────
✗ seo/title-presence  Missing <title>
            /none
            src/routes/none/+page.svelte

Passed (3)
────────────────────────
✓ seo/title-presence  <title>  /blog
✓ seo/title-presence  <title>  ↯ dynamic  /dynamic
✓ seo/title-presence  <title>  /static

↯ = set dynamically (verified at runtime).
```

A `↯` marker means the value is set dynamically, as in `<title>{data.title}</title>`. Dynamic titles pass. svelte-vitals flags only genuinely missing or empty metadata. Without `--verbose`, the `Passed` section collapses to a bare count, `Passed (3)`, and this footnote is omitted, since no `↯` marker would then be on screen for it to explain.

## Exit codes

| Code | Meaning                                                                                   |
| ---- | ----------------------------------------------------------------------------------------- |
| `0`  | No failing findings                                                                       |
| `1`  | A critical finding is present (or the `--fail-on` / `--min-health` threshold was reached) |
| `2`  | Execution error: not a SvelteKit project, or an internal error                            |

These codes are stable and suitable for CI gates.

## Next steps

- Not sure which package to reach for? See [Choosing a package](/guides/choosing-a-package) for a comparison of the CLI, the Vite plugin, and Agent Skills.
- See [CLI reference](/guides/cli) for all flags.
- Use [Plugin mode](/guides/plugin-mode) to integrate with `vite build`.
- Install [Agent Skills](/guides/agent-skills) to let AI agents apply the rules and run the analysis themselves. `npx skills add oekazuma/svelte-vitals` installs them for Claude Code / Codex / Cursor in one step.
