---
title: correctness/missing-form-action · Form posts to an action the page does not have
description: A form with action="?/create" posts to the create action in the +page.server file next to its page. Without it, submitting answers 404 or 405.
---

**Severity:** warning · **Category:** correctness

## What it checks

Flags a form that names an action its page does not have:

```svelte +page.svelte
<form method="POST" action="?/create">…</form>
```

```ts +page.server.ts
export const actions = {
  add: async ({ request }) => {
    // …
  }
};
```

It judges `<form method="POST">` and the `formaction` of a `<button>` or an `<input>` inside one, and compares the name with the `actions` that the `+page.server` file in the same directory exports.

`?/default` is flagged in any component. SvelteKit reserves that name and refuses it, even when the page has a default action.

Not flagged:

- A form in a layout or a component, except for `?/default`: it posts to whichever page it is on.
- A page whose action names are not all written in its `+page.server` file, for example with a spread, an import or a computed key.
- A form that other code may submit: one with a submit handler, an attachment, a spread, or an action other than `enhance` from `$app/forms`. The same goes for an `enhance` callback that always calls `cancel()` or comes from another file.
- An address with a path, such as `/login?/create`, or a name that is computed.

## Why it matters

Submitting the form answers 404, or 405 when the page has no actions at all, and what the visitor entered is not saved. `?/default` answers 500.

Neither the compiler nor the type check compares the two names. An action that was renamed on one side only, or never written, shows up when somebody submits the form.

## How to fix

Give the action the name that the form posts to, or correct the name in the form:

```ts +page.server.ts
export const actions = {
  create: async ({ request }) => {
    const data = await request.formData();
    // …
  }
};
```

A form that posts to the default action needs no `action` attribute:

```svelte
<form method="POST">…</form>
```

A page that has a named action cannot have a default one as well, so give every action a name there.

## Limitations

An address passed to a component, such as `<Form action="?/create" />`, is not judged, since the component decides what to do with it.

## Mode differences

None. This rule reads source, the same files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

Silence a single occurrence with `<!-- svelte-vitals-disable-next-line correctness/missing-form-action -->` on the line above it, or turn the rule off:

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/missing-form-action': 'off'
  }
};
```
