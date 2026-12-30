---
title: correctness/pattern-quantifier · Regex quantifier in a pattern read as an expression
description: 'Svelte reads the braces in pattern="[0-9]{6}" as an expression, so the browser gets [0-9]6 and rejects the values the field asks for.'
---

**Severity:** warning · **Category:** correctness

## What it checks

Flags a `pattern` whose regex quantifier Svelte reads as an expression:

```svelte
<input pattern="[0-9]{6}" />
```

Braces inside an attribute value are an expression in Svelte, with or without quotes, so this input gets `pattern="[0-9]6"`. A range such as `{2,4}` renders as its last number, `4`. An open-ended `{2,}` is a syntax error and does not compile.

The rule looks at `<input>`, and at a `pattern` passed to a component, which receives the same text.

Not flagged:

- Braces written as a string: `pattern={'[0-9]{6}'}` or `pattern="[0-9]{'{6}'}"`.
- A computed part, such as `pattern="[0-9]{length}"`.
- A literal `type` that has no use for `pattern` (`type="number"`), or a computed `type`.

## Why it matters

The compiler gives no warning, and the input looks right in the source. The browser compares the whole value with the pattern, so `[0-9]6` accepts `16` and rejects `123456`. In a form with native validation, the correct value is the one that blocks the submit.

With `novalidate`, or outside a form, nothing is blocked. `:invalid` styles and `checkValidity()` still give the wrong answer.

## How to fix

Write the whole pattern as a string in braces:

```svelte
<input pattern={'[0-9]{6}'} title="6 digits" />
```

## Limitations

`pattern="[0-9]{length}"` has the same problem when `length` is a number. The rule leaves it alone, since the variable may hold a string with its own braces. A `<svelte:element this="input">` is not judged.

## Mode differences

None. This rule reads source, the same `.svelte` and `.ts` files, everywhere it runs. The CLI, the Vite plugin's build pass, and the live dashboard's static baseline all report it identically, and the rendered-HTML pass never re-evaluates it. Scoping a run with `--route` skips it: component-scoped rules have no route to attribute a finding to.

## Disabling

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/pattern-quantifier': 'off'
  }
};
```
