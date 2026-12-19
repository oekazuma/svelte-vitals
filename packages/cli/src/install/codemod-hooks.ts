import { parseModule, generateCode, builders, MagicastError } from 'magicast';
import { ensureImport, importedAs, type CodemodResult } from './codemod-types.js';

const FRESH_HANDLE = `import { svelteVitalsHandle } from '@svelte-vitals/vite/hooks';
import { sequence } from '@sveltejs/kit/hooks';

export const handle = sequence(svelteVitalsHandle());
`;

const MANUAL_SNIPPET = `import { svelteVitalsHandle } from '@svelte-vitals/vite/hooks';
import { sequence } from '@sveltejs/kit/hooks';
// wrap your existing \`handle\` in sequence(yourHandle, svelteVitalsHandle())`;

const ALIASED_SNIPPET = `import { svelteVitalsHandle as vitalsHandle } from '@svelte-vitals/vite/hooks';
import { sequence as kitSequence } from '@sveltejs/kit/hooks';
// this file already uses the name \`sequence\` or \`svelteVitalsHandle\`, hence the other names
// wrap your existing \`handle\` in kitSequence(yourHandle, vitalsHandle())`;

const KIT_HOOKS = '@sveltejs/kit/hooks';
const VITALS_HOOKS = '@svelte-vitals/vite/hooks';

/**
 * Register the svelte-vitals `svelteVitalsHandle` hook in a hooks.server source.
 * Returns 'manual' (no content) when the existing `handle` export's shape
 * isn't one of: absent, `sequence(...)`, or a single handle expression, or when
 * another import already holds a name the generated code needs.
 */
export function codemodHooksServer(existing: string | undefined): CodemodResult {
  if (existing === undefined) {
    return { status: 'created', content: FRESH_HANDLE };
  }
  try {
    const mod = parseModule(existing);
    const handle = mod.exports.handle;
    // A `sequence(...)` the file already calls composes its handles wherever it comes from.
    const isSequence =
      handle?.$type === 'function-call' &&
      (handle.$callee === 'sequence' || importedAs(mod, 'sequence', KIT_HOOKS).includes(handle.$callee));

    const sequence = isSequence ? handle.$callee : ensureImport(mod, 'sequence', KIT_HOOKS);
    const hook = ensureImport(mod, 'svelteVitalsHandle', VITALS_HOOKS);
    if (!sequence || !hook) return { status: 'manual', snippet: ALIASED_SNIPPET };

    // Without string literals to sample (e.g. a bare arrow-function handle), magicast falls back
    // to double quotes.
    const print = () => generateCode(mod, { format: { quote: 'single' } }).code;

    if (handle === undefined) {
      mod.exports.handle = builders.functionCall(sequence, builders.functionCall(hook));
      return { status: 'added', content: print() };
    }

    if (isSequence) {
      const names = importedAs(mod, 'svelteVitalsHandle', VITALS_HOOKS);
      // NB: .find(), not .some() — magicast's Proxified arrays don't invoke .some()'s callback (see Global Constraints).
      const already = handle.$args.find(
        (a: { $type?: string; $callee?: string }) => a?.$type === 'function-call' && names.includes(a.$callee!)
      );
      if (already !== undefined) return { status: 'exists' };
      handle.$args.push(builders.functionCall(hook));
      return { status: 'added', content: print() };
    }

    // A single, non-sequence handle expression: wrap it.
    mod.exports.handle = builders.functionCall(sequence, handle, builders.functionCall(hook));
    return { status: 'updated', content: print() };
  } catch (err) {
    if (err instanceof MagicastError) {
      return { status: 'manual', snippet: MANUAL_SNIPPET };
    }
    throw err;
  }
}
