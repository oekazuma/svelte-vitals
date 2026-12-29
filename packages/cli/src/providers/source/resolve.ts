import type { AST } from 'svelte/compiler';
import type { Config } from '@svelte-vitals/core';
import type { BranchStep, ComponentFacts, HeadingInfo, KitAlias, Runtime } from '@svelte-vitals/core/internal';
import {
  attrTextOf,
  collectConstantListExports,
  collectFalseExports,
  hasRel,
  parseModuleProgram,
  resolveRepoLocalPath,
  unwrapTs
} from '@svelte-vitals/core/internal';
import type { ChildrenSite, ParsedFile, ParsedTag, PropArgs } from './parse.js';
import { findAdapter } from './adapters/index.js';
import { addImportsFromProgram, importOf, type ImportMap } from './imports.js';
import { argsOf, decidedArms, HOLE, parseFile, setsDocumentTitle, tagsInHead } from './parse.js';

/** Props a heading component conventionally takes its element from (`<Heading tag="h1">`, `as`, `element`, `is`). */
const HEADING_TAG_PROPS = new Set(['tag', 'as', 'element', 'is']);

interface ResolveResult {
  tags: ParsedTag[];
  broad: boolean;
  /** `fileRel`'s own headings, content it passes to a resolved component placed where that component renders it. */
  ownHeadings: HeadingInfo[];
  /** `parsed.renderPaths`, placed the same way. */
  renderPaths: ReadonlyMap<string, BranchStep[]>;
  /** `parsed.childrenSites`, placed the same way. */
  childrenSites?: ChildrenSite[];
  /** `parsed.renderOffsets`. */
  renderOffsets: ReadonlyMap<string, number>;
  /**
   * Headings belonging to STRICT descendants reached via layer 3 — never `fileRel`'s
   * own headings (routes.ts already collects those from the chain file directly;
   * including them here too would double-count). Paths are addressed in `fileRel`'s space:
   * groups below `parsed.headingGroups` are its own blocks, each component instance above them.
   */
  headings: HeadingInfo[];
  /** Group numbers `headings` and `fileRel`'s own headings use together. */
  groupSpan: number;
  /** A heading of an undetermined level may render: a descendant's `<svelte:element>`, or an unfollowable component given a literal heading tag. */
  dynamicHeading: boolean;
  /** What `dynamicHeading` means, from a component loaded with `import()`: it holds only where the route is never server-rendered. */
  clientOnlyHeading: boolean;
}

/** What a `.ts`/`.js` barrel forwards: export name → the binding behind it, plus its `export *` sources. */
export interface ModuleExports {
  named: ImportMap;
  stars: string[];
  /** Exports that are constant lists the module never writes (correctness/each-key). */
  lists: Set<string>;
  /** Exports that are the literal `false` (`parseFalseExports`). */
  falses: Set<string>;
  /** Exported functions that set `document.title` (`setsDocumentTitle`). */
  titleSetters: Set<string>;
}

/**
 * Per-run read+parse memo, keyed by project-root-relative path (as normalized by
 * chainFiles / resolveExport). Shared across routes so a file imported by
 * many pages (a root layout, a common $lib component) is only parsed once per run.
 * Barrel modules share it so the dev dashboard's per-file invalidation reaches them too.
 */
export type ParseCache = Map<string, Promise<ParsedFile | ModuleExports>>;

/**
 * Read and parse `rel` at most once per cache. The cached value is a Promise (not
 * the resolved ParsedFile) so that concurrent callers racing on the same file
 * (collectRoutes resolves all routes in parallel) share a single in-flight parse
 * instead of triggering duplicate reads/parses.
 *
 * If the read or parse rejects, the rejected promise stays cached: every caller
 * that shares the file sees the same failure. This matches pre-cache behavior,
 * where a single malformed route file already failed the whole run (exit 2, see
 * Plan 002's characterization tests) — the cache does not change that contract.
 */
export function readAndParse(rt: Runtime, cwd: string, rel: string, cache: ParseCache): Promise<ParsedFile> {
  // `.svelte` keys only ever hold a ParsedFile; barrels are `.ts`/`.js`.
  let hit = cache.get(rel) as Promise<ParsedFile> | undefined;
  if (!hit) {
    hit = rt.readFile(rt.join(cwd, rel)).then((source) => parseFile(source, rel));
    cache.set(rel, hit);
  }
  return hit;
}

function nameOf(node: { type: string; name?: string; value?: unknown }): string {
  return node.type === 'Identifier' ? node.name! : String(node.value);
}

/** A barrel's value re-exports. A module that does not parse forwards nothing, so its components stay unresolved. */
function moduleExportsOf(source: string, rel: string): ModuleExports {
  const out: ModuleExports = {
    named: new Map(),
    stars: [],
    lists: new Set(),
    falses: new Set(),
    titleSetters: new Set()
  };
  let program;
  try {
    program = parseModuleProgram(source, rel).program;
  } catch {
    return out;
  }
  out.lists = collectConstantListExports(program);
  out.falses = collectFalseExports(program);
  out.titleSetters = titleSetterExports(program);
  const imports: ImportMap = new Map();
  addImportsFromProgram(program, imports);
  for (const node of program?.body ?? []) {
    if (node.exportKind === 'type') continue;
    if (node.type === 'ExportAllDeclaration') {
      if (!node.exported) out.stars.push(String(node.source.value));
    } else if (node.type === 'ExportNamedDeclaration') {
      for (const spec of node.specifiers) {
        if (spec.exportKind === 'type') continue;
        const local = nameOf(spec.local);
        const binding = node.source ? { source: String(node.source.value), imported: local } : imports.get(local);
        if (binding) out.named.set(nameOf(spec.exported), binding);
      }
    } else if (node.type === 'ExportDefaultDeclaration' && node.declaration.type === 'Identifier') {
      const binding = imports.get(node.declaration.name);
      if (binding) out.named.set('default', binding);
    }
  }
  return out;
}

/** What component resolution reads through: the run's runtime, parse cache and compiled Kit aliases. */
export interface ResolveCtx {
  rt: Runtime;
  cwd: string;
  cache: ParseCache;
  aliases: readonly KitAlias[] | undefined;
}

function readModuleExports(ctx: ResolveCtx, rel: string): Promise<ModuleExports> {
  let hit = ctx.cache.get(rel) as Promise<ModuleExports> | undefined;
  if (!hit) {
    // A module that exists but cannot be read exports nothing, like one that does not parse.
    hit = ctx.rt.readFile(ctx.rt.join(ctx.cwd, rel)).then(
      (source) => moduleExportsOf(source, rel),
      (): ModuleExports => ({
        named: new Map(),
        stars: [],
        lists: new Set(),
        falses: new Set(),
        titleSetters: new Set()
      })
    );
    ctx.cache.set(rel, hit);
  }
  return hit;
}

/** Exported functions whose body sets `document.title`, however they are exported (`default` included). */
function titleSetterExports(program: ReturnType<typeof parseModuleProgram>['program']): Set<string> {
  const isFn = (n: { type?: string } | undefined) =>
    n?.type === 'FunctionDeclaration' || n?.type === 'ArrowFunctionExpression' || n?.type === 'FunctionExpression';
  const setters = new Set<string>();
  const exported = new Map<string, string>();
  const names = new Set<string>();
  for (const node of program?.body ?? []) {
    const own = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
    if (own?.type === 'FunctionDeclaration' && own.id && setsDocumentTitle([own.body])) setters.add(own.id.name);
    if (own?.type === 'VariableDeclaration')
      for (const d of own.declarations) {
        const init = unwrapTs(d.init);
        const fn = init?.type === 'ArrowFunctionExpression' || init?.type === 'FunctionExpression';
        if (fn && d.id.type === 'Identifier' && setsDocumentTitle([init.body])) setters.add(d.id.name);
      }
    if (node.type === 'ExportNamedDeclaration') {
      for (const name of own?.id
        ? [own.id.name]
        : (own?.declarations ?? []).map((d: { id: { name?: string } }) => d.id.name))
        if (name) exported.set(name, name);
      if (!node.source) for (const spec of node.specifiers) exported.set(nameOf(spec.exported), nameOf(spec.local));
    }
    if (node.type === 'ExportDefaultDeclaration') {
      const decl = node.declaration;
      if (decl.type === 'Identifier') exported.set('default', decl.name);
      else if (isFn(decl) && setsDocumentTitle([decl.body])) names.add('default');
    }
  }
  for (const [name, local] of exported) if (setters.has(local)) names.add(name);
  return names;
}

type Target = 'component' | 'list' | 'false' | 'titleSetter';

/** Re-export hops followed before giving up; also what ends an `export *` cycle. */
const MAX_REEXPORT_HOPS = 8;

/**
 * The existing `.svelte` file behind export `name` of module `spec`, following barrel re-exports
 * — or, for `target: 'list'`/`'false'`, the module declaring it when it is a constant list / the literal `false`.
 * Extensionless specifiers try `.svelte` first (projects that add it to `resolve.extensions`),
 * then Vite's own `.js`/`.ts` and `index` lookups; an explicit `.js` may name its `.ts` source,
 * and a `.svelte` that is no file the runes module Vite finds by appending `.js`/`.ts`.
 */
async function resolveExport(
  ctx: ResolveCtx,
  spec: string,
  fromRel: string,
  name: string,
  target: Target = 'component',
  hops = 0,
  // Per lookup, not in the shared ParseCache: the dev dashboard invalidates that per file, which
  // a memo of results spanning several files would outlive. Without it, branching `export *`
  // cycles revisit the same states until the hop limit.
  memo = new Map<string, Promise<string | undefined>>()
): Promise<string | undefined> {
  if (name === '*' || hops > MAX_REEXPORT_HOPS) return undefined;
  const path = resolveRepoLocalPath(spec, fromRel, ctx.aliases);
  if (path === undefined) return undefined;
  const at = (candidate: string) => {
    const key = `${candidate}#${name}#${hops}`;
    let hit = memo.get(key);
    if (!hit) {
      hit = resolveExportAt(ctx, candidate, name, target, hops, memo);
      memo.set(key, hit);
    }
    return hit;
  };
  const found = await at(path);
  const sources = unbuiltSources(path, ctx.aliases);
  if (found || sources.length === 0 || (await isBuilt(ctx, path))) return found;
  for (const source of sources) {
    const hit = await at(source);
    if (hit) return hit;
  }
  return undefined;
}

/** Whether any file the lookup of `path` would read exists — a built entry that lacks the export is not unbuilt. */
async function isBuilt(ctx: ResolveCtx, path: string): Promise<boolean> {
  const variants = [path, `${path}.svelte`, `${path}.js`, `${path}.ts`, `${path}/index.js`, `${path}/index.ts`];
  if (path.endsWith('.js')) variants.push(`${path.slice(0, -3)}.ts`);
  for (const file of variants) if (await ctx.rt.exists(ctx.rt.join(ctx.cwd, file))) return true;
  return false;
}

/**
 * Where a package's `dist/` target is built from, tried when the target is not there: a workspace
 * package's `exports` name its build output, which an unbuilt checkout does not have yet.
 */
function unbuiltSources(path: string, aliases: readonly KitAlias[] | undefined): string[] {
  for (const { root } of aliases ?? []) {
    if (root === undefined || !path.startsWith(`${root}/dist/`)) continue;
    const rest = path.slice(root.length + '/dist/'.length);
    return [`${root}/src/${rest}`, `${root}/src/lib/${rest}`];
  }
  return [];
}

async function resolveExportAt(
  ctx: ResolveCtx,
  path: string,
  name: string,
  target: Target,
  hops: number,
  memo: Map<string, Promise<string | undefined>>
): Promise<string | undefined> {
  const exists = (rel: string) => ctx.rt.exists(ctx.rt.join(ctx.cwd, rel));
  // Only a module extension is one: `dua.model` names `dua.model.ts`.
  const ext = /\.(svelte|md|svx|[cm]?[jt]sx?|json)$/.exec(path)?.[0];
  const component = target === 'component' && name === 'default';
  let modules: string[];
  // A markdown module a preprocessor (mdsvex) compiles to a component.
  if (ext === '.md' || ext === '.svx') return component && (await exists(path)) ? path : undefined;
  if (ext === '.svelte') {
    if (await exists(path)) return component ? path : undefined;
    modules = [`${path}.js`, `${path}.ts`];
  } else if (ext === undefined) {
    if (component && (await exists(`${path}.svelte`))) return `${path}.svelte`;
    modules = ['.js', '.ts', '/index.js', '/index.ts'].map((suffix) => path + suffix);
  } else if (ext === '.js') modules = [path, `${path.slice(0, -3)}.ts`];
  else modules = [path];
  for (const mod of modules) {
    if (!(await exists(mod))) continue;
    const exports = await readModuleExports(ctx, mod);
    const own =
      target === 'list'
        ? exports.lists
        : target === 'false'
          ? exports.falses
          : target === 'titleSetter'
            ? exports.titleSetters
            : undefined;
    if (own?.has(name)) return mod;
    const hit = exports.named.get(name);
    if (hit) return resolveExport(ctx, hit.source, mod, hit.imported, target, hops + 1, memo);
    if (name === 'default') return undefined; // `export *` never forwards a default
    for (const star of exports.stars) {
      const found = await resolveExport(ctx, star, mod, name, target, hops + 1, memo);
      if (found) return found;
    }
    return undefined;
  }
  return undefined;
}

/**
 * The `.svelte` files a component tag may render — several when a local holds one of several
 * components (`parsed.componentBindings`, or `parsed.componentUses` for the tag at `at`) — whether that
 * list is everything it may render, which of them only ever mount in the browser (loaded with
 * `import()` in a function), and where a component of it that was not found can render: on the
 * server too, or only in the browser.
 */
export async function resolveComponentFiles(
  ctx: ResolveCtx,
  name: string,
  parsed: ParsedFile,
  fileRel: string,
  at?: number
): Promise<{ files: string[]; complete: boolean; clientOnly?: Set<string>; missing?: 'server' | 'browser' }> {
  const files = new Set<string>();
  const loaded = new Set<string>();
  let complete = true;
  let missing: 'server' | 'browser' | undefined;
  const candidates = (at === undefined ? undefined : parsed.componentUses.get(at)) ??
    parsed.componentBindings.get(name) ?? [name];
  for (const candidate of candidates) {
    const info =
      typeof candidate !== 'string' ? candidate : candidate ? importOf(parsed.imports, candidate) : undefined;
    const file = info ? await resolveExport(ctx, info.source, fileRel, info.imported) : undefined;
    if (!file) {
      complete = false;
      if (typeof candidate !== 'string') missing ??= 'browser';
      else if (candidate !== 'undefined') missing = 'server';
    } else if (typeof candidate === 'string') files.add(file);
    else loaded.add(file);
  }
  const clientOnly = new Set([...loaded].filter((f) => !files.has(f)));
  return {
    files: [...files, ...clientOnly],
    complete,
    ...(clientOnly.size > 0 ? { clientOnly } : {}),
    ...(missing ? { missing } : {})
  };
}

/**
 * `components` without the `{#each}` blocks whose imported list (`EachBlockFact.importedList`)
 * resolves to a repo-local constant list — the same exemption a same-file constant gets.
 */
export async function dropConstantListEachBlocks(
  ctx: ResolveCtx,
  components: ComponentFacts[]
): Promise<ComponentFacts[]> {
  return Promise.all(
    components.map(async (c) => {
      if (!c.eachBlocks.some((e) => e.importedList)) return c;
      const constant = await Promise.all(
        c.eachBlocks.map(async ({ importedList: list }) =>
          list ? (await resolveExport(ctx, list.source, c.file, list.imported, 'list')) !== undefined : false
        )
      );
      return { ...c, eachBlocks: c.eachBlocks.filter((_, i) => !constant[i]) };
    })
  );
}

/** The locals of `parsed` among `names` imported from a repo-local module that exports them as the literal `false`. */
export async function falseImports(
  ctx: ResolveCtx,
  fileRel: string,
  parsed: ParsedFile,
  names: Iterable<string>
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const name of new Set(names)) {
    const info = parsed.imports.get(name);
    if (info && (await resolveExport(ctx, info.source, fileRel, info.imported, 'false'))) out.add(name);
  }
  return out;
}

/** Whether `parsed`'s script calls an imported repo-local function that sets `document.title`. */
export async function titleSetterCalled(ctx: ResolveCtx, fileRel: string, parsed: ParsedFile): Promise<boolean> {
  for (const name of parsed.scriptCalls ?? []) {
    const info = parsed.imports.get(name);
    if (info && (await resolveExport(ctx, info.source, fileRel, info.imported, 'titleSetter'))) return true;
  }
  return false;
}

export function offsetPath(path: BranchStep[], base: number): BranchStep[] {
  return base === 0 ? path : path.map((step) => ({ ...step, group: step.group + base }));
}

/** `heading` re-addressed below `prefix`, its own group numbers shifted up by `base`. */
export function nestHeading(heading: HeadingInfo, prefix: BranchStep[], base: number): HeadingInfo {
  const { path: own, ...rest } = heading;
  const path = [...prefix, ...offsetPath(own ?? [], base)];
  return path.length > 0 ? { ...rest, path } : rest;
}

/** A tag one of several exclusive components renders: it may render, with no literal claim (as in `conditionalTags`). */
function maybeTag(tag: ParsedTag): ParsedTag {
  const { text: _text, noindex: _noindex, jsonld: _jsonld, hreflang: _hreflang, ...shape } = tag;
  return { ...shape, value: 'dynamic' };
}

/** Tag kinds a broad (opaque) meta source is assumed to possibly set, all dynamic. */
export const BROAD_KINDS: ParsedTag[] = [
  { kind: 'title', value: 'dynamic' },
  { kind: 'meta', name: 'description', value: 'dynamic' },
  { kind: 'link', rel: 'canonical', value: 'dynamic' },
  { kind: 'meta', property: 'og:title', value: 'dynamic' },
  { kind: 'meta', property: 'og:description', value: 'dynamic' },
  { kind: 'meta', property: 'og:image', value: 'dynamic' },
  { kind: 'meta', property: 'og:url', value: 'dynamic' },
  { kind: 'meta', name: 'twitter:card', value: 'dynamic' },
  { kind: 'meta', name: 'robots', value: 'dynamic' }
  // jsonld is intentionally omitted: structured data is a distinct concern, not a
  // meta-tag family a broad meta source implies (JsonLd has its own adapter).
];

/** Override key for singular tags in routes.ts's composed head (additive kinds never reach it). */
export function tagKey(tag: ParsedTag): string {
  switch (tag.kind) {
    case 'title':
      return 'title';
    case 'meta':
      return `meta:${tag.name ? `name=${tag.name}` : tag.property ? `prop=${tag.property}` : '?'}`;
    case 'link':
      return hasRel(tag, 'canonical') ? 'link:canonical' : `link:${tag.rel ?? '?'}`;
    case 'jsonld':
      return 'jsonld';
    case 'script':
      return `script:${tag.href ?? '?'}`;
  }
}

/**
 * Resolve a file's specific head tags (layer 1 + component layers 2/3/4) and whether
 * a broad (opaque) meta source is present. Includes transitive recursion (depth-limited, cycle-guarded).
 */
/** `use`'s attributes with a prop this file passes on unchanged (`{view}`, `view={view}`) replaced by what the parent passed it. */
function forwarded(
  attributes: AST.Component['attributes'],
  held: ReadonlyMap<string, string>,
  passed: AST.Component['attributes'] | undefined
): AST.Component['attributes'] {
  if (!passed || held.size === 0 || passed.some((a) => a.type === 'SpreadAttribute')) return attributes;
  return attributes.map((a) => {
    if (a.type !== 'Attribute') return a;
    const tag = Array.isArray(a.value) ? (a.value.length === 1 ? a.value[0] : undefined) : a.value;
    const local =
      tag !== true && tag?.type === 'ExpressionTag' && tag.expression.type === 'Identifier'
        ? tag.expression.name
        : undefined;
    const prop = local === undefined ? undefined : held.get(local);
    const from = prop === undefined ? [] : passed.filter((p) => p.type === 'Attribute' && p.name === prop);
    return from.length === 1 ? { ...a, value: (from[0] as AST.Attribute).value } : a;
  });
}

export async function resolveFileTags(
  rt: Runtime,
  cwd: string,
  fileRel: string,
  parsed: ParsedFile,
  config: Config,
  depth: number,
  visited: Set<string>,
  // Defaults to a fresh, single-call cache so existing direct callers (e.g. unit
  // tests exercising this function in isolation) don't need to pass one; real
  // callers (routes.ts) always pass the shared per-run cache explicitly.
  cache: ParseCache = new Map(),
  // The project's compiled `kitAliases` (undefined -> the `$lib`-only
  // default), forwarded to every layer-3 component resolution, including recursive calls.
  aliases?: readonly KitAlias[],
  // Set when a parent renders this file inside `<svelte:head>`: the literal props it passes.
  inHead?: PropArgs,
  // The attributes of the use that renders this file, for the props it passes on unchanged.
  passed?: AST.Component['attributes']
): Promise<ResolveResult> {
  const tags: ParsedTag[] = [...parsed.headTags, ...(inHead ? tagsInHead(parsed, inHead) : [])];
  const nested: { headings: HeadingInfo[]; at: BranchStep[]; base: number; offset: number }[] = [];
  // HOLE id → where the component it was passed to renders it, in this file's group space.
  const holes = new Map<number, BranchStep[]>();
  // Content passed to a component that cannot be followed renders wherever, and whenever, that component
  // chooses — a dialog's body, say — so it sits in a one-arm block of its own. Its group numbers are
  // taken once `groupSpan` covers every followed component, as `place` runs only after the loop.
  const opaque = new Map<number, BranchStep>();
  const place = (path: BranchStep[]) =>
    path.flatMap((s) => {
      if (s.branch !== HOLE) return [s];
      const rendered = holes.get(s.group);
      if (rendered) return rendered;
      let step = opaque.get(s.group);
      if (!step) opaque.set(s.group, (step = { group: groupSpan++, branch: 0 }));
      return [step];
    });
  let groupSpan = parsed.headingGroups;
  let dynamicHeading = false;
  let clientOnlyHeading = false;
  let broad = false;
  const ctx: ResolveCtx = { rt, cwd, cache, aliases };

  for (const use of parsed.components) {
    const info = importOf(parsed.imports, use.name);
    const attributes = forwarded(use.attributes, parsed.heldProps, passed);

    // Layer 2: known-package adapter, of the import the name means at this use.
    const here = parsed.componentUses.get(use.start);
    const target =
      here === undefined
        ? info
        : here.length === 1 && typeof here[0] === 'string'
          ? importOf(parsed.imports, here[0])
          : undefined;
    const adapter = target ? findAdapter(target) : undefined;
    if (adapter) {
      const result = adapter.resolve(use);
      const adapted = [...result.tags, ...(use.clientOnly && result.broad ? BROAD_KINDS : [])];
      tags.push(
        ...(use.conditional ? adapted.map(maybeTag) : adapted).map((t) =>
          use.clientOnly ? { ...t, clientOnly: true as const } : t
        )
      );
      broad = broad || (result.broad && !use.clientOnly);
      continue;
    }

    // Layer 3: transitively resolve a user component in src/.
    const found = depth > 0 ? await resolveComponentFiles(ctx, use.name, parsed, fileRel, use.start) : undefined;
    const unvisited = found?.files.filter((f) => !visited.has(f)) ?? [];
    // The component pass already skips and reports a component that does not parse; following it must not fail the run.
    const read = await Promise.all(unvisited.map((f) => readAndParse(rt, cwd, f, cache).catch(() => undefined)));
    const files = unvisited.filter((_, i) => read[i] !== undefined);
    const parsedFiles = read.filter((p) => p !== undefined);
    // A file that does not parse stays unfollowed; the ones that parse are still alternatives.
    const unreadable = files.length < unvisited.length;
    if (found && files.length > 0) {
      // Which of several components renders, or whether one renders at all, is runtime state.
      const exclusive = files.length > 1 || !found.complete || files.length < found.files.length;
      const childHead = inHead || use.inHead ? argsOf(parsed, use, inHead ?? new Map()) : undefined;
      const maybe = new Map<string, ParsedTag>();
      const headed: HeadingInfo[] = [];
      for (const [i, childRel] of files.entries()) {
        const childParsed = parsedFiles[i]!;
        const childVisited = new Set(visited).add(childRel);
        const child = await resolveFileTags(
          rt,
          cwd,
          childRel,
          childParsed,
          config,
          depth - 1,
          childVisited,
          cache,
          aliases,
          childHead,
          attributes
        );
        const clientOnly = use.clientOnly === true || found.clientOnly?.has(childRel) === true;
        // An opaque source it renders is client-only too, so it becomes may-render tags, not route-wide broad.
        const childTags = clientOnly
          ? [...child.tags, ...(child.broad ? BROAD_KINDS : [])].map((t) => ({ ...t, clientOnly: true as const }))
          : child.tags;
        broad = broad || (child.broad && !clientOnly);
        // An arm a prop this use decides never renders here, so neither do its headings.
        const supplied = [...(use.holes?.keys() ?? [])];
        const decided = decidedArms(childParsed, attributes, undefined, supplied, parsed.imports);
        const childHeadings = [...child.ownHeadings, ...child.headings]
          .filter(
            (h) => !h.path?.some((step) => decided.has(step.group) && decided.get(step.group) !== (step.branch === 0))
          )
          .map((h) =>
            h.path?.some((step) => decided.has(step.group))
              ? {
                  ...h,
                  path: h.path.map((step) => (decided.has(step.group) ? { ...step, always: true as const } : step))
                }
              : h
          );
        const childDynamic = childParsed.dynamicHeading || child.dynamicHeading;
        clientOnlyHeading = clientOnlyHeading || child.clientOnlyHeading;
        // A component in an `{#if}` arm competes for headings through its arm path, and its head tags
        // make no literal claim, like `conditionalTags`.
        if (!exclusive && !use.conditional) tags.push(...childTags);
        else for (const tag of childTags.map(maybeTag)) maybe.set(JSON.stringify(tag), tag);
        if (!exclusive) {
          // Each instance gets its own group range, so two instances' arms never fold as one block.
          nested.push({ headings: childHeadings, at: use.path, base: groupSpan, offset: use.offset });
          for (const [name, id] of use.holes ?? []) {
            const rendered = child.renderPaths
              .get(name)
              ?.map((step) => (decided.has(step.group) ? { ...step, always: true as const } : step));
            if (rendered) holes.set(id, offsetPath(rendered, groupSpan));
          }
          groupSpan += child.groupSpan;
          dynamicHeading = dynamicHeading || childDynamic;
          continue;
        }
        // Counting each candidate's <h1> would invent a second one; any of them may be the page's.
        if (childDynamic || childHeadings.some((h) => h.level === 1)) {
          if (clientOnly) clientOnlyHeading = true;
          else dynamicHeading = true;
        }
        const always = childHeadings.find((h) => !h.path);
        if (always && !clientOnly) headed.push(always);
      }
      // When every candidate always renders a heading, one of an undetermined level sits at the use,
      // like an undeterminable `<svelte:element>`: the heading after it is not judged against the one before.
      if (found.complete && !unreadable && headed.length === found.files.length)
        nested.push({ headings: [{ ...headed[0]!, level: 0 }], at: use.path, base: groupSpan, offset: use.offset });
      tags.push(...maybe.values());
    }

    // What the fallbacks below stand for: the components the use may render that were not followed.
    const skipped = (files.length > 0 ? unvisited : (found?.files ?? [])).filter((f) => !files.includes(f));
    const onServer = !found || found.missing === 'server' || skipped.some((f) => !found.clientOnly?.has(f));
    if (!onServer && !found.missing && skipped.length === 0) continue;
    const browserOnly = use.clientOnly || !onServer;

    // A component we cannot follow may render its heading from a prop (`<Heading tag="h1">`), so,
    // like an undeterminable `<svelte:element>`, it rules out the "no <h1>" claim. Only element props and
    // only h1: `value="h1"` on a toolbar button, or `tag="h3"`, says nothing about the page's <h1>.
    if (
      use.attributes.some(
        (a) => a.type === 'Attribute' && HEADING_TAG_PROPS.has(a.name) && attrTextOf(a)?.trim().toLowerCase() === 'h1'
      )
    ) {
      if (browserOnly) clientOnlyHeading = true;
      else dynamicHeading = true;
    }

    // Layer 4, a fallback, never an override: a declared meta component is only credited as a
    // broad source when layer 3 could not follow it, or one of the components its name may hold (bare
    // specifier, missing file, depth limit, cycle cut). A resolvable declaration is a no-op — otherwise declaring a local wrapper
    // would *lose* its resolved tags (e.g. jsonld, which BROAD_KINDS deliberately omits).
    if (config.metaComponents.includes(use.name)) {
      if (browserOnly) tags.push(...BROAD_KINDS.map((t) => ({ ...t, clientOnly: true as const })));
      else broad = true;
      continue;
    }

    // Unresolved & undeclared components contribute nothing (strict).
  }

  // Placed after the loop: a use can sit in the hole of a component that comes after it in `components`.
  const placeHeading = <T extends { path?: BranchStep[] }>({ path, ...rest }: T) => {
    const placed = place(path ?? []);
    return placed.length > 0 ? { ...rest, path: placed } : rest;
  };
  return {
    tags,
    broad,
    ownHeadings: parsed.headings.filter((h) => !h.overlay).map((h) => placeHeading({ ...h, file: fileRel })),
    renderPaths: new Map([...parsed.renderPaths].map(([name, path]) => [name, place(path)])),
    ...(parsed.childrenSites
      ? { childrenSites: parsed.childrenSites.map((s) => ({ ...s, path: place(s.path) })) }
      : {}),
    renderOffsets: parsed.renderOffsets,
    headings: [
      ...parsed.headings.filter((h) => h.overlay).map((h) => placeHeading({ ...h, file: fileRel })),
      ...nested.flatMap(({ headings, at, base, offset }) =>
        headings.map((h) => ({ ...nestHeading(h, place(at), base), order: [offset, ...(h.order ?? [])] }))
      )
    ],
    groupSpan,
    dynamicHeading,
    clientOnlyHeading
  };
}
