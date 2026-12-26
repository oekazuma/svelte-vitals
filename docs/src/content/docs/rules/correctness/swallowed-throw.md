---
title: correctness/swallowed-throw · redirect() or error() swallowed by a catch
description: redirect() and error() work by throwing, so a catch around them can stop the redirect or change the status.
---

**Severity:** warning · **Category:** correctness

## What it checks

Flags a call to `redirect()` or `error()` from `@sveltejs/kit` inside a `try` whose `catch` does not pass on what it caught. It reads `+page`, `+layout` and `+server` files, `hooks.server` and `.remote` modules.

A `catch` that only logs the value, reads its `message`, or tests it with `instanceof` against a class of your own counts as not passing it on. So does one that throws something else, such as `error(500)`.

## Why it matters

`redirect()` and `error()` stop the function by throwing, and SvelteKit acts on what they throw. A `catch` around them takes that throw first, so SvelteKit never sees it. [SvelteKit's documentation](https://svelte.dev/docs/kit/load#Redirects) warns against calling `redirect()` in a `try` for this reason. The result depends on what the `catch` does:

- A sign-in check that redirects falls through, and the page loads for a visitor who is not signed in.
- An action saves the data, then answers with a failure because its closing redirect landed in the `catch`.
- A 404 or a 403 turns into a 500.

Neither the type checker nor a test of the happy path tends to show it.

## How to fix

Move the call out of the `try`, so that the block holds only the code that can fail:

```ts
export const actions = {
  default: async ({ request }) => {
    const data = await request.formData();

    // Instead of calling redirect() at the end of the try:
    try {
      await save(data);
    } catch (e) {
      console.error(e);
      return fail(500, { message: 'Could not save' });
    }
    redirect(303, '/done');
  }
};
```

When the call has to stay inside, rethrow it first:

```ts
import { error, isHttpError, isRedirect } from '@sveltejs/kit';

export const load = async ({ params }) => {
  try {
    const post = await getPost(params.slug);
    if (!post) error(404, 'Not found');
    return { post };
  } catch (e) {
    if (isHttpError(e) || isRedirect(e)) throw e;
    error(500, 'Could not load the post');
  }
};
```

## What it leaves out

- A `catch` that may pass the value on: it rethrows it, checks `isRedirect` or `isHttpError`, reads its `status`, `location` or `body`, stores it, or hands it to a function this rule does not read, such as `return toResponse(e)`. A logging function of your own counts as one of these too.
- A `catch` that always ends the same way: a redirect to the same location, or an error with the same status. Both have to be written as a constant, such as `'/login'` or `404`.
- An `error()` whose status is written as a number of 500 or more. It reports a failure, and the `catch` handles every other failure of the block the same way.
- A helper that redirects, such as `requireUser()` in a `try`, and files outside the ones listed above.
- A function declared in the `try`, since it may run after it.

## Mode differences

None. This rule reads source, the same files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it.

## Disabling

Silence a single occurrence with `// svelte-vitals-disable-next-line correctness/swallowed-throw` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/swallowed-throw': 'off'
  }
};
```
