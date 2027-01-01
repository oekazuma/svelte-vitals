import { isDependedOn, quoteKey } from '../../dependency-keys.js';
import { componentRule } from '../component-rule.js';

/**
 * correctness/unmatched-invalidate — `invalidate('app:x')` with a key no `load` of the app passes to `depends()`.
 * `dropMentionedInvalidations` has already taken out the keys that modules other than the route files name.
 */
export const correctnessUnmatchedInvalidate = componentRule({
  id: 'correctness/unmatched-invalidate',
  title: 'invalidate() with a key no load depends on',
  category: 'correctness',
  severity: 'warning',
  label: 'Invalidated keys are depended on',
  rationale:
    "invalidate('app:items') runs the load functions again that called depends('app:items'). When none did, SvelteKit reruns nothing and reports nothing, so the page keeps showing the data from before the change. The compiler and the type check do not compare the two keys, so a renamed or misspelled one goes unnoticed.",
  recommendation: 'Use the same key in both calls, or add depends() with this key to the load that should run again.',
  fix: {
    description: 'Declare the key in the load function whose data has changed.',
    snippet:
      "// src/routes/items/+page.server.ts, for invalidate('app:items')\nexport const load = async ({ depends }) => {\n  depends('app:items');\n  return { items: await listItems() };\n};",
    lang: 'ts'
  },
  applies: (c, _o, ctx) => ctx.kitModules !== undefined && (c.invalidations?.length ?? 0) > 0,
  bad: (c, _o, ctx) =>
    c
      .invalidations!.filter((i) => !isDependedOn(i.key, ctx.kitModules!))
      .map((i) => ({
        line: i.line,
        message: `invalidate(${quoteKey(i.key)}) reruns nothing: no load function calls depends(${quoteKey(i.key)})`
      }))
});
