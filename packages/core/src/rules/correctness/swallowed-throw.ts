import type { KitModuleFacts } from '../../kit-module.js';
import { fileRule } from '../component-rule.js';

const FIX =
  'Move the call out of the try block, or rethrow it first in the catch: `if (isRedirect(e) || isHttpError(e)) throw e;`.';

const MESSAGE = {
  redirect:
    'redirect() works by throwing, and the catch around it takes that throw, so the visitor is never redirected',
  error: 'error() works by throwing, and the catch around it takes that throw, so the visitor never gets this status'
} as const;

export const correctnessSwallowedThrow = fileRule<KitModuleFacts>({
  id: 'correctness/swallowed-throw',
  title: 'redirect() or error() swallowed by a catch',
  category: 'correctness',
  severity: 'warning',
  label: 'redirect() and error() in try blocks',
  recommendation: FIX,
  rationale:
    'SvelteKit acts on what redirect() and error() throw. A catch that takes it leaves the visitor where they were or answers with another status, and a login check written this way lets the request through.',
  fix: {
    description: FIX,
    snippet: "try {\n  await save(data);\n} catch (e) {\n  return fail(500);\n}\nredirect(303, '/done');",
    lang: 'ts'
  },
  facts: (ctx) => ctx.kitModules ?? [],
  applies: (m) => (m.swallowedThrows ?? []).length > 0,
  bad: (m) => (m.swallowedThrows ?? []).map(({ name, line }) => ({ line, message: MESSAGE[name] }))
});
