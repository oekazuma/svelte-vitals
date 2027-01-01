import type { KitModuleFacts } from '../../kit-module.js';
import { fileRule } from '../component-rule.js';

type Misuse = NonNullable<KitModuleFacts['misusedFails']>[number];

function messageFor({ use, outsideAction }: Misuse): string {
  if (outsideAction)
    return {
      dropped:
        'fail() has no effect here, so the code below still runs; only a form action can return it, so use error()',
      thrown:
        'only a form action can return fail(), so the request ends in a 500 error when it is thrown here; use error()',
      returned:
        'only a form action can return fail(); returned from load, it does not answer with this status; use error()'
    }[use];
  return use === 'dropped'
    ? 'fail() only builds the answer of a form action, so the code below still runs; return it from the action, or use error()'
    : 'SvelteKit answers a thrown fail() with a 500 error, not with the failed form; return it from the action, or use error()';
}

const FIX = 'In a form action, write `return fail(…)`. In load, an endpoint or a hook, call `error(status, message)`.';

/**
 * correctness/misused-fail — `fail()` does not throw, unlike `redirect()` and `error()`: it builds the value a form
 * action returns. A call whose value is dropped, thrown, or returned from `load` never reaches the form.
 */
export const correctnessMisusedFail = fileRule<KitModuleFacts>({
  id: 'correctness/misused-fail',
  title: 'fail() that never reaches the form',
  category: 'correctness',
  severity: 'warning',
  label: 'fail() calls',
  recommendation: FIX,
  rationale:
    'Unlike redirect() and error(), fail() does not stop the function it is called in. It builds the value a form action returns. Without return, a check such as `if (!user) fail(403)` lets the request through. Thrown, or returned from a server load, the request ends in a 500 error.',
  fix: {
    description: FIX,
    snippet:
      "// in a form action\nif (!locals.user) return fail(403, { message: 'Sign in first' });\n\n// in load, an endpoint or a hook\nif (!locals.user) error(403, 'Sign in first');",
    lang: 'ts'
  },
  facts: (ctx) => ctx.kitModules ?? [],
  applies: (m) => (m.misusedFails ?? []).length > 0,
  bad: (m) => m.misusedFails!.map((f) => ({ line: f.line, message: messageFor(f) }))
});
