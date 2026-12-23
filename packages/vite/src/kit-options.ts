import { relative, resolve } from 'node:path';
import { compilePluginAliases, isPlainObject, type KitAlias, type Project } from '@svelte-vitals/core/internal';

/** What SvelteKit runs this build with. A member is unset where its options do not have the shape known here. */
export interface BuildKitOptions {
  /** `paths.base`, `''` when the app is served at the root. */
  base?: string;
  hashRouter?: boolean;
  aliases?: KitAlias[];
  /** The option that turns the cross-site form check off, `null` when the check is on or its files are not read here. */
  csrfOff?: NonNullable<Project['csrfDisabled']>['option'] | null;
}

function csrfOffOption(kit: Record<string, unknown>, root: string): BuildKitOptions['csrfOff'] {
  const { csrf, files } = kit;
  if (!isPlainObject(csrf) || !isPlainObject(files) || !isPlainObject(files.hooks)) return undefined;
  const { routes } = files;
  const { server } = files.hooks;
  if (typeof routes !== 'string' || typeof server !== 'string') return undefined;
  // SvelteKit fills these in, so a moved one shows only by its value. Nobody reads the routes or hooks there.
  const moved = (path: string, from: string) => resolve(root, path) !== resolve(root, from);
  if (moved(routes, 'src/routes') || moved(server, 'src/hooks.server')) return null;
  if (csrf.checkOrigin === false) return 'checkOrigin';
  return Array.isArray(csrf.trustedOrigins) && csrf.trustedOrigins.includes('*') ? 'trustedOrigins' : null;
}

/**
 * The options SvelteKit validated for this build, which its setup plugin carries since 2.62: under `kit` on
 * SvelteKit 2, at the top level on SvelteKit 3. SvelteKit resolves an alias against `root`, the Vite root, and the
 * facts are relative to `cwd`, the analyzed one. Undefined when there is no such plugin.
 */
export function readKitOptions(
  plugins: readonly { name: string; api?: unknown }[],
  root: string,
  cwd: string
): BuildKitOptions | undefined {
  const api = plugins.find((p) => p.name === 'vite-plugin-sveltekit-setup')?.api;
  const options = isPlainObject(api) ? api.options : undefined;
  if (!isPlainObject(options)) return undefined;
  // SvelteKit 3 validates a `kit` key away and leaves it there as `undefined`.
  const kit = options.kit ?? options;
  if (!isPlainObject(kit)) return undefined;

  const { paths, router, alias, files } = kit;
  const base = isPlainObject(paths) ? paths.base : undefined;
  const type = isPlainObject(router) ? router.type : undefined;
  const lib = isPlainObject(files) ? files.lib : undefined;
  const entries = isPlainObject(alias) ? Object.entries(alias) : undefined;
  const fromCwd = (path: string) => relative(cwd, resolve(root, path));
  const csrfOff = csrfOffOption(kit, root);
  return {
    ...(typeof base === 'string' ? { base } : {}),
    ...(typeof type === 'string' ? { hashRouter: type === 'hash' } : {}),
    ...(entries?.every((e): e is [string, string] => typeof e[1] === 'string')
      ? {
          aliases: compilePluginAliases({
            // The wildcard goes first: over the root itself, `relative` would leave a bare `*` behind.
            entries: entries.map(([key, value]) => ({ key, value: fromCwd(value.replace(/[\\/]\*$/, '')) })),
            ...(typeof lib === 'string' ? { filesLib: fromCwd(lib) } : {})
          })
        }
      : {}),
    ...(csrfOff !== undefined ? { csrfOff } : {})
  };
}
