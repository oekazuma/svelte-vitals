import { patternApplies } from '../a11y/pattern-title.js';
import { componentRule } from '../component-rule.js';

/**
 * correctness/pattern-quantifier — `pattern="[0-9]{6}"` compiles without a warning and renders
 * `[0-9]6`. An open-ended `{2,}` is a syntax error, so only `{n}` and `{n,m}` get this far. A number in
 * braces beside other text has no use in a pattern except as a quantifier, so a component's `pattern`
 * prop is judged like the attribute.
 */
export const correctnessPatternQuantifier = componentRule({
  id: 'correctness/pattern-quantifier',
  title: 'Regex quantifier in a pattern read as an expression',
  category: 'correctness',
  severity: 'warning',
  label: 'Pattern quantifiers',
  rationale:
    'Svelte reads braces inside an attribute value as an expression. pattern="[0-9]{6}" therefore renders as [0-9]6, one digit followed by a 6, and {2,4} renders as 4. Nothing warns about it. The browser then rejects the values the field asks for, so a form with native validation cannot be submitted with a correct code or postcode.',
  recommendation: "Write the whole pattern as a string in braces: pattern={'[0-9]{6}'}.",
  fix: {
    description: 'Write the whole pattern as a string in braces, so that the quantifier reaches the browser.',
    snippet: '<input pattern={\'[0-9]{6}\'} title="6 digits" />',
    lang: 'svelte'
  },
  applies: (c) => (c.patternQuantifiers ?? []).some((p) => patternApplies(p.type)),
  bad: (c) =>
    (c.patternQuantifiers ?? [])
      .filter((p) => patternApplies(p.type))
      .map((p) => ({
        line: p.line,
        message: `The pattern "${p.written}" on <${p.tag}> comes out as "${p.rendered}": Svelte reads ${p.braces} as an expression`
      }))
});
