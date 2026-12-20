---
title: security/server-module-state · Server module-scope state
description: A module-scope variable in a Kit route or hooks file is reassigned from a function, shared across all requests on the server.
---

**Severity:** warning · **Category:** security

## What it checks

Flags reassignment (`=`, `+=`, `??=`, `++`, …) of a **module-scope `let`/`var`** from inside a function in a SvelteKit route, hooks or remote file (`+page(.server).ts`, `+layout(.server).ts`, `+server.ts`, `hooks.server.ts`, `*.remote.ts`). Reassignment directly from a request handler gets a stronger message than one in a helper function.

Not flagged:

- Top-level initialisation and `const` bindings.
- Mutation-style caches (`const cache = new Map()` + `cache.set(…)`), a deliberate memoisation pattern, though putting request-derived data in one carries the same risk.
- Anything under `src/lib/server/**` except remote files (`*.remote.ts`). The rest is not scanned at all, since legitimate singletons live there.
- Assignments inside SvelteKit's `init` hook, which runs once at server startup.
- An assignment only the browser reaches: behind a `browser` guard (`if (browser)`, `browser && …`, or after `if (!browser) return;`), as in [security/handler-state-write](/rules/security/handler-state-write).
- An assignment in a function given only to `prerender(…)` from `$app/server` without `dynamic: true`. SvelteKit runs it at build time, so no request shares what it writes.
- A universal `+page.ts`/`+layout.ts` whose route never renders on the server (decided as in [security/shared-state-import](/rules/security/shared-state-import)). Its `load` runs only in the browser, so its module variables belong to one visitor's tab, not a shared server process. Server files are still checked.

## Why it matters

SvelteKit's docs: "Avoid shared state on the server." A module variable on the server is one instance shared by every user. If an action stores Alice's form data there, Bob's next request reads it. The value also silently resets whenever the process restarts.

## How to fix

```ts +page.server.ts
let user; // ❌ one variable for every user of this server

export const actions = {
  default: async ({ request, cookies, locals }) => {
    const data = await request.formData();
    user = { name: data.get('name') }; // ❌ NEVER DO THIS

    await db.saveUser(locals.session, data); // ✅ per-user persistence
  }
};
```

Authenticate with cookies/`locals` and persist per-user data to a database. For a deliberate process-wide cache, prefer a `const` container or add `// svelte-vitals-disable-next-line security/server-module-state` above the assignment.

## Mode differences

None. This rule reads source, the same `.svelte` and `.ts` files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

Silence a single occurrence with `// svelte-vitals-disable-next-line security/server-module-state` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'security/server-module-state': 'off'
  }
};
```
