---
title: correctness/misused-fail · fail() that never reaches the form
description: fail() does not stop the function it is called in. Dropped, thrown, or returned from load, it never reaches the form.
---

**Severity:** warning · **Category:** correctness

## What it checks

Flags a `fail()` whose value no form action returns. It reads `+page`, `+layout` and `+server` files, `hooks.server` and `.remote` modules, and covers `fail` from `@sveltejs/kit` and from `sveltekit-superforms`.

Three uses are reported:

```ts +page.server.ts
import { fail } from '@sveltejs/kit';

export const load = async ({ params }) => {
  const post = await getPost(params.slug);
  if (!post) return fail(404); // returned from load
  return { post };
};

export const actions = {
  remove: async ({ locals, request }) => {
    if (!locals.user) fail(403); // no return, so the post is removed anyway
    const id = (await request.formData()).get('id');
    if (!id) throw fail(400); // thrown
    await removePost(id);
  }
};
```

## Why it matters

`redirect()` and `error()` stop the function by throwing. `fail()` does not: it builds the value that a form action returns. The result depends on how it is used:

- Without `return`, nothing happens and the code below still runs. A permission check written this way lets the request through.
- Thrown, it becomes a 500 error. The visitor loses the form and the message meant for it.
- Returned from a server `load`, it becomes a 500 error too, where a 404 was meant. In a universal `load`, only development mode refuses it.

Neither the compiler nor the type check reports the first two.

## How to fix

Return it from the action. In `load`, an endpoint or a hook, call `error()` instead:

```ts +page.server.ts
import { error, fail } from '@sveltejs/kit';

export const load = async ({ params }) => {
  const post = await getPost(params.slug);
  if (!post) error(404, 'Not found');
  return { post };
};

export const actions = {
  remove: async ({ locals, request }) => {
    if (!locals.user) return fail(403);
    const id = (await request.formData()).get('id');
    if (!id) return fail(400, { missing: true });
    await removePost(id);
  }
};
```

## Limitations

- A `fail()` thrown inside a `try` that has a `catch` is not judged, since the `catch` may return it.
- What a helper returns is not followed. An action that calls `requireUser()` and drops the `fail()` it returns is missed.
- A `load` that another function builds, as in `load = guard(async () => …)`, is not checked for a returned `fail()`.
- Plain `.ts` and `.js` modules are not read.

## Mode differences

None. This rule reads source, the same files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it.

## Disabling

Silence a single occurrence with `// svelte-vitals-disable-next-line correctness/misused-fail` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/misused-fail': 'off'
  }
};
```
