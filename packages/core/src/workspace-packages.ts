import { DEFAULT_KIT_ALIASES } from './kit-module-parse.js';
import { importTarget, normalizeAliasValue } from './svelte-config-parse.js';
import type { KitAlias } from './types.js';

/** A package the app declares, from its repository or its `node_modules`: `dir` is relative to the app. */
export interface WorkspacePackage {
  name: string;
  dir: string;
  /** The package's `package.json` source. */
  manifest: string;
}

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies'] as const;

/**
 * The app's dependencies that link a package of the same repository, name → range: a `workspace:`
 * version range, or a `link:`/`file:` path. A `workspace:` range that renames (`workspace:other@*`)
 * or names a path is left out, since the specifier would not be the package's own name.
 */
export function declaredLocalPackages(packageJsonSource: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  let pkg: Partial<Record<(typeof DEPENDENCY_FIELDS)[number], unknown>>;
  try {
    pkg = JSON.parse(packageJsonSource ?? '');
  } catch {
    return out;
  }
  for (const field of DEPENDENCY_FIELDS) {
    const deps = pkg?.[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, range] of Object.entries(deps)) {
      if (typeof range === 'string' && /^(?:workspace:(?:[\^~*\d]|$)|link:|file:)/.test(range)) out.set(name, range);
    }
  }
  return out;
}

/** The `packages:` globs of a `pnpm-workspace.yaml`, in block (`- 'apps/*'`) or flow (`[a, b]`) form. */
export function pnpmWorkspaceGlobs(yaml: string): string[] {
  const out: string[] = [];
  const item = (raw: string) => {
    const value = raw.trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value) out.push(value);
  };
  let inPackages = false;
  let flow = '';
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const key = /^(['"]?)packages\1\s*:(.*)$/.exec(line);
    if (key) inPackages = true;
    if (!inPackages) continue;
    const text = (key?.[2] ?? line).replace(/\s#.*$/, '').trim();
    if (flow || text.startsWith('[')) {
      flow += text;
      const list = /^\[(.*)\]$/.exec(flow);
      if (!list) continue;
      list[1]!.split(',').forEach(item);
      break;
    }
    if (key) continue;
    // YAML allows a block sequence at the key's own indentation (`packages:` then `- 'apps/*'`).
    if (/^[^\s-]/.test(line)) break;
    const entry = /^\s*-\s*(.*?)\s*(?:\s#.*)?$/.exec(line);
    if (entry) item(entry[1]!);
  }
  return out;
}

/** A root `package.json`'s `workspaces` globs (an array, or `{ packages }`); undefined when it declares none. */
export function packageJsonWorkspaceGlobs(source: string | undefined): string[] | undefined {
  let workspaces: unknown;
  try {
    workspaces = (JSON.parse(source ?? '') as { workspaces?: unknown }).workspaces;
  } catch {
    return undefined;
  }
  const list = Array.isArray(workspaces) ? workspaces : (workspaces as { packages?: unknown } | undefined)?.packages;
  return Array.isArray(list) ? list.filter((g): g is string => typeof g === 'string') : undefined;
}

/** A package-relative `svelte` field (`./dist/index.js`, `index.js`); undefined when absent or leaving the package. */
function svelteField(manifest: string): string | undefined {
  let field: unknown;
  try {
    field = (JSON.parse(manifest) as { svelte?: unknown }).svelte;
  } catch {
    return undefined;
  }
  if (typeof field !== 'string' || field.startsWith('/') || /^[A-Za-z]:/.test(field)) return undefined;
  const rel = field.replace(/^\.\//, '');
  return rel && !rel.split('/').includes('..') ? rel : undefined;
}

/** `dir/rel`, or `dir` itself for an empty `rel`. */
function inDir(dir: string, rel: string): string {
  const tail = normalizeAliasValue(rel);
  return tail ? `${dir}/${tail}` : dir;
}

/**
 * One package's entries, as Node resolves a bare specifier against its `exports`: a key without
 * `*` matches exactly, a `./x/*` key matches the directory's contents (its target may add a suffix
 * after `*`: `./src/*.js`); exact keys come first, then
 * patterns by longest prefix. The condition walk is `importTarget`'s, in declaration order over
 * `svelte`/`import`/`module`/`default`. A target this cannot follow — an environment condition,
 * a `null` exclusion, a `*` mid-pattern or mid-segment, a path leaving the package — stays as an opaque entry so
 * a shorter pattern cannot answer in its place. Without `exports`, the bare name resolves through
 * the `svelte` field and subpaths through the package's file layout.
 */
function entriesOf({ name, dir, manifest }: WorkspacePackage): KitAlias[] {
  let exports: unknown;
  try {
    exports = (JSON.parse(manifest) as { exports?: unknown }).exports;
  } catch {
    return [];
  }
  if (exports === undefined) {
    const field = svelteField(manifest);
    const main: KitAlias[] =
      field === undefined ? [] : [{ find: name, replacement: inDir(dir, field), match: 'exact', root: dir }];
    return [...main, { find: name, replacement: dir, match: 'prefix', root: dir }];
  }
  const keys = exports && typeof exports === 'object' && !Array.isArray(exports) ? Object.keys(exports) : [];
  const dotted = keys.filter((k) => k.startsWith('.')).length;
  if (dotted > 0 && dotted < keys.length) return [{ find: name, replacement: null, match: 'prefix', root: dir }];
  const subpaths = (dotted > 0 ? exports : { '.': exports }) as Record<string, unknown>;
  const out: KitAlias[] = [];
  for (const [key, value] of Object.entries(subpaths)) {
    const star = key.indexOf('*');
    const target = importTarget(value);
    const local = target?.startsWith('./') && !target.split('/').includes('..') ? target.slice(2) : undefined;
    if (star < 0) {
      const replacement = local === undefined || local.includes('*') ? null : inDir(dir, local);
      out.push({ find: name + key.slice(1), replacement, match: 'exact', root: dir });
      continue;
    }
    const head = key.slice(1, star);
    const trailing = star === key.length - 1 && head.endsWith('/');
    const at = local?.indexOf('*') ?? -1;
    const follows = trailing && at > 0 && local![at - 1] === '/' && !local!.includes('*', at + 1);
    const suffix = follows ? local!.slice(at + 1) : '';
    out.push({
      find: name + head.slice(0, head.lastIndexOf('/')),
      replacement: follows ? inDir(dir, local!.slice(0, at - 1)) : null,
      match: 'contents',
      root: dir,
      ...(suffix ? { suffix } : {})
    });
  }
  return out.sort((a, b) =>
    a.match === b.match ? (a.match === 'exact' ? 0 : b.find.length - a.find.length) : a.match === 'exact' ? -1 : 1
  );
}

/**
 * `aliases` widened with the app's workspace packages, the way the bundler sees them: an alias
 * whose value points into `node_modules/<package>` names the package's own directory (the link a
 * workspace install creates, readable whether or not it was installed), and every package's
 * `exports` follows the aliases, as Vite resolves a bare specifier only after its alias plugin.
 */
export function withWorkspacePackages(
  aliases: KitAlias[] | undefined,
  packages: readonly WorkspacePackage[]
): KitAlias[] | undefined {
  if (packages.length === 0) return aliases;
  const linked = (entry: KitAlias): KitAlias => {
    for (const { name, dir } of packages) {
      const from = `node_modules/${name}`;
      const r = entry.replacement;
      if (r === from || r?.startsWith(`${from}/`))
        return { ...entry, replacement: dir + r.slice(from.length), root: dir };
    }
    return entry;
  };
  return [...(aliases ?? DEFAULT_KIT_ALIASES).map(linked), ...packages.flatMap(entriesOf)];
}

/**
 * The app's dependencies that an install puts in `node_modules`: every declared name whose range is
 * not a local protocol (`workspace:`, `link:`, `file:`, `portal:`). Those are the workspace
 * resolver's, whose bounds must not be sidestepped through their `node_modules` link.
 */
export function declaredInstalledPackages(packageJsonSource: string | undefined): string[] {
  let pkg: Partial<Record<(typeof DEPENDENCY_FIELDS)[number], unknown>>;
  try {
    pkg = JSON.parse(packageJsonSource ?? '');
  } catch {
    return [];
  }
  const out = new Set<string>();
  for (const field of DEPENDENCY_FIELDS) {
    const deps = pkg?.[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, range] of Object.entries(deps)) {
      if (typeof range === 'string' && !/^(?:workspace|link|file|portal):/.test(range)) out.add(name);
    }
  }
  return [...out];
}

function hasSvelteCondition(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, branch]) => key === 'svelte' || hasSvelteCondition(branch));
}

/** Whether a manifest publishes Svelte components: a `svelte` field, or a `svelte` condition in `exports`. */
function isSveltePackage(manifest: string): boolean {
  try {
    const { svelte, exports } = JSON.parse(manifest) as { svelte?: unknown; exports?: unknown };
    return typeof svelte === 'string' || hasSvelteCondition(exports);
  } catch {
    return false;
  }
}

/**
 * `aliases` widened with the Svelte packages installed in `node_modules` (`dir` is the textual
 * `node_modules/<name>` path, relative to the app), compiled like workspace packages. Packages that
 * publish no Svelte marker get no entries: nothing they export is a component.
 */
export function withInstalledPackages(
  aliases: KitAlias[] | undefined,
  packages: readonly WorkspacePackage[]
): KitAlias[] | undefined {
  const svelte = packages.filter((p) => isSveltePackage(p.manifest));
  return svelte.length === 0 ? aliases : [...(aliases ?? DEFAULT_KIT_ALIASES), ...svelte.flatMap(entriesOf)];
}
