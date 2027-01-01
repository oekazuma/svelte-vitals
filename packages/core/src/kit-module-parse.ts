import {
  parseModuleProgram,
  collectSuppressions,
  unwrapExport,
  unwrapTs,
  addBoundNames,
  hoistedVarNames,
  walkEvalScope,
  isFunctionNode,
  scopeIntroducedNames,
  blockStatements,
  caseScopeNames,
  resultsOf,
  rootObjectName,
  WALK_IGNORED_KEYS,
  TS_VALUE_NODES,
  collectSvelteLifecycleImports,
  matchLifecycleCall,
  browserOnlyRanges,
  collectBrowserGlobalRefs,
  collectBrowserGuardImports,
  collectKitEnvImports,
  collectDerivedGuardBindings,
  collectProgramBindings,
  collectNamedImportAliases,
  walkEstree,
  walkScoped,
  addReassigned
} from './module-ast.js';
import { isDerivedCall, MUTATING_METHODS, trackAwaitOrder } from './await-order.js';
import { lineOf } from './svelte-ast.js';
import { isRootRelativePath } from './base-path.js';
import { collectDependsKeys } from './dependency-keys.js';
import type { KitModuleFacts } from './kit-module.js';
import type { BasePathLinkFact } from './component.js';
import type { KitAlias } from './types.js';

// Same pragmatic typing stance as component-parse.ts.
/* oxlint-disable @typescript-eslint/no-explicit-any */
type Node = any;

/** Exported names whose function bodies run on the server per request (SvelteKit's contract). */
const HANDLER_NAMES = new Set([
  'load',
  'handle',
  'handleFetch',
  'handleError',
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'QUERY',
  'fallback'
]);

/** Whether `arg` can be a store updater: a function literal, or a function this module declares. */
function isUpdaterArgument(arg: Node | undefined, localFunctions: ReadonlySet<string>): boolean {
  const e = arg ? unwrapTs(arg) : undefined;
  return isFunctionNode(e) || (e?.type === 'Identifier' && localFunctions.has(e.name));
}

/**
 * Top-level local bindings resolvable to a value node: function declarations and
 * `const`/`let` declarators (init unwrapped through `satisfies`/`as`). Used to
 * resolve separate-statement alias exports (`const load = …; export { load };`,
 * `export { handler as GET };`) to the same handler/startup classification as
 * inline `export` declarations. Cross-file re-exports (`export { load } from …`)
 * stay unresolved — conservative, matching the design's direct-analysis scope.
 */
export function collectTopLevelBindings(program: Node): Map<string, Node> {
  const bindings = new Map<string, Node>();
  for (const stmt of program.body ?? []) {
    const decl = unwrapExport(stmt);
    if (decl?.type === 'FunctionDeclaration' && decl.id?.type === 'Identifier') {
      bindings.set(decl.id.name, decl);
    } else if (decl?.type === 'VariableDeclaration') {
      for (const d of decl.declarations ?? []) {
        if (d?.id?.type === 'Identifier' && d.init) bindings.set(d.id.name, unwrapTs(d.init));
      }
    }
  }
  return bindings;
}

/** Add every function-valued member of an `export const actions = { … }` object to `handlers`, a top-level name of the file included. */
function addActionsMembers(obj: Node, bindings: Map<string, Node>, handlers: Set<Node>): void {
  for (const p of obj.properties ?? []) {
    if (p?.type !== 'Property') continue;
    const v = resolveTopLevel(unwrapTs(p.value), bindings);
    if (isFunctionNode(v)) handlers.add(v);
  }
}

/**
 * Iterate the module's named exports, calling `visit(name, value, anchor, local)` for
 * each: first inline `export` declarations (`export function f` yields the
 * declaration itself; `export const x = …` yields each declarator's TS-unwrapped
 * init), then same-file alias specifiers (`export { local as name }`) resolved
 * through `collectTopLevelBindings` — type-only exports and cross-file re-exports
 * are skipped. `anchor` is the node whose `start` carries the export's source
 * position (the declarator/declaration inline, the resolved node for aliases); `local` is the
 * file's own name for the export.
 * A visitor returning `true` stops the walk (first-match finders). Unless the caller
 * passes `bindings`, they are built lazily, once, and only when an alias specifier needs them.
 * Replaces the four hand-rolled copies that classified handlers, the `init`
 * hook, `ssr`/`csr` opt-outs, and the `load` function.
 */
function forEachNamedExport(
  program: Node,
  visit: (name: string, value: Node, anchor: Node, local: string) => boolean | undefined,
  bindings?: Map<string, Node>
): void {
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'ExportNamedDeclaration' || !stmt.declaration) continue;
    const decl = stmt.declaration;
    if (decl.type === 'FunctionDeclaration' && decl.id?.type === 'Identifier') {
      if (visit(decl.id.name, decl, decl, decl.id.name)) return;
      continue;
    }
    if (decl.type !== 'VariableDeclaration') continue;
    for (const d of decl.declarations ?? []) {
      if (d?.id?.type !== 'Identifier' || !d.init) continue;
      if (visit(d.id.name, unwrapTs(d.init), d, d.id.name)) return;
    }
  }
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'ExportNamedDeclaration' || !stmt.specifiers || stmt.source || stmt.exportKind === 'type')
      continue;
    for (const s of stmt.specifiers) {
      if (s?.exportKind === 'type' || s?.exported?.type !== 'Identifier' || s?.local?.type !== 'Identifier') continue;
      bindings ??= collectTopLevelBindings(program);
      const resolved = bindings.get(s.local.name);
      if (resolved === undefined) continue;
      if (visit(s.exported.name, resolved, resolved, s.local.name)) return;
    }
  }
}

const SEQUENCE_NAMES = new Set(['sequence']);
const REMOTE_NAMES = new Set(['query', 'command', 'form', 'prerender']);

/** `collectTopLevelBindings` without the names the file assigns again, whose value at the export is not known. */
function unreassignedTopLevelBindings(program: Node): Map<string, Node> {
  const bindings = collectTopLevelBindings(program);
  walkScoped(program, (n, shadowed) => {
    const names = new Set<string>();
    addReassigned(n, names);
    for (const name of names) if (!shadowed.has(name)) bindings.delete(name);
  });
  return bindings;
}

/** The value a top-level name of the file is bound to, through names bound to names (undefined if unbound); anything else as is. */
function resolveTopLevel(value: Node, bindings: Map<string, Node>): Node {
  const seen = new Set<string>();
  while (value?.type === 'Identifier' && !seen.has(value.name)) {
    seen.add(value.name);
    value = bindings.get(value.name);
  }
  return value;
}

/**
 * `forEachNamedExport` with each value resolved through the top-level names of the file it does not
 * assign again (`resolveTopLevel`), skipping an export whose own name the file assigns again; `visit`
 * also gets those bindings.
 */
function forEachResolvedExport(
  program: Node,
  visit: (name: string, value: Node, bindings: Map<string, Node>) => boolean | undefined
): void {
  const bindings = unreassignedTopLevelBindings(program);
  forEachNamedExport(
    program,
    (name, value, _anchor, local) =>
      bindings.has(local) ? visit(name, resolveTopLevel(value, bindings), bindings) : undefined,
    bindings
  );
}

/**
 * Add the functions a `sequence(…)` call runs to `handlers`: a function passed to it inline or by a
 * top-level name of the file, and those of a `sequence(…)` passed the same way.
 */
function addSequenceFunctions(
  call: Node,
  isSequence: (n: Node) => boolean,
  bindings: Map<string, Node>,
  handlers: Set<Node>
): void {
  // A Set so that calls naming each other end the loop.
  const calls = new Set<Node>([call]);
  for (const c of calls) {
    for (const a of c.arguments) {
      const value = resolveTopLevel(unwrapTs(a), bindings);
      if (isFunctionNode(value)) handlers.add(value);
      else if (isSequence(value)) calls.add(value);
    }
  }
}

/**
 * The functions given to a `prerender(…)` call that is not `dynamic`, and to nothing else. SvelteKit runs them at build
 * time and leaves them out of the server, so what they write is shared with no request.
 */
function buildOnlyRanges(program: Node): [number, number][] {
  const prerender = collectNamedImportAliases(program, '$app/server', new Set(['prerender']));
  const out: [number, number][] = [];
  if (prerender.size === 0) return out;
  const bindings = unreassignedTopLevelBindings(program);
  const mentions = new Map<string, number>();
  const mention = (name: string) => mentions.set(name, (mentions.get(name) ?? 0) + 1);
  walkEstree(program, (n) => {
    if (n.type === 'Identifier') mention(n.name);
    // Another file can call what is exported where it is declared.
    else if (n.type === 'ExportNamedDeclaration' || n.type === 'ExportDefaultDeclaration')
      collectTopLevelBindings({ body: [n] }).forEach((_, name) => mention(name));
  });
  walkScoped(program, (n, shadowed) => {
    if (n.type !== 'CallExpression' || !prerender.has(n.callee.name) || shadowed.has(n.callee.name)) return;
    // A function named only where it is declared and here, or through names that are, has no other caller.
    const args = n.arguments.map(unwrapTs).map((a: Node) => {
      const seen = new Set<string>();
      while (a.type === 'Identifier' && !shadowed.has(a.name) && mentions.get(a.name) === 2 && !seen.has(a.name)) {
        seen.add(a.name);
        const value = bindings.get(a.name);
        if (!value) break;
        a = unwrapTs(value);
      }
      return a;
    });
    const at = args.findLastIndex(isFunctionNode);
    const options = unwrapTs(n.arguments[at + 1]);
    const known =
      !options ||
      (options.type === 'ObjectExpression' &&
        options.properties.every(
          (p: Node) =>
            p.type === 'Property' &&
            !p.computed &&
            ((p.key.name ?? p.key.value) !== 'dynamic' || (unwrapTs(p.value) as Node).value === false)
        ));
    if (at !== -1 && known) out.push([args[at].start, args[at].end]);
  });
  return out;
}

/**
 * Add the functions `fn`, a top-level function of the file, can return on the server to `out`: by its concise body or a
 * `return` of its own, either branch of a condition included, inline or by a name `fn` or the file binds and does not
 * assign again.
 */
function addReturnedFunctions(
  fn: Node,
  bindings: Map<string, Node>,
  reachedOnlyByBrowser: (at: number) => boolean,
  out: Set<Node>
): void {
  const blockScopes = new Map<Node, ReadonlyMap<string, Node>>();
  const seen = new Set<Node>();
  const add = (expr: Node, binders: ReadonlyMap<string, Node>): void => {
    const value: Node = unwrapTs(expr);
    if (!value || seen.has(value) || reachedOnlyByBrowser(value.start)) return;
    seen.add(value);
    if (isFunctionNode(value)) out.add(value);
    else if (value.type === 'ConditionalExpression') {
      add(value.consequent, binders);
      add(value.alternate, binders);
    } else if (value.type === 'Identifier') {
      const binder = binders.get(value.name);
      if (!binder) add(bindings.get(value.name), new Map());
      else if (blockScopes.has(binder))
        add(
          unreassignedTopLevelBindings({ type: 'Program', body: blockStatements(binder) }).get(value.name),
          blockScopes.get(binder)!
        );
    }
  };
  const own = new Map([...scopeIntroducedNames(fn)].map((name) => [name, fn] as const));
  if (fn.body.type !== 'BlockStatement') add(fn.body, own);
  else {
    // The walk leaves the binder of a `var` to the function around it, which starts here at its body.
    for (const name of hoistedVarNames(fn.body)) own.set(name, fn.body);
    walkEvalScope(
      fn.body,
      (n, _, binders) => {
        if (n.type === 'BlockStatement' || n.type === 'SwitchStatement') blockScopes.set(n, binders);
        else if (n.type === 'ReturnStatement') add(n.argument, binders);
        return undefined;
      },
      undefined,
      undefined,
      own
    );
  }
}

/**
 * The function nodes of this file's server-executed entry points: exported
 * `load`/HTTP-method/hooks handlers (function or arrow, `satisfies` unwrapped),
 * every member of `export const actions = { … }`, the functions of
 * `export const handle = sequence(…)`, and the function handed to a remote function
 * (`query(…)`, `query.batch(…)`, `command(…)`, `form(…)`, `prerender(…)`). A handler assigned any other non-function
 * expression (e.g. `export const GET = withAuth(…)`) is skipped — conservative.
 * Each may also be a top-level name of the file bound to one of those, inline
 * (`export const GET = handler`) or through an alias export (`export { handler as GET }`);
 * imported names, cross-file re-exports and names the file assigns again are not resolved.
 */
function collectHandlerFunctions(program: Node, reachedOnlyByBrowser: (at: number) => boolean): Set<Node> {
  const handlers = new Set<Node>();
  const sequence = collectNamedImportAliases(program, '@sveltejs/kit/hooks', SEQUENCE_NAMES);
  const isSequence = (n: Node): boolean =>
    n?.type === 'CallExpression' && n.callee?.type === 'Identifier' && sequence.has(n.callee.name);
  const remote = collectNamedImportAliases(program, '$app/server', REMOTE_NAMES);
  forEachResolvedExport(program, (name, value, bindings) => {
    if (value?.type === 'CallExpression' && remote.has(rootObjectName(value.callee) ?? '')) {
      for (const a of value.arguments) {
        const fn = resolveTopLevel(unwrapTs(a), bindings);
        if (!isFunctionNode(fn)) continue;
        handlers.add(fn);
        // `query.batch` calls the function once per batch and the resolver it returns once per call.
        if ((value.callee as Node).property?.name === 'batch')
          addReturnedFunctions(fn, bindings, reachedOnlyByBrowser, handlers);
      }
    } else if (HANDLER_NAMES.has(name) && isFunctionNode(value)) handlers.add(value);
    else if (name === 'handle' && isSequence(value)) addSequenceFunctions(value, isSequence, bindings, handlers);
    else if (name === 'actions' && value?.type === 'ObjectExpression') addActionsMembers(value, bindings, handlers);
    return undefined;
  });
  return handlers;
}

/**
 * The function nodes of this file's SvelteKit startup hooks: exported `init`
 * (function or arrow, `satisfies` unwrapped). Kit calls `init` once at server
 * startup — semantically top-level initialisation, not a per-request handler, so
 * security/server-module-state should not flag assignments inside it. A top-level name of the file
 * bound to the function is resolved too, inline or through an alias export; a cross-file re-export or a name
 * the file assigns again is not.
 */
function collectStartupFunctions(program: Node): Set<Node> {
  const startup = new Set<Node>();
  forEachResolvedExport(program, (name, value) => {
    if (name === 'init' && isFunctionNode(value)) startup.add(value);
    return undefined;
  });
  return startup;
}

/**
 * The `export const ssr = false` / `export const csr = false` opt-out, when
 * present (`= dev` too): inline form (`satisfies`/`as` unwrapped) or same-file alias export
 * (`const ssr = false; export { ssr };`). Returns the declaration's line in the
 * WRAPPED source (the caller applies the −1 shift). seo/ssr-disabled reports an `ssr = false`
 * export. A `csr = false` file never ships a client runtime —
 * performance/load-waterfall exempts it (see `csrDisabled` on `KitModuleFacts`).
 */
function findFalseOptOut(
  program: Node,
  source: string,
  name: 'ssr' | 'csr'
): { line: number; literal: boolean } | undefined {
  // `dev` from `$app/environment` (SvelteKit 3: `$app/env`) is false in every production build,
  // which is what the options describe.
  const dev = collectKitEnvImports(program, DEV_NAMES);
  let hit: { line: number; literal: boolean } | undefined;
  forEachNamedExport(program, (exported, value, anchor) => {
    const literal = value?.type === 'Literal' && value.value === false;
    if (exported !== name || !(literal || (value?.type === 'Identifier' && dev.has(value.name)))) return undefined;
    hit = { line: lineOf(source, anchor.start), literal };
    return true;
  });
  return hit;
}

const DEV_NAMES = new Set(['dev']);
const BUILDING_NAMES = new Set(['building']);

const PAGE_OPTIONS = new Set(['ssr', 'prerender', 'csr', 'trailingSlash', 'config', 'entries', 'load']);

/**
 * Whether SvelteKit reads the page options of the module from its source, as its
 * `statically_analyse_page_options` decides: every option but `load` is exported as a bare literal
 * (no `as`/`satisfies`), and nothing hides an export.
 */
function readsOptionsStatically(program: Node): boolean {
  const nameOf = (n: Node): string => (n.type === 'Identifier' ? n.name : n.value);
  const readable = (d: Node) => d.id.name === 'load' || d.init?.type === 'Literal';
  const declarators = (program.body ?? []).flatMap((s: Node) => unwrapExport(s)?.declarations ?? []);
  return (program.body ?? []).every((stmt: Node) => {
    if (stmt.type === 'ExportDefaultDeclaration') return false;
    if (stmt.type === 'ExportAllDeclaration') return !!stmt.exported && !PAGE_OPTIONS.has(nameOf(stmt.exported));
    if (stmt.type !== 'ExportNamedDeclaration') return true;
    const decl = stmt.declaration;
    if (decl?.type === 'VariableDeclaration')
      return decl.declarations.every(
        (d: Node) => d.id.type === 'Identifier' && (!PAGE_OPTIONS.has(d.id.name) || readable(d))
      );
    if (decl) return decl.id?.name === 'load' || !PAGE_OPTIONS.has(decl.id?.name);
    return stmt.specifiers.every(
      (s: Node) =>
        !PAGE_OPTIONS.has(nameOf(s.exported)) ||
        (!stmt.source && declarators.some((d: Node) => d.id.name === nameOf(s.local) && readable(d)))
    );
  });
}

/** Whether the module exports `name` as the literal `true` (inline or same-file alias export). */
function exportsTrue(program: Node, name: string): boolean {
  let hit = false;
  forEachNamedExport(program, (exported, value) => {
    if (exported !== name) return undefined;
    hit = value?.type === 'Literal' && value.value === true;
    return true;
  });
  return hit;
}

/** Whether the module exports a binding named `name` in any form, re-exports and unresolved aliases included. */
function exportsName(program: Node, name: string): boolean {
  return (program.body ?? []).some((stmt: Node) => {
    if (stmt?.type !== 'ExportNamedDeclaration' || stmt.exportKind === 'type') return false;
    const decl = stmt.declaration;
    if (decl?.type === 'VariableDeclaration') {
      const names = new Set<string>();
      for (const d of decl.declarations) addBoundNames(d.id, names);
      return names.has(name);
    }
    if (decl) return decl.id?.name === name;
    return (stmt.specifiers ?? []).some(
      (s: Node) => s?.exportKind !== 'type' && (s?.exported?.name ?? s?.exported?.value) === name
    );
  });
}

/** The names in the exported `actions`, or undefined when the file does not list them all. */
function listFormActions(program: Node): string[] | undefined {
  if (program.body.some((s: Node) => s.type === 'ExportAllDeclaration' && s.exportKind !== 'type')) return undefined;
  if (!exportsName(program, 'actions')) return [];
  let names: string[] | undefined;
  forEachResolvedExport(program, (name, value, bindings) => {
    if (name !== 'actions') return undefined;
    if (value?.type !== 'ObjectExpression') return true;
    if (value.properties.some((p: Node) => p.type !== 'Property' || p.computed)) return true;
    const locals = new Set([...bindings].filter(([, v]) => resolveTopLevel(v, bindings) === value).map(([k]) => k));
    let added = false;
    walkEstree(program, (n) => {
      added ||= writtenMembers(n).some((m) => locals.has(rootObjectName(m) ?? ''));
      if (n.type === 'CallExpression') added ||= n.arguments.some((a: Node) => locals.has((unwrapTs(a) as Node).name));
    });
    if (!added) names = value.properties.map((p: Node) => p.key.name ?? String(p.key.value));
    return true;
  });
  return names;
}

/** The exports through which a `+server` file takes the form submissions SvelteKit's cross-site check covers. */
const MUTATING_HANDLERS = ['POST', 'PUT', 'PATCH', 'DELETE', 'fallback'];

/** `searchParams`, `url.searchParams` or `url['searchParams']`: what it holds is in the address, not in a header. */
function isSearchParams(object: Node): boolean {
  const name: Node = object.property ?? object;
  return (name.name ?? name.value) === 'searchParams';
}

/**
 * Whether a hooks file checks cross-site requests itself: a header or a cookie for that is read, or a
 * helper named after CSRF or the origin is imported, since the check may be in another file. `ORIGIN`
 * in capitals is the app's own address, not a check.
 */
function checksRequestOrigin(program: Node): boolean {
  const named = (x: unknown): boolean => typeof x === 'string' && (/csrf|xsrf/i.test(x) || /[oO]rigin(?!al)/.test(x));
  let hit = false;
  walkEstree(program, (n) => {
    if (n.type === 'Identifier') hit ||= /csrf|xsrf/i.test(n.name);
    else if (
      n.type === 'CallExpression' &&
      ['get', 'has'].includes(n.callee.property?.name) &&
      !isSearchParams(n.callee.object)
    )
      hit ||= /^(origin|referer|sec-fetch-site)$|csrf|xsrf/i.test(String(n.arguments[0]?.value));
    else if (n.type === 'ImportDeclaration' && !String(n.source.value).startsWith('$env/'))
      hit ||= [n.source.value, ...n.specifiers.flatMap((s: Node) => [s.local.name, s.imported?.name])].some(named);
  });
  return hit;
}

/**
 * The exported `load` function node (inline `export function load` / `export const
 * load = …`, `satisfies`/`as` unwrapped), through a top-level name of the file bound to it, inline or
 * through an alias export. Cross-file re-exports and names the file assigns again stay unresolved,
 * matching the other collectors' scope.
 */
function findLoadFunction(program: Node): Node | undefined {
  let load: Node | undefined;
  forEachResolvedExport(program, (name, value) => {
    if (name !== 'load' || !isFunctionNode(value)) return undefined;
    load = value;
    return true;
  });
  return load;
}

/** All AwaitExpression nodes in `node`, not descending into nested functions. */
function collectAwaits(node: Node, out: Node[] = []): Node[] {
  if (Array.isArray(node)) {
    for (const child of node) collectAwaits(child, out);
    return out;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return out;
  if (isFunctionNode(node)) return out;
  if (node.type === 'AwaitExpression') out.push(node);
  for (const key of Object.keys(node)) {
    if (WALK_IGNORED_KEYS.has(key)) continue;
    collectAwaits(node[key], out);
  }
  return out;
}

const ITERATING_METHODS = new Set(['forEach', 'map', 'flatMap', 'filter', 'some', 'every', 'reduce']);
const REDIRECT_NAMES = new Set(['redirect']);
// `error()` throws too: the route then renders its `+error` page, never the page itself.
const EXIT_NAMES = new Set(['redirect', 'error']);
const ERROR_NAMES = new Set(['error']);
const FAIL_NAMES = new Set(['fail']);
// Superforms exports a wrapper that returns SvelteKit's own `fail()`.
const FAIL_SOURCES = ['@sveltejs/kit', 'sveltekit-superforms', 'sveltekit-superforms/server'];

/**
 * Root-relative `redirect(status, '/…')` targets (correctness/base-path-navigation). Argument 1
 * is the location (argument 0 is the status). Only a plain string literal counts, which
 * self-excludes `redirect(303, resolve('/x'))` and ``redirect(303, `${base}/x`)``. A `throw
 * redirect(...)` is the same CallExpression, so both call styles are covered.
 */
function collectRedirectCalls(node: Node, locals: Set<string>, out: Node[] = []): Node[] {
  if (Array.isArray(node)) {
    for (const child of node) collectRedirectCalls(child, locals, out);
    return out;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return out;
  if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && locals.has(node.callee.name)) {
    out.push(node);
  }
  for (const key of Object.keys(node)) {
    if (WALK_IGNORED_KEYS.has(key)) continue;
    collectRedirectCalls(node[key], locals, out);
  }
  return out;
}

/**
 * The string literals a `transformPageChunk` option replaces in the page HTML (`html.replace(TOKEN, …)`,
 * `.replaceAll`), wherever the file passes one to `resolve`, a same-file `const` holding the string
 * included. A token the hook builds at run time is not read.
 */
function pageChunkTokens(program: Node): string[] {
  const consts = new Map<string, string>();
  for (const stmt of program.body ?? []) {
    const decl = stmt?.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
    if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const') continue;
    for (const d of decl.declarations ?? []) {
      const init = unwrapTs(d.init);
      if (d.id?.type === 'Identifier' && init?.type === 'Literal' && typeof init.value === 'string')
        consts.set(d.id.name, init.value);
    }
  }
  const out = new Set<string>();
  const visit = (n: Node, inChunk: boolean): void => {
    if (Array.isArray(n)) return n.forEach((c) => visit(c, inChunk));
    if (!n || typeof n !== 'object' || typeof n.type !== 'string') return;
    const chunk =
      inChunk ||
      (n.type === 'Property' && !n.computed && n.key?.type === 'Identifier' && n.key.name === 'transformPageChunk');
    if (chunk && n.type === 'CallExpression' && n.callee?.type === 'MemberExpression' && !n.callee.computed) {
      const method = n.callee.property?.name;
      const arg = unwrapTs(n.arguments?.[0]);
      const token =
        arg?.type === 'Literal' && typeof arg.value === 'string'
          ? arg.value
          : arg?.type === 'Identifier'
            ? consts.get(arg.name)
            : undefined;
      if ((method === 'replace' || method === 'replaceAll') && token) out.add(token);
    }
    for (const key of Object.keys(n)) if (!WALK_IGNORED_KEYS.has(key)) visit(n[key], chunk);
  };
  visit(program, false);
  return [...out];
}

// The handle scan walks runtime code under a TS node too: a read it misses records a path as answered and
// drops that route's facts, so skipping it is not the safe side here as it is for the browser-global walk.
const TS_RUNTIME_NODES = new Set([...TS_VALUE_NODES, 'TSParameterProperty', 'TSEnumDeclaration', 'TSEnumMember']);
const isTypeOnly = (n: Node) => n.type.startsWith('TS') && !TS_RUNTIME_NODES.has(n.type);
/** Whether `node[key]` is a name that refers to no binding: a plain member key, a statement label, an enum member. */
const namesNoBinding = (node: Node, key: string) =>
  (key === 'key' && !node.computed) || key === 'label' || (key === 'id' && node.type === 'TSEnumMember');
/** A function's parameter decorators run outside it: neither its own bindings nor the parameter they sit on hide them. */
const paramDecorators = (n: Node): Node[] =>
  Array.isArray(n.params) ? n.params.flatMap((p: Node) => (p?.parameter ?? p)?.decorators ?? []) : [];

/** Whether `node` reads the binding `name`: a scope binding its own `name`, a type and a name `namesNoBinding` covers do not. */
function readsName(node: Node, name: string): boolean {
  if (Array.isArray(node)) return node.some((n) => readsName(n, name));
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return false;
  if (isTypeOnly(node)) return false;
  if (readsName(paramDecorators(node), name)) return true;
  if (scopeIntroducedNames(node).has(name)) return false;
  if (node.type === 'Identifier') return node.name === name;
  if (node.type === 'MemberExpression' && !node.computed) return readsName(node.object, name);
  return Object.keys(node).some(
    (key) => !WALK_IGNORED_KEYS.has(key) && !namesNoBinding(node, key) && readsName(node[key], name)
  );
}

/**
 * The request paths the exported `handle` answers on every request, before calling `resolve`: an `if` on
 * the path alone (`pathname === '/x'`, `pathname.startsWith('/x')`, or an `||` of those, with `pathname`
 * read from the `event` parameter, directly or through a `const`) whose body returns or throws, among the
 * statements before the first one that calls `resolve` or hands it on (inside such a body too), writes
 * `event.url`, assigns `event` again, or hands `event` or `event.url` to anything else (an alias, a call, a
 * `throw`) outside such a body. A test that also reads anything else, a `sequence(…)` handle and a guard in
 * another function are not read, and neither is a write through `getRequestEvent()`.
 */
function handleAnsweredPaths(program: Node, exits: Set<string>): { op: 'eq' | 'starts'; v: string }[] {
  let handle: Node | undefined;
  forEachResolvedExport(program, (name, value) => {
    if (name === 'handle' && isFunctionNode(value)) handle = value;
    return handle !== undefined;
  });
  const param = handle?.params?.[0];
  if (handle?.body?.type !== 'BlockStatement' || param?.type !== 'ObjectPattern') return [];
  const local = (key: string) => {
    const p = param.properties?.find(
      (q: Node) => q.type === 'Property' && q.key?.type === 'Identifier' && q.key.name === key
    );
    return p?.value?.type === 'Identifier' ? (p.value.name as string) : undefined;
  };
  const event = local('event');
  const resolve = local('resolve');
  if (!event || !resolve) return [];
  const isUrl = (n: Node) =>
    n?.type === 'MemberExpression' &&
    !n.computed &&
    n.property?.name === 'url' &&
    n.object?.type === 'Identifier' &&
    n.object.name === event;
  const aliases = new Set<string>();
  const isPath = (n: Node): boolean => {
    const e: Node = unwrapTs(n);
    if (e?.type === 'Identifier') return aliases.has(e.name);
    return e?.type === 'MemberExpression' && !e.computed && e.property?.name === 'pathname' && isUrl(e.object);
  };
  const literal = (n: Node) => (n?.type === 'Literal' && typeof n.value === 'string' ? (n.value as string) : undefined);
  const conds = (t: Node): { op: 'eq' | 'starts'; v: string }[] | undefined => {
    if (t?.type === 'LogicalExpression' && t.operator === '||') {
      const l = conds(t.left);
      const r = conds(t.right);
      return l && r ? [...l, ...r] : undefined;
    }
    if (t?.type === 'BinaryExpression' && (t.operator === '===' || t.operator === '==')) {
      const v = isPath(t.left) ? literal(t.right) : isPath(t.right) ? literal(t.left) : undefined;
      return v === undefined ? undefined : [{ op: 'eq', v }];
    }
    const callee = t?.type === 'CallExpression' ? t.callee : undefined;
    const v = literal(t?.arguments?.[0]);
    return callee?.type === 'MemberExpression' &&
      callee.property?.name === 'startsWith' &&
      isPath(callee.object) &&
      v !== undefined
      ? [{ op: 'starts', v }]
      : undefined;
  };
  const exitsAlways = (s: Node, shadow: Set<string>): boolean => {
    if (s?.type === 'BlockStatement')
      return s.body.length > 0 && exitsAlways(s.body[s.body.length - 1], blockNames(s.body, shadow));
    if (s?.type === 'ReturnStatement' || s?.type === 'ThrowStatement') return true;
    const call: Node = s?.type === 'ExpressionStatement' ? unwrapTs(s.expression) : undefined;
    return (
      call?.type === 'CallExpression' &&
      call.callee?.type === 'Identifier' &&
      !shadow.has(call.callee.name) &&
      exits.has(call.callee.name)
    );
  };
  const own = ownNames(handle);
  const isUrlWrite = (m: Node): boolean => {
    for (let e: Node = m; e?.type === 'MemberExpression'; e = unwrapTs(e.object)) {
      const o: Node = unwrapTs(e.object);
      if (o?.type === 'Identifier' && o.name === event) return e.computed || e.property?.name === 'url';
    }
    return false;
  };
  const writesUrl = (n: Node): boolean => {
    if (Array.isArray(n)) return n.some(writesUrl);
    if (!n || typeof n !== 'object' || typeof n.type !== 'string') return false;
    if (writesUrl(paramDecorators(n))) return true;
    // A nested scope that binds its own `event` writes that one, not the handle's.
    if (scopeIntroducedNames(n).has(event)) return false;
    const bound = new Set<string>();
    addReassigned(n, bound);
    if (bound.has(event) || writtenMembers(n).some(isUrlWrite)) return true;
    return Object.keys(n).some((key) => !WALK_IGNORED_KEYS.has(key) && writesUrl(n[key]));
  };
  const isEvent = (n: Node) => {
    const e: Node = unwrapTs(n);
    return e?.type === 'Identifier' && e.name === event;
  };
  const isEventUrl = (n: Node) => {
    const e: Node = unwrapTs(n);
    return e?.type === 'MemberExpression' && !e.computed && e.property?.name === 'url' && isEvent(e.object);
  };
  // Whether `n` hands the event or its URL object to another binding (an alias, a call, a `throw`),
  // through which a write to the URL is not followed. A property read off either hands neither.
  const escapes = (n: Node): boolean => {
    if (Array.isArray(n)) return n.some(escapes);
    if (!n || typeof n !== 'object' || typeof n.type !== 'string') return false;
    if (isTypeOnly(n)) return false;
    if (escapes(paramDecorators(n))) return true;
    if (scopeIntroducedNames(n).has(event)) return false;
    if (n.type === 'Identifier') return n.name === event;
    if (n.type === 'MemberExpression') {
      if (isEvent(n.object)) return n.computed || n.property?.name === 'url';
      return (!isEventUrl(n.object) && escapes(n.object)) || (n.computed && escapes(n.property));
    }
    if (n.type === 'VariableDeclarator' && n.id?.type === 'ObjectPattern' && (isEvent(n.init) || isEventUrl(n.init))) {
      const takesUrl = (p: Node) => p.type === 'RestElement' || p.computed || (p.key?.name ?? p.key?.value) === 'url';
      return (isEvent(n.init) && n.id.properties.some(takesUrl)) || escapes(n.id);
    }
    return Object.keys(n).some((key) => !WALK_IGNORED_KEYS.has(key) && !namesNoBinding(n, key) && escapes(n[key]));
  };
  const out: { op: 'eq' | 'starts'; v: string }[] = [];
  for (const stmt of handle.body.body) {
    // A `var` rebinds the handle's parameter, though `scopeIntroducedNames` takes it for a block's own.
    const vars = hoistedVarNames(stmt);
    if (readsName(stmt, resolve) || vars.has(resolve) || vars.has(event) || writesUrl(stmt)) break;
    const answers = stmt.type === 'IfStatement' && exitsAlways(stmt.consequent, own);
    // A branch that always exits ends its request, so what it hands on never reaches a later test.
    if (escapes(answers ? [stmt.test, stmt.alternate] : stmt)) break;
    if (stmt.type === 'VariableDeclaration' && stmt.kind === 'const') {
      for (const d of stmt.declarations ?? []) {
        if (d.id?.type === 'Identifier' && isPath(d.init)) aliases.add(d.id.name);
        if (d.id?.type === 'ObjectPattern' && isUrl(unwrapTs(d.init))) {
          const p = d.id.properties?.find((q: Node) => q.type === 'Property' && q.key?.name === 'pathname');
          if (p?.value?.type === 'Identifier') aliases.add(p.value.name);
        }
      }
    }
    if (!answers) continue;
    const c = conds(stmt.test);
    if (c) out.push(...c);
  }
  return out;
}

/** Whether `node` holds a `return` outside nested functions. */
function containsReturn(node: Node): boolean {
  if (Array.isArray(node)) return node.some(containsReturn);
  if (!node || typeof node !== 'object' || typeof node.type !== 'string' || isFunctionNode(node)) return false;
  if (node.type === 'ReturnStatement') return true;
  return Object.keys(node).some((key) => !WALK_IGNORED_KEYS.has(key) && containsReturn(node[key]));
}

type Frame = { seen: Set<Node>; observed: boolean };

/**
 * Whether the exported `load` redirects or errors on every call: every path through its body reaches a
 * `redirect(…)` / `error(…)` (thrown or not) before any `return` — through both arms of an `if`/`else`,
 * through a `try` whose `catch` redirects or rethrows, and through a call to a top-level function
 * of the same file that itself always redirects and that the file does not assign again. A redirect
 * under an `if` without an `else`, in a loop, or in a function declared inside `load` does not count.
 */
function loadNeverRenders(program: Node, locals: Set<string>, building = new Set<string>()): boolean {
  const load = locals.size > 0 ? findLoadFunction(program) : undefined;
  return !!load?.body && alwaysExits(program, load, locals, building);
}

/**
 * Whether `fn`, a function of `program`, redirects or errors on every call (see `loadNeverRenders`).
 * `building` holds the names `building` from `$app/environment` or `$app/env` is imported as: an `if` or `while` on one
 * of them is read with the test false, as it is on every request. `enclosing` holds the names the function
 * around `fn` binds (a factory's, for the function it returns), which are not the import inside `fn` either.
 */
function alwaysExits(
  program: Node,
  fn: Node,
  locals: Set<string>,
  building = new Set<string>(),
  enclosing = new Set<string>()
): boolean {
  const topLevel = unreassignedTopLevelBindings(program);
  // A parameter, a declaration in the body or a `var` anywhere in it named like the import is a
  // different function. A helper sees only its own scope, never its caller's; `seen` stops mutually
  // recursive helpers. `observed` says whether the caller awaits or returns what this function returns:
  // an async helper's redirect is a rejected promise, and one nobody awaits leaves `load` running on to render.
  const fnRedirects = (fn: Node, seen: Set<Node>, observed: boolean, outer = new Set<string>()): boolean => {
    const shadow = hoistedVarNames(fn.body, new Set(outer));
    for (const p of fn.params ?? []) addBoundNames(p, shadow);
    const frame: Frame = { seen: new Set([...seen, fn]), observed };
    return fn.body?.type === 'BlockStatement'
      ? always(fn.body.body, shadow, undefined, frame)
      : isRedirect(fn.body, shadow, frame, observed);
  };
  const isRedirect = (expr: Node, shadow: Set<string>, frame: Frame, returned = false): boolean => {
    let e: Node = unwrapTs(expr);
    const awaited = e?.type === 'AwaitExpression';
    if (awaited) e = unwrapTs(e.argument);
    if (e?.type !== 'CallExpression' || e.callee?.type !== 'Identifier' || shadow.has(e.callee.name)) return false;
    if (locals.has(e.callee.name)) return true;
    const fn = topLevel.get(e.callee.name);
    if (!isFunctionNode(fn) || fn.generator || frame.seen.has(fn) || (fn.async && !awaited && !returned)) return false;
    return fnRedirects(fn, frame.seen, awaited || returned);
  };
  // `rethrow` is the enclosing catch parameter: rethrowing it passes on the redirect its try block threw.
  const redirects = (stmt: Node, shadow: Set<string>, rethrow: string | undefined, frame: Frame): boolean => {
    if (stmt?.type === 'ExpressionStatement') return isRedirect(stmt.expression, shadow, frame);
    // Kit 2's redirect() throws, so `return redirect(…)` never returns either.
    if (stmt?.type === 'ThrowStatement' || stmt?.type === 'ReturnStatement') {
      if (isRedirect(stmt.argument, shadow, frame, stmt.type === 'ReturnStatement' && frame.observed)) return true;
      return stmt.type === 'ThrowStatement' && stmt.argument?.type === 'Identifier' && stmt.argument.name === rethrow;
    }
    if (stmt?.type === 'BlockStatement') return always(stmt.body, shadow, rethrow, frame);
    if (stmt?.type === 'IfStatement') {
      return (
        !!stmt.alternate &&
        redirects(stmt.consequent, shadow, rethrow, frame) &&
        redirects(stmt.alternate, shadow, rethrow, frame)
      );
    }
    if (stmt?.type === 'TryStatement') {
      const param = stmt.handler?.param?.type === 'Identifier' ? stmt.handler.param.name : undefined;
      return (
        always(stmt.block?.body, shadow, undefined, frame) &&
        (!stmt.handler || always(stmt.handler.body?.body, blockNames([], shadow, stmt.handler.param), param, frame)) &&
        !containsReturn(stmt.finalizer)
      );
    }
    return false;
  };
  // A `return redirect(…)` exits like the redirect itself: `if (!user) return redirect(…)` lets the scan go on.
  const plainReturn = (node: Node, shadow: Set<string>, frame: Frame): boolean => {
    if (Array.isArray(node)) return node.some((n) => plainReturn(n, shadow, frame));
    if (!node || typeof node !== 'object' || typeof node.type !== 'string' || isFunctionNode(node)) return false;
    if (node.type === 'ReturnStatement') return !isRedirect(node.argument, shadow, frame, frame.observed);
    // A block's own `redirect` is not the import, so a return that calls it returns.
    const scope = node.type === 'BlockStatement' ? blockNames(node.body, shadow) : shadow;
    return Object.keys(node).some((key) => !WALK_IGNORED_KEYS.has(key) && plainReturn(node[key], scope, frame));
  };
  const always = (body: Node[] | undefined, outer: Set<string>, rethrow: string | undefined, frame: Frame): boolean => {
    const shadow = blockNames(body, outer);
    for (let stmt of body ?? []) {
      const test: Node =
        stmt?.type === 'IfStatement' || stmt?.type === 'WhileStatement' ? unwrapTs(stmt.test) : undefined;
      if (test?.type === 'Identifier' && building.has(test.name) && !shadow.has(test.name)) {
        if (!stmt.alternate) continue;
        stmt = stmt.alternate;
      }
      if (redirects(stmt, shadow, rethrow, frame)) return true;
      if (plainReturn(stmt, shadow, frame)) return false;
    }
    return false;
  };
  return fnRedirects(fn, new Set(), true, enclosing);
}

/** `outer` with the names a block's own statements (and a catch `param`) declare, which shadow an outer binding there. */
function blockNames(body: Node[] | undefined, outer: Set<string>, param?: Node): Set<string> {
  const own = new Set<string>();
  addBoundNames(param, own);
  for (const stmt of body ?? []) {
    if (stmt?.type === 'VariableDeclaration') for (const d of stmt.declarations ?? []) addBoundNames(d?.id, own);
    else if ((stmt?.type === 'FunctionDeclaration' || stmt?.type === 'ClassDeclaration') && stmt.id)
      addBoundNames(stmt.id, own);
  }
  return own.size === 0 ? outer : new Set([...outer, ...own]);
}

/**
 * The names `fn` binds itself — its own name, its parameters, the declarations of its body and a `var`
 * anywhere in it — each a different binding than an import of that name.
 */
function ownNames(fn: Node): Set<string> {
  const local = hoistedVarNames(fn.body);
  addBoundNames(fn.id, local);
  for (const param of fn.params ?? []) addBoundNames(param, local);
  return fn.body?.type === 'BlockStatement' ? blockNames(fn.body.body, local) : local;
}

/**
 * Whether `stmt` calls an exit `isExit` accepts — as a statement, thrown or returned — before any
 * `return`, through nested blocks and both arms of an `if`; `shadow` holds the names that are not the import there.
 */
function exitsBeforeReturn(stmt: Node, shadow: Set<string>, isExit: (call: Node) => boolean): boolean {
  if (stmt?.type === 'BlockStatement') {
    const inner = blockNames(stmt.body, shadow);
    for (const s of stmt.body) {
      if (exitsBeforeReturn(s, inner, isExit)) return true;
      if (containsReturn(s)) return false;
    }
    return false;
  }
  if (stmt?.type === 'IfStatement')
    return exitsBeforeReturn(stmt.consequent, shadow, isExit) && exitsBeforeReturn(stmt.alternate, shadow, isExit);
  const e: Node = unwrapTs(
    stmt?.type === 'ExpressionStatement'
      ? stmt.expression
      : stmt?.type === 'ThrowStatement' || stmt?.type === 'ReturnStatement'
        ? stmt.argument
        : undefined
  );
  return e?.type === 'CallExpression' && e.callee?.type === 'Identifier' && !shadow.has(e.callee.name) && isExit(e);
}

/** What SvelteKit's `Redirect` and `HttpError` carry: a `catch` reading one of them knows what it caught. */
const THROWN_KEYS = new Set(['status', 'location', 'body']);

const LOG_METHOD = /^(log|error|warn|info|debug|trace|fatal|stringify|(capture|record|report)\w*)$/;

/** Whether `call` only writes its arguments out: `String(e)`, `JSON.stringify(e)`, or a method named like a log (`logger.error(e)`). */
function onlyPrints(call: Node): boolean {
  const c: Node = unwrapTs(call.callee);
  if (c?.type === 'Identifier') return c.name === 'String';
  return c?.type === 'MemberExpression' && !c.computed && LOG_METHOD.test(c.property?.name);
}

/**
 * Whether a `catch` body may pass on what it caught: it uses `param` for anything but its message, a log,
 * a string, or a test against a class of its own. A helper it hands `param` to may rethrow it.
 */
function mayPassOn(node: Node, param: string, printed = false): boolean {
  if (Array.isArray(node)) return node.some((n) => mayPassOn(n, param, printed));
  if (!readsName(node, param)) return false;
  const is = (n: Node) => {
    const e: Node = unwrapTs(n);
    return e?.type === 'Identifier' && e.name === param;
  };
  if (is(node)) return !printed;
  if (node.type === 'ChainExpression') return mayPassOn(node.expression, param, printed);
  if (node.type === 'MemberExpression' && is(node.object)) return node.computed || THROWN_KEYS.has(node.property?.name);
  if (node.type === 'BinaryExpression' && node.operator === 'instanceof' && is(node.left))
    return !(node.right?.type === 'Identifier' && !/^(Redirect|HttpError|Object)$/.test(node.right.name));
  if (node.type === 'TemplateLiteral') return mayPassOn(node.expressions, param, true);
  if (node.type === 'CallExpression')
    return mayPassOn(node.callee, param) || mayPassOn(node.arguments, param, onlyPrints(node));
  // Only a value written out as it stands stays printed: `log({ err: e })`, not `log(format(e))`.
  const held =
    printed && (node.type === 'ObjectExpression' || node.type === 'Property' || node.type === 'ArrayExpression');
  return Object.keys(node).some(
    (key) => !WALK_IGNORED_KEYS.has(key) && !namesNoBinding(node, key) && mayPassOn(node[key], param, held)
  );
}

/** Whether an `error()` call reports a server error: thrown on a failure, it belongs in the `catch` like any other. */
const isServerError = (call: Node): boolean => {
  const status: Node = unwrapTs(call.arguments?.[0]);
  return status?.type === 'Literal' && status.value >= 500;
};

/**
 * The `redirect()` / `error()` calls in a `try` whose own `catch` takes the throw without passing it on
 * (`mayPassOn`) and does not always end in the same outcome: a redirect to the same location, or an error
 * with the same status. A server error (`isServerError`) is left out. A function declared in the `try` is
 * not entered, since it may run after it.
 */
function collectSwallowedThrows(program: Node, exits: Map<string, 'redirect' | 'error'>) {
  const out: { name: 'redirect' | 'error'; start: number }[] = [];
  if (exits.size === 0) return out;
  const nameOf = (n: Node, shadow: Set<string>) =>
    n.type === 'CallExpression' && n.callee?.type === 'Identifier' && !shadow.has(n.callee.name)
      ? exits.get(n.callee.name)
      : undefined;
  /** Where the call leads, when that is written as a constant: a name may stand for another value in the `catch`. */
  const outcome = (call: Node, name: 'redirect' | 'error'): string | undefined => {
    const arg: Node = unwrapTs(call.arguments?.[name === 'redirect' ? 1 : 0]);
    if (arg?.type === 'Literal') return `${name} ${arg.value}`;
    return arg?.type === 'TemplateLiteral' && arg.expressions.length === 0
      ? `${name} ${arg.quasis[0].value.cooked}`
      : undefined;
  };
  /** The one outcome every path through the `catch` ends in, if it has one. */
  const outcomeOf = (handler: Node, shadow: Set<string>): string | undefined => {
    const inner = blockNames([], shadow, handler.param);
    if (!exitsBeforeReturn(handler.body, inner, (call) => exits.has(call.callee.name))) return undefined;
    const ends = new Set<string | undefined>();
    // What a nested `try` throws ends in its own `catch`.
    const nested: Node[] = [];
    walkEvalScope(
      handler.body,
      (n, own) => {
        if (n.type === 'TryStatement' && n.handler) nested.push(n.block);
        if (nested.some((block) => n.start >= block.start && n.end <= block.end)) return false;
        const name = nameOf(n, own);
        if (name) ends.add(outcome(n, name));
        if (n.type === 'ThrowStatement' && !nameOf(unwrapTs(n.argument), own)) ends.add(undefined);
        return false;
      },
      inner
    );
    return ends.size === 1 ? [...ends][0] : undefined;
  };
  const takes = (handler: Node): boolean => {
    const { param } = handler;
    if (param?.type === 'ObjectPattern')
      return !param.properties.some(
        (p: Node) => p.type === 'RestElement' || p.computed || THROWN_KEYS.has(p.key?.name ?? p.key?.value)
      );
    return !param || (param.type === 'Identifier' && !mayPassOn(handler.body, param.name));
  };
  const scan = (block: Node, handler: Node, outer: Set<string>) => {
    const taken = takes(handler);
    const same = taken ? outcomeOf(handler, outer) : undefined;
    walkEvalScope(
      block,
      (n, shadow) => {
        const name = nameOf(n, shadow);
        const kept = name && same !== undefined && outcome(n, name) === same;
        if (name && taken && !kept && !(name === 'error' && isServerError(n))) out.push({ name, start: n.start });
        if (n.type !== 'TryStatement' || !n.handler) return false;
        // The inner `catch` stands between its block and this one; the program walk reads that block.
        scan(n.handler, handler, shadow);
        if (n.finalizer) scan(n.finalizer, handler, shadow);
        return true;
      },
      outer
    );
  };
  walkScoped(program, (n, shadow) => {
    if (n.type === 'TryStatement' && n.handler) scan(n.block, n.handler, shadow);
  });
  return out;
}

/**
 * The `fail()` calls whose value no form action returns: dropped, thrown, or returned from `load`. One thrown inside a
 * `try` is left out, since its `catch` may return it. Only code of a `+page.server` file outside `load` can be an action.
 */
function collectMisusedFails(program: Node, fails: Set<string>, actionFile: boolean) {
  const out: { use: 'dropped' | 'thrown' | 'returned'; outsideAction?: true; start: number }[] = [];
  if (fails.size === 0) return out;
  const load = findLoadFunction(program);
  const within = (n: Node, outer: Node) => n.start >= outer.start && n.end <= outer.end;
  const add = (use: (typeof out)[number]['use'], value: Node, shadow: Set<string>) => {
    for (const e of resultsOf(value)) {
      if (e.type !== 'CallExpression' || e.callee.type !== 'Identifier') continue;
      if (!fails.has(e.callee.name) || shadow.has(e.callee.name)) continue;
      const outside = !actionFile || (load && within(e, load));
      out.push({ use, start: e.start, ...(outside ? { outsideAction: true as const } : {}) });
    }
  };
  const caught: Node[] = [];
  walkScoped(program, (n, shadow) => {
    if (n.type === 'TryStatement' && n.handler) caught.push(n.block);
    else if (n.type === 'ExpressionStatement') add('dropped', n.expression, shadow);
    else if (n.type === 'ThrowStatement' && !caught.some((block) => within(n, block)))
      add('thrown', n.argument, shadow);
  });
  if (load && load.body.type !== 'BlockStatement') add('returned', load.body, ownNames(load));
  else if (load)
    walkEvalScope(
      load.body,
      (n, shadow) => {
        if (n.type === 'ReturnStatement') add('returned', n.argument, shadow);
        return undefined;
      },
      ownNames(load)
    );
  return out;
}

/**
 * The binding a load's leading flag guard reads: a top-level `if (!FLAG) <exit>` (or `!NS.FLAG`) before
 * any `return`, where `FLAG` is imported from a repo-local module. When that export is the literal
 * `false`, every request takes the exit; `collectKitModuleFacts` reads the module to decide.
 */
function leadingFlagGuard(
  program: Node,
  exits: Set<string>,
  imported: (local: string) => { resolved: string; name: string } | undefined
): KitModuleFacts['pendingFlagGuard'] {
  const load = exits.size > 0 ? findLoadFunction(program) : undefined;
  if (load?.body?.type !== 'BlockStatement') return undefined;
  const local = ownNames(load);
  const isExit = (call: Node) => exits.has(call.callee.name);
  for (const stmt of load.body.body) {
    const test: Node =
      stmt?.type === 'IfStatement' && exitsBeforeReturn(stmt.consequent, local, isExit)
        ? unwrapTs(stmt.test)
        : undefined;
    if (test?.type === 'UnaryExpression' && test.operator === '!') {
      const arg: Node = unwrapTs(test.argument);
      const root: Node = arg?.type === 'MemberExpression' && !arg.computed ? unwrapTs(arg.object) : arg;
      const member = arg !== root && arg.property?.type === 'Identifier' ? arg.property.name : undefined;
      const from =
        root?.type === 'Identifier' && !local.has(root.name) && (arg === root || member)
          ? imported(root.name)
          : undefined;
      if (from) return { ...from, ...(member ? { member } : {}) };
    }
    if (containsReturn(stmt)) return undefined;
  }
  return undefined;
}

/**
 * The imported function `export const load = factory(…)` calls, for `collectKitModuleFacts` to read;
 * the call may be bound to a top-level name of the file the file does not assign again.
 */
function loadFactory(
  program: Node,
  imported: (local: string) => { resolved: string; name: string } | undefined
): KitModuleFacts['pendingLoadFactory'] {
  let call: Node;
  forEachResolvedExport(program, (name, value) => {
    if (name !== 'load') return undefined;
    call = value;
    return true;
  });
  return call?.type === 'CallExpression' && call.callee?.type === 'Identifier' ? imported(call.callee.name) : undefined;
}

/**
 * The exported functions of a module that return a function which redirects or errors on every call
 * (`createRedirect = (to) => () => redirect(307, to)`), read like a `load` that does; a function bound
 * to a top-level name of the file the file does not assign again counts too.
 */
export function parseExitFactoryExports(source: string, filename: string): ReadonlySet<string> {
  const { program } = parseModuleProgram(source, filename);
  const exits = collectNamedImportAliases(program, '@sveltejs/kit', EXIT_NAMES);
  const names = new Set<string>();
  if (exits.size === 0) return names;
  forEachResolvedExport(program, (name, value) => {
    if (!isFunctionNode(value)) return undefined;
    const body =
      value.body?.type === 'BlockStatement' ? value.body.body : [{ type: 'ReturnStatement', argument: value.body }];
    // Only the factory's first statement that can return counts, and only when it is that return: a
    // conditional return before it may hand back a function that renders.
    const first = body.find((stmt: Node) => containsReturn(stmt));
    const returned = first?.type === 'ReturnStatement' ? first.argument : undefined;
    if (isFunctionNode(returned) && alwaysExits(program, returned, exits, undefined, ownNames(value))) names.add(name);
    return undefined;
  });
  return names;
}

/** The exports of a module that are the literal `false`, as `NAME` or `NAME.member` (an object literal's own property). */
export function parseFalseExports(source: string, filename: string): ReadonlySet<string> {
  return collectFalseExports(parseModuleProgram(source, filename).program);
}

/** `parseFalseExports` over a parsed module. */
export function collectFalseExports(program: Node): Set<string> {
  const names = new Set<string>();
  for (const stmt of program?.body ?? []) {
    if (stmt?.type !== 'ExportNamedDeclaration' || stmt.declaration?.type !== 'VariableDeclaration') continue;
    if (stmt.declaration.kind !== 'const') continue;
    for (const d of stmt.declaration.declarations ?? []) {
      const init = unwrapTs(d?.init);
      if (d?.id?.type !== 'Identifier') continue;
      if (init?.type === 'Literal' && init.value === false) names.add(d.id.name);
      if (init?.type === 'ObjectExpression') {
        // In source order: a later property or a spread may overwrite an earlier `false`.
        const members = new Map<string, boolean>();
        for (const p of (init.properties ?? []) as Node[]) {
          const v: Node = unwrapTs(p?.value);
          const key =
            p?.type === 'Property' && !p.computed
              ? p.key?.type === 'Identifier'
                ? p.key.name
                : String(p.key?.value)
              : undefined;
          // `__proto__: false` sets the prototype, not an own property.
          if (key === undefined) members.clear();
          else if (key !== '__proto__') members.set(key, v?.type === 'Literal' && v.value === false);
        }
        for (const [key, isFalse] of members) if (isFalse) names.add(`${d.id.name}.${key}`);
      }
    }
  }
  if (![...names].some((name) => name.includes('.'))) return names;
  // A write anywhere in the module may leave a member something other than `false`; one through a
  // computed key may be to any of them.
  walkScoped(program, (n, shadowed) => {
    for (const m of writtenMembers(n)) {
      const obj = unwrapTs(m.object);
      if (obj?.type !== 'Identifier' || shadowed.has(obj.name)) continue;
      const prop: Node = unwrapTs(m.property);
      const key = !m.computed ? prop?.name : prop?.type === 'Literal' ? String(prop.value) : undefined;
      for (const name of names)
        if (key === undefined ? name.startsWith(`${obj.name}.`) : name === `${obj.name}.${key}`) names.delete(name);
    }
  });
  return names;
}

/** The member expressions `n` writes: an assignment or `for…of`/`for…in` target, or what `++` or `delete` acts on. */
export function writtenMembers(n: Node): Node[] {
  const out: Node[] = [];
  const scan = (target: Node): void => {
    const t: Node = unwrapTs(target);
    if (t?.type === 'MemberExpression') out.push(t);
    else if (t?.type === 'ObjectPattern')
      for (const p of t.properties ?? []) scan(p?.type === 'Property' ? p.value : p?.argument);
    else if (t?.type === 'ArrayPattern') for (const el of t.elements ?? []) scan(el);
    else if (t?.type === 'AssignmentPattern') scan(t.left);
    else if (t?.type === 'RestElement') scan(t.argument);
  };
  if (
    n.type === 'AssignmentExpression' ||
    ((n.type === 'ForOfStatement' || n.type === 'ForInStatement') && n.left?.type !== 'VariableDeclaration')
  )
    scan(n.left);
  else if (n.type === 'UpdateExpression' || (n.type === 'UnaryExpression' && n.operator === 'delete')) scan(n.argument);
  return out;
}

/**
 * Whether the exported `load` sends a request without a session away before rendering: a top-level
 * `if` whose test is a negated read of the request's `locals` (`!locals.user`,
 * `!(await locals.auth())`, or a `const` taken from one earlier in the body), alone or as any operand
 * of an `||`, and whose branch redirects or errors 401/403. A test that needs something else to hold
 * as well — an `&&` with the URL or params — gates only some requests and does not count; neither
 * does a gate after a `return`.
 */
function loadGatesOnLocals(program: Node): boolean {
  const redirects = collectNamedImportAliases(program, '@sveltejs/kit', REDIRECT_NAMES);
  const errors = collectNamedImportAliases(program, '@sveltejs/kit', ERROR_NAMES);
  const load = redirects.size + errors.size > 0 ? findLoadFunction(program) : undefined;
  if (load?.body?.type !== 'BlockStatement') return false;
  const param = load.params?.[0];
  const event = param?.type === 'Identifier' ? param.name : undefined;
  const derived = new Set<string>();
  if (param?.type === 'ObjectPattern') {
    for (const p of param.properties ?? []) {
      if (p?.type === 'Property' && (p.key?.name ?? p.key?.value) === 'locals') addBoundNames(p.value, derived);
    }
  }
  // Only argument-free calls and named members: `locals.get(url.pathname)` or `locals[params.k]`
  // depends on the request, not the session alone.
  const fromLocals = (expr: Node): boolean => {
    let cur: Node = unwrapTs(expr);
    let prev: Node | undefined;
    for (;;) {
      if (cur?.type === 'AwaitExpression' || cur?.type === 'ChainExpression')
        cur = unwrapTs(cur.argument ?? cur.expression);
      else if (cur?.type === 'CallExpression' && (cur.arguments ?? []).length === 0) cur = unwrapTs(cur.callee);
      else if (cur?.type === 'MemberExpression' && !cur.computed) [prev, cur] = [cur, unwrapTs(cur.object)];
      else break;
    }
    if (cur?.type !== 'Identifier') return false;
    return (
      derived.has(cur.name) || (cur.name === event && prev?.computed === false && prev.property?.name === 'locals')
    );
  };
  const negated = (test: Node): boolean => {
    const t = unwrapTs(test);
    if (t?.type === 'LogicalExpression') return t.operator === '||' && (negated(t.left) || negated(t.right));
    return t?.type === 'UnaryExpression' && t.operator === '!' && fromLocals(t.argument);
  };
  const local = ownNames(load);
  const isExit = (call: Node): boolean => {
    if (redirects.has(call.callee.name)) return true;
    if (!errors.has(call.callee.name)) return false;
    const status = call.arguments?.[0];
    return status?.type === 'Literal' && (status.value === 401 || status.value === 403);
  };
  for (const stmt of load.body.body) {
    if (stmt?.type === 'IfStatement' && negated(stmt.test) && exitsBeforeReturn(stmt.consequent, local, isExit))
      return true;
    if (containsReturn(stmt)) return false;
    if (stmt?.type === 'VariableDeclaration' && stmt.kind === 'const') {
      for (const d of stmt.declarations ?? []) if (d?.init && fromLocals(d.init)) addBoundNames(d.id, derived);
    }
  }
  return false;
}

/**
 * Whether `await`'s argument is a `parent()` / `<x>.parent()` call (Kit's parent-load
 * step, exempt from performance/load-waterfall and performance/sequential-awaits). Any `<expr>.parent()` member call matches — over-broad
 * in the false-negative direction only, which is the conservative side.
 */
function isParentCall(arg: Node): boolean {
  const e = unwrapTs(arg);
  if (e?.type !== 'CallExpression') return false;
  const callee = e.callee;
  if (callee?.type === 'Identifier' && callee.name === 'parent') return true;
  return (
    callee?.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'parent'
  );
}

const BODY_METHODS = new Set(['json', 'text', 'blob', 'arrayBuffer', 'formData', 'bytes']);
const PROMISE_COMBINATORS = new Set(['all', 'allSettled']);

/**
 * Whether `await`'s argument is a response-body read (`res.json()`, `res.text()`, …):
 * parsing an already-received body costs no extra round trip, so it is not a
 * waterfall hop. Like `parent()`, exempt from classification while its bindings
 * still taint (the parsed data IS derived from the earlier request).
 */
function isBodyParseCall(arg: Node): boolean {
  const e = unwrapTs(arg);
  if (e?.type !== 'CallExpression') return false;
  const callee = e.callee;
  if (callee?.type !== 'MemberExpression' || callee.computed || callee.property.type !== 'Identifier') return false;
  if (BODY_METHODS.has(callee.property.name)) return !e.arguments?.length;
  // `Promise.all([a.json(), b.json()])`: the bodies of responses already awaited.
  const list: Node = e.arguments?.length === 1 ? unwrapTs(e.arguments[0] as Node) : undefined;
  return (
    callee.object.type === 'Identifier' &&
    callee.object.name === 'Promise' &&
    PROMISE_COMBINATORS.has(callee.property.name) &&
    list?.type === 'ArrayExpression' &&
    list.elements.length > 0 &&
    list.elements.every((el: Node) => el && isBodyParseCall(el))
  );
}

const WORK_STARTING = new Set(['CallExpression', 'NewExpression', 'ImportExpression', 'TaggedTemplateExpression']);

/** Whether an await argument starts work (a call, tagged template, `new`, or `import()`), as opposed to awaiting an existing promise. */
function startsWork(arg: Node): boolean {
  let e = unwrapTs(arg);
  if (e?.type === 'ChainExpression') e = e.expression;
  return WORK_STARTING.has(e?.type);
}

/** Whether evaluating `node` may start work: a work-starting expression anywhere outside a nested function. */
function containsWork(node: Node): boolean {
  if (Array.isArray(node)) return node.some(containsWork);
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return false;
  if (isFunctionNode(node)) return false;
  if (WORK_STARTING.has(node.type)) return true;
  return Object.keys(node).some((key) => !WALK_IGNORED_KEYS.has(key) && containsWork(node[key]));
}

/**
 * Whether the expression references any tainted name. Threads nested-function
 * shadowing (`scopeIntroducedNames`) so a callback parameter that shadows a
 * tainted binding does not create a false dependency; non-computed member
 * properties and object keys don't count as references.
 */
function refsTainted(node: Node, tainted: Set<string>): boolean {
  let hit = false;
  const walk = (n: Node, shadowed: Set<string>): void => {
    if (hit) return;
    if (Array.isArray(n)) {
      for (const child of n) walk(child, shadowed);
      return;
    }
    if (!n || typeof n !== 'object' || typeof n.type !== 'string') return;
    const introduced = scopeIntroducedNames(n);
    const scope = introduced.size > 0 ? new Set([...shadowed, ...introduced]) : shadowed;
    if (n.type === 'Identifier' && tainted.has(n.name) && !scope.has(n.name)) {
      hit = true;
      return;
    }
    for (const key of Object.keys(n)) {
      if (WALK_IGNORED_KEYS.has(key)) continue;
      if (n.type === 'MemberExpression' && key === 'property' && !n.computed) continue;
      if (n.type === 'Property' && key === 'key' && !n.computed) continue;
      walk(n[key], scope);
    }
  };
  walk(node, new Set());
  return hit;
}

/**
 * Awaits that only run when a value `decides` accepts says so — `a ?? await x`, `t ? await x : y` — and so
 * cannot start before the earlier await that decides them.
 */
function guardedAwaits(node: Node, decides: (test: Node) => boolean, out = new Set<Node>()): Set<Node> {
  if (Array.isArray(node)) {
    for (const child of node) guardedAwaits(child, decides, out);
    return out;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string' || isFunctionNode(node)) return out;
  if (node.type === 'LogicalExpression' && decides(node.left)) {
    for (const a of collectAwaits(node.right)) out.add(a);
  } else if (node.type === 'ConditionalExpression' && decides(node.test)) {
    for (const a of collectAwaits([node.consequent, node.alternate])) out.add(a);
  }
  for (const key of Object.keys(node)) {
    if (WALK_IGNORED_KEYS.has(key)) continue;
    guardedAwaits(node[key], decides, out);
  }
  return out;
}

/**
 * performance/load-waterfall, performance/sequential-awaits — forward-taint analysis of the exported `load`'s straight-line
 * statements (direct `try` blocks inlined; `if`/loops/`switch` are not classified
 * but still propagate taint from their assignments; nested functions are never
 * entered). One await site per statement; a site whose awaits' argument subtrees
 * reference an earlier site's bindings (transitively, through intermediate consts
 * and assignments — member-expression targets taint their root object), or that a
 * tainted `??`/`&&`/`||`/`?:` guard decides (`guardedAwaits`), is
 * dependent, anchored at the first dependent await — unless it starts no work and its
 * promise came straight from an await result (`await deferred.state` after
 * `await parent()`); otherwise independent when a prior site exists, unless every
 * await merely resumes an already-created promise (a bare identifier argument starts
 * no request). `await parent()` and
 * response-body reads are never sites, but their bindings taint. Lines are
 * returned in ORIGINAL-source coordinates (the −1 wrap shift is applied here).
 */
function collectLoadWaterfalls(program: Node, wrapped: string) {
  const body: Node = findLoadFunction(program)?.body;
  return classifyAwaits(
    body?.type === 'BlockStatement' ? body.body : [],
    (start) => Math.max(0, lineOf(wrapped, start) - 1),
    program.body
  );
}

/** The functions of `svelte` whose calls can be awaited without starting a request. */
const SVELTE_WAITS = new Set(['tick', 'settled', 'untrack']);

/**
 * The dependent and independent awaits among `body`, the statements of a `load` or of a component's
 * script (`outer`: the module around it, whose functions they may call). An await in `$derived(…)` is no site: Svelte warns about such a sequence itself.
 */
export function classifyAwaits(body: Node[], line: (start: number) => number, outer: Node[] = []) {
  const dependentLines: number[] = [];
  const independentLines: number[] = [];
  if (collectAwaits(body).length === 0) return { dependentLines, independentLines };
  const tainted = new Set<string>();
  // Objects the body creates itself (`const auth = getAuth()`), in the statements it classifies; an
  // alias of an import (`const client = redis`) is not one.
  const ownBindings = new Set<string>();
  const collectOwn = (body: Node[]): void => {
    for (const stmt of body ?? []) {
      if (stmt?.type === 'TryStatement') collectOwn(stmt.block?.body);
      if (stmt?.type !== 'VariableDeclaration') continue;
      for (const d of stmt.declarations ?? []) {
        let init: Node = unwrapTs(d?.init);
        if (init?.type === 'AwaitExpression') init = unwrapTs(init.argument);
        if (init?.type === 'CallExpression' || init?.type === 'NewExpression') addBoundNames(d?.id, ownBindings);
      }
    }
  };
  collectOwn(body);
  // Tainted names that can hold a request started after the earlier await: bound without an await
  // from an expression that starts work (`const p = fetch(user.url)`) or from such a name. A name
  // bound from an await result or a plain read (`const p = deferred.state`) holds only a promise
  // that is already in flight.
  const syncTainted = new Set<string>();
  let sawAwaitSite = false;

  const order = trackAwaitOrder(body, tainted, outer);

  const svelteImports = collectSvelteLifecycleImports({ body: [...outer, ...body] }, SVELTE_WAITS);
  const svelteCall = (arg: Node) => matchLifecycleCall(unwrapTs(arg), svelteImports, SVELTE_WAITS)?.canonical;
  /** `await tick()` and `await settled()` wait for Svelte, not for a request. */
  const isTickCall = (arg: Node): boolean => ['tick', 'settled'].includes(svelteCall(arg) ?? '');
  /** `await untrack(() => query)` waits for a promise it did not start, like an await of the name itself. */
  const isUntrackedRead = (arg: Node): boolean => {
    const call: Node = unwrapTs(arg);
    return svelteCall(call) === 'untrack' && isFunctionNode(call.arguments[0]) && !containsWork(call.arguments[0].body);
  };

  const taintTarget = (target: Node, rhs: Node): void => {
    const awaited = collectAwaits(rhs).length > 0;
    if (!awaited && !refsTainted(rhs, tainted)) return;
    const names = new Set<string>();
    if (target?.type === 'MemberExpression') {
      const root = rootObjectName(target);
      if (root) names.add(root);
    } else {
      addBoundNames(target, names);
    }
    for (const name of names) {
      tainted.add(name);
      if (!awaited && (containsWork(rhs) || refsTainted(rhs, syncTainted))) syncTainted.add(name);
    }
  };

  // `list.push(x)` (and the other in-place adders) makes `list` hold `x`.
  const taintMutation = (call: Node): void => {
    const callee: Node = unwrapTs(call?.callee);
    if (call?.type !== 'CallExpression' || callee?.type !== 'MemberExpression' || callee.computed) return;
    if (
      !MUTATING_METHODS.has(callee.property?.name) ||
      !(call.arguments ?? []).some((a: Node) => refsTainted(a, tainted))
    )
      return;
    const root = rootObjectName(callee);
    if (root) tainted.add(root);
  };

  // `results.forEach((r) => ids.add(r.id))`: a container a callback over tainted data fills holds that data.
  const taintLoopFill = (call: Node): void => {
    const callee: Node = unwrapTs(call?.callee);
    if (call?.type !== 'CallExpression' || callee?.type !== 'MemberExpression' || callee.computed) return;
    if (!ITERATING_METHODS.has(callee.property?.name) || !refsTainted(callee.object, tainted)) return;
    const fill = (node: Node): void => {
      if (Array.isArray(node)) return node.forEach(fill);
      if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
      // A function defined in the callback runs only if something calls it.
      if (isFunctionNode(node)) return;
      const c: Node = node.type === 'CallExpression' ? unwrapTs(node.callee) : undefined;
      if (c?.type === 'MemberExpression' && !c.computed && MUTATING_METHODS.has(c.property?.name)) {
        const root = rootObjectName(c);
        if (root) tainted.add(root);
      }
      // A callback a nested iteration gets does run, during this one.
      if (c?.type === 'MemberExpression' && !c.computed && ITERATING_METHODS.has(c.property?.name))
        for (const arg of node.arguments ?? []) if (isFunctionNode(arg)) fill(arg.body);
      for (const key of Object.keys(node)) if (!WALK_IGNORED_KEYS.has(key)) fill(node[key]);
    };
    for (const arg of call.arguments ?? []) if (isFunctionNode(arg)) fill(arg.body);
  };

  // Taint-only scan for regions we don't classify: assignments/declarations whose
  // RHS contains an await or references taint taint their target, as do in-place adds and a
  // `for…of`/`for…in` over tainted data its loop variable. Never enters nested functions;
  // creates no sites.
  const taintOnly = (node: Node): void => {
    if (Array.isArray(node)) {
      for (const child of node) taintOnly(child);
      return;
    }
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
    if (isFunctionNode(node)) return;
    if (node.type === 'AssignmentExpression') {
      taintTarget(node.left, node.right);
    } else if (node.type === 'CallExpression') {
      taintMutation(node);
      taintLoopFill(node);
    } else if ((node.type === 'ForOfStatement' || node.type === 'ForInStatement') && refsTainted(node.right, tainted)) {
      const names = new Set<string>();
      addBoundNames(node.left?.type === 'VariableDeclaration' ? node.left.declarations?.[0]?.id : node.left, names);
      for (const name of names) tainted.add(name);
    } else if (node.type === 'VariableDeclaration') {
      for (const d of node.declarations ?? []) {
        if (d?.id && d.init) {
          taintTarget(d.id, d.init);
          taintLoopFill(unwrapTs(d.init));
        }
      }
    }
    for (const key of Object.keys(node)) {
      if (WALK_IGNORED_KEYS.has(key)) continue;
      taintOnly(node[key]);
    }
  };

  const processStatements = (body: Node[]): void => {
    for (const statement of body ?? []) {
      if (!statement) continue;
      const stmt = unwrapExport(statement);
      if (stmt.type === 'TryStatement') {
        if (stmt.block?.type === 'BlockStatement') processStatements(stmt.block.body);
        if (stmt.handler) taintOnly(stmt.handler);
        if (stmt.finalizer) taintOnly(stmt.finalizer);
        order.follow(stmt);
        continue;
      }
      if (
        stmt.type === 'VariableDeclaration' ||
        stmt.type === 'ExpressionStatement' ||
        stmt.type === 'ReturnStatement'
      ) {
        const derived = new Set(
          (stmt.declarations ?? [])
            .filter((d: Node) => isDerivedCall(d.init))
            .flatMap((d: Node) => collectAwaits(d.init))
        );
        const sites = collectAwaits(stmt).filter(
          (a) => !derived.has(a) && !isParentCall(a.argument) && !isBodyParseCall(a.argument)
        );
        if (sites.length > 0) {
          const guarded = guardedAwaits(stmt, (test) => refsTainted(test, tainted));
          // A dependent await that starts no request only resumes a promise already in flight.
          const dependent = sites.filter(
            (a) =>
              (guarded.has(a) || refsTainted(a.argument, tainted)) &&
              (startsWork(a.argument) || refsTainted(a.argument, syncTainted))
          );
          if (dependent.length > 0) {
            const anchor = dependent.reduce((m, a) => (a.start < m.start ? a : m));
            dependentLines.push(line(anchor.start));
          } else if (sawAwaitSite) {
            const mayWait = guardedAwaits(stmt, order.dependsOnEarlier);
            // Awaiting an already-created promise (`await p`, `await obj.p`) starts no request —
            // only awaits that start work can be needlessly sequential.
            const workSites = sites.some((a) => mayWait.has(a) || order.dependsOnEarlier(a))
              ? []
              : sites.filter((a) => startsWork(a.argument) && !isUntrackedRead(a.argument) && !isTickCall(a.argument));
            if (workSites.length > 0) {
              const anchor = workSites.reduce((m, a) => (a.start < m.start ? a : m));
              independentLines.push(line(anchor.start));
            }
          }
          sawAwaitSite ||= sites.some((a) => !isTickCall(a.argument));
        }
        if (stmt.type === 'VariableDeclaration') {
          for (const d of stmt.declarations ?? []) {
            if (d?.id && d.init) {
              taintTarget(d.id, d.init);
              taintLoopFill(unwrapTs(d.init));
            }
          }
        } else if (stmt.type === 'ExpressionStatement') {
          const expr = unwrapTs(stmt.expression);
          if (expr?.type === 'AssignmentExpression') taintTarget(expr.left, expr.right);
          else {
            taintMutation(expr);
            taintLoopFill(expr);
          }
          // A method of an object the body made itself, awaited for its effect alone
          // (`const auth = getAuth(); await auth.initialize()`), fills that object's state.
          const call: Node = expr?.type === 'AwaitExpression' ? unwrapTs(expr.argument) : undefined;
          const callee: Node = call?.type === 'CallExpression' ? unwrapTs(call.callee) : undefined;
          const owner: Node =
            callee?.type === 'MemberExpression' && !callee.computed ? unwrapTs(callee.object) : undefined;
          if (owner?.type === 'Identifier' && ownBindings.has(owner.name)) tainted.add(owner.name);
        }
      } else {
        taintOnly(stmt);
      }
      order.follow(stmt);
    }
  };

  processStatements(body);
  return { dependentLines, independentLines };
}

/**
 * Walk the whole program threading (1) shadowed names (like component-parse's
 * `walkScoped`), (2) whether the CURRENT node sits inside any function body, (3)
 * whether that function chain includes a server handler, and (4) whether it
 * includes the `init` startup hook. A method or an instance field's initializer counts as
 * function depth, since it runs on a call or a construction; a static block, a static field, and
 * the class heritage run where the class is defined.
 */
function walkKit(
  node: Node,
  handlerFns: Set<Node>,
  startupFns: Set<Node>,
  visit: (n: Node, shadowed: Set<string>, inFunction: boolean, inHandler: boolean, inStartup: boolean) => void,
  shadowed: Set<string> = new Set(),
  inFunction = false,
  inHandler = false,
  inStartup = false
): void {
  if (Array.isArray(node)) {
    for (const child of node) walkKit(child, handlerFns, startupFns, visit, shadowed, inFunction, inHandler, inStartup);
    return;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;

  const introduced = caseScopeNames(node);
  const scope = introduced.size > 0 ? new Set([...shadowed, ...introduced]) : shadowed;
  const instanceField = node.type === 'PropertyDefinition' && !node.static;
  const nextInFunction = inFunction || isFunctionNode(node);
  const nextInHandler = inHandler || handlerFns.has(node);
  const nextInStartup = inStartup || startupFns.has(node);

  visit(node, scope, inFunction, inHandler, inStartup);
  for (const key of Object.keys(node)) {
    if (WALK_IGNORED_KEYS.has(key)) continue;
    const deferred = nextInFunction || (instanceField && key === 'value');
    const keyScope = node.type === 'SwitchStatement' && key === 'discriminant' ? shadowed : scope;
    walkKit(node[key], handlerFns, startupFns, visit, keyScope, deferred, nextInHandler, nextInStartup);
  }
}

/**
 * Normalize a posix path, resolving `.` and `..` segments — string-only, no I/O. `..` segments
 * that climb above the root are kept as a leading `../` run (`../../plugins/x`).
 */
function normalizePosix(path: string): string {
  const out: string[] = [];
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..' && out.length > 0 && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

const escapesRoot = (path: string): boolean => path === '..' || path.startsWith('../');

/**
 * What `resolveRepoLocalPath` assumes when no config was read: SvelteKit's own `$lib`, at the
 * default `src/lib`. This single entry is the whole of this analyzer's pre-alias behaviour.
 */
export const DEFAULT_KIT_ALIASES: readonly KitAlias[] = [{ find: '$lib', replacement: 'src/lib', match: 'prefix' }];

/**
 * Whether one compiled alias entry matches a specifier. The `prefix` arm is Vite's own
 * `matches()` — `importee === pattern || importee.startsWith(pattern + '/')` — and the `+ '/'`
 * is what keeps a `$lib` entry off `$libFoo`.
 */
function aliasMatches(entry: KitAlias, spec: string): boolean {
  if (entry.match === 'exact') return spec === entry.find;
  if (spec.startsWith(`${entry.find}/`)) return true;
  return entry.match === 'prefix' && spec === entry.find;
}

/**
 * Resolve an import specifier to a path relative to the analyzed project's root (the
 * cwd svelte-vitals runs from — not necessarily a repo root; in a monorepo the project
 * may live at e.g. `apps/web/`) against the importing file, or undefined when it cannot
 * be a project-local module: the caller's `aliases` list decides which non-relative
 * specifiers resolve, defaulting to `$lib` → `src/lib`; `./`/`../` resolve against the
 * importing file's directory; bare packages and other aliases are skipped (they can't
 * be resolved to a project-local path at all). A path above the project root (a leading `../`
 * run) resolves only inside a directory a `kit.alias` value itself names above the root
 * (`$plugins: '../../plugins'` in a monorepo app): the user's config says the app builds from
 * there, so it is read like `src/` — likewise inside a workspace package's directory an entry
 * names as its `root` — and anywhere else above the root is undefined, as nothing says the app
 * reaches it. Also undefined when a
 * matched alias's value is itself absolute (e.g. `/opt/shared/src`, or a posixified Windows
 * drive-letter path like `C:/shared/src`): an absolute target is outside the analyzed project by
 * definition, and without this check `normalizePosix` would quietly drop the leading empty
 * segment and hand back a project-relative-LOOKING path that actually names a different file.
 *
 * Exported from the package's public barrel because `architecture/private-scope-import`
 * and `architecture/route-component-import` (inside `packages/core`) both need resolution
 * that is not restricted to runes modules, unlike `resolveRunesModuleSpecifier` — and
 * because component resolution (`packages/cli/src/providers/source/resolve.ts`), which
 * drives transitive `<head>`/heading resolution, delegates its alias/`$lib`/relative
 * mapping here too, rather than duplicating it. This is the single site for every
 * repo-local specifier resolution in the repo.
 */
export function resolveRepoLocalPath(
  spec: string,
  importerFile: string,
  aliases: readonly KitAlias[] = DEFAULT_KIT_ALIASES
): string | undefined {
  let path: string;
  if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) {
    const dir = importerFile.split('/').slice(0, -1).join('/');
    path = `${dir}/${spec}`;
  } else {
    // First match, not best match: `aliases` is ordered as Kit builds it and Vite's alias
    // plugin resolves with entries.find(), so position is precedence. An entry that matches
    // but carries no readable value stops here rather than letting a later entry answer.
    const entry = aliases.find((a) => aliasMatches(a, spec));
    if (entry?.replacement == null) return undefined;
    // An absolute replacement (`/opt/shared/src`, written literally or as `path.resolve('/opt/…')`)
    // is outside the project by definition. Left
    // unchecked, `normalizePosix` drops the leading empty segment from `/opt/...` and
    // answers `opt/shared/src/...` — a project-relative path that names a different file.
    // A Windows drive-letter path (`C:/shared/src`, posixified from `C:\shared\src`) is the
    // same failure in different clothing: it doesn't start with `/`, but it is just as absolute
    // and just as outside the project.
    if (entry.replacement.startsWith('/') || /^[A-Za-z]:\//.test(entry.replacement)) return undefined;
    path = entry.replacement + spec.slice(entry.find.length) + (entry.suffix ?? '');
  }
  const normalized = normalizePosix(path);
  if (!escapesRoot(normalized)) return normalized;
  return aliases.some((a) => {
    const named = a.root ?? a.replacement;
    const dir = named === null ? '' : normalizePosix(named);
    return escapesRoot(dir) && (normalized === dir || normalized.startsWith(`${dir}/`));
  })
    ? normalized
    : undefined;
}

/**
 * Resolve an import specifier to a repo-relative `.svelte.ts`/`.svelte.js` path, or
 * undefined when it cannot be a runes module: delegates to `resolveRepoLocalPath` with
 * `aliases` (defaulting to `$lib` → `src/lib` when omitted), so a project's declared
 * `kit.alias`/`kit.files.lib` resolve here exactly as they do at rule time; `./`/`../`
 * resolve against the importing file's directory; bare packages, unmatched aliases, and
 * a path above the project root outside every `kit.alias` directory are skipped. An
 * extensionless `…/x.svelte` specifier canonicalises to `….svelte.ts` (security/shared-state-import also
 * tries the `.js` sibling when matching).
 */
export function resolveRunesModuleSpecifier(
  spec: string,
  importerFile: string,
  aliases?: readonly KitAlias[]
): string | undefined {
  const path = resolveRepoLocalPath(spec, importerFile, aliases);
  if (path === undefined) return undefined;
  if (/\.svelte\.(ts|js)$/.test(path)) return path;
  if (path.endsWith('.svelte')) return `${path}.ts`;
  return undefined;
}

/**
 * The resolved `$lib` server directory: the `$lib` entry's `replacement` (any list the
 * collector produces has one, at index 0 — but this looks it up by `find` rather than by
 * position) with `/server` appended, or `src/lib/server` when there is no list or no `$lib`
 * entry. Follows `kit.files.lib` instead of assuming the directory never moves. Undefined when
 * the `$lib` entry is present but opaque (`replacement: null` — an unreadable `kit.files.lib`):
 * the true lib root is unknown, so there is nothing to derive `/server` from, and the caller
 * must stay silent rather than guess at `src/lib/server`.
 */
function libServerRoot(aliases?: readonly KitAlias[]): string | undefined {
  const lib = aliases?.find((a) => a.find === '$lib');
  if (lib && lib.replacement === null) return undefined;
  return `${lib?.replacement ?? 'src/lib'}/server`;
}

/**
 * SvelteKit 3's server-only module locations besides the `$lib` server directory: a `server`
 * directory outside `src/routes` and `static`, or a file with a `server` segment in its name
 * (`db.server.ts`, `server.ts`, and so a directory imported as `…/server`). Applied to every
 * project: SvelteKit 2 itself knows only `$lib/server` and `*.server.*`, but the same
 * directories hold its singletons by convention.
 */
function isServerOnlyPath(path: string): boolean {
  const dirs = path.split('/');
  const file = dirs.pop()!;
  if (file.split('.').includes('server')) return true;
  return dirs.includes('server') && !path.startsWith('src/routes/') && !path.startsWith('static/');
}

/**
 * Whether an import specifier points at repo-local module state that would be
 * SHARED on the server: relative or alias-resolved — but not the resolved `$lib`
 * server directory itself (see `libServerRoot`, which follows `kit.files.lib`),
 * anything under it, or another server-only location (`isServerOnlyPath`), where
 * legitimate singletons (DB connections, KV/API clients) live. The check resolves the specifier to its repo-relative path first, so a
 * relative import that lands in that directory is exempt exactly like the
 * alias-resolved form, and the directory-entrypoint import itself (`$lib/server`, or
 * an equivalent relative path, resolving to exactly that directory — importing the
 * index file rather than a named submodule) is exempt too. A specifier that
 * resolves to undefined — a bare package, an alias that can't map to a repo path, or
 * a relative specifier whose `..` segments escape the project root (outside every
 * `kit.alias` directory, see `resolveRepoLocalPath`) — is conservatively NOT local state: we can't see that file, so
 * we don't flag writes to it. Installed packages (drizzle, redis, @vercel/kv, …) are
 * excluded: `.set()`/`.update()` on those is persistence, not shared-module-state
 * mutation. When the `$lib` entry is opaque (`libServerRoot` returns undefined — an unreadable
 * `kit.files.lib`), the lib `server/` root is unknown, so no path can be confirmed either inside
 * or outside it — this returns false unconditionally, because reporting on an unverifiable root
 * risks a false positive in this default-on security rule, and staying silent only costs a
 * missed finding.
 */
/** The resolved repo path of a repo-local `spec`, or undefined when it is a package or the `$lib` root is opaque. */
function localModulePath(spec: string, importerFile: string, aliases?: readonly KitAlias[]): string | undefined {
  return libServerRoot(aliases) === undefined ? undefined : resolveRepoLocalPath(spec, importerFile, aliases);
}

function isLocalStateSpecifier(spec: string, importerFile: string, aliases?: readonly KitAlias[]): boolean {
  const serverRoot = libServerRoot(aliases);
  if (serverRoot === undefined) return false;
  const path = resolveRepoLocalPath(spec, importerFile, aliases);
  if (path === undefined) return false;
  return path !== serverRoot && !path.startsWith(`${serverRoot}/`) && !isServerOnlyPath(path);
}

const WRITABLE_NAMES = new Set(['writable']);

/** Container constructors whose instances hold data in process memory. */
const IN_MEMORY_CTORS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet']);

const isContainerCtor = (n: Node): boolean =>
  n?.type === 'NewExpression' && n.callee?.type === 'Identifier' && IN_MEMORY_CTORS.has(n.callee.name);

/**
 * Whether an initializer positively identifies an in-memory container. An object literal with a
 * spread is a composite of values this parse cannot see — typically a facade over clients and
 * imported modules (`{ ...prismaModels, ...handlers }`) — so it counts only when one of its own
 * properties is itself a container. One whose properties are all functions (`{ get, set }` of the
 * module's own functions) holds no data: `.set()` on it calls its own method.
 */
function isInMemoryInit(value: Node | undefined, fns: ReadonlySet<string> = new Set()): boolean {
  const init = unwrapTs(value);
  if (!init) return false;
  if (init.type === 'ArrayExpression') return true;
  if (init.type === 'ObjectExpression') {
    const props: Node[] = init.properties ?? [];
    const isFn = (p: Node) => {
      if (p?.type !== 'Property') return false;
      const v = unwrapTs(p.value);
      return p.method || isFunctionNode(v) || (v?.type === 'Identifier' && fns.has(v.name));
    };
    if (props.length > 0 && props.every(isFn)) return false;
    if (!props.some((p) => p?.type === 'SpreadElement')) return true;
    return props.some((p) => p?.type === 'Property' && isInMemoryInit(p.value, fns));
  }
  return init.type === 'NewExpression' && init.callee?.type === 'Identifier' && IN_MEMORY_CTORS.has(init.callee.name);
}

/**
 * The exported bindings of a module that are a persistence or API client: `new C()` or `new pkg.C()` of a
 * class from an installed package, or `new C()` of a class this module declares that neither extends
 * another class nor keeps a `Map`/`Set`/`WeakMap`/`WeakSet` field; or a call into an installed package
 * (`drizzle(…)`, `createClient(…)`). A write through one of them reaches a database or service, not module state.
 */
export function parseClientExports(
  source: string,
  filename: string,
  aliases?: readonly KitAlias[]
): ReadonlySet<string> {
  const names = new Set<string>();
  const { program } = parseModuleProgram(source, filename);
  const fromPackage = new Set<string>();
  for (const stmt of program?.body ?? []) {
    const src = stmt?.type === 'ImportDeclaration' ? String(stmt.source?.value ?? '') : '';
    const local = !src || /^[./$~#]|^@\//.test(src) || resolveRepoLocalPath(src, filename, aliases) !== undefined;
    // A store library's factory (`svelte/store`, `svelte-persisted-store`) makes in-process state, not a client.
    if (!local && !/^svelte|store/i.test(src)) for (const sp of stmt.specifiers ?? []) fromPackage.add(sp.local.name);
  }
  const plainClasses = new Set<string>();
  for (const stmt of program?.body ?? []) {
    const decl = unwrapExport(stmt);
    if (decl?.type !== 'ClassDeclaration' || !decl.id || decl.superClass) continue;
    const container = (decl.body?.body ?? []).some(
      (m: Node) =>
        isContainerCtor(m?.value) ||
        (m?.kind === 'constructor' &&
          m.value?.body?.body?.some(
            (st: Node) => st?.type === 'ExpressionStatement' && isContainerCtor(st.expression?.right)
          ))
    );
    if (!container) plainClasses.add(decl.id.name);
  }
  for (const stmt of program?.body ?? []) {
    if (stmt?.type !== 'ExportNamedDeclaration' || stmt.declaration?.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declaration.declarations ?? []) {
      let init: Node = unwrapTs(d?.init);
      if (init?.type === 'AwaitExpression') init = unwrapTs(init.argument);
      if (d?.id?.type !== 'Identifier') continue;
      const ctor = init?.type === 'NewExpression' && init.callee?.type === 'Identifier' ? init.callee.name : undefined;
      if (ctor !== undefined && plainClasses.has(ctor)) names.add(d.id.name);
      if (
        (init?.type === 'CallExpression' || init?.type === 'NewExpression') &&
        fromPackage.has(rootObjectName(init.callee) ?? '')
      )
        names.add(d.id.name);
    }
  }
  return names;
}

/**
 * The exported bindings of a module that are initialized to an in-memory container — an object
 * or array literal (a spread literal only as `isInMemoryInit` allows), `new Map`/`Set`/`WeakMap`/`WeakSet`,
 * or `writable(…)` from `svelte/store`. Used to arbitrate a `.set()` call on an import from a
 * server-only location, where the call shape alone cannot separate a hand-rolled store from a
 * database client.
 *
 * Precision-first, matching the rest of this default-on security rule: only an initializer that
 * positively names a container counts. Anything else — a call into any other package (a store
 * library can wrap a database), a local wrapper, a re-export, an unreadable file — is left alone,
 * so a wrapper this cannot see stays exempt rather than becoming a false positive.
 */
export function parseInMemoryExports(source: string, filename: string): ReadonlySet<string> {
  const names = new Set<string>();
  const { program } = parseModuleProgram(source, filename);
  const fns = new Set<string>();
  for (const stmt of program?.body ?? []) {
    const decl = unwrapExport(stmt);
    if (decl?.type === 'FunctionDeclaration' && decl.id) fns.add(decl.id.name);
  }
  const writables = program ? collectNamedImportAliases(program, 'svelte/store', WRITABLE_NAMES) : new Set<string>();
  const isWritable = (init: Node): boolean => {
    const call = unwrapTs(init);
    return call?.type === 'CallExpression' && call.callee?.type === 'Identifier' && writables.has(call.callee.name);
  };
  for (const stmt of program?.body ?? []) {
    if (stmt?.type !== 'ExportNamedDeclaration' || !stmt.declaration) continue;
    const decl = stmt.declaration;
    if (decl.type !== 'VariableDeclaration') continue;
    for (const d of decl.declarations ?? []) {
      if (d?.id?.type === 'Identifier' && (isInMemoryInit(d.init, fns) || isWritable(d.init))) names.add(d.id.name);
    }
  }
  return names;
}

/**
 * Parse one SvelteKit route/hooks file's SSR shared-state facts (the security kit-module rules). Uses
 * the shared wrap parser (`parseModuleProgram`), so reported lines subtract the
 * 1-line wrap prefix; suppressions are scanned on the unwrapped source.
 */
export function parseKitModuleFacts(
  source: string,
  filename: string,
  aliases?: readonly KitAlias[]
): Omit<KitModuleFacts, 'file' | 'kind'> {
  const suppressions = collectSuppressions(source);
  const { program, wrapped } = parseModuleProgram(source, filename);
  const moduleStateReassignments: KitModuleFacts['moduleStateReassignments'] = [];
  const importedStateWrites: KitModuleFacts['importedStateWrites'] = [];
  const importedStateWritesOutsideHandlers: KitModuleFacts['importedStateWritesOutsideHandlers'] = [];
  const pendingServerStoreWrites: KitModuleFacts['pendingServerStoreWrites'] = [];
  const storeWriteTargets: KitModuleFacts['pendingServerStoreWrites'] = [];
  const runesModuleImports: KitModuleFacts['runesModuleImports'] = [];
  const lifecycleCalls: KitModuleFacts['lifecycleCalls'] = [];
  const browserGlobalRefs: KitModuleFacts['browserGlobalRefs'] = [];
  if (!program) {
    return {
      moduleStateReassignments,
      importedStateWrites,
      importedStateWritesOutsideHandlers,
      pendingServerStoreWrites,
      runesModuleImports,
      lifecycleCalls,
      browserGlobalRefs,
      basePathLinks: [],
      suppressions
    };
  }
  const line = (start: number) => Math.max(0, lineOf(wrapped, start) - 1);

  // Imported value bindings (type-only skipped): local name → raw specifier, plus
  // the subset whose specifier resolves to a repo-local runes module (security/shared-state-import).
  const importedSpecifiers = new Map<string, string>();
  // local name -> exported name, so arbitration can look up the right export of the target
  // module when the import is aliased (`import { db as store }`).
  const importedNames = new Map<string, string>();
  const namespaceImports = new Set<string>();
  // Names this module binds to a function anywhere (a handler's own `const bump = (n) => n + 1` too),
  // which a store's `update(fn)` may be handed. Scope is ignored: a stray match only keeps a write reported.
  const localFunctions = new Set<string>();
  walkEstree(program, (n) => {
    if (n.type === 'FunctionDeclaration' && n.id?.name) localFunctions.add(n.id.name);
    if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.init && isFunctionNode(unwrapTs(n.init)))
      localFunctions.add(n.id.name);
  });
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'ImportDeclaration' || stmt.importKind === 'type') continue;
    const spec = typeof stmt.source?.value === 'string' ? stmt.source.value : '';
    const names: string[] = [];
    for (const s of stmt.specifiers ?? []) {
      if (s?.importKind === 'type' || s?.local?.type !== 'Identifier') continue;
      names.push(s.local.name);
      importedSpecifiers.set(s.local.name, spec);
      if (s.type === 'ImportNamespaceSpecifier') namespaceImports.add(s.local.name);
      importedNames.set(
        s.local.name,
        s.type === 'ImportSpecifier' && s.imported?.type === 'Identifier' ? s.imported.name : s.local.name
      );
    }
    if (names.length === 0) continue;
    const resolved = resolveRunesModuleSpecifier(spec, filename, aliases);
    if (resolved) runesModuleImports.push({ source: spec, resolved, names, line: line(stmt.start) });
  }

  // Module-scope let/var bindings (top-level, export-unwrapped) — security/server-module-state's targets.
  const moduleLets = new Set<string>();
  for (const stmt of program.body ?? []) {
    const decl = unwrapExport(stmt);
    if (decl?.type === 'VariableDeclaration' && (decl.kind === 'let' || decl.kind === 'var')) {
      for (const d of decl.declarations ?? []) addBoundNames(d?.id, moduleLets);
    }
  }

  const browserImports = collectBrowserGuardImports(program);
  const browserOnly = [...browserOnlyRanges(program, browserImports), ...buildOnlyRanges(program)];
  const reachedOnlyByBrowser = (at: number) => browserOnly.some(([from, to]) => at >= from && at < to);

  const handlerFns = collectHandlerFunctions(program, reachedOnlyByBrowser);
  const startupFns = collectStartupFunctions(program);
  // A function exported both as a handler and as `init` also runs per request: handler wins.
  for (const fn of handlerFns) startupFns.delete(fn);
  const svelteImports = collectSvelteLifecycleImports(program);

  // correctness/server-browser-global — browser-global reads in server-executed positions. The scanner stops
  // at function boundaries, so run it once over the program (top level) and once per
  // handler/init body; closures nested inside handlers are deliberately not entered
  // (they are typically client-side callbacks returned to components), except one that is a handler
  // itself: it is read there, with the names and guards around it, and not again on its own.
  const ssrOptOut = findFalseOptOut(program, wrapped, 'ssr');
  const csrOptOut = findFalseOptOut(program, wrapped, 'csr');
  const waterfalls = collectLoadWaterfalls(program, wrapped);
  // The scanner returns line numbers computed against `wrapped` — subtract the
  // 1-line wrap prefix (the local `line()` helper takes a byte OFFSET, not a line,
  // so it must not be used here).
  const shiftLine = (l: number) => Math.max(0, l - 1);
  // Union of the raw `$app/environment` browser imports and module-level derived
  // guard bindings, so per-handler scans (whose own pre-pass only sees the handler
  // body) still recognise `const canUse = browser;` declared at module level.
  const guards = new Set([...browserImports, ...collectDerivedGuardBindings(program, browserImports)]);
  const bound = collectProgramBindings(program);
  for (const r of collectBrowserGlobalRefs(program, wrapped, { guards, bound })) {
    browserGlobalRefs.push({
      name: r.name,
      line: shiftLine(r.line),
      inHandler: false,
      ...(r.definedMember ? { definedMember: r.definedMember } : {}),
      ...(r.absentMember ? { absentMember: r.absentMember } : {})
    });
  }
  const scanFn = (fn: Node, inHandler: boolean) => {
    if (!fn?.body) return;
    const own = scopeIntroducedNames(fn);
    // The scanner reads its node's `body` as a list of statements, which a concise body that is a function is not.
    const { body } = fn;
    const scanned =
      body.type === 'BlockStatement'
        ? body
        : { type: 'ExpressionStatement', expression: body, start: body.start, end: body.end };
    for (const r of collectBrowserGlobalRefs(scanned, wrapped, {
      guards: new Set([...guards].filter((name) => !own.has(name))),
      bound: new Set([...bound, ...own]),
      entered: handlerFns
    })) {
      browserGlobalRefs.push({
        name: r.name,
        line: shiftLine(r.line),
        inHandler,
        ...(inHandler ? {} : { inInit: true }),
        ...(r.definedMember ? { definedMember: r.definedMember } : {}),
        ...(r.absentMember ? { absentMember: r.absentMember } : {})
      });
    }
  };
  const isNested = (fn: Node) => [...handlerFns].some((h) => h !== fn && h.start <= fn.start && fn.end <= h.end);
  for (const fn of handlerFns) if (!isNested(fn)) scanFn(fn, true);
  for (const fn of startupFns) scanFn(fn, false);

  walkKit(program, handlerFns, startupFns, (n, shadowed, inFunction, inHandler, inStartup) => {
    // A `for…of`/`for…in` head that declares nothing assigns to its target on every iteration.
    const assigned: Node =
      n.type === 'AssignmentExpression' ||
      ((n.type === 'ForOfStatement' || n.type === 'ForInStatement') && n.left?.type !== 'VariableDeclaration')
        ? n.left
        : undefined;
    if (inFunction && !inStartup) {
      // security/server-module-state — module-scope let/var reassigned from inside a function body.
      // Top-level reassignment is initialisation, not shared-state mutation;
      // assignment from inside Kit's `init` startup hook is likewise
      // initialisation, not exempted for security/handler-state-write, security/shared-state-import write detection below.
      const flagLet = (name: string | undefined) => {
        if (name && !shadowed.has(name) && moduleLets.has(name) && !reachedOnlyByBrowser(n.start)) {
          moduleStateReassignments.push({ name, line: line(n.start), inHandler });
        }
      };
      if (assigned) {
        if (assigned.type === 'Identifier') flagLet(assigned.name);
        else if (assigned.type === 'ObjectPattern' || assigned.type === 'ArrayPattern') {
          const bound = new Set<string>();
          addBoundNames(assigned, bound);
          for (const b of bound) flagLet(b);
        }
      } else if (n.type === 'UpdateExpression' && n.argument?.type === 'Identifier') {
        flagLet(n.argument.name);
      }
    }

    // security/handler-state-write / security/shared-state-import — a write whose root binding is an import.
    const writes: { name: string; via: 'assignment' | 'set-call' }[] = [];
    const importedRoot = (expr: Node): string | undefined => {
      const r = rootObjectName(expr);
      return r && !shadowed.has(r) && importedSpecifiers.has(r) ? r : undefined;
    };
    if (assigned?.type === 'MemberExpression') {
      const r = importedRoot(assigned);
      if (r) writes.push({ name: r, via: 'assignment' });
    } else if (n.type === 'UpdateExpression' && n.argument?.type === 'MemberExpression') {
      const r = importedRoot(n.argument);
      if (r) writes.push({ name: r, via: 'assignment' });
    } else if (n.type === 'UnaryExpression' && n.operator === 'delete') {
      const r = importedRoot(n.argument);
      if (r) writes.push({ name: r, via: 'assignment' });
    } else if (n.type === 'CallExpression' && n.callee?.type === 'MemberExpression') {
      const method = n.callee.property?.type === 'Identifier' ? n.callee.property.name : undefined;
      // `ns.update(...)` on `import * as ns` calls the module's exported function; a store on it
      // would be `ns.store.update(...)`.
      const nsFunction = n.callee.object?.type === 'Identifier' && namespaceImports.has(n.callee.object.name);
      // A store's `update` takes an updater; a database client's (`prisma.post.update({ … })`,
      // `db.update(table)`) takes a table or options, and writes no module state.
      const updater = method !== 'update' || isUpdaterArgument(n.arguments?.[0], localFunctions);
      if ((method === 'set' || method === 'update') && !nsFunction && updater) {
        const r = importedRoot(n.callee.object);
        const spec = r ? importedSpecifiers.get(r)! : undefined;
        if (r && spec !== undefined) {
          const resolved = localModulePath(spec, filename, aliases);
          // Through `import * as ns`, the export written is the member next to `ns`, not `ns`.
          let member: Node = n.callee.object;
          while (member?.type === 'MemberExpression' && member.object?.type !== 'Identifier') member = member.object;
          const viaNamespace =
            namespaceImports.has(r) && member?.type === 'MemberExpression' && !member.computed
              ? member.property?.name
              : undefined;
          const imported = viaNamespace ?? importedNames.get(r) ?? r;
          const target = { name: r, imported, resolved: resolved!, line: line(n.start) };
          if (isLocalStateSpecifier(spec, filename, aliases)) {
            writes.push({ name: r, via: 'set-call' });
            // The collector drops it when the target module shows a persistence client instead.
            if (inHandler && !reachedOnlyByBrowser(n.start)) storeWriteTargets.push(target);
          } else if (resolved !== undefined && inHandler && !reachedOnlyByBrowser(n.start)) {
            // In a server-only location: the call shape cannot tell a persistence client from
            // a hand-rolled store, so defer to the collector, which can read the target module.
            pendingServerStoreWrites.push(target);
          }
        }
      }
    } else if (assigned?.type === 'ObjectPattern' || assigned?.type === 'ArrayPattern') {
      // Destructuring-assignment targets: `[state.x] = arr`, `({ a: state.y } = obj)`.
      // Only TARGET positions count — a computed key (`[state.key]:`) and a default
      // value (`= state.fallback`) are reads, not writes.
      const scanPatternTargets = (pat: Node): void => {
        if (!pat) return;
        if (pat.type === 'MemberExpression') {
          const r = importedRoot(pat);
          if (r && !writes.some((w) => w.name === r)) writes.push({ name: r, via: 'assignment' });
        } else if (pat.type === 'ObjectPattern') {
          for (const p of pat.properties ?? []) {
            if (p?.type === 'Property') scanPatternTargets(p.value);
            else if (p?.type === 'RestElement') scanPatternTargets(p.argument);
          }
        } else if (pat.type === 'ArrayPattern') {
          for (const el of pat.elements ?? []) scanPatternTargets(el);
        } else if (pat.type === 'AssignmentPattern') {
          scanPatternTargets(pat.left);
        } else if (pat.type === 'RestElement') {
          scanPatternTargets(pat.argument);
        }
      };
      scanPatternTargets(assigned);
    }
    // A write only the browser reaches changes that visitor's own copy of the module, never shared state.
    if (writes.length > 0 && !reachedOnlyByBrowser(n.start)) {
      for (const w of writes) {
        if (inHandler) importedStateWrites.push({ ...w, line: line(n.start) });
        else importedStateWritesOutsideHandlers.push({ name: w.name, line: line(n.start) });
      }
    }

    // correctness/orphan-lifecycle — svelte lifecycle/context calls outside component initialisation:
    // top level (crashes at import), handler bodies (crashes per request — getContext
    // in load), and the `init` hook (crashes at boot). Helper functions are exempt:
    // a component may legally call them during its own initialisation.
    if (n.type === 'CallExpression' && (!inFunction || inHandler || inStartup)) {
      const m = matchLifecycleCall(n, svelteImports);
      if (m && !shadowed.has(m.local)) {
        lifecycleCalls.push({ name: m.canonical, line: line(n.start), inHandler });
      }
    }
  });

  const byLine = <T extends { line: number }>(arr: T[]): T[] => arr.sort((a, b) => a.line - b.line);

  const basePathLinks: BasePathLinkFact[] = [];
  const redirectLocals = collectNamedImportAliases(program, '@sveltejs/kit', REDIRECT_NAMES);
  if (redirectLocals.size > 0) {
    for (const call of collectRedirectCalls(program, redirectLocals)) {
      const arg = call.arguments?.[1];
      if (arg?.type !== 'Literal' || typeof arg.value !== 'string' || !isRootRelativePath(arg.value)) continue;
      basePathLinks.push({ kind: 'redirect', path: arg.value, line: line(call.start) });
    }
  }

  const exitLocals = collectNamedImportAliases(program, '@sveltejs/kit', EXIT_NAMES);
  const errorLocals = collectNamedImportAliases(program, '@sveltejs/kit', ERROR_NAMES);
  const swallowed = collectSwallowedThrows(
    program,
    new Map([...exitLocals].map((local) => [local, errorLocals.has(local) ? 'error' : 'redirect'] as const))
  ).map(({ name, start }) => ({ name, line: line(start) }));
  const neverRenders = loadNeverRenders(program, exitLocals);
  const misusedFails = collectMisusedFails(
    program,
    new Set(FAIL_SOURCES.flatMap((source) => [...collectNamedImportAliases(program, source, FAIL_NAMES)])),
    /(^|\/)\+page\.server\.(ts|js)$/.test(filename)
  ).map(({ start, ...use }) => ({ ...use, line: line(start) }));
  const building = collectKitEnvImports(program, BUILDING_NAMES);
  const hooks = /(^|\/)hooks\.server\.(ts|js)$/.test(filename);
  const pageServer = /(^|\/)\+page\.server\.(ts|js)$/.test(filename);
  const formExports = /(^|\/)\+server\.(ts|js)$/.test(filename) ? MUTATING_HANDLERS : pageServer ? ['actions'] : [];
  const formActions = pageServer ? listFormActions(program) : undefined;
  const dependsKeys = collectDependsKeys(program);
  const answered = hooks ? handleAnsweredPaths(program, exitLocals) : [];
  const chunkTokens = hooks ? pageChunkTokens(program) : [];
  const flagGuard = leadingFlagGuard(program, exitLocals, (local) => {
    const spec = namespaceImports.has(local) ? undefined : importedSpecifiers.get(local);
    const resolved = spec === undefined ? undefined : localModulePath(spec, filename, aliases);
    return resolved === undefined ? undefined : { resolved, name: importedNames.get(local) ?? local };
  });
  const factory = loadFactory(program, (local) => {
    const spec = namespaceImports.has(local) ? undefined : importedSpecifiers.get(local);
    const resolved = spec === undefined ? undefined : localModulePath(spec, filename, aliases);
    return resolved === undefined ? undefined : { resolved, name: importedNames.get(local) ?? local };
  });
  return {
    moduleStateReassignments: byLine(moduleStateReassignments),
    importedStateWrites: byLine(importedStateWrites),
    importedStateWritesOutsideHandlers: byLine(importedStateWritesOutsideHandlers),
    pendingServerStoreWrites: byLine(pendingServerStoreWrites),
    ...(storeWriteTargets.length > 0 ? { storeWriteTargets } : {}),
    runesModuleImports: byLine(runesModuleImports),
    lifecycleCalls: byLine(lifecycleCalls),
    browserGlobalRefs: byLine(browserGlobalRefs),
    basePathLinks: byLine(basePathLinks),
    ...(swallowed.length > 0 ? { swallowedThrows: byLine(swallowed) } : {}),
    ...(misusedFails.length > 0 ? { misusedFails: byLine(misusedFails) } : {}),
    ...(ssrOptOut ? { ssrDisabled: { line: Math.max(0, ssrOptOut.line - 1) } } : {}),
    ...(ssrOptOut?.literal ? { ssrFalse: true as const } : {}),
    ...(readsOptionsStatically(program) ? {} : { pageOptionsOpaque: true as const }),
    ...(!ssrOptOut && exportsName(program, 'ssr') ? { ssrEnabled: true as const } : {}),
    ...(!ssrOptOut && exportsTrue(program, 'ssr') ? { ssrTrue: true as const } : {}),
    ...(csrOptOut ? { csrDisabled: { line: Math.max(0, csrOptOut.line - 1) } } : {}),
    ...(!csrOptOut && exportsName(program, 'csr') ? { csrEnabled: true as const } : {}),
    ...(neverRenders ? { loadNeverRenders: true as const } : {}),
    ...(!neverRenders && building.size > 0 && loadNeverRenders(program, exitLocals, building)
      ? { loadNeverRendersOutsideBuild: true as const }
      : {}),
    ...(exportsName(program, 'prerender') ? { prerenderExported: true as const } : {}),
    ...(answered.length > 0 ? { answeredPaths: answered } : {}),
    ...(chunkTokens.length > 0 ? { pageChunkTokens: chunkTokens } : {}),
    ...(flagGuard ? { pendingFlagGuard: flagGuard } : {}),
    ...(factory ? { pendingLoadFactory: factory } : {}),
    ...(loadGatesOnLocals(program) ? { loadGated: true as const } : {}),
    ...(formExports.some((name) => exportsName(program, name)) ? { acceptsForms: true as const } : {}),
    ...(formActions ? { formActions } : {}),
    ...(dependsKeys.length > 0 ? { dependsKeys } : {}),
    ...(hooks && checksRequestOrigin(program) ? { checksRequestOrigin: true as const } : {}),
    ...(waterfalls.dependentLines.length > 0 || waterfalls.independentLines.length > 0
      ? { loadWaterfalls: waterfalls }
      : {}),
    suppressions
  };
}
