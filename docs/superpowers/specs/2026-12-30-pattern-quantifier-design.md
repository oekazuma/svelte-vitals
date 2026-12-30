# `correctness/pattern-quantifier`

## Intent

Svelte reads braces inside an attribute value as an expression. `<input pattern="[0-9]{6}">` compiles without a
warning and renders `pattern="[0-9]6"`: one digit, then a 6. In a form with native validation the browser then
refuses the six digits the field asks for, and accepts `16`.

## Goals

- Report a `pattern` that has a number in braces next to other text, on an `<input>` and on a component.
- Show what the attribute comes out as, since the source looks right.

## Approaches

1. **A rule of its own.** The value is wrong whether or not the input has a `title`, and it can stop a form.
2. **A second message in `a11y/pattern-title`.** That rule is `info` and about describing the format. Projects that
   turned it off, or recorded a suppression for it, would never see this one.

The rule takes the first.

## Decisions

- **Only a number counts**, or a sequence of numbers: `{6}`, `{2,4}`. A number in braces has no other use in a
  pattern. `{length}` can hold a string with its own braces, so it stays unknown. `{2,}` is a syntax error.
- **A string in braces is the fix, so it is never reported**: `{'{6}'}`, `{'{'}2,4{'}'}`, `{'{'}2,4}`.
- **A component is judged like an `<input>`.** It receives the same text, whatever it does with it.
- **The `type` check is the one `a11y/pattern-title` uses.** A `type` that ignores `pattern`, or a computed one,
  leaves the input out.
- **Spread attributes, an `<svg>` around the input and the form are not looked at.** The written value is wrong
  either way. A form with `novalidate`, or no form at all, means that nothing is blocked today; a parent component
  can hold the form, so one file cannot settle it.

## Measured

On the 654 pinned corpus apps the CLI reports 24 findings in 12 apps, five of them on a component. All 24 were
read. Seven are in a form with native validation, where the value the field asks for cannot be submitted. The other
17 block nothing today: four are in a form with `novalidate`, twelve have no form around them, in their file or
where the component is used, and one has a character class that the browser rejects, so it ignores the pattern. No
finding of another rule changed. The patterns that already write their braces as a
string stay out.
