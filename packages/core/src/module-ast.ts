// Shared AST-analysis toolkit: the estree/TS helpers, scoped walkers, program-level
// collectors, and directive/suppression scanner, for the component, Kit-module, and config
// parsers.

import { parse } from 'svelte/compiler';
import type { Expression } from 'estree';
import { attrTextOf, lineOf } from './svelte-ast.js';
import type { SuppressionDirective } from './component.js';

// The Svelte AST is structurally complex and only partially typed for our needs,
// so traversal uses `any`.
/* oxlint-disable @typescript-eslint/no-explicit-any */
type Node = any;

// TypeScript wrapper expressions the Svelte script parser emits for `x satisfies T` /
// `x as T` / `x!` — not part of estree's own type set, so declared here.
export interface TSSatisfiesExpression {
  type: 'TSSatisfiesExpression';
  start: number;
  end: number;
  expression: TsExpression;
}
export interface TSAsExpression {
  type: 'TSAsExpression';
  start: number;
  end: number;
  expression: TsExpression;
}
export interface TSNonNullExpression {
  type: 'TSNonNullExpression';
  start: number;
  end: number;
  expression: TsExpression;
}
/** An estree `Expression`, optionally wrapped in one or more of the three TS wrappers above. */
export type TsExpression = Expression | TSSatisfiesExpression | TSAsExpression | TSNonNullExpression;

/** Unwrap TS wrapper expressions (`x satisfies T`, `x as T`, `x!`) to the underlying expression. Shared with the Kit-module and Vite-config parsers. */
export function unwrapTs(expr: TsExpression): Expression;
export function unwrapTs(expr: TsExpression | undefined): Expression | undefined;
export function unwrapTs(expr: TsExpression | undefined): Expression | undefined {
  let cur = expr;
  while (
    cur != null &&
    (cur.type === 'TSSatisfiesExpression' || cur.type === 'TSAsExpression' || cur.type === 'TSNonNullExpression')
  )
    cur = cur.expression;
  return cur;
}

/** AST metadata keys every walker skips — never traversed as child nodes. Shared with the Kit-module parser (the security kit-module rules). */
export const WALK_IGNORED_KEYS = new Set(['type', 'start', 'end', 'loc', 'range']);

/**
 * TS nodes that wrap value-space code; every other `TS*` node is a type position. Enums,
 * namespaces and parameter properties are left out: Svelte's own TS support rejects them.
 */
export const TS_VALUE_NODES = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSInstantiationExpression',
  'TSTypeAssertion'
]);

/** The nodes an expression can evaluate to: both arms of a conditional, the right side of `&&`, `||` and `??`. */
export function resultsOf(expr: Node): Node[] {
  const e: Node = unwrapTs(expr);
  if (e?.type === 'ConditionalExpression') return [...resultsOf(e.consequent), ...resultsOf(e.alternate)];
  if (e?.type === 'LogicalExpression') return resultsOf(e.right);
  return e ? [e] : [];
}

/** Boundary set for the walkers that enter every node (walkEstree, walkScoped). */
const NO_BOUNDARIES: Set<string> = new Set();
const NO_BINDERS: ReadonlyMap<string, Node> = new Map();

/** Generic ESTree walk over a `<script>` program: visit every node with a `.type`. */
export function walkEstree(node: Node, visit: (n: Node) => void): void {
  walkEvalScope(node, (n) => void visit(n), new Set(), NO_BOUNDARIES);
}

/**
 * Like `walkEstree`, but threads a "shadowed names" set down through scope-introducing
 * constructs (`scopeIntroducedNames`) so `visit` can check whether a candidate identifier
 * is locally shadowed before treating it as a match against an outer binding.
 */
export function walkScoped(
  node: Node,
  visit: (n: Node, shadowed: Set<string>) => void,
  shadowed: Set<string> = new Set()
): void {
  walkEvalScope(node, (n, scope) => void visit(n, scope), shadowed, NO_BOUNDARIES);
}

/**
 * Like `walkScoped`, but `visit` gets the node that introduces each shadowed name, so two
 * bindings of one name can be told apart. A name it does not map is bound at the top level.
 */
export function walkBound(
  node: Node,
  visit: (n: Node, binders: ReadonlyMap<string, Node>, outer: ReadonlyMap<string, Node>) => void,
  binders: ReadonlyMap<string, Node> = new Map()
): void {
  walkEvalScope(node, (n, _, bound, outer) => void visit(n, bound, outer), new Set(), NO_BOUNDARIES, binders);
}

/**
 * Add every name a binding target introduces to `acc`, recursing through all
 * destructuring forms: defaults (`{ a = 1 }`), nested (`{ a: { b } }`), arrays,
 * and rest. Missing a bound prop would drop it from `reactiveNames` and risk a
 * false-positive correctness/effect-as-onmount flag, so this must cover the full pattern grammar.
 * Shared with the Kit-module parser (the security kit-module rules).
 */
export function addBoundNames(target: Node, acc: Set<string>): void {
  // An assignment target may be asserted: `(a as T) = 1`, `[b!] = list`.
  const id: Node = unwrapTs(target);
  if (!id) return;
  switch (id.type) {
    case 'Identifier':
      acc.add(id.name);
      break;
    // Svelte parses the pattern of a `let:x={{ a }}` as an expression.
    case 'ObjectExpression':
    case 'ObjectPattern':
      for (const p of id.properties ?? []) addBoundNames(p?.type === 'Property' ? p.value : p, acc);
      break;
    case 'ArrayExpression':
    case 'ArrayPattern':
      for (const el of id.elements ?? []) addBoundNames(el, acc);
      break;
    case 'AssignmentExpression':
    case 'AssignmentPattern':
      addBoundNames(id.left, acc);
      break;
    case 'SpreadElement':
    case 'RestElement':
      addBoundNames(id.argument, acc);
      break;
    case 'TSParameterProperty':
      addBoundNames(id.parameter, acc);
      break;
  }
}

/** Add the names an assignment, update or loop rebinds (`d = …`, `d++`, `[d] = …`, `for (d of …)`); a member target rebinds none. */
export function addReassigned(n: Node, acc: Set<string>): void {
  const loop = (n?.type === 'ForOfStatement' || n?.type === 'ForInStatement') && n.left?.type !== 'VariableDeclaration';
  const target =
    n?.type === 'AssignmentExpression'
      ? n.left
      : n?.type === 'UpdateExpression'
        ? n.argument
        : loop
          ? n.left
          : undefined;
  addBoundNames(target, acc);
}

export function isFunctionNode(n: Node): boolean {
  return n?.type === 'FunctionDeclaration' || n?.type === 'FunctionExpression' || n?.type === 'ArrowFunctionExpression';
}

/** The base identifier name of a (possibly nested) member expression or identifier, else undefined. Shared with the Kit-module parser (the security kit-module rules). */
export function rootObjectName(node: Node): string | undefined {
  let cur: Node = unwrapTs(node);
  while (cur?.type === 'MemberExpression') cur = unwrapTs(cur.object);
  return cur?.type === 'Identifier' ? cur.name : undefined;
}

const VAR_SCOPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'StaticBlock']);

/** The names a `var` anywhere in `node` binds, outside nested functions and static blocks, which are scopes of their own. */
export function hoistedVarNames(node: Node, acc = new Set<string>()): Set<string> {
  if (Array.isArray(node)) {
    for (const n of node) hoistedVarNames(n, acc);
    return acc;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return acc;
  if (VAR_SCOPES.has(node.type)) return acc;
  if (node.type === 'VariableDeclaration' && node.kind === 'var')
    for (const d of node.declarations ?? []) addBoundNames(d?.id, acc);
  for (const key of Object.keys(node)) if (!WALK_IGNORED_KEYS.has(key)) hoistedVarNames(node[key], acc);
  return acc;
}

/**
 * Names newly bound AT `node` (not by its children) that shadow an outer binding of the
 * same name for everything nested inside it: function/arrow-function parameters, a named
 * function or class expression's own name, a `catch` clause's parameter, a block's own `let`/`const`
 * declarations and `function`/`class` declaration names, every `var` anywhere in a block outside a
 * nested function or static block (hoisted, so a function body binds it for the whole function), a
 * `for`/`for-of`/`for-in` loop's declared variable, a Svelte `{#each ... as x, i}` block's
 * context AND index binding, a `{#snippet}` block's parameters, an `{#await}` block's
 * `then`/`catch` value/error bindings, and a fragment's own `{@const ...}` /
 * `{let ...}` / `{const ...}` declaration tags (attributed to the enclosing Fragment,
 * shadowing the whole fragment like a block's `let` — a write to one of these
 * template-locals, possible for `{let}`, is still not a write to the outer binding), and an
 * element's or component's `let:` directive bindings.
 * Used by `walkScoped` so a write/mutation detector
 * doesn't misattribute a write to one of these locals as a write to an outer `$state`/prop
 * of the same name (issue #140 — originally a deliberately partial mitigation that left
 * `{#snippet}`/`{:then}`/`{:catch}` bindings untracked; now covered too. A block's own
 * `let` still shadows the whole block, not just the statements after its declaration —
 * over-conservative, not exhaustive scope resolution). Shared with the Kit-module parser
 * (the security kit-module rules).
 */
export function scopeIntroducedNames(node: Node): Set<string> {
  const introduced = new Set<string>();
  if (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  ) {
    for (const p of node.params ?? []) addBoundNames(p, introduced);
    if (node.type === 'FunctionExpression' && typeof node.id?.name === 'string') introduced.add(node.id.name);
  } else if (node.type === 'ClassExpression' && typeof node.id?.name === 'string') {
    introduced.add(node.id.name);
  } else if (node.type === 'CatchClause') {
    addBoundNames(node.param, introduced);
  } else if (node.type === 'BlockStatement' || node.type === 'StaticBlock') {
    hoistedVarNames(node.body, introduced);
    for (const stmt of node.body ?? []) {
      if (stmt?.type === 'VariableDeclaration') {
        for (const d of stmt.declarations ?? []) addBoundNames(d.id, introduced);
      } else if (
        (stmt?.type === 'FunctionDeclaration' || stmt?.type === 'ClassDeclaration') &&
        typeof stmt.id?.name === 'string'
      ) {
        introduced.add(stmt.id.name);
      }
    }
  } else if (node.type === 'ForStatement' || node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
    const decl = node.type === 'ForStatement' ? node.init : node.left;
    if (decl?.type === 'VariableDeclaration') {
      for (const d of decl.declarations ?? []) addBoundNames(d.id, introduced);
    }
  } else if (node.type === 'TSEnumDeclaration') {
    // An initializer reads another member by bare name, and TS resolves one to a string-named member too.
    for (const m of node.members ?? []) {
      const name = m.id?.name ?? m.id?.value;
      if (typeof name === 'string') introduced.add(name);
    }
  } else if (node.type === 'EachBlock' && node.context) {
    addBoundNames(node.context, introduced);
    if (typeof node.index === 'string') introduced.add(node.index);
  } else if (node.type === 'SnippetBlock') {
    for (const p of node.parameters ?? []) addBoundNames(p, introduced);
  } else if (node.type === 'AwaitBlock') {
    if (node.value) addBoundNames(node.value, introduced);
    if (node.error) addBoundNames(node.error, introduced);
  } else if (Array.isArray(node.attributes) && node.fragment) {
    // A `let:` directive binds its slot prop for the element or component's content; the attribute
    // expressions of a component without a `slot` still see the outer binding (`outerScopeKeys`).
    for (const attr of node.attributes) {
      if (attr?.type !== 'LetDirective') continue;
      if (attr.expression) addBoundNames(attr.expression, introduced);
      else introduced.add(attr.name);
    }
  } else if (node.type === 'Fragment') {
    for (const child of node.nodes ?? []) {
      if (child?.type === 'ConstTag' || child?.type === 'DeclarationTag') {
        for (const d of child.declaration?.declarations ?? []) addBoundNames(d.id, introduced);
      }
    }
  }
  return introduced;
}

// Category segment allows digits: `a11y/*` ids exist alongside all-letter categories.
const RULE_ID_RE = '[a-z][a-z0-9]*\\/[a-z][a-z0-9-]*';
const JS_DIRECTIVE = new RegExp(
  `^\\s*//\\s*svelte-vitals-disable-next-line(?:\\s+(${RULE_ID_RE}(?:\\s*,\\s*${RULE_ID_RE})*))?\\s*$`
);
const HTML_DIRECTIVE = new RegExp(
  `^\\s*<!--\\s*svelte-vitals-disable-next-line(?:\\s+(${RULE_ID_RE}(?:\\s*,\\s*${RULE_ID_RE})*))?\\s*-->\\s*$`
);

/**
 * Inline `svelte-vitals-disable-next-line` directives (issue #92). A plain text scan, not an
 * AST walk, so `<script>` (`//`) and template (`<!-- -->`) comments are covered uniformly. The
 * directive must be the entire content of its line; the suppressed line is directive-line + 1.
 * Shared with the Kit-module parser (the security kit-module rules).
 */
export function collectSuppressions(source: string): SuppressionDirective[] {
  const out: SuppressionDirective[] = [];
  const lines = source.split('\n');
  lines.forEach((line, i) => {
    const m = JS_DIRECTIVE.exec(line) ?? HTML_DIRECTIVE.exec(line);
    if (!m) return;
    const ruleIds = m[1]?.split(',').map((s) => s.trim());
    out.push({ line: i + 2, ruleIds });
  });
  return out;
}

/**
 * Nodes whose bodies do NOT run when the surrounding code is evaluated: functions run when called
 * (correctness/orphan-effect). A class body is not one: its static blocks, static field initializers
 * and computed keys run where the class is defined, and only an instance field's initializer waits
 * for construction.
 */
const EVAL_SCOPE_BOUNDARIES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

/** `collectBrowserGlobalRefs` would read class member names and instance field initializers, so it stops at a class. */
const BROWSER_SCAN_BOUNDARIES = new Set([...EVAL_SCOPE_BOUNDARIES, 'ClassDeclaration', 'ClassExpression']);

/**
 * Walk only the code that executes when `node` itself is evaluated: every node is
 * visited, but function bodies and instance field initializers are not entered. `visit` returning true skips a node's children — used to exempt
 * `$effect.root(...)` callbacks (correctness/orphan-effect). Like `walkScoped`, threads a "shadowed
 * names" set down through scope-introducing constructs (`scopeIntroducedNames`) so
 * `visit` can check whether a candidate identifier is locally shadowed before
 * treating it as a match against an outer (e.g. imported) binding (correctness/orphan-lifecycle).
 * Also the shared skeleton behind `walkEstree` and `walkScoped`, which pass an empty
 * `boundaries` set to enter every node.
 */
export function walkEvalScope(
  node: Node,
  visit: (
    n: Node,
    shadowed: Set<string>,
    binders: ReadonlyMap<string, Node>,
    outer: ReadonlyMap<string, Node>
  ) => boolean | undefined,
  shadowed: Set<string> = new Set(),
  boundaries: Set<string> = EVAL_SCOPE_BOUNDARIES,
  binders?: ReadonlyMap<string, Node>,
  /** For the fragment of a component: what its named-slot children see instead of the fragment's scope. */
  named?: { shadowed: Set<string>; binders?: ReadonlyMap<string, Node> }
): void {
  if (Array.isArray(node)) {
    for (const child of node) walkEvalScope(child, visit, shadowed, boundaries, binders);
    return;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  const introduced = caseScopeNames(node);
  const scope = withNames(shadowed, introduced);
  // Only `walkBound` asks for the binders, so the other walks do not build them.
  const bound = binders && withBinder(binders, ownNames(node, introduced), node);
  if (visit(node, scope, bound ?? NO_BINDERS, binders ?? NO_BINDERS)) return;
  if (boundaries.has(node.type)) return;
  const instanceFieldValue = boundaries.size > 0 && node.type === 'PropertyDefinition' && !node.static;
  const outer = introduced.size > 0 ? outerScopeKeys(node) : undefined;
  for (const key of Object.keys(node)) {
    if (WALK_IGNORED_KEYS.has(key) || (instanceFieldValue && key === 'value')) continue;
    if (node.type === 'AwaitBlock' && !outer?.has(key)) {
      // `{:then}` does not see what `{:catch}` binds, nor the other way round.
      const names = new Set<string>();
      const pattern = key === 'then' || key === 'value' ? node.value : node.error;
      if (pattern) addBoundNames(pattern, names);
      const own = binders && withBinder(binders, names, node);
      walkEvalScope(node[key], visit, withNames(shadowed, names), boundaries, own);
    } else if (bound && key === 'body' && EVAL_SCOPE_BOUNDARIES.has(node.type)) {
      // A default value of a parameter does not see the `var`s of the body.
      walkEvalScope(node.body, visit, scope, boundaries, withBinder(bound, hoistedVarNames(node.body), node));
    } else if (key === 'fragment' && COMPONENT_LIKE_TYPES.has(node.type)) {
      const slots = {
        shadowed: namedSlotScope(node, shadowed, scope),
        binders: namedSlotScope(node, binders, bound)
      };
      walkEvalScope(node.fragment, visit, scope, boundaries, bound, slots);
    } else if (named && key === 'nodes') {
      for (const child of node.nodes)
        if (isNamedSlot(child)) walkEvalScope(child, visit, named.shadowed, boundaries, named.binders);
        else walkEvalScope(child, visit, scope, boundaries, bound);
    } else if (!outer?.has(key)) walkEvalScope(node[key], visit, scope, boundaries, bound);
    else if (!Array.isArray(node[key])) walkEvalScope(node[key], visit, shadowed, boundaries, binders);
    // A `let:` directive's own pattern is the binding, not a read of the outer name.
    else
      for (const child of node[key]) {
        const own = child?.type === 'LetDirective';
        walkEvalScope(child, visit, own ? scope : shadowed, boundaries, own ? bound : binders);
      }
  }
}

/**
 * `scopeIntroducedNames`, with the one scope the cases of a `switch` share. The value it tests is outside of that scope,
 * so a walker that uses this keeps `discriminant` in the outer one.
 */
export function caseScopeNames(node: Node): Set<string> {
  if (node.type !== 'SwitchStatement') return scopeIntroducedNames(node);
  const body = blockStatements(node);
  // A `var` in a case belongs to the function or module around the `switch`.
  const names = scopeIntroducedNames({ type: 'BlockStatement', body });
  for (const name of hoistedVarNames(body)) names.delete(name);
  return names;
}

/** The statements whose declarations a block, or the scope the cases of a `switch` share, binds. */
export function blockStatements(node: Node): Node[] {
  if (node.type === 'SwitchStatement') return node.cases.flatMap((c: Node) => c.consequent);
  return node.type === 'BlockStatement' ? node.body : [];
}

function withNames(shadowed: Set<string>, names: Set<string>): Set<string> {
  return names.size > 0 ? new Set([...shadowed, ...names]) : shadowed;
}

const BLOCKS = new Set(['BlockStatement', 'ForStatement', 'ForOfStatement', 'ForInStatement']);

/** `introduced` without the `var`s of a block or loop: those belong to the function around it, or to the top level. */
function ownNames(node: Node, introduced: Set<string>): Set<string> {
  if (introduced.size === 0 || !BLOCKS.has(node.type)) return introduced;
  const vars = hoistedVarNames(node);
  return vars.size > 0 ? new Set([...introduced].filter((name) => !vars.has(name))) : introduced;
}

function withBinder(binders: ReadonlyMap<string, Node>, names: Set<string>, node: Node): ReadonlyMap<string, Node> {
  return names.size > 0 ? new Map([...binders, ...[...names].map((name) => [name, node] as const)]) : binders;
}

/**
 * Component-like nodes whose attributes are props passed INTO another component
 * (an escape), as opposed to `SvelteElement` (`<svelte:element this={...}>`), whose
 * attributes are DOM-attribute reads on a dynamically-named element — not an escape.
 */
export const COMPONENT_LIKE_TYPES = new Set(['Component', 'SvelteComponent', 'SvelteSelf']);

const slotAttribute = (node: Node): Node | undefined =>
  Array.isArray(node?.attributes)
    ? node.attributes.find((a: Node) => a?.type === 'Attribute' && a.name === 'slot')
    : undefined;

/** The `let:` of a node with a `slot` attribute binds that whole slot, the node's own attributes included. */
export const hasSlot = (node: Node): boolean => slotAttribute(node) !== undefined;

/** `slot="default"` is the default slot, where the browser code reads the `let:` of the component. */
export const isNamedSlot = (node: Node): boolean => hasSlot(node) && attrTextOf(slotAttribute(node)) !== 'default';

/**
 * What the children of `component` in a named slot see. Its `let:` directives and `{@const}` tags reach only the
 * default slot, unless the component is itself in a slot (Svelte's `phases/scope.js`).
 */
export const namedSlotScope = <T>(component: Node, outer: T, inner: T): T => (hasSlot(component) ? inner : outer);

/** Children of a binding construct that are evaluated before its bindings exist. */
function outerScopeKeys(node: Node): Set<string> | undefined {
  if (node.type === 'EachBlock' || node.type === 'AwaitBlock') return OUTER_SCOPE_KEYS[node.type as 'EachBlock'];
  if (node.type === 'SwitchStatement') return DISCRIMINANT_KEYS;
  if (Array.isArray(node.attributes) && node.fragment && !hasSlot(node)) return ATTRIBUTE_KEYS;
  return undefined;
}
const OUTER_SCOPE_KEYS = {
  EachBlock: new Set(['expression', 'fallback']),
  AwaitBlock: new Set(['expression', 'pending'])
};
const DISCRIMINANT_KEYS = new Set(['discriminant']);
const ATTRIBUTE_KEYS = new Set(['attributes']);

/**
 * Unwrap a top-level statement's `export`/`export default` wrapper to the declaration
 * (or expression) it wraps; a non-export statement is returned as-is. Used so pattern 2
 * (below) treats `export class Store {…}` / `export const s = new Store()` the same as
 * their unexported forms. Shared with the Kit-module parser (the security kit-module rules).
 */
export function unwrapExport(stmt: Node): Node {
  if (stmt.type === 'ExportNamedDeclaration') return stmt.declaration ?? stmt;
  if (stmt.type === 'ExportDefaultDeclaration') return stmt.declaration;
  return stmt;
}

/** Svelte exports that throw `lifecycle_outside_component` when called without an active component context (correctness/orphan-lifecycle). */
const LIFECYCLE_NAMES = new Set([
  'onMount',
  'onDestroy',
  'beforeUpdate',
  'afterUpdate',
  'createEventDispatcher',
  'getContext',
  'setContext',
  'hasContext',
  'getAllContexts'
]);

/**
 * Tracked bindings of `names` in a module program, by default svelte's lifecycle/context functions
 * (correctness/orphan-lifecycle): local alias → canonical name for named value imports from 'svelte', plus namespace locals
 * (`import * as s from 'svelte'`). Type-only imports/specifiers excluded; same-named
 * imports from any other module are never tracked. Shared with the Kit-module parser.
 */
export function collectSvelteLifecycleImports(program: Node, names: ReadonlySet<string> = LIFECYCLE_NAMES) {
  const locals = new Map<string, string>();
  const namespaces = new Set<string>();
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'ImportDeclaration' || stmt.importKind === 'type' || stmt.source?.value !== 'svelte') continue;
    for (const s of stmt.specifiers ?? []) {
      if (s?.importKind === 'type' || s?.local?.type !== 'Identifier') continue;
      if (s.type === 'ImportSpecifier' && s.imported?.type === 'Identifier' && names.has(s.imported.name)) {
        locals.set(s.local.name, s.imported.name);
      } else if (s.type === 'ImportNamespaceSpecifier') {
        namespaces.add(s.local.name);
      }
    }
  }
  return { locals, namespaces };
}

/**
 * Whether a CallExpression calls a tracked svelte lifecycle/context binding (correctness/orphan-lifecycle):
 * a direct call to a (possibly aliased) named import, or a non-computed member call on a
 * `svelte` namespace import. Returns the canonical name plus the local root binding (for
 * shadow checks in the Kit parser). Shared with the Kit-module parser.
 */
export function matchLifecycleCall(
  n: Node,
  imports: { locals: Map<string, string>; namespaces: Set<string> },
  names: ReadonlySet<string> = LIFECYCLE_NAMES
): { canonical: string; local: string } | undefined {
  const c = n?.callee;
  if (c?.type === 'Identifier') {
    const canonical = imports.locals.get(c.name);
    return canonical ? { canonical, local: c.name } : undefined;
  }
  if (
    c?.type === 'MemberExpression' &&
    !c.computed &&
    c.object?.type === 'Identifier' &&
    imports.namespaces.has(c.object.name) &&
    c.property?.type === 'Identifier' &&
    names.has(c.property.name)
  ) {
    return { canonical: c.property.name, local: c.object.name };
  }
  return undefined;
}

/** Browser-only globals worth flagging in server-executed code (correctness/server-browser-global, correctness/instance-browser-global) — curated high-signal names absent from Node; NOT the full `globals.browser` list, which would false-positive on generic identifiers without scope analysis. */
const BROWSER_GLOBALS = new Set([
  'window',
  'document',
  'localStorage',
  'sessionStorage',
  'navigator',
  'location',
  'history',
  'screen',
  'matchMedia',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'IntersectionObserver',
  'ResizeObserver',
  'MutationObserver',
  'alert',
  'confirm',
  'prompt'
]);

/**
 * Local names bound to any of `names` VALUE-imported from `moduleSource` (alias-resolved;
 * type-only imports and specifiers skipped). Namespace imports (`import * as x from …`) are
 * deliberately not resolved — the callers that need them handle namespaces themselves.
 * Shared by the browser-guard, `goto`, and `redirect` collectors.
 */
export function collectNamedImportAliases(program: Node, moduleSource: string, names: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'ImportDeclaration' || stmt.importKind === 'type' || stmt.source?.value !== moduleSource) {
      continue;
    }
    for (const s of stmt.specifiers ?? []) {
      if (s?.importKind === 'type' || s?.local?.type !== 'Identifier') continue;
      if (s.type === 'ImportSpecifier' && s.imported?.type === 'Identifier' && names.has(s.imported.name)) {
        out.add(s.local.name);
      }
    }
  }
  return out;
}

const BROWSER_GUARD_NAMES = new Set(['browser']);

// Node 24 defines `navigator` and Node 25 `sessionStorage`, so `typeof` on either never proves a browser. `localStorage`
// stays a guard: Node 24 and 26 leave it undefined unless run with `--localstorage-file`.
const SERVER_DEFINED_GLOBALS = new Set(['navigator', 'sessionStorage']);
const isTypeofGlobal = (s: Node): boolean =>
  s?.type === 'UnaryExpression' &&
  s.operator === 'typeof' &&
  s.argument?.type === 'Identifier' &&
  BROWSER_GLOBALS.has(s.argument.name);

/** Local names of `names` value-imported from '$app/environment' or its SvelteKit 3 name '$app/env'. */
export function collectKitEnvImports(program: Node, names: Set<string>): Set<string> {
  return new Set([
    ...collectNamedImportAliases(program, '$app/environment', names),
    ...collectNamedImportAliases(program, '$app/env', names)
  ]);
}

/**
 * Local names of `browser` from SvelteKit's environment module (alias-resolved) —
 * the guard binding recognised by the browser-global scanner (correctness/server-browser-global, correctness/instance-browser-global).
 * Shared with the Kit-module parser.
 */
export function collectBrowserGuardImports(program: Node): Set<string> {
  return collectKitEnvImports(program, BROWSER_GUARD_NAMES);
}

/**
 * Names bound at the program's top level: every import's local name plus every
 * export-unwrapped declaration name. A tracked global with such a binding is a real
 * binding, not a global read (`const document = …`, `import { window } from …`) —
 * disqualified program-wide by the browser-global scanner (correctness/server-browser-global, correctness/instance-browser-global).
 * Shared with the Kit-module parser.
 */
export function collectProgramBindings(program: Node): Set<string> {
  const bound = new Set<string>();
  for (const stmt of program.body ?? []) {
    if (stmt?.type === 'ImportDeclaration') {
      for (const s of stmt.specifiers ?? []) if (s?.local?.type === 'Identifier') bound.add(s.local.name);
      continue;
    }
    // A legacy component's `$: name = …` declares `name` when nothing else does.
    if (stmt?.type === 'LabeledStatement' && stmt.label?.name === '$') {
      const e = stmt.body?.type === 'ExpressionStatement' ? stmt.body.expression : undefined;
      if (e?.type === 'AssignmentExpression' && e.operator === '=') addBoundNames(e.left, bound);
      continue;
    }
    const decl = unwrapExport(stmt);
    if (decl?.type === 'VariableDeclaration') {
      for (const d of decl.declarations ?? []) addBoundNames(d?.id, bound);
    } else if (
      (decl?.type === 'FunctionDeclaration' || decl?.type === 'ClassDeclaration') &&
      decl.id?.type === 'Identifier'
    ) {
      bound.add(decl.id.name);
    }
  }
  return bound;
}

/** Whether a guard's consequent unconditionally exits (return/throw) — code after it never runs in the guarded environment (correctness/server-browser-global, correctness/instance-browser-global). */
function guardTerminates(consequent: Node): boolean {
  if (!consequent) return false;
  if (consequent.type === 'ReturnStatement' || consequent.type === 'ThrowStatement') return true;
  if (consequent.type === 'BlockStatement') {
    const body = consequent.body ?? [];
    const last = body[body.length - 1];
    return last?.type === 'ReturnStatement' || last?.type === 'ThrowStatement';
  }
  return false;
}

/**
 * Whether a guard-clause test establishes a browser environment: it references the
 * `$app/environment` `browser` binding, or contains a
 * `typeof <tracked-global>` comparison against any type string (`'undefined'`, `'function'`, …)
 * on a tracked global outside `SERVER_DEFINED_GLOBALS` that `isLocal` does not name as a binding of the code
 * (correctness/server-browser-global, correctness/instance-browser-global).
 * Over-matching here only widens the skip — a conservative miss, never a false positive.
 */
function isBrowserGuardTest(test: Node, guardBindings: Set<string>, isLocal: (name: string) => boolean): boolean {
  // `a || b` is truthy on the server whenever `b` is, so it only guards when both sides do.
  if (test?.type === 'LogicalExpression' && test.operator !== '&&') {
    // `typeof navigator === 'undefined'` is false in a browser and on a server that defines it: the other side decides.
    const neutral = (side: Node) => SERVER_DEFINED_GLOBALS.has(missingGlobalOf(side) ?? '');
    if (neutral(test.right)) return isBrowserGuardTest(test.left, guardBindings, isLocal);
    if (neutral(test.left)) return isBrowserGuardTest(test.right, guardBindings, isLocal);
    return (
      isBrowserGuardTest(test.left, guardBindings, isLocal) && isBrowserGuardTest(test.right, guardBindings, isLocal)
    );
  }
  let guarded = false;
  walkEstree(test, (n) => {
    if (n.type === 'Identifier' && guardBindings.has(n.name)) guarded = true;
    if (n.type === 'BinaryExpression' && ['===', '!==', '==', '!='].includes(n.operator)) {
      const sides = [n.left, n.right];
      const hasTypeofGlobal = sides.some(
        (s: Node) => isTypeofGlobal(s) && !SERVER_DEFINED_GLOBALS.has(s.argument.name) && !isLocal(s.argument.name)
      );
      const type = sides.find((s: Node) => s?.type === 'Literal' && typeof s.value === 'string')?.value;
      // `'undefined'` guards either way (`if (typeof window === 'undefined') return;`); any other type only
      // when compared equal — `typeof matchMedia !== 'function'` is true on the server.
      const positive = n.operator === '===' || n.operator === '==';
      if (hasTypeofGlobal && type !== undefined && (type === 'undefined' || positive)) guarded = true;
    }
  });
  return guarded;
}

/** The tracked global `G` of a `typeof G === 'undefined'` test: the test is false only where `G` is defined. */
function missingGlobalOf(n: Node): string | undefined {
  if (n?.type !== 'BinaryExpression' || (n.operator !== '===' && n.operator !== '==')) return undefined;
  const sides = [n.left, n.right];
  if (!sides.some((s: Node) => s?.type === 'Literal' && s.value === 'undefined')) return undefined;
  return sides.find(isTypeofGlobal)?.argument.name;
}

/**
 * Names of derived guard bindings (one level, no fixpoint chasing): a top-level
 * (export-unwrapped) `const`/`let` declarator whose init passes `isBrowserGuardTest` —
 * `const canUse = browser && !!window.matchMedia;` makes `canUse` itself a guard for a
 * later `if (canUse) { … }`. Over-matching here only widens the skip (conservative
 * miss). The scanner runs this on its own program; the Kit parser and the `.svelte`
 * instance scan also run it on the module program so a module-level derived guard is
 * recognised inside handlers / the instance script (correctness/server-browser-global, correctness/instance-browser-global).
 * Shared with the Kit-module parser.
 */
export function collectDerivedGuardBindings(
  program: Node,
  guards: Set<string>,
  isLocal?: (name: string) => boolean
): Set<string> {
  const own = collectProgramBindings(program);
  const derived = new Set<string>();
  for (const stmt of program.body ?? []) {
    const decl = unwrapExport(stmt);
    if (decl?.type !== 'VariableDeclaration' || (decl.kind !== 'const' && decl.kind !== 'let')) continue;
    for (const d of decl.declarations ?? []) {
      if (
        d?.id?.type === 'Identifier' &&
        d.init &&
        isBrowserGuardTest(d.init, guards, isLocal ?? ((name) => own.has(name)))
      ) {
        derived.add(d.id.name);
      }
    }
  }
  return derived;
}

// Node defines `navigator`, and from 25 `localStorage`/`sessionStorage`, so `typeof` on those proves nothing.
export const DOM_ONLY_GLOBALS = new Set(['window', 'document']);

// The members Node 24, the published engines floor, defines on `navigator`: reading one yields the server's value instead of throwing.
const NODE_NAVIGATOR_MEMBERS = new Set([
  'hardwareConcurrency',
  'language',
  'languages',
  'locks',
  'platform',
  'userAgent'
]);
const NODE_NAVIGATOR_STRINGS = new Set(['language', 'platform', 'userAgent']);
// Called on a string, these return a string (the first set) or a boolean or number (the second), never null; none takes a callback that would see the server's string.
const STRING_TO_STRING = new Set(['toLowerCase', 'toUpperCase', 'trim', 'slice', 'substring']);
const STRING_TO_VALUE = new Set(['includes', 'startsWith', 'endsWith', 'indexOf', 'lastIndexOf']);
const COMPARISONS = new Set(['===', '!==', '==', '!=', '<', '<=', '>', '>=']);
const TEST_POSITIONS = new Set([
  'IfStatement:test',
  'WhileStatement:test',
  'DoWhileStatement:test',
  'ForStatement:test',
  'ConditionalExpression:test',
  'SwitchStatement:discriminant',
  'SwitchCase:test'
]);
const VALUE_WRAPPERS = new Set(['ChainExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression']);

type Env = 'browser' | 'server';
/** The environment a test being truthy, or falsy, proves. */
type Implies = { truthy?: Env; falsy?: Env };

/**
 * Unlike `isBrowserGuardTest` this keeps the polarity and each outcome apart, because a write the
 * guard leaves reachable on the server must still be reported: `!browser && url.search` being falsy
 * proves nothing.
 */
function guardImplies(test: Node, guards: Map<string, Implies>, shadowed: Set<string>): Implies {
  if (test?.type === 'Identifier') return (!shadowed.has(test.name) && guards.get(test.name)) || {};
  if (test?.type === 'UnaryExpression' && test.operator === '!') {
    const inner = guardImplies(test.argument, guards, shadowed);
    return { truthy: inner.falsy, falsy: inner.truthy };
  }
  if (test?.type === 'LogicalExpression' && (test.operator === '&&' || test.operator === '||')) {
    const a = guardImplies(test.left, guards, shadowed);
    const b = guardImplies(test.right, guards, shadowed);
    const agree = (x?: Env, y?: Env) => (x === y ? x : undefined);
    return test.operator === '&&'
      ? { truthy: a.truthy ?? b.truthy, falsy: agree(a.falsy, b.falsy) }
      : { truthy: agree(a.truthy, b.truthy), falsy: a.falsy ?? b.falsy };
  }
  if (test?.type === 'BinaryExpression' && ['===', '!==', '==', '!='].includes(test.operator)) {
    const sides = [test.left, test.right];
    const hasTypeofGlobal = sides.some(
      (s: Node) =>
        s?.type === 'UnaryExpression' &&
        s.operator === 'typeof' &&
        s.argument?.type === 'Identifier' &&
        DOM_ONLY_GLOBALS.has(s.argument.name) &&
        !shadowed.has(s.argument.name)
    );
    const type = sides.find((s: Node) => s?.type === 'Literal' && typeof s.value === 'string')?.value;
    if (!hasTypeofGlobal || type === undefined) return {};
    const equal = test.operator === '===' || test.operator === '==';
    if (type === 'undefined')
      return equal ? { truthy: 'server', falsy: 'browser' } : { truthy: 'browser', falsy: 'server' };
    // In a browser both are objects, so failing this comparison proves a server.
    if (type === 'object')
      return equal ? { truthy: 'browser', falsy: 'server' } : { truthy: 'server', falsy: 'browser' };
    return equal ? { truthy: 'browser' } : { falsy: 'browser' };
  }
  return {};
}

/**
 * Source ranges only the browser reaches: the arm of an `if`/ternary its browser guard selects, the
 * right side of `browser && x` or `!browser || x`, and the statements after a terminating early return
 * the server always takes (`if (!browser) return;`) in their block. A top-level `const` derived from a
 * guard (`const serverOnly = !browser`) carries its own polarity.
 */
export function browserOnlyRanges(program: Node, envGuards: Set<string>): Array<[number, number]> {
  const guards = new Map<string, Implies>([...envGuards].map((name) => [name, { truthy: 'browser', falsy: 'server' }]));
  const bound = collectProgramBindings(program);
  for (const name of envGuards) bound.delete(name);
  for (const stmt of program.body ?? []) {
    const decl = unwrapExport(stmt);
    if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const') continue;
    for (const d of decl.declarations ?? []) {
      const implied = d?.id?.type === 'Identifier' && d.init ? guardImplies(d.init, guards, bound) : {};
      if (implied.truthy || implied.falsy) guards.set(d.id.name, implied);
    }
  }
  for (const name of guards.keys()) bound.delete(name);
  const out: Array<[number, number]> = [];
  const push = (n: Node | null | undefined) => n && out.push([n.start, n.end]);
  walkScoped(
    program,
    (n, shadowed) => {
      const implies = (test: Node) => guardImplies(test, guards, shadowed);
      if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') {
        const implied = implies(n.test);
        if (implied.truthy === 'browser') push(n.consequent);
        if (implied.falsy === 'browser') push(n.alternate);
      } else if (n.type === 'LogicalExpression' && (n.operator === '&&' || n.operator === '||')) {
        if (implies(n.left)[n.operator === '&&' ? 'truthy' : 'falsy'] === 'browser') push(n.right);
      } else if (n.type === 'BlockStatement' || n.type === 'Program') {
        const body: Node[] = n.body ?? [];
        const at = body.findIndex(
          (stmt) =>
            stmt?.type === 'IfStatement' && implies(stmt.test).falsy === 'browser' && guardTerminates(stmt.consequent)
        );
        if (at >= 0 && at < body.length - 1) out.push([body[at + 1].start, body[body.length - 1].end]);
      }
    },
    bound
  );
  return out;
}

const WORK = new Set([
  'CallExpression',
  'NewExpression',
  'ImportExpression',
  'AssignmentExpression',
  'UpdateExpression'
]);

/** Whether a branch is missing, empty or a lone `return` of a plain value: nothing is lost when it never runs. */
function doesNothing(branch: Node): boolean {
  if (!branch || branch.type === 'EmptyStatement') return true;
  if (branch.type === 'BlockStatement') return branch.body.length < 2 && doesNothing(branch.body[0]);
  if (branch.type !== 'ReturnStatement') return false;
  let works = false;
  walkEvalScope(branch, (n) => {
    if (WORK.has(n.type)) works = true;
  });
  return !works;
}

/**
 * The `if`s inside `ranges` whose test checks for the browser, for ranges that run only there. `outerGuards` and
 * `outerNames` are the `browser` imports and the other names that `program` sees from outside it.
 */
export function collectBrowserChecks(
  program: Node,
  ranges: Array<[number, number]>,
  outerGuards: Set<string>,
  outerNames: Set<string>
): Array<{ start: number; deadCode: boolean }> {
  const own = collectProgramBindings(program);
  const names = [...collectBrowserGuardImports(program), ...[...outerGuards].filter((name) => !own.has(name))];
  const guards = new Map<string, Implies>(names.map((name) => [name, { truthy: 'browser', falsy: 'server' }]));
  const bound = new Set([...own, ...outerNames].filter((name) => !guards.has(name)));
  const out: Array<{ start: number; deadCode: boolean }> = [];
  walkScoped(
    program,
    (n, shadowed) => {
      if (n.type !== 'IfStatement' || !ranges.some(([start, end]) => start <= n.start && n.end <= end)) return;
      const { truthy, falsy } = guardImplies(n.test, guards, shadowed);
      if (!truthy && !falsy) return;
      const dead = truthy === 'server' ? n.consequent : falsy === 'server' ? n.alternate : undefined;
      out.push({ start: n.start, deadCode: !doesNothing(dead) });
    },
    bound
  );
  return out;
}

/**
 * Browser-global reads in code that executes when `program` (or a passed function body)
 * is evaluated (correctness/server-browser-global, correctness/instance-browser-global). Position-aware — only read positions match: never a
 * non-computed member property or object key, a declaration id, an import/export
 * specifier, a label, or a bare `typeof` operand (that idiom never throws). Never
 * descends into TS type-only subtrees (type aliases, interfaces, `TSTypeQuery`'s
 * `typeof window`, generic type arguments, annotations) — a `TSAsExpression` /
 * `TSSatisfiesExpression` / `TSNonNullExpression` / `TSInstantiationExpression`
 * wrapper still has its runtime `.expression` visited. Stops at eval-scope boundaries
 * (function/class bodies), threads the shadow set, disqualifies names bound at the
 * program's top level (`extra.bound` adds more, e.g. the other script's bindings or a
 * handler's parameters), and skips guard clauses ENTIRELY — if/ternary/logical whose
 * test passes `isBrowserGuardTest` — including their else branches (a documented
 * conservative miss). A guard binding derived from another guard, one level deep
 * (`const canUse = browser && !!window.matchMedia;`), is recognised too, in the scope that declares it. Within a
 * `BlockStatement`/`Program`, a terminating early-return guard (`if (!browser) return
 * {};`) stops the scan of the remaining statements in that container — they are
 * server-unreachable in the guarded environment. `extra.guards` adds guard bindings
 * beyond this program's own `$app/environment` import, and `extra.entered` holds the functions the
 * scan enters where they are written instead of stopping at them.
 */
export function collectBrowserGlobalRefs(
  program: Node,
  source: string,
  extra?: { guards?: Set<string>; bound?: Set<string>; entered?: ReadonlySet<Node> }
): { name: string; line: number; definedMember?: string; absentMember?: string }[] {
  const out: { name: string; line: number; definedMember?: string; absentMember?: string }[] = [];
  const bound = new Set([...collectProgramBindings(program), ...(extra?.bound ?? [])]);
  const rootGuards = new Set([...collectBrowserGuardImports(program), ...(extra?.guards ?? [])]);
  for (const name of collectDerivedGuardBindings(program, rootGuards, (local) => bound.has(local)))
    rootGuards.add(name);
  let parents: WeakMap<Node, { parent: Node; key: string }> | undefined;
  const parentOf = (n: Node) => {
    if (!parents) {
      const map = new WeakMap<Node, { parent: Node; key: string }>();
      const index = (node: Node): void => {
        for (const key of Object.keys(node)) {
          if (WALK_IGNORED_KEYS.has(key)) continue;
          const v = node[key];
          for (const c of Array.isArray(v) ? v : [v]) {
            if (c && typeof c === 'object' && typeof c.type === 'string') {
              map.set(c, { parent: node, key });
              index(c);
            }
          }
        }
      };
      index(program);
      parents = map;
    }
    return parents.get(n);
  };
  // A value stored, returned or passed on can reach code that throws on the server's value (`ua.match(re)[1]`), so only a value used up where it is read is marked.
  const usedUpWhereRead = (member: Node): boolean => {
    const isString = NODE_NAVIGATOR_STRINGS.has(member.property.name);
    let cur = member;
    for (;;) {
      const up = parentOf(cur);
      if (!up) return false;
      const { parent: p, key } = up;
      if (VALUE_WRAPPERS.has(p.type)) {
        cur = p;
        continue;
      }
      if (p.type === 'MemberExpression') {
        const method = !p.computed && p.property?.name;
        const call = parentOf(p);
        if (!isString || call?.parent.type !== 'CallExpression' || call.key !== 'callee') return false;
        if (STRING_TO_VALUE.has(method)) return true;
        if (!STRING_TO_STRING.has(method)) return false;
        cur = call.parent;
        continue;
      }
      if (p.type === 'BinaryExpression') return COMPARISONS.has(p.operator);
      if (p.type === 'UnaryExpression') return p.operator === '!';
      return TEST_POSITIONS.has(`${p.type}:${key}`);
    }
  };

  const visit = (n: Node, shadowed: Set<string>, guards: Set<string>): void => {
    if (!n) return;
    if (Array.isArray(n)) {
      for (const c of n) visit(c, shadowed, guards);
      return;
    }
    if (typeof n !== 'object' || typeof n.type !== 'string') return;
    if (BROWSER_SCAN_BOUNDARIES.has(n.type) && !extra?.entered?.has(n)) return;

    const isGuard = (test: Node) => isBrowserGuardTest(test, guards, (name) => bound.has(name) || shadowed.has(name));
    if ((n.type === 'IfStatement' || n.type === 'ConditionalExpression') && isGuard(n.test)) return;
    // `browser && x` evaluates `x` only in the browser; `!browser || x` likewise. `browser || x` evaluates `x` on the server.
    if (
      n.type === 'LogicalExpression' &&
      (n.operator === '&&'
        ? isGuard(n.left)
        : n.left?.type === 'UnaryExpression' && n.left.operator === '!' && isGuard(n.left.argument))
    )
      return;
    // `typeof G === 'undefined' || x` evaluates `x` only where `G` is defined: a browser when `G` is DOM-only,
    // otherwise perhaps a server that defines `G` too (Node's `localStorage`), so only `G` is safe in `x`.
    const missing = n.type === 'LogicalExpression' && n.operator === '||' ? missingGlobalOf(n.left) : undefined;
    if (missing && !SERVER_DEFINED_GLOBALS.has(missing) && !bound.has(missing) && !shadowed.has(missing)) {
      visit(n.left, shadowed, guards);
      if (!DOM_ONLY_GLOBALS.has(missing)) visit(n.right, new Set([...shadowed, missing]), guards);
      return;
    }

    const introduced = caseScopeNames(n);
    const scope = introduced.size > 0 ? new Set([...shadowed, ...introduced]) : shadowed;
    const isLocal = (name: string) => bound.has(name) || scope.has(name);
    // A name bound here is a guard only when it is derived from one here and keeps that value.
    const live = introduced.size > 0 ? new Set([...guards].filter((name) => !introduced.has(name))) : guards;
    if (introduced.size > 0) {
      const derived = collectDerivedGuardBindings({ body: blockStatements(n) }, live, isLocal);
      const reassigned = new Set<string>();
      if (derived.size > 0 && n !== program)
        walkBound(blockStatements(n), (m, binders) => {
          const names = new Set<string>();
          addReassigned(m, names);
          for (const name of names) if ((binders.get(name) ?? n) === n) reassigned.add(name);
        });
      for (const name of derived) if (!reassigned.has(name)) live.add(name);
    }

    switch (n.type) {
      case 'Identifier':
        if (BROWSER_GLOBALS.has(n.name) && !bound.has(n.name) && !scope.has(n.name)) {
          out.push({ name: n.name, line: lineOf(source, n.start) });
        }
        return;
      case 'UnaryExpression':
        if (n.operator === 'typeof' && n.argument?.type === 'Identifier') return; // guard idiom — never throws
        break;
      case 'MemberExpression':
        if (
          !n.computed &&
          n.object?.name === 'navigator' &&
          !bound.has('navigator') &&
          !scope.has('navigator') &&
          usedUpWhereRead(n)
        ) {
          const m = n.property.name;
          // Node's navigator inherits Object.prototype's members (`toString`, `constructor`) too.
          const defined = NODE_NAVIGATOR_MEMBERS.has(m) || Object.hasOwn(Object.prototype, m);
          out.push({
            name: 'navigator',
            line: lineOf(source, n.object.start),
            ...(defined ? { definedMember: m } : { absentMember: m })
          });
          return;
        }
        visit(n.object, scope, live);
        if (n.computed) visit(n.property, scope, live);
        return;
      case 'Property':
        if (n.computed) visit(n.key, scope, live);
        visit(n.value, scope, live);
        return;
      case 'VariableDeclarator':
        visit(n.init, scope, live); // the id is a binding target, not a read
        return;
      case 'SwitchStatement':
        visit(n.discriminant, shadowed, guards);
        visit(n.cases, scope, live);
        return;
      case 'LabeledStatement':
        visit(n.body, scope, live);
        return;
      case 'BreakStatement':
      case 'ContinueStatement':
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
        return;
      case 'ExportNamedDeclaration':
        if (!n.declaration) return; // bare specifiers aren't reads
        break;
      case 'BlockStatement':
      case 'Program':
        // Statement-list containers get a manual loop (rather than the generic
        // key-walk) so a terminating early-return guard (`if (!browser) return
        // {};`) can stop scanning the rest of the container — the remaining
        // statements are server-unreachable in the guarded environment
        // (correctness/server-browser-global, correctness/instance-browser-global). The guard statement itself is still skipped by the
        // IfStatement check above; `Program` can't contain a `return`, so its
        // early-break only ever triggers on a `throw`-terminated guard.
        for (const stmt of n.body ?? []) {
          visit(stmt, scope, live);
          if (
            stmt?.type === 'IfStatement' &&
            isBrowserGuardTest(stmt.test, live, isLocal) &&
            guardTerminates(stmt.consequent)
          ) {
            break;
          }
        }
        return;
      default:
        if (n.type.startsWith('TS')) {
          // TS wrapper expressions carry a runtime expression — visit only that.
          // Everything else under a TS* node is erased type-level code (type
          // aliases, interfaces, TSTypeQuery's `typeof window`, generic args,
          // annotations) and can never throw at runtime. Skipping the rare
          // runtime-bearing TS constructs (enum initializers, namespaces) is a
          // conservative miss, aligned with the no-false-positive contract.
          if (
            n.type === 'TSAsExpression' ||
            n.type === 'TSSatisfiesExpression' ||
            n.type === 'TSNonNullExpression' ||
            n.type === 'TSInstantiationExpression'
          ) {
            visit(n.expression, scope, live);
          }
          return;
        }
    }
    for (const key of Object.keys(n)) {
      if (WALK_IGNORED_KEYS.has(key)) continue;
      visit(n[key], scope, live);
    }
  };
  visit(program, new Set(), rootGuards);
  return out;
}

/**
 * Parse a plain TS/JS module source by wrapping it in a `<script lang="ts">` tag —
 * the Svelte script parser handles TS natively, so no extra parser dependency is
 * needed. Literal "</script" occurrences are neutralised with a same-length
 * placeholder first (string contents don't affect fact extraction; offsets are
 * preserved). Returns the ESTree Program and the wrapped source — wrapped line
 * numbers are +1 relative to the input, so callers subtract 1. Shared by the
 * runes-module facts (correctness/orphan-effect) and the Kit-module facts (the security kit-module rules).
 */
type ParsedModule = { program: Node | undefined; wrapped: string };
export function parseModuleProgram(source: string, filename: string): ParsedModule {
  const neutralized = source.replace(/<\/script/gi, '<_script');
  const wrapped = `<script lang="ts">\n${neutralized}\n</script>`;
  const ast = parse(wrapped, { modern: true, filename }) as Node;
  return { program: ast.instance?.content, wrapped };
}
