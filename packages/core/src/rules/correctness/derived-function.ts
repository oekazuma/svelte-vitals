import { componentRule } from '../component-rule.js';

/**
 * correctness/derived-function — `$derived(() => …)` stores the function: `$derived` takes an expression and
 * `$derived.by` takes a function. A name read without a call is a warning, since the value is wrong there. One whose
 * every read is a call still shows the right value, so it is only `info`.
 */
export const correctnessDerivedFunction = componentRule({
  id: 'correctness/derived-function',
  title: 'Function passed to $derived',
  category: 'correctness',
  severity: 'warning',
  label: 'Functions in $derived',
  rationale:
    '$derived takes an expression, so $derived(() => …) stores the function and never runs it. Read without a call it is always truthy, renders as its own source and has nothing to iterate. Called at every read it gives the right value, but it runs again each time, since $derived keeps no result. $derived.by takes a function.',
  recommendation:
    'Pass the function to $derived.by, or to $derived.deep.by in place of $derived.deep, and read the name without calling it. If it should run again at every call, remove $derived instead.',
  fix: {
    description:
      'Use $derived.by, or $derived.deep.by in place of $derived.deep, and remove the () from every read of the name.',
    snippet: 'const total = $derived.by(() => items.reduce((sum, item) => sum + item.price, 0));',
    lang: 'ts'
  },
  applies: (c) => (c.derivedFunctions ?? []).length > 0,
  bad: (c) =>
    c.derivedFunctions!.map(({ name, line, valueLine, deep }) => {
      const rune = deep ? '$derived.deep' : '$derived';
      return valueLine === undefined
        ? {
            line,
            severity: 'info',
            message: `${name} is a plain function: ${rune} does nothing here, and each ${name}() runs it again; use ${rune}.by`
          }
        : {
            line,
            message: `${name} holds the function passed to ${rune}, not its result, and line ${valueLine} uses it as a value; use ${rune}.by`
          };
    })
});
