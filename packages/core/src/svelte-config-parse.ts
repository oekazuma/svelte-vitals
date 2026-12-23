/**
 * Static extraction of `kit.paths.base` (correctness/base-path-navigation). Pure module
 * (design §8): callers read the files and pass the source strings. Two config homes are
 * supported, in SvelteKit's own precedence — `sveltekit(<config>)` in a Vite config wins and
 * makes `svelte.config` irrelevant (SvelteKit logs "svelte.config.js is ignored when options
 * are passed via your Vite config"), otherwise `svelte.config.{js,ts}` is read. Never throws.
 */
import type {
  ArrowFunctionExpression,
  Expression,
  FunctionDeclaration,
  FunctionExpression,
  ObjectExpression,
  Program,
  Property
} from 'estree';
import {
  collectNamedImportAliases,
  collectSuppressions,
  parseModuleProgram,
  scopeIntroducedNames,
  unwrapTs,
  walkEstree,
  walkEvalScope,
  walkBound,
  type TsExpression
} from './module-ast.js';
import { DEFAULT_KIT_ALIASES, collectTopLevelBindings } from './kit-module-parse.js';
import {
  findExportedExpression,
  moduleExportsOf,
  propOf,
  resolveConfigObject,
  unwrapToObjectExpression
} from './config-object.js';
import { lineOf } from './svelte-ast.js';
import type { KitAlias, Project } from './types.js';

/** What a Vite config says about SvelteKit's own configuration. */
export type ViteKitConfigResult =
  /** No `sveltekit()` call, or one with no argument — `svelte.config` still applies. */
  | { kind: 'no-plugin-config' }
  /** `sveltekit(<something we can't resolve>)` — the effective config is unknowable AND
   *  `svelte.config` is provably ignored, so the caller must stay quiet. */
  | { kind: 'unresolvable' }
  /** `sveltekit({…})` resolved. `base` is unset when the config declares no non-empty base. */
  | { kind: 'resolved'; base?: { value?: string } };

// SvelteKit accepts `''` or a path that starts and does not end with `/`; a config holding anything
// else fails to load, so no app is ever served under it.
function isServedBase(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.endsWith('/');
}

/** The top-level bindings declared `const`: a `let` may be reassigned on the way to the export. */
function constBindings(program: Program, bindings: Map<string, TsExpression>): Map<string, TsExpression> {
  const names = new Set<string>();
  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
    if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const') continue;
    for (const d of decl.declarations) if (d.id.type === 'Identifier') names.add(d.id.name);
  }
  return new Map([...bindings].filter(([name]) => names.has(name)));
}

/** Whether no branch of a `?:` / `||` / `&&` / `??` tree is a literal base an app can be served under. */
function neverABase(expr: Expression, consts: Map<string, TsExpression>): boolean {
  const e = resolveBinding(expr, consts);
  if (e.type === 'Literal') return !isServedBase(e.value);
  if (e.type === 'ConditionalExpression') return neverABase(e.consequent, consts) && neverABase(e.alternate, consts);
  if (e.type === 'LogicalExpression') return neverABase(e.left, consts) && neverABase(e.right, consts);
  return false;
}

/** `expr` with top-level `const` names followed to their initializers (`paths: { base }` naming `const base = ''`). */
function resolveBinding(expr: Expression, consts: Map<string, TsExpression>): Expression {
  let e = unwrapTs(expr);
  for (let i = 0; i < 4 && e.type === 'Identifier'; i++) {
    const next = consts.get(e.name);
    if (!next) break;
    e = unwrapTs(next as Expression);
  }
  return e;
}

/**
 * `paths.base` off a resolved Kit-config object: `{ value }` for a non-empty string literal,
 * `{}` for any other expression (base exists, value unknowable — the `dev ? '' : '/repo'`
 * deploy form), and undefined when absent or when no value it can take is a base SvelteKit serves under.
 */
function basePathOf(
  kitConfig: ObjectExpression,
  bindings: Map<string, TsExpression>,
  consts: Map<string, TsExpression>
): { value?: string } | undefined {
  const paths = propOf(kitConfig, 'paths');
  const pathsObj = paths ? unwrapToObjectExpression(paths.value as Expression, bindings) : undefined;
  if (!pathsObj) return undefined;
  const base = propOf(pathsObj, 'base');
  if (!base) return undefined;
  const value = resolveBinding(base.value as Expression, consts);
  if (value.type === 'Literal') return isServedBase(value.value) ? { value: value.value } : undefined;
  return neverABase(value, consts) ? undefined : {};
}

/** `kit.alias` and `kit.files.lib` as written, before Kit compiles them into ordered entries. */
export type RawKitAliases = {
  /**
   * `kit.alias` entries in declaration order, `value: null` where the config's value is not a
   * readable path (`pathValueOf`). **Undefined means the key set is unknowable** — a spread or a
   * computed key puts an unknown key at a known position, and an unknown key could shadow
   * anything after it, with no `find` to record that with. The caller then discards every user
   * entry.
   */
  entries?: { key: string; value: string | null }[];
  /**
   * `kit.files.lib`, in three distinct states: **absent** (`undefined`) — there is no `lib`
   * property, or `files` itself does not resolve to an object literal; a **path** (the
   * string) — `files.lib` is a readable path (`pathValueOf`); **present but unreadable** (`null`) — the `lib`
   * property exists but its value is not statically a string (e.g. a computed expression). The
   * `null` state must not collapse into "absent": the caller cannot fall back to `src/lib`
   * without risking a wrong answer, because the project may have moved `$lib` to something this
   * parser simply couldn't read.
   */
  filesLib?: string | null;
};

/** A property's key when it is a plain (non-computed) string or identifier key. */
function keyNameOf(p: Property): string | undefined {
  if (p.computed) return undefined;
  if (p.key.type === 'Identifier') return p.key.name;
  if (p.key.type === 'Literal' && typeof p.key.value === 'string') return p.key.value;
  return undefined;
}

function stringLiteralOf(expr: Expression | undefined): string | undefined {
  return expr?.type === 'Literal' && typeof expr.value === 'string' ? expr.value : undefined;
}

/** `__dirname`, `import.meta.dirname` or `process.cwd()`: the config's directory, which is the project root. */
function isRootDir(expr: Expression): boolean {
  if (expr.type === 'Identifier') return expr.name === '__dirname';
  if (expr.type === 'MemberExpression' && expr.property.type === 'Identifier') {
    return expr.object.type === 'MetaProperty' && expr.property.name === 'dirname';
  }
  return (
    expr.type === 'CallExpression' &&
    expr.callee.type === 'MemberExpression' &&
    expr.callee.object.type === 'Identifier' &&
    expr.callee.object.name === 'process' &&
    expr.callee.property.type === 'Identifier' &&
    expr.callee.property.name === 'cwd'
  );
}

/**
 * A config path value, relative to the project root: a string literal, `resolve(…)`/`join(…)`
 * (bare or `path.`-qualified) of string literals led by an optional root directory, or
 * `fileURLToPath(new URL('<literal>', import.meta.url))`. Anything else is unreadable.
 */
function pathValueOf(value: Expression): string | undefined {
  const v = unwrapTs(value);
  if (v.type !== 'CallExpression') return stringLiteralOf(v);
  const callee = v.callee.type === 'MemberExpression' && !v.callee.computed ? v.callee.property : v.callee;
  const name = callee.type === 'Identifier' ? callee.name : undefined;
  const args = v.arguments as Expression[];
  if (name === 'fileURLToPath') {
    const url = args[0];
    if (url?.type !== 'NewExpression') return undefined;
    const [href, base] = url.arguments as Expression[];
    const fromConfig =
      base?.type === 'MemberExpression' &&
      base.object.type === 'MetaProperty' &&
      base.property.type === 'Identifier' &&
      base.property.name === 'url';
    return fromConfig ? stringLiteralOf(href) : undefined;
  }
  if (name !== 'resolve' && name !== 'join') return undefined;
  const fromRoot = args[0] !== undefined && isRootDir(args[0]);
  const parts: string[] = [];
  for (const [i, arg] of args.entries()) {
    if (i === 0 && fromRoot) continue;
    const part = stringLiteralOf(arg);
    if (part === undefined) return undefined;
    if (name === 'resolve' && part.startsWith('/')) parts.length = 0;
    parts.push(part);
  }
  const joined = parts
    .filter(Boolean)
    .join('/')
    .replace(/[\\/]{2,}/g, '/');
  // `join` appends to the root directory even a part that starts with a separator.
  return name === 'join' && fromRoot ? joined.replace(/^[\\/]/, '') : joined;
}

/** A property's value as a config path (see `pathValueOf`), else undefined. */
function stringValueOf(p: Property): string | undefined {
  return pathValueOf(p.value as Expression);
}

/**
 * `kit.alias`'s entries in source order. Undefined when the key set cannot be known (see
 * `RawKitAliases.entries`); `[]` when `propOf` finds no `alias` property — which also covers the
 * case where a spread in the `kit` object could have supplied one, matching how every other
 * fact in this file treats that unknowability rather than inventing a stricter rule for alias
 * alone. Duplicate literal keys collapse the way `Object.entries` does — FIRST position, LAST
 * value — because that is the object Kit iterates.
 */
function aliasEntriesOf(kitConfig: ObjectExpression, bindings: Map<string, TsExpression>): RawKitAliases['entries'] {
  const alias = propOf(kitConfig, 'alias');
  if (!alias) return [];
  const obj = unwrapToObjectExpression(alias.value as Expression, bindings);
  if (!obj) return undefined;
  const out: { key: string; value: string | null }[] = [];
  const at = new Map<string, number>();
  for (const p of obj.properties) {
    if (p.type !== 'Property') return undefined; // a spread: unknown keys at a known position
    const key = keyNameOf(p);
    if (key === undefined) return undefined; // a computed key: could match, and shadow, anything
    const entry = { key, value: stringValueOf(p) ?? null };
    const seen = at.get(key);
    if (seen === undefined) {
      at.set(key, out.length);
      out.push(entry);
    } else out[seen] = entry;
  }
  return out;
}

/**
 * `kit.files.lib` in the three states documented on `RawKitAliases.filesLib`: `undefined` when
 * there is no `lib` property to read (including when `files` itself doesn't resolve to an object
 * literal), `null` when `lib` exists but is not statically a string, else the string.
 */
function filesLibOf(kitConfig: ObjectExpression, bindings: Map<string, TsExpression>): string | null | undefined {
  const files = propOf(kitConfig, 'files');
  const obj = files ? unwrapToObjectExpression(files.value as Expression, bindings) : undefined;
  const lib = obj ? propOf(obj, 'lib') : undefined;
  if (!lib) return undefined;
  return stringValueOf(lib) ?? null;
}

/** `alias` and `files.lib` of a SvelteKit config object: `kit` in `svelte.config`, or the plugin options. */
function rawKitAliasesOf(kitConfig: ObjectExpression, bindings: Map<string, TsExpression>): RawKitAliases {
  const filesLib = filesLibOf(kitConfig, bindings);
  return { entries: aliasEntriesOf(kitConfig, bindings), ...(filesLib !== undefined ? { filesLib } : {}) };
}

/** `kit.alias` and `kit.files.lib` from a `svelte.config.{js,ts}` source. */
export function findKitAliasesInSvelteConfig(source: string): RawKitAliases {
  const program = programOf(source, 'svelte.config.js');
  const config = program ? resolveConfigObject(program) : undefined;
  if (!program || !config) return { entries: [] };
  const bindings = collectTopLevelBindings(program);
  const kit = propOf(config, 'kit');
  const kitObj = kit ? unwrapToObjectExpression(kit.value as Expression, bindings) : undefined;
  return kitObj ? rawKitAliasesOf(kitObj, bindings) : { entries: [] };
}

/**
 * The normalisation Kit applies to an alias value — `posixify`, then a trailing `/*` stripped —
 * plus what Kit gets for free from `path.resolve` and this parser does not (it works in
 * project-relative strings and never resolves): `.` and empty segments dropped, each `..` folded
 * into its parent, no trailing slash, and an absolute path's root (`/`, `C:/`) kept. Without it a textual prefix check (`libServerRoot`, the
 * workspace `node_modules` link) misses an equal path. Applied to the `$lib` entry too, which Kit
 * builds with neither of the first two steps: `kit.files.lib` is a user-written string with the
 * same irregularities available to it.
 */
export function normalizeAliasValue(value: string): string {
  const posix = value.replace(/\\/g, '/');
  const path = posix.endsWith('/*') ? posix.slice(0, -2) : posix;
  const root = /^(?:[A-Za-z]:)?\//.exec(path)?.[0] ?? '';
  const out: string[] = [];
  for (const seg of path.slice(root.length).split('/')) {
    if (seg === '' || seg === '.' || (seg === '..' && root !== '' && out.length === 0)) continue;
    if (seg === '..' && out.length > 0 && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return root + out.join('/');
}

/**
 * Compile raw config values into Kit's ordered entry list: `$lib` first (from `kit.files.lib`,
 * else `src/lib`), then the user's entries in declaration order. Modes come from the DECLARED
 * key set — `key + '/*'` present makes the plain key exact — never from the subset whose values
 * happened to be readable. `raw.filesLib === null` (a `kit.files.lib` present but not statically a
 * string) compiles to an opaque `$lib` entry, `replacement: null` — `??` would otherwise collapse
 * that into the `src/lib` default, which is a wrong answer, not a missing one, for a project that
 * moved `$lib` to something this parser couldn't read.
 */
function compileKitAliases(raw: RawKitAliases): KitAlias[] {
  const filesLib = raw.filesLib === null ? null : normalizeAliasValue(raw.filesLib ?? 'src/lib');
  const out: KitAlias[] = [{ find: '$lib', replacement: filesLib, match: 'prefix' }];
  const entries = raw.entries ?? [];
  const declared = new Set(entries.map((e) => e.key));
  for (const { key, value } of entries) {
    const star = key.endsWith('/*');
    out.push({
      find: star ? key.slice(0, -2) : key,
      replacement: value === null ? null : normalizeAliasValue(value),
      match: star ? 'contents' : declared.has(`${key}/*`) ? 'exact' : 'prefix'
    });
  }
  return out;
}

/** `compileKitAliases` for the options of the `sveltekit()` plugin, as written or as SvelteKit resolved them. */
export function compilePluginAliases(raw: RawKitAliases): KitAlias[] {
  const compiled = compileKitAliases(raw);
  // SvelteKit 3 has no built-in `$lib` and no `files.lib`: an app that keeps `$lib` declares it
  // in `alias`, and that entry must not sit behind a default one. SvelteKit 2 does prepend its
  // own, but an app there has no reason to declare a `$lib` alias that never fires.
  const ownLib = raw.filesLib === undefined && raw.entries?.some((e) => e.key === '$lib');
  return ownLib ? compiled.slice(1) : compiled;
}

/**
 * The project's compiled alias list, following SvelteKit's config precedence: options passed to
 * the `sveltekit()` Vite plugin make `svelte.config` irrelevant (Kit logs "svelte.config.js is
 * ignored when options are passed via your Vite config"), so the list comes from those options
 * when they are there, and from `svelte.config` only when the plugin carries none. Options this
 * cannot resolve say nothing. Undefined means "no config was read".
 */
export function resolveKitAliases(
  viteConfig: { source: string } | undefined,
  svelteConfig: { source: string } | undefined
): KitAlias[] | undefined {
  const plugin = viteConfig ? sveltekitPluginConfig(viteConfig.source) : undefined;
  if (plugin?.kind === 'unresolvable') return undefined;
  if (plugin?.kind === 'resolved') {
    return compilePluginAliases(rawKitAliasesOf(plugin.config, plugin.bindings));
  }
  if (!svelteConfig) return undefined;
  return compileKitAliases(findKitAliasesInSvelteConfig(svelteConfig.source));
}

/** Conditions every Vite build of a Svelte app matches; `types`/`require` never apply to an ESM import. */
const MATCHED_CONDITIONS = new Set(['svelte', 'import', 'module', 'default']);
const IGNORED_CONDITIONS = new Set(['types', 'require']);

/**
 * The target a package `imports` value resolves to, walking conditions in declaration order as Node
 * does. A condition that depends on the environment (`node`, `browser`, `development`, …) makes the
 * answer unknowable here, so it resolves to nothing rather than to a branch that may not apply.
 */
export function importTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  for (const [condition, branch] of Object.entries(value)) {
    if (IGNORED_CONDITIONS.has(condition)) continue;
    return MATCHED_CONDITIONS.has(condition) ? importTarget(branch) : undefined;
  }
  return undefined;
}

/**
 * `aliases` followed by the project's package.json `imports` entries (`"#lib/*": "./src/lib/*"`),
 * after Kit's own: Vite's alias plugin resolves before Node-style subpath imports. The entries are
 * ordered by Node's precedence — exact keys, then patterns by longest prefix — because the alias
 * resolver takes the first match. Only a project-relative target counts; anything else is skipped,
 * which leaves the specifier unresolved as before.
 */
export function withPackageImports(
  aliases: KitAlias[] | undefined,
  packageJsonSource: string | undefined
): KitAlias[] | undefined {
  let imports: unknown;
  try {
    imports = (JSON.parse(packageJsonSource ?? '') as { imports?: unknown }).imports;
  } catch {
    return aliases;
  }
  if (!imports || typeof imports !== 'object') return aliases;
  const entries: KitAlias[] = [];
  for (const [key, raw] of Object.entries(imports)) {
    const target = importTarget(raw);
    if (target === undefined || !target.startsWith('./')) continue;
    const star = key.endsWith('/*');
    if (star !== target.endsWith('/*') || key.slice(0, star ? -2 : undefined).includes('*')) continue;
    entries.push({
      find: star ? key.slice(0, -2) : key,
      replacement: normalizeAliasValue(target.slice(2)),
      match: star ? 'contents' : 'exact'
    });
  }
  entries.sort((a, b) =>
    a.match === b.match ? (a.match === 'exact' ? 0 : b.find.length - a.find.length) : a.match === 'exact' ? -1 : 1
  );
  return entries.length > 0 ? [...(aliases ?? DEFAULT_KIT_ALIASES), ...entries] : aliases;
}

/** Parse a config source to a program, or undefined when it cannot be parsed. */
function programOf(source: string, filename: string): Program | undefined {
  try {
    return parseModuleProgram(source, filename).program ?? undefined;
  } catch {
    return undefined;
  }
}

/** `kit.paths.base` from a `svelte.config.{js,ts}` source. */
export function findKitPathsBaseInSvelteConfig(source: string): { value?: string } | undefined {
  const program = programOf(source, 'svelte.config.js');
  if (!program) return undefined;
  const config = resolveConfigObject(program);
  if (!config) return undefined;
  const bindings = collectTopLevelBindings(program);
  const kit = propOf(config, 'kit');
  const kitObj = kit ? unwrapToObjectExpression(kit.value as Expression, bindings) : undefined;
  return kitObj ? basePathOf(kitObj, bindings, constBindings(program, bindings)) : undefined;
}

/** The names an expression or a pattern is written with, without the names of properties. */
function namesIn(node: TsExpression): Set<string> {
  const names = new Set<string>();
  const keys = new Set<unknown>();
  walkEstree(node, (n) => {
    if (n.type === 'MemberExpression' && !n.computed) keys.add(n.property);
    else if (n.type === 'Property' && !n.computed && !n.shorthand) keys.add(n.key);
    else if (n.type === 'Identifier' && !keys.has(n)) names.add(n.name);
  });
  return names;
}

/**
 * The names of a config file whose object may be changed after its declaration: a member of it is written, a method
 * of it other than `growing` is called, it is handed to a function other than `readers`, or one of these happens to a
 * name that may hold it or a part of it.
 */
function changedNames(program: Program, readers: Set<string>, growing: Set<string> = new Set()): Set<string> {
  const changed = new Set<string>();
  const holders: { names: Set<string>; of: Set<string> }[] = [];
  const exports = new Set(program.body.map(moduleExportsOf));
  // A top-level name is kept as it is, so a caller can look it up; a local one is told apart by its binder.
  const binderIds = new Map<unknown, number>();
  const keysIn = (node: TsExpression, binders: ReadonlyMap<string, unknown>) =>
    new Set(
      [...namesIn(node)].map((name) => {
        const binder = binders.get(name);
        if (binder === undefined) return name;
        if (!binderIds.has(binder)) binderIds.set(binder, binderIds.size);
        return `${name}\0${binderIds.get(binder)}`;
      })
    );
  walkBound(program, (n, binders) => {
    const change = (node: TsExpression) => {
      for (const key of keysIn(node, binders)) changed.add(key);
    };
    const changeOwner = (target: TsExpression) => {
      if (unwrapTs(target).type === 'MemberExpression') change(target);
    };
    if (n.type === 'AssignmentExpression') {
      // `[o.a] = …` and `({ x: o.a } = …)` write a member too.
      if (!exports.has(n)) walkEstree(n.left, changeOwner);
      holders.push({ names: keysIn(n.left, binders), of: keysIn(n.right, binders) });
    } else if (n.type === 'UpdateExpression' || (n.type === 'UnaryExpression' && n.operator === 'delete')) {
      changeOwner(n.argument);
    } else if (n.type === 'CallExpression' || n.type === 'NewExpression') {
      const callee = unwrapTs(n.callee);
      const method =
        callee.type === 'MemberExpression' && !callee.computed ? (callee.property as { name?: string }).name : '';
      if (!growing.has(method ?? '')) changeOwner(n.callee);
      const { name } = n.callee as { name?: string };
      if (!name || !readers.has(name) || binders.has(name)) n.arguments.forEach(change);
    } else if (n.type === 'VariableDeclarator' && n.init) {
      holders.push({ names: keysIn(n.id, binders), of: keysIn(n.init, binders) });
    } else if (n.type === 'AssignmentPattern') {
      holders.push({ names: keysIn(n.left, binders), of: keysIn(n.right, binders) });
    } else if (n.type === 'ForOfStatement' || n.type === 'ForInStatement') {
      walkEstree(n.left, changeOwner);
      holders.push({ names: keysIn(n.left, binders), of: keysIn(n.right, binders) });
    }
  });
  for (let size = -1; size !== changed.size;) {
    size = changed.size;
    for (const { names, of } of holders)
      if ([...names].some((name) => changed.has(name))) for (const name of of) changed.add(name);
  }
  return changed;
}

/** The top-level names of a config file that `knownObject` reads through. */
interface ConfigNames {
  /** The constants whose object nothing changes after its declaration, or every binding without `identity`. */
  consts: Map<string, TsExpression>;
  /**
   * The local names of `defineConfig` from Vite or Vitest, which returns its argument. Without it the value need not be
   * certain: any call with one argument is read as that argument, and a computed key is passed over.
   */
  identity?: Set<string>;
  /** The expression the file exports, unless what `module.exports` holds may be changed after. */
  exported?: Expression;
}

/** The names for a value that must be certain. */
function configNames(program: Program): ConfigNames {
  const bindings = collectTopLevelBindings(program);
  const identity = ['vite', 'vitest/config'].flatMap((from) => [
    ...collectNamedImportAliases(program, from, new Set(['defineConfig']))
  ]);
  const changed = changedNames(program, new Set([...identity, ...sveltekitLocalNames(program)]));
  const consts = [...constBindings(program, bindings)].filter(([name]) => !changed.has(name));
  const esm = program.body.some((stmt) => stmt.type === 'ExportDefaultDeclaration');
  const exported = esm || !changed.has('module') ? findExportedExpression(program) : undefined;
  return { consts: new Map(consts), identity: new Set(identity), exported };
}

/** `ConfigNames`, or the names in scope where an expression is written. */
type NamesAt = ConfigNames | ((at: TsExpression) => ConfigNames);

/**
 * The expression that gives `expr` its value, read through constants that are not changed and Vite's
 * `defineConfig(config)`. It ends at anything that could make the value another one, such as a `let` or another call.
 */
function sourceOf(expr: TsExpression | undefined, namesAt: NamesAt): Expression | undefined {
  let current = expr && unwrapTs(expr);
  for (let i = 0; i < 3; i++) {
    let next: TsExpression | undefined;
    const names = current && (typeof namesAt === 'function' ? namesAt(current) : namesAt);
    if (current?.type === 'Identifier') next = names!.consts.get(current.name);
    else if (current?.type === 'CallExpression') {
      const { name } = current.callee as { name?: string };
      const same = names!.identity ? names!.identity.has(name ?? '') : current.arguments.length === 1;
      next = same ? (current.arguments[0] as Expression) : undefined;
    }
    if (!next) break;
    current = unwrapTs(next);
  }
  return current;
}

/** `unwrapToObjectExpression`, but only where the literal is the object itself, without a computed key that may stand for any other. */
function sameObject(expr: TsExpression | undefined, namesAt: NamesAt): ObjectExpression | undefined {
  const source = sourceOf(expr, namesAt);
  if (source?.type !== 'ObjectExpression') return undefined;
  const names = typeof namesAt === 'function' ? namesAt(source) : namesAt;
  return names.identity && source.properties.some((p) => p.type === 'Property' && p.computed) ? undefined : source;
}

/** `sameObject`, when it has no spread. */
function knownObject(expr: TsExpression | undefined, names: ConfigNames): ObjectExpression | undefined {
  const obj = sameObject(expr, names);
  return obj?.properties.some((p) => p.type === 'SpreadElement') ? undefined : obj;
}

/** A known object's `key`, when that is a known object too. */
function knownObjectAt(
  obj: ObjectExpression | undefined,
  key: string,
  names: ConfigNames
): ObjectExpression | undefined {
  const p = obj && propOf(obj, key);
  return p ? knownObject(p.value as Expression, names) : undefined;
}

/** Whether `router.type` is the literal `'hash'` in a SvelteKit config object whose value is known. */
function isHashRouter(kitConfig: ObjectExpression | undefined, names: ConfigNames): boolean {
  const router = knownObjectAt(kitConfig, 'router', names);
  return stringLiteralOf(router && (propOf(router, 'type')?.value as Expression)) === 'hash';
}

/** Whether `kit.router.type` is the literal `'hash'` in a config whose value is known. */
export function findKitHashRouterInSvelteConfig(source: string): boolean {
  return resolveKitHashRouter(undefined, { source });
}

/**
 * Local names bound to `sveltekit` imported from '@sveltejs/kit/vite'. When no such import is
 * found (an unusual or unparsed import form), the bare name `sveltekit` is assumed — the call
 * shape is distinctive enough that a false match is not a realistic concern.
 */
function sveltekitLocalNames(program: Program): Set<string> {
  const out = collectNamedImportAliases(program, '@sveltejs/kit/vite', new Set(['sveltekit']));
  if (out.size === 0) out.add('sveltekit');
  return out;
}

type PluginConfig =
  | { kind: 'no-plugin-config' }
  | { kind: 'unresolvable' }
  | {
      kind: 'resolved';
      config: ObjectExpression;
      /** The argument as written, for a reader that must rule out a merge or a spread first. */
      arg: Expression;
      program: Program;
      bindings: Map<string, TsExpression>;
    };

/** The options object passed to the `sveltekit()` plugin in a Vite config source (since Kit 2.62). */
function sveltekitPluginConfig(source: string): PluginConfig {
  const none: PluginConfig = { kind: 'no-plugin-config' };
  const program = programOf(source, 'vite.config.ts');
  if (!program) return none;
  const config = resolveConfigObject(program);
  if (!config) return none;
  const bindings = collectTopLevelBindings(program);
  const plugins = propOf(config, 'plugins');
  const pluginsValue = plugins ? unwrapTs(plugins.value as Expression) : undefined;
  if (pluginsValue?.type !== 'ArrayExpression') return none;

  const locals = sveltekitLocalNames(program);
  for (const el of pluginsValue.elements) {
    if (!el || el.type === 'SpreadElement') continue;
    const call = unwrapTs(el as Expression);
    if (call.type !== 'CallExpression') continue;
    if (call.callee.type !== 'Identifier' || !locals.has(call.callee.name)) continue;
    const arg = call.arguments[0] as Expression | undefined;
    if (arg === undefined) return none; // sveltekit() — svelte.config still applies
    const kitConfig = unwrapToObjectExpression(arg, bindings);
    return kitConfig ? { kind: 'resolved', config: kitConfig, arg, program, bindings } : { kind: 'unresolvable' };
  }
  return none;
}

/**
 * What a function returns, with the names the function binds there: its expression body, or the argument of each
 * `return` outside its nested functions.
 */
function returnedBy(
  fn: ArrowFunctionExpression | FunctionExpression | FunctionDeclaration
): { value: TsExpression | undefined; shadowed: Set<string> }[] {
  const params = scopeIntroducedNames(fn);
  if (fn.body.type !== 'BlockStatement') return [{ value: fn.body, shadowed: params }];
  const returned: { value: TsExpression | undefined; shadowed: Set<string> }[] = [];
  walkEvalScope(
    fn.body,
    (n, shadowed) => {
      if (n.type === 'ReturnStatement') returned.push({ value: n.argument ?? undefined, shadowed });
      return undefined;
    },
    params
  );
  return returned;
}

type Positioned = { start: number; end: number };

function within(node: TsExpression, outer: Expression | FunctionDeclaration): boolean {
  const n = node as TsExpression & Positioned;
  const o = outer as (Expression | FunctionDeclaration) & Positioned;
  return o.start <= n.start && n.end <= o.end;
}

/**
 * Whether a Vite config without readable plugin options may still pass some. It passes none when every config the file
 * exports, directly or from a function, is an object written there whose `plugins`, which nothing replaces, is a list
 * written in the file with a `sveltekit()` of its own, and every `sveltekit()` call in the file has no argument. A spread
 * in that list, or a later `push` or `unshift`, can only add a second SvelteKit plugin. Any other change of the list
 * makes it unknown.
 */
function mayPassPluginOptions(source: string): boolean {
  const program = programOf(source, 'vite.config.ts');
  if (!program) return true;
  const names = configNames(program);
  const exported = sourceOf(names.exported, names) as Expression | FunctionDeclaration | undefined;
  const isFunction =
    exported?.type === 'ArrowFunctionExpression' ||
    exported?.type === 'FunctionExpression' ||
    exported?.type === 'FunctionDeclaration';
  const locals = sveltekitLocalNames(program);
  const grown = changedNames(program, new Set([...names.identity!, ...locals]), new Set(['push', 'unshift']));
  const lists = new Map([...constBindings(program, collectTopLevelBindings(program))].filter(([n]) => !grown.has(n)));
  const top = { ...names, lists, locals };
  const returned = isFunction
    ? returnedBy(exported)
    : [{ value: exported as Expression | undefined, shadowed: new Set<string>() }];
  const startsKit = ({ value, shadowed }: { value: TsExpression | undefined; shadowed: Set<string> }): boolean => {
    const inner = {
      consts: new Map([...names.consts].filter(([name]) => !shadowed.has(name))),
      lists: new Map([...lists].filter(([name]) => !shadowed.has(name))),
      identity: new Set([...names.identity!].filter((name) => !shadowed.has(name))),
      locals: new Set([...locals].filter((name) => !shadowed.has(name)))
    };
    // What a top-level constant holds is read in the scope it is written in.
    const at = (node: TsExpression) => (isFunction && within(node, exported) ? inner : top);
    const config = sameObject(value, at);
    const listed = config && propOf(config, 'plugins');
    const list = listed && sourceOf(listed.value as Expression, (node) => ({ ...at(node), consts: at(node).lists }));
    if (list?.type !== 'ArrayExpression') return false;
    return list.elements.some((el) => {
      const call = el && unwrapTs(el as Expression);
      return (
        call?.type === 'CallExpression' && call.callee.type === 'Identifier' && at(call).locals.has(call.callee.name)
      );
    });
  };
  if (returned.length === 0 || !returned.every(startsKit)) return true;
  const passed: number[] = [];
  walkEstree(program, (n) => {
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && locals.has(n.callee.name))
      passed.push(n.arguments.length);
  });
  return passed.some((count) => count > 0);
}

/**
 * The SvelteKit config in effect, with the precedence of `resolveKitPathsBase`, when its value is known. `certain` also
 * rules out what the files leave open, such as a later change or options of a shared Vite config.
 */
function knownKitOptions<C extends { source: string }>(
  viteConfig: C | undefined,
  svelteConfig: C | undefined,
  certain: boolean
): { config: C; kit: ObjectExpression; names: ConfigNames } | undefined {
  const namesOf = (program: Program): ConfigNames =>
    certain
      ? configNames(program)
      : { consts: collectTopLevelBindings(program), exported: findExportedExpression(program) };
  const plugin = viteConfig ? sveltekitPluginConfig(viteConfig.source) : undefined;
  if (plugin?.kind === 'unresolvable') return undefined;
  if (plugin?.kind === 'resolved') {
    const names = namesOf(plugin.program);
    if (certain && !sameObject(names.exported, names)) return undefined;
    const kit = knownObject(plugin.arg, names);
    return kit && { config: viteConfig!, kit, names };
  }
  if (certain && viteConfig && mayPassPluginOptions(viteConfig.source)) return undefined;
  const program = svelteConfig && programOf(svelteConfig.source, 'svelte.config.js');
  if (!program) return undefined;
  const names = namesOf(program);
  const kit = knownObjectAt(knownObject(names.exported, names), 'kit', names);
  return kit && { config: svelteConfig, kit, names };
}

/**
 * The config file that holds the SvelteKit options in effect, or undefined when that is left open: a Vite config that
 * may or may not pass options beside a `svelte.config`, or a `svelte.config` whose Vite config is not known.
 */
export function kitOptionsFile<C extends { source: string }>(
  viteConfig: C | undefined,
  svelteConfig: C | undefined
): C | undefined {
  if (!svelteConfig) return viteConfig;
  if (!viteConfig) return undefined;
  if (sveltekitPluginConfig(viteConfig.source).kind !== 'no-plugin-config') return viteConfig;
  return mayPassPluginOptions(viteConfig.source) ? undefined : svelteConfig;
}

/** `paths.base` from the `sveltekit()` plugin config in a Vite config source. */
export function findKitPathsBaseInViteConfig(source: string): ViteKitConfigResult {
  const plugin = sveltekitPluginConfig(source);
  if (plugin.kind !== 'resolved') return plugin;
  const base = basePathOf(plugin.config, plugin.bindings, constBindings(plugin.program, plugin.bindings));
  return base ? { kind: 'resolved', base } : { kind: 'resolved' };
}

/**
 * The project's effective `kit.paths.base`, following SvelteKit's precedence: the `sveltekit()`
 * plugin config when it carries one, otherwise `svelte.config`. `file` is the config the base
 * came from (as passed in by the caller). Undefined means "no base path" — the gate stays shut.
 */
export function resolveKitPathsBase(
  viteConfig: { file: string; source: string } | undefined,
  svelteConfig: { file: string; source: string } | undefined
): { value?: string; file: string } | undefined {
  if (viteConfig) {
    const result = findKitPathsBaseInViteConfig(viteConfig.source);
    if (result.kind === 'unresolvable') return undefined;
    if (result.kind === 'resolved') {
      return result.base ? { ...result.base, file: viteConfig.file } : undefined;
    }
  }
  if (!svelteConfig) return undefined;
  const base = findKitPathsBaseInSvelteConfig(svelteConfig.source);
  return base ? { ...base, file: svelteConfig.file } : undefined;
}

/**
 * Whether the project uses the hash router, with the precedence of `resolveKitPathsBase`: plugin
 * options decide when they are there, and say nothing when they cannot be resolved. What the files leave open counts as the
 * hash router where it is written: taking its page shell for a rendered page reports what no visitor gets.
 */
export function resolveKitHashRouter(
  viteConfig: { source: string } | undefined,
  svelteConfig: { source: string } | undefined
): boolean {
  const known = knownKitOptions(viteConfig, svelteConfig, false);
  return known !== undefined && isHashRouter(known.kit, known.names);
}

type CsrfOption = NonNullable<Project['csrfDisabled']>['option'];

/**
 * The option of a SvelteKit config object that turns its cross-site form check off, when its value is
 * known. Nothing when `kit.files` moves the routes or the hooks, where nobody reads what they do.
 */
function csrfOffOption(
  kitConfig: ObjectExpression | undefined,
  names: ConfigNames
): { option: CsrfOption; at: Property } | undefined {
  const csrf = knownObjectAt(kitConfig, 'csrf', names);
  if (!csrf) return undefined;
  if (propOf(kitConfig!, 'files')) {
    const files = knownObjectAt(kitConfig, 'files', names);
    if (!files || ['src', 'routes', 'hooks'].some((key) => propOf(files, key))) return undefined;
  }
  const valueOf = (p: Property | undefined) => p && resolveBinding(p.value as Expression, names.consts);
  const checkOrigin = propOf(csrf, 'checkOrigin');
  const check = valueOf(checkOrigin);
  if (check?.type === 'Literal' && check.value === false) return { option: 'checkOrigin', at: checkOrigin! };
  const trustedOrigins = propOf(csrf, 'trustedOrigins');
  const origins = valueOf(trustedOrigins);
  const any =
    origins?.type === 'ArrayExpression' && origins.elements.some((e) => e?.type === 'Literal' && e.value === '*');
  return any ? { option: 'trustedOrigins', at: trustedOrigins! } : undefined;
}

/**
 * Where the project turns off SvelteKit's cross-site form check, with the precedence of
 * `resolveKitPathsBase`. A value that is not literal is taken as on.
 */
export function resolveKitCsrfDisabled(
  viteConfig: { file: string; source: string } | undefined,
  svelteConfig: { file: string; source: string } | undefined
): Project['csrfDisabled'] {
  const known = knownKitOptions(viteConfig, svelteConfig, true);
  const hit = known && csrfOffOption(known.kit, known.names);
  if (!hit) return undefined;
  const { file, source } = known.config;
  const { wrapped } = parseModuleProgram(source, file);
  return {
    file,
    // acorn attaches start/end offsets that @types/estree's BaseNode doesn't declare.
    line: Math.max(0, lineOf(wrapped, (hit.at as Property & { start: number }).start) - 1),
    option: hit.option,
    suppressions: collectSuppressions(source)
  };
}
