import { parseModule, generateCode, builders, MagicastError } from 'magicast';
import { ensureImport, importedAs, type CodemodResult } from './codemod-types.js';

const PACKAGE = '@svelte-vitals/vite';

const MANUAL_SNIPPET = `import { svelteVitals } from '@svelte-vitals/vite';
// add svelteVitals() to your \`plugins\` array`;

const ALIASED_SNIPPET = `import { svelteVitals as vitals } from '@svelte-vitals/vite';
// this file already uses the name \`svelteVitals\`, hence the other name
// add vitals() to your \`plugins\` array`;

/**
 * Register the svelte-vitals build-mode plugin in a vite.config source.
 * Returns 'manual' (no content) when the file is missing, its shape isn't a
 * recognized `export default { plugins: [...] }` / `defineConfig({ plugins: [...] })`,
 * or another import already holds the name `svelteVitals`.
 */
export function codemodViteConfig(existing: string | undefined): CodemodResult {
  if (existing === undefined) {
    return { status: 'manual', snippet: MANUAL_SNIPPET };
  }
  try {
    const mod = parseModule(existing);
    const def = mod.exports.default;
    const configObj = def?.$type === 'function-call' ? def.$args[0] : def;
    if (!configObj || configObj.$type !== 'object' || configObj.plugins?.$type !== 'array') {
      return { status: 'manual', snippet: MANUAL_SNIPPET };
    }
    const plugin = ensureImport(mod, 'svelteVitals', PACKAGE);
    if (!plugin) return { status: 'manual', snippet: ALIASED_SNIPPET };
    const names = importedAs(mod, 'svelteVitals', PACKAGE);

    // The plugins array (not just the import) is the source of truth for "already
    // configured" — an import with no corresponding call is not actually registered.
    // NB: .find(), not .some() — magicast's Proxified arrays don't invoke .some()'s callback (see Global Constraints).
    const already = configObj.plugins.find(
      (p: { $type?: string; $callee?: string }) => p?.$type === 'function-call' && names.includes(p.$callee!)
    );
    if (already !== undefined) {
      return { status: 'exists' };
    }
    configObj.plugins.unshift(builders.functionCall(plugin));
    return { status: 'added', content: generateCode(mod).code };
  } catch (err) {
    if (err instanceof MagicastError) {
      return { status: 'manual', snippet: MANUAL_SNIPPET };
    }
    throw err;
  }
}
