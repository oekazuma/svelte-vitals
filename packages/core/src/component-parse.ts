import type { Expression } from 'estree';
import type { AST } from 'svelte/compiler';
// component.js value-imports parseComponentFacts from this module, so every import back into it
// must stay type-only — a value back-edge closes an ESM cycle that evaluates component.js
// mid-initialization and lands parseComponentFacts in TDZ.
import type {
  AriaElementFact,
  ElementFact,
  BasePathLinkFact,
  BrowserGlobalRefFact,
  CheckableBindValueFact,
  ComponentFacts,
  EachBlockFact,
  EffectBrowserGuardFact,
  EffectFact,
  InteractiveNestingFact,
  AriaHiddenFocusFact,
  OrphanEffectFact,
  OrphanLifecycleCallFact,
  PatternQuantifierFact,
  SourceSpan,
  SuppressionDirective,
  UnnamedInteractiveFact
} from './component.js';
import { isRootRelativePath } from './base-path.js';
import { dependencyKey, isCustomKey } from './dependency-keys.js';
import { HTML_SPEC } from './html-spec/generated.js';

// Tag names the spec data knows, lowercased — 32 SVG keys are camelCase (`svg:clipPath`), and the
// collector lowercases tags, so a direct key lookup would misread those as unknown tags.
const KNOWN_TAGS = new Set(Object.keys(HTML_SPEC.elements).map((k) => k.replace(/^svg:/, '').toLowerCase()));
import {
  CHILD_NODE_KEYS,
  lineOf,
  findAttr,
  attrTextOf,
  attrLiteral,
  literalValueOf,
  attrNodes,
  attrText,
  attrValueOf,
  textFromNodes,
  parseSvelte
} from './svelte-ast.js';
import {
  isInteractiveElement,
  isInteractiveContainer,
  literalTabindexValue,
  type ElementAttr
} from './rules/a11y/interactive.js';
import { splitTokens } from './a11y.js';
import { classifyAwaits, writtenMembers } from './kit-module-parse.js';
import { resolveRole } from './rules/a11y/aria-data.js';
import {
  addBoundNames,
  addReassigned,
  blockStatements,
  browserOnlyRanges,
  COMPONENT_LIKE_TYPES,
  collectBrowserChecks,
  collectBrowserGlobalRefs,
  collectBrowserGuardImports,
  collectDerivedGuardBindings,
  collectNamedImportAliases,
  collectProgramBindings,
  collectSuppressions,
  collectSvelteLifecycleImports,
  hasSlot,
  hoistedVarNames,
  isFunctionNode,
  isNamedSlot,
  matchLifecycleCall,
  namedSlotScope,
  parseModuleProgram,
  resultsOf,
  rootObjectName,
  scopeIntroducedNames,
  unwrapExport,
  unwrapTs,
  walkEstree,
  walkBound,
  walkEvalScope,
  walkScoped,
  WALK_IGNORED_KEYS,
  TS_VALUE_NODES,
  type TsExpression
} from './module-ast.js';

// The Svelte AST is structurally complex and only partially typed for our needs,
// so traversal uses `any`. The node-type strings below are verified against
// svelte 5 output (see Slice 0 AST probe): <title> is `TitleElement` (not a
// RegularElement), and `{expr}` is `ExpressionTag`.
/* oxlint-disable @typescript-eslint/no-explicit-any */
type Node = any;

/**
 * Whether `expr` is a length-only list constructor: `Array(n)` / `new Array(n)` (single argument =
 * length semantics), `Array.from({ length: n }, …)`, or `Array.from(<any of these>, …)`, optionally
 * followed by `.fill(x)` (every item the same value) or `.keys()` (the indices themselves).
 */
function isLengthOnlyArrayCall(expr: TsExpression): boolean {
  const e = unwrapTs(expr);
  if (!e) return false;
  if (
    e.type === 'CallExpression' &&
    e.callee?.type === 'MemberExpression' &&
    !e.callee.computed &&
    e.callee.object.type !== 'Super' &&
    e.callee.property.type === 'Identifier' &&
    (e.callee.property.name === 'fill' || e.callee.property.name === 'keys')
  ) {
    const receiver = unwrapTs(e.callee.object);
    if (receiver?.type === 'ArrayExpression') {
      return receiver.elements.every((el: Node) => el?.type !== 'SpreadElement' || isLengthOnlyArrayCall(el.argument));
    }
    return isLengthOnlyArrayCall(e.callee.object);
  }
  if (
    (e.type === 'CallExpression' || e.type === 'NewExpression') &&
    e.callee?.type === 'Identifier' &&
    e.callee.name === 'Array'
  ) {
    return (e.arguments?.length ?? 0) === 1;
  }
  if (
    e.type === 'CallExpression' &&
    e.callee?.type === 'MemberExpression' &&
    !e.callee.computed &&
    e.callee.object?.type === 'Identifier' &&
    e.callee.object.name === 'Array' &&
    e.callee.property.type === 'Identifier' &&
    e.callee.property.name === 'from'
  ) {
    const source = e.arguments?.[0];
    if (source?.type === 'ObjectExpression') return (source.properties ?? []).some(isLengthProperty);
    return source !== undefined && source.type !== 'SpreadElement' && isLengthOnlyArrayCall(source);
  }
  return false;
}

function isLengthProperty(p: Node): boolean {
  return p?.type === 'Property' && !p.computed && (p.key?.name === 'length' || p.key?.value === 'length');
}

/**
 * Whether the each expression yields no item identity to key on: a constant
 * inline array literal (fixed length, never reorders), a length-only list
 * (`Array(n)`, `new Array(n)`, `[...Array(n)]`, `Array.from({ length: n })`, `Array(n).fill(x)`, `{ length: n }` —
 * placeholder/skeleton lists), or a spread array whose every element spreads a
 * length-only list. Such blocks are skipped entirely — neither each-key nor
 * each-index-key can give useful advice on them.
 */
function isIdentityFreeEach(node: AST.EachBlock): boolean {
  const expr = unwrapTs(node.expression);
  if (expr.type === 'ArrayExpression' && Array.isArray(expr.elements)) {
    return expr.elements.every((el) => el?.type !== 'SpreadElement' || isLengthOnlyArrayCall(el.argument));
  }
  if (expr.type === 'ObjectExpression') return expr.properties.length === 1 && isLengthProperty(expr.properties[0]);
  return isLengthOnlyArrayCall(expr);
}

/**
 * Whether `expr` is the index binding itself or a trivial coercion of it —
 * `i`, `String(i)`, `Number(i)`, `` `${i}` ``, `i.toString()`, `i + ''` — all
 * position-based identity. A template or concatenation with any literal text
 * (`` `row-${i}` ``, `i + '-row'`) or extra expressions is treated as composite
 * and NOT matched: composite keys may be a deliberate uniqueness workaround for
 * duplicate items.
 */
function isIndexExpression(expr: TsExpression, index: string): boolean {
  const e = unwrapTs(expr);
  if (e.type === 'Identifier') return e.name === index;
  if (e.type === 'CallExpression') {
    const callee = e.callee;
    if (
      callee.type === 'Identifier' &&
      (callee.name === 'String' || callee.name === 'Number') &&
      e.arguments.length === 1
    ) {
      return isIndexExpression(e.arguments[0] as Expression, index);
    }
    if (
      callee.type === 'MemberExpression' &&
      !callee.computed &&
      callee.property.type === 'Identifier' &&
      callee.property.name === 'toString' &&
      e.arguments.length === 0
    ) {
      return isIndexExpression(callee.object as Expression, index);
    }
    return false;
  }
  if (e.type === 'TemplateLiteral') {
    const exprs = e.expressions;
    if (exprs.length !== 1) return false;
    const hasText = e.quasis.some((q) => (q.value.cooked ?? q.value.raw) !== '');
    if (hasText) return false;
    return isIndexExpression(exprs[0]!, index);
  }
  if (e.type === 'BinaryExpression' && e.operator === '+') {
    const emptyString = (n: Expression): boolean => n.type === 'Literal' && n.value === '';
    if (emptyString(e.left as Expression)) return isIndexExpression(e.right, index);
    if (emptyString(e.right)) return isIndexExpression(e.left as Expression, index);
  }
  return false;
}

/**
 * Whether the block's key expression is its index binding or a trivial
 * stringification of it (`{#each items as item, i (i)}`, `(String(i))`,
 * `` (`${i}`) ``, `(i.toString())`) — position-based identity, the anti-pattern
 * Svelte's docs call out ("do not use the index as a key"). Composite keys that
 * merely CONTAIN the index add uniqueness and are never matched
 * (correctness/each-index-key).
 */
function isIndexKey(each: AST.EachBlock): boolean {
  if (typeof each.index !== 'string' || each.key == null) return false;
  return isIndexExpression(each.key, each.index);
}

/** A value import a component iterates: `imported` is the export name, `'*'` for a namespace. */
type ImportBinding = EachBlockFact['importedList'] & {};

/**
 * Names of `const X = [ … ]` array literals (script top level) that nothing can reorder: every
 * other mention of `X` in the file is a member read, an `{#each X …}`, a `for (… of X)` or a copy into an array literal
 * (`[...X]`). Such a list is the inline
 * literal the each rules already skip, just given a name. Anything else — a mutating call, an
 * assignment through it, passing or spreading `X` — keeps the list keyed. A component's value
 * imports are held to the same uses (`imports`), since the module behind one may be such a list;
 * a module's `export const` is a candidate only with `exported`, because a component's `export`
 * is written by its parent.
 */
function collectConstantLists(
  programs: Node[],
  fragment: Node,
  opts: { exported?: boolean; imports?: Map<string, ImportBinding>; sets?: boolean } = {}
): Set<string> {
  const candidates = new Map<string, Node>();
  const safe = new Set<Node>();
  // Only imports an `{#each}` iterates, so a component that iterates none skips both walks below.
  const iterated = opts.imports ? eachListRoots(fragment) : undefined;
  for (const program of programs) {
    for (const top of program.body ?? []) {
      if (iterated?.size && top?.type === 'ImportDeclaration' && top.importKind !== 'type') {
        for (const s of top.specifiers ?? []) {
          if (s?.importKind === 'type' || s?.type === 'ImportDefaultSpecifier' || !iterated.has(s?.local?.name))
            continue;
          const imported = s.type === 'ImportNamespaceSpecifier' ? '*' : (s.imported?.name ?? s.imported?.value);
          if (typeof imported !== 'string') continue;
          opts.imports!.set(s.local.name, { source: String(top.source.value), imported });
          candidates.set(s.local.name, s.local);
          safe.add(s.imported);
        }
      }
      if (opts.exported && top?.type === 'ExportNamedDeclaration' && !top.source) {
        for (const s of top.specifiers ?? []) safe.add(s.local).add(s.exported);
      }
      const stmt = opts.exported ? unwrapExport(top) : top;
      if (stmt?.type !== 'VariableDeclaration' || stmt.kind !== 'const') continue;
      for (const d of stmt.declarations ?? []) {
        const init = opts.sets ? setLiteralList(unwrapTs(d?.init)) : unwrapTs(d?.init);
        if (d?.id?.type === 'Identifier' && init?.type === 'ArrayExpression') {
          const spreads = (init.elements ?? []).some((el: Node) => el?.type === 'SpreadElement');
          if (!spreads) candidates.set(d.id.name, d.id);
        }
      }
    }
  }
  if (candidates.size === 0) return new Set();
  // In the module that exports it, a `const` alias (`const days = custom ?? DAYS`, or one branch of
  // `?:`) is held to the same uses, and anything that keeps the alias keyed keeps the list keyed.
  const aliases = new Map<string, string>();
  if (opts.exported)
    for (const program of programs)
      walkEstree(program, (n: Node) => {
        if (n.type !== 'VariableDeclaration' || n.kind !== 'const') return;
        for (const d of n.declarations ?? []) {
          const init = unwrapTs(d?.init);
          const branches =
            init?.type === 'ConditionalExpression'
              ? [init.consequent, init.alternate]
              : init?.type === 'LogicalExpression' && init.operator !== '&&'
                ? [init.left, init.right]
                : [init];
          const list: Node = branches
            .map((b: Node) => unwrapTs(b))
            .find((b: Node) => b?.type === 'Identifier' && candidates.has(b.name));
          if (d?.id?.type !== 'Identifier' || !list || candidates.has(d.id.name)) continue;
          safe.add(list);
          aliases.set(d.id.name, list.name);
          candidates.set(d.id.name, d.id);
        }
      });
  for (const node of candidates.values()) safe.add(node);
  const namespaces = new Set([...(opts.imports ?? [])].filter(([, b]) => b.imported === '*').map(([local]) => local));
  const unsafe = new Set<string>();
  const roots = [...programs, fragment];
  const listOf = (n: Node): string | undefined =>
    n?.type === 'Identifier' && candidates.has(n.name) ? n.name : undefined;
  const outerList = listOf;
  // `ns.xs` of a namespace import is the list, held to the uses a plain `xs` is under the key `ns.xs`.
  const nsMember = (n: Node): string | undefined =>
    n?.type === 'MemberExpression' && !n.computed && namespaces.has(listOf(n.object)!)
      ? `${n.object.name}.${n.property.name}`
      : undefined;
  const outerMember = nsMember;
  const members = new Set<string>();
  const declared = new Set<string>();
  for (const program of programs) {
    const imported = new Set<string>();
    for (const top of program.body ?? [])
      if (top?.type === 'ImportDeclaration') for (const s of top.specifiers ?? []) imported.add(s?.local?.name);
    for (const name of collectProgramBindings(program)) if (!imported.has(name)) declared.add(name);
  }
  for (const root of roots) {
    walkScoped(root, (n: Node, shadowed: Set<string>) => {
      // A same-named parameter or item is a different binding: its reads and writes are not the list's.
      const listOf = (x: Node) => {
        const name = outerList(x);
        return name && !shadowed.has(name) ? name : undefined;
      };
      const nsMember = (x: Node) => (x?.type === 'MemberExpression' && listOf(x.object) ? outerMember(x) : undefined);
      if (n.type === 'EachBlock' && (listOf(n.expression) || nsMember(n.expression))) safe.add(n.expression);
      if (n.type === 'ForOfStatement' && (listOf(n.right) || nsMember(n.right))) safe.add(n.right);
      // `[...xs]` copies the list into a new array; the copy cannot reorder `xs`.
      if (n.type === 'ArrayExpression')
        for (const el of n.elements ?? [])
          if (el?.type === 'SpreadElement' && (listOf(el.argument) || nsMember(el.argument))) safe.add(el.argument);
      if (nsMember(n)) members.add(nsMember(n)!);
      if (n.type === 'MemberExpression') {
        // A type assertion around the list (`(xs as readonly string[]).includes(v)`) reads it the same way.
        const object = n.object ? unwrapTs(n.object) : n.object;
        if (listOf(object) && !(n.computed && namespaces.has(object.name))) safe.add(object);
        if (nsMember(object)) safe.add(object);
        if (!n.computed) safe.add(n.property);
      }
      const target =
        n.type === 'AssignmentExpression' ? n.left : n.type === 'UpdateExpression' ? n.argument : undefined;
      // The root through member accesses and type assertions: `(xs as string[])[0] = v` writes `xs`.
      let root = target;
      while (root && (root.type === 'MemberExpression' || root.type.startsWith('TS')))
        root = root.type === 'MemberExpression' ? root.object : root.expression;
      if (target?.type === 'MemberExpression' && listOf(root)) unsafe.add(listOf(root)!);
      const called =
        n.type === 'CallExpression' && n.callee?.type === 'MemberExpression' ? unwrapTs(n.callee.object) : undefined;
      const calledList = listOf(called) ?? nsMember(called);
      if (calledList) {
        const { computed, property } = n.callee;
        // `xs['sort']()` names the method as a string; `xs[m]()` could be any of them.
        const method = !computed
          ? property?.name
          : property?.type === 'Literal' && typeof property.value === 'string'
            ? property.value
            : undefined;
        if ((computed && method === undefined) || (method !== undefined && MUTATING_METHODS.has(method))) {
          unsafe.add(calledList);
        }
      }
      // In the module that exports it, handing the list to an imported or global function (`z.enum(TABS)`,
      // `new Set(TABS)`) is taken as a read; a function this module declares could reorder it, so that call is not.
      const callee = n.type === 'CallExpression' || n.type === 'NewExpression' ? rootObjectName(n.callee) : undefined;
      if (opts.exported && callee !== undefined && !declared.has(callee) && !shadowed.has(callee))
        for (const arg of n.arguments ?? []) if (listOf(unwrapTs(arg))) safe.add(unwrapTs(arg));
      if (n.type === 'BindDirective' && listOf(rootObjectNode(n.expression)))
        unsafe.add(listOf(rootObjectNode(n.expression))!);
      if (
        (n.type === 'Property' || n.type === 'MethodDefinition' || n.type === 'PropertyDefinition') &&
        !n.computed &&
        !n.shorthand
      )
        safe.add(n.key);
    });
  }
  for (const root of roots) {
    walkEvalScope(
      root,
      (n: Node, shadowed: Set<string>) => {
        // Type positions are erased and can change nothing: `typeof X`, `(X: T) => void`.
        if (n.type.startsWith('TS') && !TS_VALUE_NODES.has(n.type)) return true;
        const name = listOf(n) ?? nsMember(n);
        if (name && !safe.has(n) && !shadowed.has(name.split('.')[0]!)) unsafe.add(name);
        return false;
      },
      new Set(),
      new Set()
    );
  }
  for (const [alias, list] of aliases) if (unsafe.has(alias)) unsafe.add(list);
  return new Set(
    [...candidates.keys(), ...members].filter(
      (key) => !aliases.has(key) && !unsafe.has(key) && !unsafe.has(key.split('.')[0]!)
    )
  );
}

/** A component's script `const` lists that nothing in its scripts or template can change. */
export function collectComponentConstantLists(ast: Node, opts: { sets?: boolean } = {}): Set<string> {
  const scripts = [ast.module?.content, ast.instance?.content].filter(Boolean) as Node[];
  return collectConstantLists(scripts, ast.fragment ?? ast, opts);
}

/** The array literal of `new Set([…])`, or the node itself. */
function setLiteralList(n: Node): Node {
  const arg =
    n?.type === 'NewExpression' && n.callee?.type === 'Identifier' && n.callee.name === 'Set' ? n.arguments : undefined;
  return arg?.length === 1 && unwrapTs(arg[0])?.type === 'ArrayExpression' ? unwrapTs(arg[0]) : n;
}

/**
 * Export names of a module's constant lists — `export const X = [ … ]`, or a local one exported by
 * name — that the module itself never writes (correctness/each-key, correctness/each-index-key).
 */
export function collectConstantListExports(program: Node): Set<string> {
  const lists = collectConstantLists([program], undefined, { exported: true });
  const out = new Set<string>();
  for (const top of program?.body ?? []) {
    if (top?.type !== 'ExportNamedDeclaration' || top.exportKind === 'type') continue;
    for (const d of top.declaration?.declarations ?? []) {
      if (d?.id?.type === 'Identifier' && lists.has(d.id.name)) out.add(d.id.name);
    }
    for (const s of top.source ? [] : (top.specifiers ?? [])) {
      if (lists.has(s.local.name)) out.add(s.exported.name ?? s.exported.value);
    }
  }
  return out;
}

/** The root names `{#each}` blocks iterate: `xs` for both `{#each xs …}` and `{#each xs.ys …}`. */
function eachListRoots(node: Node, acc = new Set<string>()): Set<string> {
  if (Array.isArray(node)) {
    for (const child of node) eachListRoots(child, acc);
    return acc;
  }
  if (!node || typeof node !== 'object') return acc;
  if (node.type === 'EachBlock') {
    const expr = node.expression?.type === 'MemberExpression' ? node.expression.object : node.expression;
    if (expr?.type === 'Identifier') acc.add(expr.name);
  }
  for (const key of CHILD_NODE_KEYS) if (key in node) eachListRoots(node[key], acc);
  return acc;
}

/** The innermost object of a member chain (`a` for `a.b[c].d`), or the node itself. */
function rootObjectNode(n: Node): Node {
  let cur = n;
  while (cur?.type === 'MemberExpression') cur = cur.object;
  return cur;
}

/** Recursively collect every `{#each}` block in the template (correctness/each-key). */
function collectEachBlocks(
  node: Node,
  source: string,
  acc: EachBlockFact[],
  lists: Set<string>,
  imports: Map<string, ImportBinding>
): void {
  if (Array.isArray(node)) {
    for (const child of node) collectEachBlocks(child, source, acc, lists, imports);
    return;
  }
  if (!node || typeof node !== 'object') return;
  // Itemless each (`{#each { length: 8 }, i}` — the docs' "render N times" pattern,
  // e.g. a chess board) has no item identity to key on; the only possible key is
  // the index itself, which is a no-op. Flagging it would be a false positive.
  if (node.type === 'EachBlock' && node.context != null && !isIdentityFreeEach(node)) {
    const expr = node.expression;
    const list =
      expr?.type === 'Identifier'
        ? expr.name
        : expr?.type === 'MemberExpression' && !expr.computed && expr.object?.type === 'Identifier'
          ? `${expr.object.name}.${expr.property.name}`
          : undefined;
    const constant = list !== undefined && lists.has(list);
    const [local, member] = list?.split('.') ?? [];
    const binding = constant ? imports.get(local!) : undefined;
    const indexKey = isIndexKey(node);
    // A local constant list is settled here; an imported one only once its module is read.
    if (!constant || binding) {
      acc.push({
        hasKey: node.key != null,
        line: lineOf(source, node.start),
        ...(indexKey ? { indexKey: true } : {}),
        ...(binding && (indexKey || node.key == null)
          ? { importedList: member ? { source: binding.source, imported: member } : binding }
          : {})
      });
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectEachBlocks(node[key], source, acc, lists, imports);
  }
}

/**
 * Whether a CallExpression *creates an effect*: `$effect(...)` or `$effect.pre(...)`.
 * Excludes the non-effect `$effect.*` readers (`$effect.tracking()`, `$effect.root()`),
 * which would otherwise be recorded as effects and seed spurious correctness/effect-as-derived pass units.
 */
function isEffectCall(node: Node): boolean {
  const c = node?.callee;
  if (c?.type === 'Identifier') return c.name === '$effect';
  if (c?.type === 'MemberExpression' && c.object?.type === 'Identifier' && c.object.name === '$effect') {
    return c.property?.type === 'Identifier' && c.property.name === 'pre';
  }
  return false;
}

/** An absent argument or a literal no reader can write through: `0`, `'x'`, `null`, `-1`, `` `x` ``. */
function isPrimitiveLiteral(node: Node): boolean {
  if (node === undefined) return true;
  if (node.type === 'Literal') return !('regex' in node);
  if (node.type === 'TemplateLiteral') return node.expressions.length === 0;
  if (node.type === 'UnaryExpression') return node.argument?.type === 'Literal';
  return node.type === 'Identifier' && node.name === 'undefined';
}

/**
 * Whether a CallExpression is a `$state` *declaration* form: `$state(...)`, `$state.deep(...)`,
 * `$state.raw(...)`, or `$state.frozen(...)` — but NOT readers like
 * `$state.snapshot(...)`, which would otherwise pollute the state-name set (correctness/effect-as-derived).
 */
function isStateDeclaration(node: Node): boolean {
  const c = node?.callee;
  if (c?.type === 'Identifier') return c.name === '$state';
  if (c?.type === 'MemberExpression' && c.object?.type === 'Identifier' && c.object.name === '$state') {
    return c.property?.type === 'Identifier' && ['deep', 'raw', 'frozen'].includes(c.property.name);
  }
  return false;
}

/** True when a function's body does nothing but assign to `$state` identifiers (correctness/effect-as-derived). */
function bodyOnlyAssignsState(fn: Node, stateNames: Set<string>): boolean {
  // Only a plain `=` that does not read its own target is a derive candidate. Compound
  // assignments (`+=`, `??=`, …) and `x = trim(x)` read the previous value, so they accumulate
  // rather than derive and can't become a self-referential `$derived`.
  const readsItself = (expr: Node): boolean => {
    let reads = false;
    // Names that are not value reads: `data.products`, `{ products: … }`, `typeof products`. Walked parent first.
    const names = new Set<Node>();
    walkEstree(expr.right, (n: Node) => {
      if (n?.type === 'MemberExpression' && !n.computed) names.add(n.property);
      if (n?.type === 'Property' && !n.computed && !n.shorthand) names.add(n.key);
      if (n?.type === 'TSTypeQuery') names.add(n.exprName);
      reads ||= n?.type === 'Identifier' && n.name === expr.left.name && !names.has(n);
    });
    return reads;
  };
  const isStateAssign = (expr: Node): boolean =>
    expr?.type === 'AssignmentExpression' &&
    expr.operator === '=' &&
    expr.left?.type === 'Identifier' &&
    stateNames.has(expr.left.name) &&
    !readsItself(expr);
  const body = fn?.body;
  if (!body) return false;
  if (body.type !== 'BlockStatement') return isStateAssign(body); // arrow with expression body
  if (body.body.length === 0) return false;
  return body.body.every((s: Node) => s?.type === 'ExpressionStatement' && isStateAssign(s.expression));
}

/** `$derived(...)` and its members: `$derived.by(...)`, `$derived.deep(...)`, `$derived.deep.by(...)`. */
function isDerivedDeclaration(node: Node): boolean {
  return rootObjectName(node?.callee) === '$derived';
}

/**
 * Add state names that are WRITTEN or ESCAPED (correctness/unmutated-state rules 1–4): reassignment,
 * update, member/element assignment, method call on the state (unmutated-state leaves out `VALUE_METHODS`), or the state passed
 * as a call argument. Run over the instance program AND the template fragment
 * (inline handlers mutate state in the template). Scope-aware (issue #140): a local
 * that shadows a state's name (a function param, block-scoped let/const, {#each}
 * context, …) does not mark the outer state as written/escaped. The optional
 * `kinds` map additionally classifies each hit — 'reassign' (whole-binding
 * writes), 'mutate' (member/element writes, delete, member updates, method
 * calls), 'escape' (call arguments) — for consumers that need the distinction
 * (performance/state-raw); the `acc` union contract is unchanged.
 */
type WriteKind = 'reassign' | 'mutate' | 'escape';

const OBJECT_TYPES = new Set(['TSArrayType', 'TSTupleType', 'TSTypeLiteral']);
// A named type is read only when it is a built-in object type: an app's own name may alias a primitive.
const OBJECT_TYPE_NAMES = new Set(['Array', 'ReadonlyArray', 'Record', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date']);
const OBJECT_VALUES = new Set(['ObjectExpression', 'ArrayExpression', 'NewExpression']);
// Methods that change nothing and return no part of what they are called on. `find`, `at`, `get`, `filter`
// and `slice` are left out: they return elements, and the code can write the state through those.
const VALUE_METHODS = new Set([
  'endsWith',
  'getDate',
  'getDay',
  'getFullYear',
  'getHours',
  'getMinutes',
  'getMonth',
  'getTime',
  'has',
  'includes',
  'indexOf',
  'lastIndexOf',
  'split',
  'startsWith',
  'toFixed',
  'toISOString',
  'toLowerCase',
  'toString',
  'toUpperCase',
  'trim',
  'trimEnd',
  'trimStart'
]);
const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);

/** A `$state` call whose initial value or type argument is an object, array or class instance. */
function isObjectState(call: Node): boolean {
  const arg = unwrapTs(call.arguments?.[0]);
  if (isPrimitiveLiteral(arg)) return false;
  if (OBJECT_VALUES.has(arg?.type)) return true;
  const fallback =
    arg?.type === 'LogicalExpression' && arg.operator !== '&&' && !isPrimitiveLiteral(unwrapTs(arg.left));
  if (fallback && OBJECT_VALUES.has(unwrapTs(arg.right)?.type)) return true;
  const type = (call.typeArguments ?? call.typeParameters)?.params?.[0];
  if (type?.type === 'TSTypeReference') return OBJECT_TYPE_NAMES.has(type.typeName?.name);
  return OBJECT_TYPES.has(type?.type);
}

/** The root of the value a plain `x = y`, `x = y.z[i]`, `[x] = y` or `for (x of y)` rebinds a local to; undefined for any other rebinding. */
function rebindRoot(n: Node): string | undefined {
  if (n?.type === 'ForOfStatement') return rootObjectName(n.right);
  return n?.type === 'AssignmentExpression' && n.operator === '=' ? rootObjectName(n.right) : undefined;
}

/** A plain `x = y`, which rebinds a local to the whole of what `y` holds rather than to a part of it. */
function rebindsWhole(n: Node): boolean {
  return (
    n?.type === 'AssignmentExpression' &&
    n.operator === '=' &&
    n.left?.type === 'Identifier' &&
    unwrapTs(n.right)?.type === 'Identifier'
  );
}

/** What the script pass read about its states, so the template pass reads them the same way. */
interface ScriptStates {
  /** The `$state`s declared at the top level, the only ones a template can reach. */
  states: Set<string>;
  /** Top-level locals holding a state or part of it, to the state they hold. */
  aliases: Map<string, string>;
  /** Those of them bound to the whole state. */
  whole: Set<string>;
  primitive: Set<string>;
  heldObjects: Set<string>;
}

function collectStateWrites(
  root: Node,
  stateNames: Set<string>,
  acc: Set<string>,
  kinds?: Map<string, Set<WriteKind>>,
  localStates = false,
  script?: ScriptStates,
  skipReads = localStates
): ScriptStates {
  const record = (name: string, kind: WriteKind): void => {
    acc.add(name);
    if (kinds) {
      let set = kinds.get(name);
      if (!set) kinds.set(name, (set = new Set()));
      set.add(kind);
    }
  };
  // By name, so a state counts as primitive only when every `$state` of that name is.
  const primitiveStates = new Set(script?.primitive);
  const objectStates = new Set<string>();
  // States whose source shows an object (`$state({})`, `$state<string[]>(…)`): only unmutated-state reads
  // one placed in an object or array as handed on, since a primitive placed there is a copy.
  const heldObjects = new Set(script?.heldObjects);
  // A binding is told apart from others of its name by the node that introduces it, so a parameter
  // or local of a state's or an alias's name is that binding, not the state or the alias. A name
  // bound at the top level is its own key, which is how the script and the template share them.
  const binderIds = new Map<Node, number>();
  const keyOf = (name: string | undefined, binders: ReadonlyMap<string, Node>): string | undefined => {
    const at = name === undefined ? undefined : binders.get(name);
    if (at === undefined) return name;
    if (!binderIds.has(at)) binderIds.set(at, binderIds.size);
    return `${binderIds.get(at)}:${name}`;
  };
  // Each `$state` binding to its name. Writes are recorded by name, so only unmutated-state takes in
  // the `$state`s declared in functions: for the other callers a same-named local would stand in for
  // the binding they track.
  const states = new Map<string, string>();
  const topStates = new Set<string>();
  for (const name of script?.states ?? (localStates ? [] : stateNames)) states.set(name, name);
  walkBound(root, (n: Node, binders) => {
    const init: Node = n?.type === 'VariableDeclarator' ? unwrapTs(n.init) : undefined;
    if (n?.id?.type !== 'Identifier' || !isStateDeclaration(init)) return;
    // Read with the fragment that holds its tag (`collectTagScopes`).
    if (binders.get(n.id.name)?.type === 'Fragment') return;
    (isPrimitiveLiteral(init.arguments?.[0]) ? primitiveStates : objectStates).add(n.id.name);
    if (localStates && isObjectState(init)) heldObjects.add(n.id.name);
    if (!localStates || !stateNames.has(n.id.name)) return;
    const key = keyOf(n.id.name, binders)!;
    states.set(key, n.id.name);
    if (key === n.id.name) topStates.add(key);
  });
  for (const name of objectStates) primitiveStates.delete(name);
  // A local holding a state or part of it (`const list = days`, `const day = days[i]`,
  // `for (const day of days)`) shares its reference: a member write or method call through it
  // mutates the state. Keyed by binding, mapped to the state's.
  const aliasOf = new Map<string, string>();
  // Declared at the top level of the script, so a template handler can reach it.
  const topAliases = new Map<string, string>();
  // Bound to the whole state (`const rows = list`), so returning or placing it hands out the state itself,
  // up to a rebinding to something else; `wholeAliases` are rebound only to the whole of it, if at all.
  const boundWhole = new Set<string>();
  const wholeAliases = new Set<string>();
  const topWhole = new Set<string>();
  // A local the code reassigns may hold something else by the time it is written through, unless
  // the rebinding keeps it within the same state (`h = hours[1]`, `node = node.next`).
  type Rebind = { at: Node; to: string | undefined; whole: boolean };
  const rebinds = new Map<string, Rebind[]>();
  // The code a rebinding certainly runs before: the rest of the statement list it stands in, or a loop's body.
  const runsBefore = new Map<Node, [number, number]>();
  const functions: [number, number][] = [];
  const loops: [number, number, Node | null | undefined][] = [];
  if (localStates)
    walkBound(root, (n: Node, binders) => {
      if (isDeferredBody(n)) functions.push([n.start, n.end]);
      if (LOOPS.has(n?.type)) loops.push([n.start, n.end, n.init ?? n.right]);
      const list =
        n?.type === 'SwitchCase'
          ? n.consequent
          : n?.type === 'Program' || n?.type === 'BlockStatement' || n?.type === 'StaticBlock'
            ? n.body
            : undefined;
      for (const stmt of list ?? []) {
        const e = stmt?.type === 'ExpressionStatement' ? unwrapTs(stmt.expression) : undefined;
        for (const x of e?.type === 'SequenceExpression' ? e.expressions : e ? [e] : []) {
          const rebind: Node = unwrapTs(x);
          runsBefore.set(rebind, [rebind.end, n.end]);
        }
      }
      const names = new Set<string>();
      addReassigned(n, names);
      if (names.size > 0 && (n.type === 'ForOfStatement' || n.type === 'ForInStatement'))
        runsBefore.set(n, [n.body.start, n.body.end]);
      for (const name of names) {
        const key = keyOf(name, binders)!;
        const rebind = { at: n, to: keyOf(rebindRoot(n), binders), whole: rebindsWhole(n) };
        rebinds.set(key, [...(rebinds.get(key) ?? []), rebind]);
      }
    });
  /** The start of the innermost function body around `pos`, or -1 at the top level. */
  const scopeAt = (pos: number): number => {
    let at = -1;
    for (const [start, end] of functions) if (start <= pos && pos < end && start > at) at = start;
    return at;
  };
  /** Whether a rebinding of `k` that `away` picks has run by `pos`, certainly in its own scope, or possibly from another one if `pos` is in a function body (a handler may run after it). */
  const ranBy = (k: string, pos: number, away: (b: Rebind) => boolean): boolean => {
    const sites = rebinds.get(k) ?? [];
    if (!sites.some(away)) return false;
    const scope = scopeAt(pos);
    return sites.some((b) => {
      if (!away(b)) return false;
      const own = scopeAt(b.at.start);
      if (own !== scope) return scope !== -1;
      const [from, to] = runsBefore.get(b.at) ?? [0, 0];
      // A rebinding back in between may run, so the local still holds what it held: one before `pos`,
      // or one after it in a loop around both that the rebinding away does not rerun on each pass.
      // A `for` initializer and the iterable of a `for…of` or `for…in` run once, so they are not rerun.
      const inLoop = (r: Rebind): boolean =>
        loops.some(([s, e, once]) => {
          const within = (x: number): boolean => s <= x && x < e && !(once && once.start <= x && x < once.end);
          return within(pos) && within(r.at.start) && !within(b.at.start);
        });
      const back = sites.some(
        (r) =>
          r.to !== k &&
          !away(r) &&
          r.at.start > b.at.start &&
          (r.at.start < pos || inLoop(r)) &&
          scopeAt(r.at.start) === own
      );
      return from <= pos && pos < to && !back;
    });
  };
  // Rebindings that take a local outside the state it holds.
  const leaves = new Set<Rebind>();
  const leftAt = (k: string, pos: number): boolean => ranBy(k, pos, (b) => leaves.has(b));
  const ownerOf = (k: string | undefined, pos = -1): string | undefined =>
    k === undefined
      ? undefined
      : states.has(k)
        ? k
        : pos >= 0 && leftAt(k, pos)
          ? undefined
          : (aliasOf.get(k) ?? script?.aliases.get(k));
  const keepsWhole = (k: string, b: Rebind): boolean => b.whole && (b.to === k || wholeName(b.to));
  /** Whether a binding holds a whole state, everywhere or, given `pos`, there. */
  const wholeName = (k: string | undefined, pos = -1): boolean =>
    k !== undefined &&
    (states.has(k) ||
      wholeAliases.has(k) ||
      !!script?.whole.has(k) ||
      (pos >= 0 && boundWhole.has(k) && !ranBy(k, pos, (b) => !keepsWhole(k, b))));
  /** The name of the state a binding refers to at `pos`, itself or through a local holding it or part of it. */
  const stateOf = (k: string | undefined, pos: number): string | undefined => {
    const owner = ownerOf(k, pos);
    return owner === undefined ? undefined : states.get(owner);
  };
  // Owners come from the initializers alone, walked again until nothing is added since a chain can be
  // declared after the code that reads it. The rebindings are checked only then, so locals that rebind
  // each other (`const next = cur.next; cur = next`) resolve. An initializer that reads a local after
  // it left its state takes nothing from it, so walk again until no more rebindings leave.
  if (localStates)
    for (let count = -1; count !== leaves.size;) {
      count = leaves.size;
      aliasOf.clear();
      topAliases.clear();
      boundWhole.clear();
      wholeAliases.clear();
      topWhole.clear();
      for (let size = -1; size !== aliasOf.size + boundWhole.size + wholeAliases.size;) {
        size = aliasOf.size + boundWhole.size + wholeAliases.size;
        walkBound(root, (n: Node, binders) => {
          const init = n?.type === 'VariableDeclarator' ? unwrapTs(n.init) : undefined;
          const [id, from]: [Node, Node] =
            init?.type === 'MemberExpression' || init?.type === 'Identifier'
              ? [n.id, init]
              : n?.type === 'ForOfStatement' && n.left?.type === 'VariableDeclaration'
                ? [n.left.declarations?.[0]?.id, n.right]
                : [undefined, undefined];
          if (id?.type !== 'Identifier') return;
          const key = keyOf(id.name, binders)!;
          const r = keyOf(rootObjectName(unwrapTs(from)), binders);
          const owner = ownerOf(r, n.start);
          if (!owner || states.has(key)) return;
          aliasOf.set(key, owner);
          const bound = n.type === 'VariableDeclarator' && from.type === 'Identifier' && wholeName(r, n.start);
          if (bound) boundWhole.add(key);
          const isWhole = bound && (rebinds.get(key) ?? []).every((b) => keepsWhole(key, b));
          if (isWhole) wholeAliases.add(key);
          if (n.type === 'VariableDeclarator' && key === id.name) {
            topAliases.set(key, owner);
            if (isWhole) topWhole.add(key);
          }
        });
      }
      for (const [key, owner] of aliasOf)
        for (const b of rebinds.get(key) ?? []) if (b.to !== key && ownerOf(b.to, b.at.start) !== owner) leaves.add(b);
    }
  walkBound(root, (n: Node, binders) => {
    const held = (name: string | undefined): string | undefined => stateOf(keyOf(name, binders), n.start);
    const whole = (name: string | undefined): string | undefined =>
      wholeName(keyOf(name, binders), n.start) ? held(name) : undefined;
    const stateAt = (name: string): string | undefined => states.get(keyOf(name, binders)!);
    const mutated = (r: string | undefined): void => {
      const state = held(r);
      if (state) record(state, 'mutate');
    };
    // `x = 1`, `[x] = arr`, `x++` and `for (x of rows)` rebind the state.
    const bound = new Set<string>();
    addReassigned(n, bound);
    for (const name of bound) {
      const state = stateAt(name);
      if (state) record(state, 'reassign');
    }
    if (n?.type === 'AssignmentExpression' || n?.type === 'UpdateExpression') {
      // `x.count = 1` and `x[i]++` write inside it.
      const target: Node = unwrapTs(n.left ?? n.argument);
      if (target.type === 'MemberExpression') mutated(rootObjectName(target));
    } else if (n?.type === 'UnaryExpression' && n.operator === 'delete') {
      mutated(rootObjectName(n.argument));
    } else if (n?.type === 'CallExpression') {
      // x.push(), x.foo(). A primitive's methods cannot change it (`n.toFixed(2)`).
      const state = n.callee?.type === 'MemberExpression' ? held(rootObjectName(n.callee)) : undefined;
      const reads = skipReads && !n.callee.computed && VALUE_METHODS.has(n.callee.property?.name);
      if (state && !reads && !primitiveStates.has(state)) record(state, 'mutate');
      for (const a of n.arguments ?? []) {
        // Unwrap a spread argument (`f(...x)`, `f(...x.items)`) to its expression.
        const arg = a?.type === 'SpreadElement' ? a.argument : a;
        const state = held(rootObjectName(arg));
        if (state) record(state, 'escape'); // f(x), f(x.a), f(...x)
      }
    } else if (n?.type === 'ReturnStatement') {
      // A function returning the state hands its reference to the caller, which may write it. An
      // arrow's expression body is left out: it is almost always a read (`untrack(() => s)`).
      const out: Node = unwrapTs(n.argument);
      const state = whole(out?.type === 'Identifier' ? out.name : undefined);
      if (state && !primitiveStates.has(state)) record(state, 'escape');
    } else if (heldObjects.size > 0 && (n?.type === 'ObjectExpression' || n?.type === 'ArrayExpression')) {
      // Placed in an object or array (`setContext('k', { lang })`, `onSave({ ids })`), the reference
      // goes wherever that value goes. A spread copies it (`list = [...list, x]`), so it is left out.
      const values = n.type === 'ObjectExpression' ? (n.properties ?? []).map((p: Node) => p?.value) : n.elements;
      for (const v of values ?? []) {
        const placed = unwrapTs(v);
        const state = whole(placed?.type === 'Identifier' ? placed.name : undefined);
        if (state && heldObjects.has(state)) record(state, 'escape');
      }
    } else if ((n?.type === 'Property' || n?.type === 'MethodDefinition') && n.kind === 'get') {
      // A getter hands out the state's reference like a call argument: `{ get list() { return list } }`.
      // Over a state that holds a primitive until it is written, it hands out a copy.
      walkBound(
        n.value,
        (m: Node, inner) => {
          if (m?.type !== 'ReturnStatement') return;
          const state = stateOf(keyOf(rootObjectName(m.argument), inner), m.start);
          if (state && !primitiveStates.has(state)) record(state, 'escape');
        },
        binders
      );
    }
  });
  return { states: topStates, aliases: topAliases, whole: topWhole, primitive: primitiveStates, heldObjects };
}

/** Function-shaped nodes whose bodies defer evaluation — prop reads inside them stay reactive (compiled to call-time reads). */
function isDeferredBody(n: Node): boolean {
  return n?.type === 'FunctionDeclaration' || n?.type === 'FunctionExpression' || n?.type === 'ArrowFunctionExpression';
}

/** A plain `$state(...)` call — bare-Identifier callee, never `$state.raw`/`$state.frozen`, nor `$state.deep`, which asks for the proxy (performance/state-raw candidates; `isStateDeclaration` stays inclusive for `stateNames`). */
function isPlainStateCall(node: Node): boolean {
  return node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === '$state';
}

/** Built-in classes with reactive drop-ins in svelte/reactivity — plain instances in $state are NOT deep-proxied, so their mutations are untracked (correctness/nonreactive-builtin-state). */
const BUILTIN_STATE_TYPES = new Set(['Map', 'Set', 'Date', 'URL', 'URLSearchParams']);

/** Keyed by constructor type name — looked up with the candidate's recorded type string, so the contract is open. */
interface BuiltinMutationTable {
  [type: string]: Set<string>;
}

/** Type-specific mutating methods. URL mutates via property writes and deep searchParams calls only. */
const BUILTIN_MUTATIONS: BuiltinMutationTable = {
  Map: new Set(['set', 'delete', 'clear']),
  Set: new Set(['add', 'delete', 'clear']),
  Date: new Set([
    'setTime',
    'setFullYear',
    'setMonth',
    'setDate',
    'setHours',
    'setMinutes',
    'setSeconds',
    'setMilliseconds',
    'setYear',
    'setUTCFullYear',
    'setUTCMonth',
    'setUTCDate',
    'setUTCHours',
    'setUTCMinutes',
    'setUTCSeconds',
    'setUTCMilliseconds'
  ]),
  URL: new Set<string>(),
  URLSearchParams: new Set(['append', 'set', 'delete', 'sort'])
};

/**
 * Signals for correctness/nonreactive-builtin-state, per candidate binding
 * (name → constructor type): `mutated` collects type-specific mutations that
 * happen INSIDE a function body (a top-level init mutation runs before first
 * render and can never leave the UI stale); `reassigned` collects whole-binding
 * reassignments ANYWHERE (a fresh reassignment after mutation makes the code
 * work) — except the bare self-assignment `b = b`, a no-op under $state's
 * referential equality in Svelte 5, which must not exempt. Member writes
 * (assignment / update / `delete`) and deep member calls count as mutation
 * only for URL bindings (URL mutates via properties: `u.href = …`,
 * `u.searchParams.set(...)` — final method in the URLSearchParams set); the
 * other types count only direct calls from their own method table, so an
 * expando-property write on a Map never flags (SvelteMap would not track it
 * either). Deep reads (`get`, `has`, …) never count. Shadow-aware; an
 * instance field initializer counts as function depth, while a static block,
 * static field initializer or computed key runs where its class is defined.
 */
function collectBuiltinStateSignals(
  node: Node,
  candidates: Map<string, string>,
  mutated: Set<string>,
  reassigned: Set<string>,
  shadowed: Set<string> = new Set(),
  inFunction = false
): void {
  if (Array.isArray(node)) {
    for (const child of node) collectBuiltinStateSignals(child, candidates, mutated, reassigned, shadowed, inFunction);
    return;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  const introduced = scopeIntroducedNames(node);
  const scope = introduced.size > 0 ? new Set([...shadowed, ...introduced]) : shadowed;
  const nextInFunction = inFunction || isDeferredBody(node);
  const instanceField = node.type === 'PropertyDefinition' && !node.static;
  const hit = (name: unknown): string | undefined =>
    typeof name === 'string' && candidates.has(name) && !scope.has(name) ? name : undefined;

  if (node.type === 'AssignmentExpression') {
    const left: Node = unwrapTs(node.left);
    if (left.type === 'MemberExpression') {
      const n = inFunction ? hit(rootObjectName(left)) : undefined;
      if (n && candidates.get(n) === 'URL') mutated.add(n);
    } else {
      const bound = new Set<string>();
      addBoundNames(left, bound);
      // `m = m` gives the state nothing new.
      const self = left.type === 'Identifier' && node.right?.type === 'Identifier' ? node.right.name : undefined;
      for (const name of bound) {
        const n = hit(name);
        if (n && n !== self) reassigned.add(n);
      }
    }
  } else if (node.type === 'UpdateExpression' && node.argument?.type === 'MemberExpression' && inFunction) {
    const n = hit(rootObjectName(node.argument));
    if (n && candidates.get(n) === 'URL') mutated.add(n);
  } else if (node.type === 'UnaryExpression' && node.operator === 'delete' && inFunction) {
    const n = hit(rootObjectName(node.argument));
    if (n && candidates.get(n) === 'URL') mutated.add(n);
  } else if (
    node.type === 'CallExpression' &&
    node.callee?.type === 'MemberExpression' &&
    !node.callee.computed &&
    inFunction
  ) {
    const method = node.callee.property?.name;
    if (typeof method === 'string') {
      if (node.callee.object?.type === 'Identifier') {
        const n = hit(node.callee.object.name);
        if (n && BUILTIN_MUTATIONS[candidates.get(n)!]?.has(method)) mutated.add(n);
      } else if (node.callee.object?.type === 'MemberExpression') {
        const n = hit(rootObjectName(node.callee));
        if (n && candidates.get(n) === 'URL' && BUILTIN_MUTATIONS.URLSearchParams!.has(method)) mutated.add(n);
      }
    }
  }

  for (const key of Object.keys(node)) {
    if (WALK_IGNORED_KEYS.has(key)) continue;
    const deferred = nextInFunction || (instanceField && key === 'value');
    const inner = (key === 'fragment' && contentScopes(node, shadowed, scope)) || [
      [node[key], blockChildScope(node, key, shadowed, scope)] as const
    ];
    for (const [child, names] of inner)
      collectBuiltinStateSignals(child, candidates, mutated, reassigned, names, deferred);
  }
}

/**
 * Scan a binding pattern (a `VariableDeclarator.id`, or nested inside one) for
 * real references hiding inside it, while skipping the bound identifiers
 * themselves — a binding site is never a read. `const { a } = x` binds `a`,
 * no reference to anything; `const { a = obj } = x` reads `obj` (an
 * `AssignmentPattern`'s default-value RHS is a real expression position);
 * `const { [obj]: a } = x` reads `obj` as a computed key. Both cases hand off
 * to `collectAliasRefs` (normal expression-walk semantics) for the referenced
 * subtree; only the pattern shape itself (`ObjectPattern`/`ArrayPattern`/
 * `RestElement`/`AssignmentPattern` bound side) is walked specially here.
 */
function collectPatternAliasRefs(
  node: Node,
  names: Set<string>,
  acc: Set<string>,
  scope: Set<string>,
  ownRhs: string | null
): void {
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  if (node.type === 'Identifier') return; // bound name, not a reference
  if (node.type === 'ObjectPattern') {
    for (const prop of node.properties ?? []) {
      if (prop?.type === 'RestElement') {
        collectPatternAliasRefs(prop.argument, names, acc, scope, ownRhs);
      } else if (prop?.type === 'Property') {
        if (prop.computed) collectAliasRefs(prop.key, names, acc, scope, ownRhs);
        collectPatternAliasRefs(prop.value, names, acc, scope, ownRhs);
      }
    }
    return;
  }
  if (node.type === 'ArrayPattern') {
    for (const el of node.elements ?? []) collectPatternAliasRefs(el, names, acc, scope, ownRhs);
    return;
  }
  if (node.type === 'AssignmentPattern') {
    collectPatternAliasRefs(node.left, names, acc, scope, ownRhs);
    collectAliasRefs(node.right, names, acc, scope, ownRhs);
    return;
  }
  if (node.type === 'RestElement') {
    collectPatternAliasRefs(node.argument, names, acc, scope, ownRhs);
  }
}

/**
 * Bare references to candidate names outside their own reassignments — aliasing
 * escapes (performance/state-raw condition 4). Nearest-enclosing-assignment
 * semantics: a reference is exempt only while the CLOSEST surrounding
 * AssignmentExpression assigns to that same candidate (`list = [...list, x]`
 * qualifies; `obj = (cache = obj)` does not). Skips the assignment LHS itself
 * and non-computed member properties/keys; shadow-aware. A `VariableDeclarator`
 * routes its `id` through `collectPatternAliasRefs` — bound names in the
 * pattern are never references, but destructuring defaults and computed keys
 * are — so the candidate's own `$state(literal)` declarator contains no
 * self-reference; `let b = $state([...list])` referencing ANOTHER candidate
 * still correctly counts as an alias escape of `list` via `init`. Walks
 * whatever subtree it is given — callers choose the roots.
 */
function collectAliasRefs(
  node: Node,
  names: Set<string>,
  acc: Set<string>,
  shadowed: Set<string> = new Set(),
  ownRhs: string | null = null
): void {
  if (Array.isArray(node)) {
    for (const child of node) collectAliasRefs(child, names, acc, shadowed, ownRhs);
    return;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  const introduced = scopeIntroducedNames(node);
  const scope = introduced.size > 0 ? new Set([...shadowed, ...introduced]) : shadowed;
  if (node.type === 'AssignmentExpression') {
    const lhsIsCandidate = node.left?.type === 'Identifier' && names.has(node.left.name) && !scope.has(node.left.name);
    if (!lhsIsCandidate) collectAliasRefs(node.left, names, acc, scope, null);
    collectAliasRefs(node.right, names, acc, scope, lhsIsCandidate ? node.left.name : null);
    return;
  }
  if (node.type === 'VariableDeclarator') {
    collectPatternAliasRefs(node.id, names, acc, scope, ownRhs);
    if (node.init) collectAliasRefs(node.init, names, acc, scope, ownRhs);
    return;
  }
  if (node.type === 'Identifier' && names.has(node.name) && !scope.has(node.name) && node.name !== ownRhs) {
    acc.add(node.name);
    return;
  }
  for (const key of Object.keys(node)) {
    if (WALK_IGNORED_KEYS.has(key)) continue;
    if (node.type === 'MemberExpression' && key === 'property' && !node.computed) continue;
    if (node.type === 'Property' && key === 'key' && !node.computed) continue;
    collectAliasRefs(node[key], names, acc, scope, ownRhs);
  }
}

/**
 * Alias scan over the fragment: template READ positions are exempt, but function
 * bodies inside the template (inline handlers) are not — `onclick={() => (cache = obj)}`
 * escapes. Threads template shadowing (each contexts etc.) into the handler scan.
 */
function collectFragmentAliasRefs(fragment: Node, names: Set<string>, acc: Set<string>): void {
  walkEvalScope(
    fragment,
    (n, scope) => {
      if (!isDeferredBody(n)) return undefined;
      collectAliasRefs(n.body, names, acc, scope, null);
      return true;
    },
    new Set(),
    new Set()
  );
}

/**
 * Each-context taint (performance/state-raw condition 5, correctness/unmutated-state): for `{#each candidate as item}`
 * or `{#each candidate.path as item}`, any mutate/escape of the context binding (or index)
 * inside the block — member writes, method calls, call arguments, `bind:`, component props —
 * disqualifies the candidate over the candidate or a member path of it
 * (`{#each obj.items as item}`): item-level edits stop being reactive under $state.raw.
 * Pure reassignments of the context name are ignored (they don't touch the list's contents).
 * `forRaw: false` ignores what cannot write the list: the index binding, a number, and calls of `VALUE_METHODS`.
 */
function collectEachContextTaint(fragment: Node, names: Set<string>, acc: Set<string>, forRaw = true): void {
  const lists = new Map<Node, Node>();
  walkScoped(fragment, (n, shadowed) => {
    if (n.type === 'EachBlock') lists.set(n.expression, n);
    // The list is read where it is visited, outside the items: in `{#each rows as rows}` it is the outer `rows`.
    const each = lists.get(n);
    const expr = each && unwrapTs(n);
    const target =
      expr?.type === 'Identifier' ? expr.name : expr?.type === 'MemberExpression' ? rootObjectName(expr) : undefined;
    if (target === undefined || !names.has(target) || shadowed.has(target)) return;
    const ctxNames = new Set<string>();
    addBoundNames(each.context, ctxNames);
    if (forRaw && typeof each.index === 'string') ctxNames.add(each.index);
    if (ctxNames.size === 0) return;
    const union = new Set<string>();
    const kinds = new Map<string, Set<WriteKind>>();
    collectStateWrites(each.body, ctxNames, union, kinds, false, undefined, !forRaw);
    collectTemplateEscapes(each.body, ctxNames, union, kinds);
    const dirty = [...union].some((name) => {
      const k = kinds.get(name);
      return !k || [...k].some((kind) => kind !== 'reassign');
    });
    if (dirty) acc.add(target);
  });
}

/**
 * Whether `node` references any of `names` in an EAGER position: nested
 * function/arrow bodies (incl. object getters/methods, whose values are
 * FunctionExpressions) are skipped — the compiler defers those reads to call
 * time, so they stay reactive. Non-computed member properties and object keys
 * are not references. Shadow-aware via `scopeIntroducedNames`.
 */
function refsNamesEagerly(node: Node, names: Set<string>, shadowed: Set<string> = new Set()): boolean {
  if (Array.isArray(node)) return node.some((c) => refsNamesEagerly(c, names, shadowed));
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return false;
  if (isDeferredBody(node)) return false;
  const introduced = scopeIntroducedNames(node);
  const scope = introduced.size > 0 ? new Set([...shadowed, ...introduced]) : shadowed;
  if (node.type === 'Identifier' && names.has(node.name) && !scope.has(node.name)) return true;
  for (const key of Object.keys(node)) {
    if (WALK_IGNORED_KEYS.has(key)) continue;
    if (node.type === 'MemberExpression' && key === 'property' && !node.computed) continue;
    if (node.type === 'Property' && key === 'key' && !node.computed) continue;
    if (refsNamesEagerly(node[key], names, scope)) return true;
  }
  return false;
}

/** Whether the subtree contains any call, construction, or await — used to keep stale-prop candidates to plain expressions (rune wrappers and helper/service calls are all excluded structurally). */
function containsCallLike(node: Node): boolean {
  let found = false;
  walkEstree(node, (n: Node) => {
    if (n?.type === 'CallExpression' || n?.type === 'NewExpression' || n?.type === 'AwaitExpression') found = true;
  });
  return found;
}

/**
 * Names from `names` referenced in the template fragment in an eager position:
 * expression tags, attribute/directive expressions, and block expressions count;
 * inline-handler function bodies do NOT (deferred reads never render), while
 * `{#snippet}` bodies DO (render content). Shadow-aware for template scopes
 * (each contexts + index, snippet parameters, await value/error).
 */
function collectFragmentRefs(fragment: Node, names: Set<string>, acc: Set<string>): void {
  /** Property names, which are not references: `label` in `a.label` and `{ label: 1 }`. */
  const keys = new Set<Node>();
  walkEvalScope(
    fragment,
    (n, scope) => {
      if (isDeferredBody(n)) return true;
      if (n.type === 'MemberExpression' && !n.computed) keys.add(n.property);
      else if ((n.type === 'Property' || n.type === 'PropertyDefinition') && !n.computed && n.key !== n.value)
        keys.add(n.key);
      else if (n.type === 'Identifier' && names.has(n.name) && !scope.has(n.name) && !keys.has(n)) acc.add(n.name);
      return undefined;
    },
    new Set(),
    // The default boundaries also leave out instance fields, and `new (class { text = label })()` reads `label` at once.
    new Set()
  );
}

/**
 * Stale prop derivations (correctness/stale-prop-derivation): top-level
 * const/let/var Identifier declarators whose CALL-FREE initializer references a
 * prop eagerly. Reassignment/escape and template-reference filtering happen at
 * the call site, where the fragment is available.
 */
function collectStalePropCandidates(
  program: Node,
  propNames: Set<string>,
  source: string
): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations ?? []) {
      if (d?.id?.type !== 'Identifier' || !d.init) continue;
      if (containsCallLike(d.init)) continue;
      if (!refsNamesEagerly(d.init, propNames)) continue;
      out.push({ name: d.id.name, line: lineOf(source, d.start) });
    }
  }
  return out;
}

/**
 * The names shadowed under `key` of `node`. The attributes of a node without a `slot`, the list and fallback of an
 * `{#each}`, and the promise and pending branch of an `{#await}` see none of the node's bindings, and `then`/`catch`
 * only their own.
 */
function blockChildScope(node: Node, key: string, shadowed: Set<string>, scope: Set<string>): Set<string> {
  if (key === 'attributes') return hasSlot(node) ? scope : shadowed;
  if (node.type === 'EachBlock' && (key === 'expression' || key === 'fallback')) return shadowed;
  if (node.type !== 'AwaitBlock') return scope;
  const own = key === 'then' ? node.value : key === 'catch' ? node.error : undefined;
  if (!own) return shadowed;
  const names = new Set(shadowed);
  addBoundNames(own, names);
  return names;
}

/** The names shadowed in each child of a component's content, or undefined when `node` is not a component (see `namedSlotScope`). */
function contentScopes(node: Node, shadowed: Set<string>, scope: Set<string>): [Node, Set<string>][] | undefined {
  if (!COMPONENT_LIKE_TYPES.has(node.type)) return undefined;
  const content = new Set([...scope, ...scopeIntroducedNames(node.fragment)]);
  const named = namedSlotScope(node, shadowed, scope);
  return node.fragment.nodes.map((child: Node) => [child, isNamedSlot(child) ? named : content]);
}

/** Visit every template attribute with the names template bindings shadow where it is evaluated. */
function walkTemplateAttributes(
  node: Node,
  visit: (owner: Node, attr: Node, shadowed: Set<string>) => void,
  shadowed: Set<string> = new Set()
): void {
  if (Array.isArray(node)) {
    for (const c of node) walkTemplateAttributes(c, visit, shadowed);
    return;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  const introduced = scopeIntroducedNames(node);
  const scope = introduced.size > 0 ? new Set([...shadowed, ...introduced]) : shadowed;
  if (Array.isArray(node.attributes))
    for (const attr of node.attributes) visit(node, attr, blockChildScope(node, 'attributes', shadowed, scope));
  for (const key of CHILD_NODE_KEYS) {
    if (!(key in node)) continue;
    const content = key === 'fragment' ? contentScopes(node, shadowed, scope) : undefined;
    if (content) for (const [child, names] of content) walkTemplateAttributes(child, visit, names);
    else walkTemplateAttributes(node[key], visit, blockChildScope(node, key, shadowed, scope));
  }
}

/**
 * Add state names ESCAPED via the template (correctness/unmutated-state rules 5–6): a `bind:` on any
 * element, or passed as a prop to a component (static `<Foo>`, or dynamic
 * `<svelte:component>`/`<svelte:self>`). Slot children / DOM-attribute reads do
 * not escape. The optional `kinds` map records every hit as 'escape' for consumers that need
 * the classification (performance/state-raw); the `acc` union contract is unchanged.
 */
function collectTemplateEscapes(
  node: Node,
  stateNames: Set<string>,
  acc: Set<string>,
  kinds?: Map<string, Set<WriteKind>>
): void {
  const record = (name: string): void => {
    acc.add(name);
    if (kinds) {
      let set = kinds.get(name);
      if (!set) kinds.set(name, (set = new Set()));
      set.add('escape');
    }
  };
  walkTemplateAttributes(node, (owner, attr, shadowed) => {
    if (attr?.type === 'BindDirective') {
      const r = rootObjectName(attr.expression);
      if (r && stateNames.has(r) && !shadowed.has(r)) record(r);
    } else if (COMPONENT_LIKE_TYPES.has(owner.type)) {
      walkScoped(
        attr,
        (m: Node, scope) => {
          if (m?.type === 'Identifier' && stateNames.has(m.name) && !scope.has(m.name)) record(m.name);
        },
        shadowed
      );
    }
  });
}

/** Directive types verified against svelte 5 modern-AST output: `use:x={obj}` → `UseDirective`, `transition:x={obj}` → `TransitionDirective`, `animate:x={obj}` → `AnimateDirective`. */
const DIRECTIVE_ESCAPE_TYPES = new Set(['UseDirective', 'TransitionDirective', 'AnimateDirective']);

/**
 * Directive expressions that hand a value to arbitrary code — `use:action={obj}`,
 * `transition:fn={obj}`, `animate:fn={obj}` — are reference handoffs, the same class
 * as a call argument. Serves `performance/state-raw` and `correctness/unmutated-state`
 * (the receiving code may mutate the proxy invisibly, so such state is neither
 * raw-able nor "unused"). The shared template-escape collector deliberately still
 * excludes directives so `correctness/stale-prop-derivation`'s disqualification set
 * is unchanged — a stale prop-derived value handed to an action is still worth flagging.
 */
function collectDirectiveEscapes(node: Node, names: Set<string>, acc: Set<string>): void {
  walkTemplateAttributes(node, (_, attr, shadowed) => {
    if (!DIRECTIVE_ESCAPE_TYPES.has(attr?.type) || !attr.expression) return;
    walkScoped(
      attr.expression,
      (m: Node, scope) => {
        if (m?.type === 'Identifier' && names.has(m.name) && !scope.has(m.name)) acc.add(m.name);
      },
      shadowed
    );
  });
}

const RUNE_NAMES = new Set(['$state', '$derived', '$effect', '$props', '$bindable', '$inspect', '$host']);

/**
 * Top-level snippets the compiler moves to module scope (correctness/server-browser-global): those that read
 * no instance-script binding other than an import, no store, and no snippet that stays in the component.
 */
function hoistableSnippets(fragment: Node, instance: Node | undefined, module: Node): Set<string> {
  const snippetNames = (f: Node): string[] =>
    (f?.nodes ?? []).flatMap((n: Node) => (n.type === 'SnippetBlock' ? [n.expression.name] : []));
  const snippets = new Map<string, Node>(
    (fragment?.nodes ?? []).flatMap((n: Node) => (n.type === 'SnippetBlock' ? [[n.expression.name, n]] : []))
  );
  const imported = new Set<string>();
  collectImportedLocalNames(instance, imported);
  const captured = new Set([...(instance ? collectProgramBindings(instance) : [])].filter((n) => !imported.has(n)));
  // Svelte reads `$name` as a store when a top-level `name` exists that no rune initializes, except `derived` from svelte/store.
  const stores = new Set<string>();
  for (const program of [instance, module]) {
    if (!program) continue;
    for (const name of collectProgramBindings(program)) stores.add(name);
    for (const stmt of program.body ?? []) {
      const decl = unwrapExport(stmt);
      const runes = new Set<string>();
      for (const d of decl?.type === 'VariableDeclaration' ? decl.declarations : []) {
        let init = d?.init;
        while (TS_VALUE_NODES.has(init?.type)) init = init.expression;
        if (init?.type === 'CallExpression' && RUNE_NAMES.has(rootObjectName(init.callee) ?? '') && !isPropsCall(init))
          addBoundNames(d.id, runes);
      }
      if (stmt?.source?.value === 'svelte/store' && stmt.specifiers?.some((x: Node) => x?.local?.name === 'derived'))
        runes.add('derived');
      for (const name of runes) stores.delete(name);
    }
  }
  const reads = (snippet: Node): boolean => {
    let found = false;
    const names = new Set<Node>();
    const visit = (n: Node, shadowed: Set<string>): boolean => {
      // The compiler erases types before it decides what to hoist.
      if (n.type.startsWith('TS') && !n.type.endsWith('Expression') && n.type !== 'TSTypeAssertion') return true;
      // A nested snippet is visible throughout its own fragment and nowhere else.
      const local = n.type === 'Fragment' ? snippetNames(n) : [];
      if (local.length > 0) {
        walkEvalScope(n.nodes, visit, new Set([...shadowed, ...local]), new Set());
        return true;
      }
      if (n.type === 'MemberExpression' && !n.computed) names.add(n.property);
      if (n.type === 'Property' && !n.computed && !n.shorthand) names.add(n.key);
      found ||=
        n.type === 'Identifier' &&
        !names.has(n) &&
        !shadowed.has(n.name) &&
        (captured.has(n.name) || (n.name.startsWith('$') && (!RUNE_NAMES.has(n.name) || stores.has(n.name.slice(1)))));
      return false;
    };
    walkEvalScope(snippet, visit, new Set(), new Set());
    return found;
  };
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, snippet] of snippets)
      if (!captured.has(name) && reads(snippet)) {
        captured.add(name);
        grew = true;
      }
  }
  return new Set([...snippets.keys()].filter((name) => !captured.has(name)));
}

/**
 * Local names bound by any non-type-only import specifier (default, named, or namespace),
 * anywhere in a program (correctness/effect-as-onmount). An imported binding is opaque to this
 * analysis — it may be a runes-module state object, a `svelte/reactivity`/`svelte/reactivity/window`
 * constructor or live binding, or anything else carrying hidden reactivity — so member reads on
 * it are folded into `reactiveNames` rather than risk telling someone to replace a live effect
 * with `onMount`.
 */
function collectImportedLocalNames(program: Node, acc: Set<string>): void {
  for (const stmt of program?.body ?? []) {
    if (stmt?.type !== 'ImportDeclaration' || stmt.importKind === 'type') continue;
    for (const s of stmt.specifiers ?? []) {
      if (s?.importKind === 'type' || s?.local?.type !== 'Identifier') continue;
      acc.add(s.local.name);
    }
  }
}

/**
 * Local names declared with a `new …()` initializer (`const x = new Foo()`), anywhere in a
 * program (correctness/effect-as-onmount). A class instance is opaque the same way an import is —
 * it may carry `$state` fields — so it's folded into `reactiveNames` alongside imports.
 * Declarator-init only: `let x; x = new Foo();` is not seen (`VariableDeclarator.init` is unset,
 * and the later `AssignmentExpression` isn't a declarator at all) — a rarer style, left
 * undetected rather than adding an assignment-tracking pass for it.
 */
function collectNewExprLocalNames(program: Node, acc: Set<string>): void {
  walkEstree(program, (n) => {
    if (n.type !== 'VariableDeclarator' || n.id?.type !== 'Identifier' || !n.init) return;
    if (unwrapTs(n.init).type === 'NewExpression') acc.add(n.id.name);
  });
}

/**
 * Top-level locals declared as a plain alias of an imported binding or a `new …()` local
 * (`const p = presenter`, `const p = presenter as Presenter`), to a fixed point so alias chains resolve in any order
 * (correctness/effect-as-onmount). Top level only: names match by text, not scope, so a
 * function-local `const id = presenter` would otherwise mark every `id` in the component reactive.
 * Runs before rune names are added: an alias of a `$state` primitive is a non-reactive snapshot.
 */
function collectAliasLocalNames(program: Node, acc: Set<string>): void {
  const declarators = (program?.body ?? []).flatMap((stmt: Node) => {
    const decl = unwrapExport(stmt);
    return decl?.type === 'VariableDeclaration' ? decl.declarations : [];
  });
  for (let grew = true; grew;) {
    grew = false;
    for (const d of declarators) {
      if (d.id?.type !== 'Identifier' || !d.init || acc.has(d.id.name)) continue;
      const init = unwrapTs(d.init);
      if (init.type === 'Identifier' && acc.has(init.name)) {
        acc.add(d.id.name);
        grew = true;
      }
    }
  }
}

/**
 * Whether an $effect callback body reads a reactive value (correctness/effect-as-onmount, conservative):
 * a reactive name (rune declarator, imported binding, or a local declared with a `new …()`
 * initializer — see `collectImportedLocalNames`/`collectNewExprLocalNames`), a `$`-prefixed
 * store subscription, or any bare-identifier call. Still blind to a reactive value reached only
 * through a plain function call's return value (`const c = createCounter()`) or a
 * prop-drilled/destructured member of one of the above — narrower than "any" reactive read,
 * deliberately: those shapes have no syntactic marker to key off, so treating them as reactive by
 * default would give up detection entirely rather than narrow it.
 */
function bodyReadsReactive(fn: Node, reactiveNames: Set<string>): boolean {
  let reads = false;
  // Dedicated walk (not the generic walkEstree) so a non-computed property NAME
  // (`obj.count`, `{ count: 5 }`) that happens to match a reactive binding isn't
  // misread as a reactive read — only value/computed positions count.
  const visit = (n: Node): void => {
    if (reads || !n) return;
    if (Array.isArray(n)) {
      for (const c of n) visit(c);
      return;
    }
    if (typeof n !== 'object' || typeof n.type !== 'string') return;
    if (n.type === 'Identifier') {
      if (reactiveNames.has(n.name) || (n.name.startsWith('$') && !RUNE_NAMES.has(n.name))) reads = true;
      return;
    }
    if (n.type === 'CallExpression' && n.callee?.type === 'Identifier') {
      reads = true; // bare-identifier call may read reactive state internally
      return;
    }
    if (n.type === 'MemberExpression') {
      visit(n.object);
      if (n.computed) visit(n.property); // `obj[count]` reads count; `obj.count` does not
      return;
    }
    if (n.type === 'Property') {
      if (n.computed) visit(n.key);
      visit(n.value);
      return;
    }
    for (const key of Object.keys(n)) {
      if (!WALK_IGNORED_KEYS.has(key)) visit(n[key]);
    }
  };
  visit(fn.body);
  return reads;
}

/** Empty effect callback body (`() => {}` or no body). */
function bodyIsEmpty(fn: Node): boolean {
  const body = fn?.body;
  if (!body) return true;
  if (body.type === 'BlockStatement') return (body.body ?? []).length === 0;
  return false;
}

/** Attributes whose value navigates/executes — a literal `javascript:` here is an XSS vector (security/javascript-url). */
const URL_ATTRS = ['href', 'src', 'action', 'formaction'];

/** Native checkable input types where bind:value binds the wrong DOM property (correctness/checkable-bind-value). */
const CHECKABLE_INPUT_TYPES = new Set(['checkbox', 'radio']);

/** Recursively collect Security facts: `{@html}` tags and literal `javascript:` URLs (security/raw-html, security/javascript-url). */
function collectSecurityFacts(node: Node, source: string, htmlTags: SourceSpan[], jsUrls: SourceSpan[]): void {
  if (Array.isArray(node)) {
    for (const child of node) collectSecurityFacts(child, source, htmlTags, jsUrls);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'HtmlTag') htmlTags.push({ line: lineOf(source, node.start) });
  // RegularElement = static <a>/<iframe>/…; SvelteElement = <svelte:element this="a" …>.
  if ((node.type === 'RegularElement' || node.type === 'SvelteElement') && Array.isArray(node.attributes)) {
    for (const name of URL_ATTRS) {
      const attr = findAttr(node.attributes, name);
      if (!attr) continue;
      // Fully-literal value only. A dynamic `href={url}` OR a mixed `href="{base}javascript:.."`
      // yields undefined — we can't know the rendered URL statically, so we don't flag it.
      const value = attrTextOf(attr);
      if (value !== undefined && /^\s*javascript:/i.test(value)) {
        jsUrls.push({ line: lineOf(source, attr.start ?? node.start) });
      }
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectSecurityFacts(node[key], source, htmlTags, jsUrls);
  }
}

/**
 * `<input type="checkbox">` / `<input type="radio">` elements carrying a `bind:value`
 * directive (correctness/checkable-bind-value) — bind:value binds the DOM value property,
 * which checkbox/radio interaction never changes, so the bound state silently never updates.
 * Only `RegularElement` (a static `<input>`) is checked, so a dynamic tag via
 * `<svelte:element this="input" …>` is naturally skipped (it is a different node type). A
 * dynamic `type={expr}` makes `attrTextOf` return `undefined`, which is also skipped.
 */
function collectCheckableBindValues(node: Node, source: string, acc: CheckableBindValueFact[]): void {
  if (Array.isArray(node)) {
    for (const child of node) collectCheckableBindValues(child, source, acc);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'RegularElement' && node.name === 'input' && Array.isArray(node.attributes)) {
    const typeAttr = findAttr(node.attributes, 'type');
    const typeValue = typeAttr ? attrTextOf(typeAttr) : undefined;
    if (typeValue && CHECKABLE_INPUT_TYPES.has(typeValue)) {
      const bindValue = node.attributes.find((a: Node) => a?.type === 'BindDirective' && a.name === 'value');
      if (bindValue) {
        acc.push({
          kind: typeValue as 'checkbox' | 'radio',
          line: lineOf(source, bindValue.start ?? node.start)
        });
      }
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectCheckableBindValues(node[key], source, acc);
  }
}

/** What an expression tag is known to render: a literal, or the last of a sequence of numbers (`{2,4}`). */
function literalOfTag(node: Node): string | number | undefined {
  const e = node.expression;
  if (e.type !== 'SequenceExpression') return literalValueOf(e);
  const values: unknown[] = e.expressions.map(literalValueOf);
  const last = values.at(-1);
  return typeof last === 'number' && values.every((v) => typeof v === 'number') ? last : undefined;
}

function collectPatternQuantifiers(node: Node, source: string, acc: PatternQuantifierFact[]): void {
  if (Array.isArray(node)) {
    for (const child of node) collectPatternQuantifiers(child, source, acc);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Component' || (node.type === 'RegularElement' && node.name.toLowerCase() === 'input')) {
    // The props of a component are case-sensitive, unlike the attributes of an element.
    const attr = (name: string) =>
      node.type === 'Component'
        ? node.attributes.find((a: Node) => a.type === 'Attribute' && a.name === name)
        : findAttr(node.attributes, name);
    const parts = attr('pattern')?.value;
    if (Array.isArray(parts) && parts.length > 1) {
      const text = (p: Node) => source.slice(p.start, p.end);
      const rendered = parts.map((p) => (p.type === 'Text' ? p.data : (literalOfTag(p) ?? text(p))));
      const first = parts.find(
        (p, i) =>
          p.type === 'ExpressionTag' &&
          typeof literalOfTag(p) === 'number' &&
          // `{'{'}{6}{'}'}` renders its braces, so the number is where it belongs.
          !/\{(?:\d+,)?$/.test(rendered.slice(0, i).join(''))
      );
      if (first) {
        const type = attr('type');
        acc.push({
          tag: node.name,
          ...(type ? { type: { value: attrTextOf(type) } } : {}),
          written: parts.map(text).join(''),
          rendered: rendered.join(''),
          braces: text(first),
          line: lineOf(source, node.start)
        });
      }
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectPatternQuantifiers(node[key], source, acc);
  }
}

const ENHANCE_NAMES = new Set(['enhance']);
/** `create` of `?/create` and `?/create&id={id}`. */
const NAMED_ACTION = /^\?\/([\w$-]+)(?=&|$)/;

/** The page action an `action` or `formaction` names, or undefined for another address or a computed name. */
function namedAction(attributes: AST.Attribute[], name: string): string | undefined {
  const attr = findAttr(attributes, name);
  const [first, ...rest] = attr ? attrNodes(attr) : [];
  if (first?.type !== 'Text') return undefined;
  const match = NAMED_ACTION.exec(first.data);
  return match && (rest.length === 0 || match[0].length < first.data.length) ? match[1] : undefined;
}

/** Whether an `enhance` callback calls `cancel()` whatever happens, or cannot be read: the form may then be sent elsewhere. */
function mayReplaceSubmit(callback: Node, programs: Node[]): boolean {
  if (!callback) return false;
  let fn: Node = unwrapTs(callback);
  if (fn.type === 'Identifier') {
    const { name } = fn;
    fn = programs
      .flatMap((p) => p.body)
      .flatMap((s: Node) => (s.type === 'VariableDeclaration' ? s.declarations : [s]))
      .find((d: Node) => d.id?.name === name);
    fn = unwrapTs(fn?.init) ?? fn;
  }
  if (!isFunctionNode(fn)) return true;
  const cancels = new Set(['cancel']);
  for (const p of fn.params[0]?.properties ?? []) if (p.key?.name === 'cancel') addBoundNames(p.value, cancels);
  const statements: Node[] = fn.body.type === 'BlockStatement' ? fn.body.body : [{ expression: fn.body }];
  return statements.some(({ expression, argument }) => {
    const call = expression ?? argument;
    const callee = call?.type === 'CallExpression' ? (call.callee.property ?? call.callee) : undefined;
    return cancels.has(callee?.name);
  });
}

/** Whether a control inside a POST form sends that form, and as POST, as far as its attributes tell. */
function postsItsForm(control: Node): boolean {
  // `?` for a computed value, which matches none of the names below.
  const value = (name: string): string | undefined =>
    findAttr(control.attributes, name) && (attrText(control.attributes, name)?.toLowerCase() ?? '?');
  const type = value('type') ?? '';
  return (
    !control.attributes.some((a: Node) => a.type === 'SpreadAttribute') &&
    value('form') === undefined &&
    (value('formmethod') ?? 'post') === 'post' &&
    (control.name === 'button' ? !['button', 'reset', '?'].includes(type) : ['submit', 'image'].includes(type))
  );
}

/**
 * The page actions POST forms and submit buttons point at (correctness/missing-form-action). A form whose submit
 * event other code can take over is left out: a handler, an attachment, or any action except SvelteKit's `enhance`.
 */
function collectFormActions(fragment: Node, programs: Node[], source: string): { name: string; line: number }[] {
  const acc: { name: string; line: number }[] = [];
  if (!source.includes('?/')) return acc;
  const enhance = new Set(programs.flatMap((p) => [...collectNamedImportAliases(p, '$app/forms', ENHANCE_NAMES)]));
  const posts = (form: Node, shadowed: Set<string>): boolean =>
    attrText(form.attributes, 'method')?.toLowerCase() === 'post' &&
    !form.attributes.some(
      (a: Node) =>
        a.type === 'SpreadAttribute' ||
        a.type === 'AttachTag' ||
        (isHandler(a) && /submit$/i.test(a.name)) ||
        (a.type === 'UseDirective' &&
          (!enhance.has(a.name) || shadowed.has(a.name) || mayReplaceSubmit(a.expression, programs)))
    );
  const add = (el: Node, attribute: string) => {
    const name = namedAction(el.attributes, attribute);
    if (name !== undefined) acc.push({ name, line: lineOf(source, el.start) });
  };
  walkScoped(fragment, (n, shadowed) => {
    if (n.type !== 'RegularElement' || n.name !== 'form' || !posts(n, shadowed)) return;
    add(n, 'action');
    walkEstree(n.fragment, (b) => {
      if (b.type === 'RegularElement' && ['button', 'input'].includes(b.name) && postsItsForm(b)) add(b, 'formaction');
    });
  });
  return acc;
}

/** The expressions in a template attribute's or directive's value. */
function valueExpressions(value: Node): Node[] {
  return [value].flat().flatMap((v: Node) => (v?.type === 'ExpressionTag' ? [v.expression] : []));
}

const isHandler = (a: Node): boolean => a.type === 'OnDirective' || (a.type === 'Attribute' && /^on/i.test(a.name));

/** What `node` reads as a value of its own: something tested, compared, iterated, joined to text or rendered. */
function valuesReadBy(node: Node): Node[] {
  switch (node.type) {
    case 'UnaryExpression':
      return ['typeof', 'void', 'delete'].includes(node.operator) ? [] : [node.argument];
    case 'BinaryExpression':
      return [node.left, node.right];
    case 'LogicalExpression':
      return [node.left];
    case 'ConditionalExpression':
    case 'IfStatement':
    case 'WhileStatement':
    case 'DoWhileStatement':
    case 'ForStatement':
    case 'IfBlock':
      return [node.test];
    case 'TemplateLiteral':
      return node.expressions;
    case 'MemberExpression':
      if (node.computed) return [node.object, node.property];
      return ['call', 'apply', 'bind'].includes(node.property.name) ? [] : [node.object];
    case 'SpreadElement':
      return [node.argument];
    case 'ForOfStatement':
    case 'ForInStatement':
      return [node.right];
    case 'SwitchStatement':
      return [node.discriminant];
    case 'EachBlock':
    case 'KeyBlock':
    case 'HtmlTag':
    case 'ClassDirective':
      return [node.expression];
    case 'StyleDirective':
      return valueExpressions(node.value);
    case 'Fragment':
      return valueExpressions(node.nodes);
  }
  if (!Array.isArray(node.attributes)) return [];
  // A component and a custom element can take a function as a property; text around it makes it a string.
  const takesFunctions = node.type !== 'SvelteElement' && (node.type !== 'RegularElement' || isCustomElement(node));
  return node.attributes.flatMap((a: Node) =>
    a.type !== 'Attribute' || isHandler(a) || (takesFunctions && !(a.value.length > 1)) ? [] : valueExpressions(a.value)
  );
}

/** The nodes a function's own `return`s, or its expression body, can evaluate to. */
function returnedBy(fn: Node): Node[] {
  if (fn.body.type !== 'BlockStatement') return resultsOf(fn.body);
  const results: Node[] = [];
  walkEvalScope(fn.body, (n) => {
    if (n.type === 'ReturnStatement' && n.argument) results.push(...resultsOf(n.argument));
    return undefined;
  });
  return results;
}

/**
 * Whether `arg` is a function written to compute a value: it takes nothing, returns something that is not a function,
 * and sets nothing outside itself, which `$derived.by` would refuse.
 */
function computesValue(arg: Node): boolean {
  const fn: Node = unwrapTs(arg);
  if (!isFunctionNode(fn) || fn.params.length > 0 || fn.async || fn.generator) return false;
  const results = returnedBy(fn);
  // What each local was read from, so that a write through an alias counts as one to the original.
  const readFrom = new Map<string, string>();
  walkEstree(fn.body, (n) => {
    const from = n.type === 'VariableDeclarator' ? rootObjectName(n.init) : undefined;
    if (!from) return;
    const names = new Set<string>();
    addBoundNames(n.id, names);
    for (const name of names) readFrom.set(name, from);
  });
  const original = (name: string): string => {
    for (let i = readFrom.size; i > 0; i--) name = readFrom.get(name) ?? name;
    return name;
  };
  let setsOutside = false;
  walkScoped(fn.body, (n, shadowed) => {
    const written = new Set<string>();
    addReassigned(n, written);
    for (const m of writtenMembers(n)) written.add(original(rootObjectName(m) ?? ''));
    written.delete('');
    setsOutside ||= [...written].some((name) => !shadowed.has(name));
  });
  return !setsOutside && results.some((n) => n.operator !== 'void') && !results.some(isFunctionNode);
}

/**
 * Top-level `const x = $derived(() => …)` whose result the component uses (correctness/derived-function). One that
 * is only handed on, or only run for its effect, was meant as a function and is left out.
 */
function collectDerivedFunctions(
  program: Node,
  fragment: Node,
  source: string
): NonNullable<ComponentFacts['derivedFunctions']> {
  const declared = new Map<string, { start: number; deep?: true }>();
  for (const stmt of program.body) {
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations) {
      const init = unwrapTs(d.init);
      if (d.id.type !== 'Identifier' || init?.type !== 'CallExpression') continue;
      const callee: Node = init.callee;
      const deep = callee.property?.name === 'deep';
      if (!isDerivedDeclaration(init) || !(deep || callee.type === 'Identifier')) continue;
      if (computesValue(init.arguments[0]))
        declared.set(d.id.name, { start: d.start, ...(deep ? { deep: true } : {}) });
    }
  }
  if (declared.size === 0) return [];
  const called = new Set<string>();
  const readAt = new Map<string, number>();
  const assigned = new Set<string>();
  const dropped = new Set<Node>();
  /** The call a statement or an event handler makes without looking at what it returns. */
  const drop = (expr: Node): void => {
    for (const e of resultsOf(expr))
      if (['AwaitExpression', 'UnaryExpression', 'ChainExpression'].includes(e.type)) drop(e.argument ?? e.expression);
      else dropped.add(e);
  };
  for (const root of [program, fragment])
    walkBound(root, (n, shadowed, outer) => {
      // The list of an `{#each}` is read outside the block, where the names of its items are not bound yet.
      const hidden = n.type === 'EachBlock' ? outer : shadowed;
      const ours = (e: Node): string | undefined =>
        e?.type === 'Identifier' && declared.has(e.name) && !hidden.has(e.name) ? e.name : undefined;
      if (n.type === 'ExpressionStatement') drop(n.expression);
      else if (isHandler(n))
        for (const e of n.type === 'OnDirective' ? [n.expression] : valueExpressions(n.value))
          if (isFunctionNode(e)) for (const r of returnedBy(e)) drop(r);
      if (n.type === 'CallExpression' && !dropped.has(n)) called.add(ours(unwrapTs(n.callee)) ?? '');
      for (const e of valuesReadBy(n).flatMap(resultsOf)) {
        const name = ours(e);
        if (name) readAt.set(name, Math.min(e.start, readAt.get(name) ?? Infinity));
      }
      const targets = new Set<string>();
      addReassigned(n, targets);
      for (const t of targets) if (!shadowed.has(t)) assigned.add(t);
    });
  return [...declared].flatMap(([name, { start, ...rune }]) => {
    const at = readAt.get(name);
    if (assigned.has(name) || (at === undefined && !called.has(name))) return [];
    const valueLine = at === undefined ? {} : { valueLine: lineOf(source, at) };
    return [{ name, line: lineOf(source, start), ...valueLine, ...rune }];
  });
}

const PAGE_NAMES = new Set(['page']);
const PAGE_KEYS = new Set(['params']);
const NAVIGATION_HOOKS = new Set(['afterNavigate', 'beforeNavigate', 'onNavigate']);

/**
 * Top-level names computed from `page.params` once (correctness/stale-page-params). One the component sets again, or
 * whose parameter it also reads in `$derived`, `$effect`, `$:` or a navigation hook, keeps its first value on purpose. Nobody navigates
 * from one token to another, so a parameter named after one is left out.
 */
function collectPageParamReads(
  program: Node,
  scripts: Node[],
  fragment: Node,
  source: string
): NonNullable<ComponentFacts['pageParamReads']> {
  const pages = new Set<string>();
  for (const script of scripts) {
    for (const name of collectNamedImportAliases(script, '$app/state', PAGE_NAMES)) pages.add(name);
    for (const name of collectNamedImportAliases(script, '$app/stores', PAGE_NAMES)) pages.add(`$${name}`);
  }
  if (pages.size === 0) return [];
  const isPage = (n: Node, shadow: Set<string>): boolean => {
    const e: Node = unwrapTs(n);
    return e?.type === 'Identifier' && pages.has(e.name) && !shadow.has(e.name);
  };
  const isParams = (n: Node, shadow: Set<string>): boolean => {
    const e: Node = unwrapTs(n);
    return e?.type === 'MemberExpression' && !e.computed && PAGE_KEYS.has(e.property.name) && isPage(e.object, shadow);
  };
  /** The parameters `root` reads, `undefined` standing for all of them; without `deep`, only those read as it is evaluated. */
  const paramsIn = (root: Node, deep: boolean, shadowed = new Set<string>()): Set<string | undefined> => {
    const read = new Set<string | undefined>();
    const named = new Set<Node>();
    const visit = (n: Node, shadow: Set<string>) => {
      if (n.type === 'MemberExpression' && !n.computed && isParams(n.object, shadow)) {
        read.add(n.property.name);
        named.add(unwrapTs(n.object));
      } else if (isParams(n, shadow) && !named.has(n)) read.add(undefined);
      return undefined;
    };
    if (deep) walkScoped(root, visit, shadowed);
    else walkEvalScope(root, visit);
    return read;
  };
  // A legacy `$:` runs again for `$page` of `$app/stores`, not for `page` of `$app/state`.
  const unseenByLabel = [...pages].filter((name) => !name.startsWith('$'));
  const followed = new Set<string | undefined>();
  const assigned = new Set<string>();
  const hooks = collectNamedImportAliases(program, '$app/navigation', NAVIGATION_HOOKS);
  const runsAgain = (n: Node): boolean =>
    isDerivedDeclaration(n) ||
    isEffectCall(n) ||
    (n.type === 'LabeledStatement' && n.label.name === '$') ||
    (n.type === 'CallExpression' && hooks.has(n.callee.name));
  for (const root of [program, fragment].filter(Boolean))
    walkScoped(root, (n, shadow) => {
      if (runsAgain(n)) {
        const hidden = n.type === 'LabeledStatement' ? new Set([...shadow, ...unseenByLabel]) : shadow;
        for (const param of paramsIn(n, true, hidden)) followed.add(param);
      }
      // `page.subscribe(…)` hands the page to its callback under another name.
      const store = n.type === 'CallExpression' && n.callee.property?.name === 'subscribe' && n.callee.object;
      if (store && store.type === 'Identifier' && pages.has(`$${store.name}`)) followed.add(undefined);
      const targets = new Set<string>();
      addReassigned(n, targets);
      if (n.type === 'BindDirective') targets.add(rootObjectName(n.expression) ?? '');
      for (const name of targets) if (!shadow.has(name)) assigned.add(name);
    });
  const out: NonNullable<ComponentFacts['pageParamReads']> = [];
  for (const stmt of program.body) {
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations) {
      const init: Node = unwrapTs(d.init);
      if (!init || (init.type === 'CallExpression' && RUNE_NAMES.has(rootObjectName(init.callee) ?? ''))) continue;
      const params = paramsIn(init, false);
      if (isPage(init, new Set()) && d.id.type === 'ObjectPattern')
        for (const p of d.id.properties) if (PAGE_KEYS.has(p.key?.name)) params.add(undefined);
      if (isParams(init, new Set()) && d.id.type === 'ObjectPattern') {
        params.delete(undefined);
        for (const p of d.id.properties) params.add(p.type === 'Property' && !p.computed ? p.key.name : undefined);
      }
      const stale = [...params].filter((p) => !followed.has(p) && !followed.has(undefined) && !/token/i.test(p ?? ''));
      const names = new Set<string>();
      addBoundNames(d.id, names);
      if (stale.length === 0 || [...names].some((name) => assigned.has(name))) continue;
      const param = stale.length === 1 ? stale[0] : undefined;
      out.push({ name: [...names].join(', '), ...(param ? { param } : {}), line: lineOf(source, d.start) });
    }
  }
  return out;
}

/** Whether `fragment` renders the component's children inside a `{#key}`. */
function rendersChildrenInKey(fragment: Node): boolean {
  let found = false;
  walkEstree(fragment, (n) => {
    if (n.type !== 'KeyBlock') return;
    walkEstree(n.fragment, (inner) => {
      const callee: Node =
        inner.type === 'RenderTag' ? (inner.expression.expression ?? inner.expression).callee : undefined;
      found ||= inner.type === 'SlotElement' || (callee?.property ?? callee)?.name === 'children';
    });
  });
  return found;
}

/** An attribute's literal text (`''` for a bare one), or that it takes an expression to know. */
function classifyAttrValue(attr: AST.Attribute): { literal: string } | { expression: true } {
  const literal = attrLiteral(attr);
  return literal === undefined ? { expression: true } : { literal };
}

/**
 * Every element, namespace-tracked: `inSvg` is set on `<svg>` and everything under it, and cleared
 * again under `<foreignObject>`; a component declaring `<svelte:options namespace="svg" />` starts
 * inside SVG, since a `<g>`-root partial has no `<svg>` of its own. `<svelte:element this="…">` is
 * skipped — the tag is dynamic, so neither its name nor its namespace is known — and its subtree
 * keeps the surrounding namespace. Compared lowercased throughout — the AST keeps source spelling,
 * HTML does not.
 */
// Constructs whose rendering position is not lexical: the parent chain breaks here
// (permitted-contents never judges across). Those that can render content in place also make the
// enclosing element's `:has` subtree unknowable; a snippet declaration and `<svelte:head>`
// render nothing lexically, so they break the chain silently.
const CHAIN_BREAKS = new Set([
  'Component',
  'SvelteComponent',
  'SvelteSelf',
  'SvelteElement',
  'SlotElement',
  'RenderTag',
  'HtmlTag',
  'SnippetBlock',
  'SvelteHead'
]);
const SILENT_BREAKS = new Set(['SnippetBlock', 'SvelteHead']);

function collectElements(
  node: Node,
  source: string,
  acc: ElementFact[],
  inSvg: boolean,
  parent?: number,
  viaBlock = false
): void {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, source, acc, inSvg, parent, viaBlock);
    return;
  }
  if (!node || typeof node !== 'object') return;
  let next = inSvg;
  let nextParent = parent;
  // Anything between two elements but a plain fragment may not render, or may render more than once.
  let nextViaBlock = viaBlock || (typeof node.type === 'string' && node.type !== 'Fragment');
  if (typeof node.type === 'string' && CHAIN_BREAKS.has(node.type)) {
    if (parent !== undefined && !SILENT_BREAKS.has(node.type)) acc[parent]!.unknownContent = true;
    nextParent = undefined;
  } else if (node.type === 'RegularElement' && typeof node.name === 'string' && Array.isArray(node.attributes)) {
    const tag = node.name.toLowerCase();
    // The `<svg>` element is itself in the SVG namespace, so it is flagged along with its subtree;
    // `<foreignObject>` is too, and only its children return to HTML.
    const self = inSvg || tag === 'svg';
    const hasSpread = node.attributes.some((a: Node) => a?.type === 'SpreadAttribute');
    acc.push({
      tag,
      line: lineOf(source, node.start),
      attrs: node.attributes
        .filter((a: Node) => a?.type === 'Attribute' && typeof a.name === 'string')
        .map((a: Node) => {
          // Not attrTextOf, which leaves out a blank literal (`title=""`) as it does an expression.
          const value = attrLiteral(a);
          return {
            name: String(a.name).toLowerCase(),
            line: lineOf(source, a.start ?? node.start),
            ...(value !== undefined ? { value } : {})
          };
        }),
      ...(self ? { inSvg: true as const } : {}),
      ...(parent !== undefined ? { parent } : {}),
      ...(parent !== undefined && viaBlock ? { viaBlock: true as const } : {}),
      ...(hasSpread ? { hasSpread: true as const } : {})
    });
    nextViaBlock = false;
    // A custom element or unknown tag renders its light DOM wherever its definition puts it, so
    // the chain breaks (and the enclosing subtree is unknowable) exactly as at a component tag.
    if (tag.includes('-') || !KNOWN_TAGS.has(tag)) {
      if (parent !== undefined) acc[parent]!.unknownContent = true;
      nextParent = undefined;
    } else nextParent = acc.length - 1;
    if (tag === 'svg') next = true;
    else if (tag === 'foreignobject') next = false;
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectElements(node[key], source, acc, next, nextParent, nextViaBlock);
  }
}

/**
 * Elements carrying a `role` and/or `aria-*` attribute(s) (a11y ARIA rules). Only
 * `RegularElement` is checked, so `<svelte:element this="div" role="…">` is out of static reach —
 * same convention as `collectCheckableBindValues`/`collectHrefLinks`.
 */
/** HTML-AAM: a `<select>` is a combobox unless `multiple` or a display `size` above 1 makes it a listbox. */
function selectNativeRole(attributes: Node[]): 'combobox' | 'listbox' | undefined {
  if (findAttr(attributes, 'multiple') !== undefined) return 'listbox';
  const size = findAttr(attributes, 'size');
  if (size === undefined) return 'combobox';
  const v = attrValueOf(size);
  if (v !== 'static') return undefined;
  return Number(attrTextOf(size)) > 1 ? 'listbox' : 'combobox';
}

/** svelte-dnd-action's zone actions, which set `role="listitem"` on each child element at runtime. */
const DND_ZONE_ACTIONS = new Set(['dndzone', 'dragHandleZone']);

/** A zone action unless its options' final say on `autoAriaDisabled` is a literal `true`, which turns the item roles off. */
function isDndZone(a: Node): boolean {
  if (a?.type !== 'UseDirective' || !DND_ZONE_ACTIONS.has(a.name)) return false;
  const opts = unwrapTs(a.expression);
  if (opts?.type !== 'ObjectExpression') return true;
  // A non-literal computed key is unknown, so it may be `autoAriaDisabled`.
  const keyOf = (p: Node): string | undefined =>
    p.computed ? (p.key?.type === 'Literal' ? String(p.key.value) : undefined) : String(p.key?.name ?? p.key?.value);
  // A later spread or unknown key may override the key, so only the last such entry decides.
  const last = opts.properties
    .filter(
      (p: Node) =>
        p.type === 'SpreadElement' ||
        (p.type === 'Property' && (keyOf(p) === undefined || keyOf(p) === 'autoAriaDisabled'))
    )
    .at(-1);
  return !(
    last?.type === 'Property' &&
    keyOf(last) === 'autoAriaDisabled' &&
    last.value?.type === 'Literal' &&
    last.value.value === true
  );
}

function collectAriaElements(
  node: Node,
  source: string,
  acc: AriaElementFact[],
  parentIsDndZone = false,
  parentTag?: string
): void {
  if (Array.isArray(node)) {
    for (const child of node) collectAriaElements(child, source, acc, parentIsDndZone, parentTag);
    return;
  }
  if (!node || typeof node !== 'object') return;
  let inDndZone = parentIsDndZone;
  let nextParentTag = typeof node.type === 'string' && CHAIN_BREAKS.has(node.type) ? undefined : parentTag;
  if (
    typeof node.type === 'string' &&
    (node.type.endsWith('Element') || node.type === 'Component' || node.type.startsWith('Svelte')) &&
    // `<svelte:boundary>` renders no element, so a zone's items may sit inside one.
    node.type !== 'SvelteBoundary'
  ) {
    inDndZone = Array.isArray(node.attributes) && node.attributes.some(isDndZone);
  }
  if (node.type === 'RegularElement' && typeof node.name === 'string') {
    nextParentTag = isCustomElement(node) ? undefined : node.name.toLowerCase();
  }
  if (node.type === 'RegularElement' && Array.isArray(node.attributes)) {
    // HTML attribute names are case-insensitive, so `ARIA-LABEL` and `ROLE` become `aria-label` and
    // `role` during HTML parsing — but the **Svelte AST keeps the source spelling**, which is why
    // the normalisation has to happen here rather than being inherited. Svelte's own compiler
    // judges them lowercased, so matching the source casing would let a typo like `ARIA-LABLE` slip
    // past this rule while the build warned about it. The name is reported lowercased, as the
    // compiler reports it.
    const roleAttr = findAttr(node.attributes, 'role');
    const ariaAttrs = node.attributes.filter(
      (a: Node) => a?.type === 'Attribute' && typeof a.name === 'string' && a.name.toLowerCase().startsWith('aria-')
    );
    if (roleAttr || ariaAttrs.length > 0) {
      // Tag names, like the attribute names above, keep their source spelling in the Svelte AST —
      // normalize so spec lookups (HTML tag matching is case-insensitive) and the input/select
      // special-casing don't silently miss a mixed-case tag like `<dIv>` or `<inPUT>`.
      const tag = node.name.toLowerCase();
      const inputType = tag === 'input' ? attrText(node.attributes, 'type') : undefined;
      const hasList = tag === 'input' && findAttr(node.attributes, 'list') !== undefined;
      const selectKind = tag === 'select' ? selectNativeRole(node.attributes) : undefined;
      const hasSpread = node.attributes.some((a: Node) => a?.type === 'SpreadAttribute');
      const hasAction = parentIsDndZone || node.attributes.some((a: Node) => a?.type === 'UseDirective');
      acc.push({
        tag,
        line: lineOf(source, node.start),
        ...(roleAttr ? { role: classifyAttrValue(roleAttr) } : {}),
        ...(hasAction ? { hasAction: true as const } : {}),
        ...(inputType !== undefined ? { inputType: inputType.toLowerCase() } : {}),
        ...(hasList ? { hasList: true as const } : {}),
        ...(selectKind ? { selectKind } : {}),
        ...(hasSpread ? { hasSpread: true as const } : {}),
        ...(parentTag !== undefined ? { parentTag } : {}),
        aria: ariaAttrs.map((a: Node) => ({
          name: String(a.name).toLowerCase(),
          line: lineOf(source, a.start ?? node.start),
          ...classifyAttrValue(a)
        }))
      });
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectAriaElements(node[key], source, acc, inDndZone, nextParentTag);
  }
}

/** This element's `Attribute` nodes (directives/spreads excluded) as `isInteractiveElement`'s
 *  input shape. */
function elementAttrs(attributes: Node[]): ElementAttr[] {
  return attributes
    .filter((a: Node) => a?.type === 'Attribute' && typeof a.name === 'string')
    // Lowercased for the same reason `findAttr` matches case-insensitively: `ROLE` and `TABINDEX`
    // are the same attributes as `role` and `tabindex` once the document is parsed.
    .map((a: Node) => ({ name: String(a.name).toLowerCase(), ...classifyAttrValue(a) }));
}

/**
 * Interactive elements nested inside another interactive container (a11y/interactive-nesting).
 * Only `RegularElement` is checked, so `<svelte:element this="button">` is out of static reach
 * — same convention as `collectAriaElements`. `stack` tracks the enclosing containers
 * (`isInteractiveContainer`); any interactive element entering while it is non-empty records
 * one fact at the descendant's line, keyed to the nearest enclosing container.
 */
/** The literal role that made an element a container, for the finding's message. */
function containerRoleOf(attrs: ElementAttr[]): string | undefined {
  const role = attrs.find((a) => a.name === 'role')?.literal;
  return role ? resolveRole(splitTokens(role)) : undefined;
}

function collectInteractiveNestings(
  node: Node,
  source: string,
  acc: InteractiveNestingFact[],
  stack: { tag: string; role?: string }[]
): void {
  if (Array.isArray(node)) {
    for (const child of node) collectInteractiveNestings(child, source, acc, stack);
    return;
  }
  if (!node || typeof node !== 'object') return;
  // A snippet's body renders at its {@render} site, not here — walk it with a fresh stack so
  // a snippet declared inside a <button>/<a> is not reported as nested at the declaration.
  if (node.type === 'SnippetBlock') {
    for (const key of CHILD_NODE_KEYS) {
      if (key in node) collectInteractiveNestings(node[key], source, acc, []);
    }
    return;
  }
  let opened = false;
  if (node.type === 'RegularElement' && Array.isArray(node.attributes)) {
    const attrs = elementAttrs(node.attributes);
    if (stack.length > 0 && isInteractiveElement(node.name, attrs)) {
      const container = stack[stack.length - 1]!;
      acc.push({
        containerTag: container.tag,
        ...(container.role ? { containerRole: container.role } : {}),
        descendantTag: node.name,
        line: lineOf(source, node.start)
      });
    }
    if (isInteractiveContainer(node.name, attrs)) {
      // A `<div role="button">` reads as an anonymous div in a finding unless the role is carried.
      const role = node.name === 'button' || node.name === 'a' ? undefined : containerRoleOf(attrs);
      stack.push({ tag: node.name, ...(role ? { role } : {}) });
      opened = true;
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectInteractiveNestings(node[key], source, acc, stack);
  }
  if (opened) stack.pop();
}

/** Tags on which a `disabled` attribute actually removes focusability (it does nothing on `<a>`). */
const DISABLEABLE_TAGS = new Set(['button', 'input', 'select', 'textarea']);

/**
 * Keyboard-focusable elements hidden by a literal `aria-hidden="true"` (a11y/aria-hidden-focus).
 * Same conventions as `collectInteractiveNestings`: only `RegularElement`, snippet bodies walk
 * with a fresh stack (they render at their `{@render}` site), and an expression `aria-hidden`
 * is unknowable — a toggled `aria-hidden={...}` never opens a container. Exempt as not
 * focusable: a `tabindex` that is negative (the documented remediation) or an expression (it
 * may resolve to -1), a `disabled` form control, and anything at or under an `inert` or
 * `hidden` element — an inert subtree leaves the tab order and a hidden one does not render,
 * so both carry down the walk as `unfocusable`.
 */
function collectAriaHiddenFocusables(
  node: Node,
  source: string,
  acc: AriaHiddenFocusFact[],
  stack: string[],
  unfocusable = false
): void {
  if (Array.isArray(node)) {
    for (const child of node) collectAriaHiddenFocusables(child, source, acc, stack, unfocusable);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'SnippetBlock') {
    for (const key of CHILD_NODE_KEYS) {
      if (key in node) collectAriaHiddenFocusables(node[key], source, acc, []);
    }
    return;
  }
  let opened = false;
  if (node.type === 'RegularElement' && Array.isArray(node.attributes)) {
    const attrs = elementAttrs(node.attributes);
    if (attrs.some((a) => a.name === 'inert' || a.name === 'hidden')) unfocusable = true;
    const hiddenSelf =
      attrs
        .find((a) => a.name === 'aria-hidden')
        ?.literal?.trim()
        .toLowerCase() === 'true';
    const tabindexAttr = attrs.find((a) => a.name === 'tabindex');
    const tabindex = literalTabindexValue(tabindexAttr?.literal);
    // An expression tabindex may resolve to -1 (unknowable); an invalid literal is ignored by
    // browsers, so it neither exempts a native control nor grants focus — isInteractiveElement
    // already treats it as absent.
    const tabindexExempts = tabindexAttr !== undefined && tabindexAttr.literal === undefined;
    const focusable =
      !unfocusable &&
      !tabindexExempts &&
      !(tabindex !== undefined && tabindex < 0) &&
      !(DISABLEABLE_TAGS.has(node.name) && attrs.some((a) => a.name === 'disabled')) &&
      isInteractiveElement(node.name, attrs);
    if (focusable && (hiddenSelf || stack.length > 0)) {
      acc.push({
        tag: node.name,
        ...(hiddenSelf ? {} : { containerTag: stack[stack.length - 1]! }),
        line: lineOf(source, node.start)
      });
    }
    if (hiddenSelf) {
      stack.push(node.name);
      opened = true;
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectAriaHiddenFocusables(node[key], source, acc, stack, unfocusable);
  }
  if (opened) stack.pop();
}

/** `aria-label`/`aria-labelledby`/`title` present on this element: a literal non-empty value,
 *  or any expression (its rendered value is unknowable, but its *presence* is enough to name
 *  the element — a11y/accessible-name treats an expression name source as present). */
/** An attribute present with a non-blank literal, or with an expression whose value is unknowable
 *  and so must be assumed to carry one. */
function hasNamingValue(attributes: Node[], name: string): boolean {
  const attr = findAttr(attributes, name);
  if (!attr) return false;
  const v = classifyAttrValue(attr);
  return 'expression' in v || v.literal.trim().length > 0;
}

function hasNamingAttr(attributes: Node[]): boolean {
  return ['aria-label', 'aria-labelledby', 'title'].some((name) => hasNamingValue(attributes, name));
}

/** A custom element may be form-associated and its shadow root may supply content; a namespaced tag
 *  (`<enhanced:img>`) is rewritten by a preprocessor into markup not visible here. Treated as
 *  unknowable by both a11y scanners. */
function isCustomElement(node: Node): boolean {
  if (node.type !== 'RegularElement' || typeof node.name !== 'string') return false;
  const tag = node.name.toLowerCase();
  return tag.includes('-') || !KNOWN_TAGS.has(tag);
}

/** Named/unknowable verdict for a candidate interactive element's descendant subtree
 *  (a11y/accessible-name). `named`: a non-whitespace text descendant, or a descendant `img`
 *  with a non-empty literal `alt`. `unknowable`: an expression-tag, `Component`, `{@render}`,
 *  or `{@html}` anywhere below — content the rule cannot statically resolve, so the element is
 *  skipped rather than risk a false positive. */
type AccessibleNameScan = { named: boolean; unknowable: boolean };
function scanAccessibleNameSubtree(node: Node, skip?: Node): AccessibleNameScan {
  if (Array.isArray(node)) {
    const acc = { named: false, unknowable: false };
    for (const child of node) {
      const r = scanAccessibleNameSubtree(child, skip);
      acc.named ||= r.named;
      acc.unknowable ||= r.unknowable;
    }
    return acc;
  }
  if (!node || typeof node !== 'object') return { named: false, unknowable: false };
  // HTML-AAM: when a label encapsulates its control, the control's own subtree is not part of the
  // label's text.
  if (skip !== undefined && node === skip) return { named: false, unknowable: false };
  // A snippet's body renders at its {@render} site — its text cannot name this element.
  if (node.type === 'SnippetBlock') return { named: false, unknowable: false };
  if (node.type === 'Text') return { named: String(node.data ?? '').trim().length > 0, unknowable: false };
  if (
    node.type === 'ExpressionTag' ||
    node.type === 'RenderTag' ||
    node.type === 'HtmlTag' ||
    node.type === 'SlotElement' ||
    node.type === 'SvelteFragment' ||
    COMPONENT_LIKE_TYPES.has(node.type) ||
    isCustomElement(node) ||
    // A customizable select clones the chosen <option>'s content into it at runtime.
    (node.type === 'RegularElement' && String(node.name).toLowerCase() === 'selectedcontent')
  ) {
    return { named: false, unknowable: true };
  }
  if (node.type === 'RegularElement' && node.name === 'img' && Array.isArray(node.attributes)) {
    if (hasNamingValue(node.attributes, 'alt')) return { named: true, unknowable: false };
  }
  const acc = { named: false, unknowable: false };
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) {
      const r = scanAccessibleNameSubtree(node[key], skip);
      acc.named ||= r.named;
      acc.unknowable ||= r.unknowable;
    }
  }
  return acc;
}

/** Which accessible-name target `node` is, or undefined if it isn't one (a11y/accessible-name).
 *  `a` needs a literal `href` (an expression href is unknowable whether the anchor even renders
 *  as a link, matching the `isInteractiveContainer` convention above); `input` needs a literal
 *  `type="image"`. */
function accessibleNameTarget(node: Node): 'button' | 'a' | 'input' | undefined {
  if (node.name === 'button') return 'button';
  if (node.name === 'a') return attrText(node.attributes, 'href') !== undefined ? 'a' : undefined;
  if (node.name === 'input') {
    const type = attrText(node.attributes, 'type');
    return type?.toLowerCase() === 'image' ? 'input' : undefined;
  }
  return undefined;
}

/** The first labelable descendant of a `<label>` — the only control an implicit association
 *  reaches, so a second control inside the same label is not named by it. */
function firstLabelableDescendant(node: Node): Node | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = firstLabelableDescendant(child);
      if (hit) return hit;
    }
    return undefined;
  }
  if (!node || typeof node !== 'object') return undefined;
  if (node.type === 'SnippetBlock') return undefined;
  if (node.type === 'RegularElement' && isLabelableDescendant(node)) return node;
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) {
      const hit = firstLabelableDescendant(node[key]);
      if (hit) return hit;
    }
  }
  return undefined;
}

/**
 * What each `<label>` in the file names: the literal `for` it points at, and the one control it
 * encapsulates. HTML-AAM gives `button` and `input type="image"` this step ahead of their own
 * subtree, so a label that contributes a name — or content this analysis cannot read — takes the
 * element out of `a11y/accessible-name`'s reach. A label that is itself provably empty does not:
 * the control stays unnamed and is still reported.
 */
function collectLabelTargets(node: Node, acc: { ids: Set<string>; nodes: Set<Node> }): void {
  if (Array.isArray(node)) {
    for (const child of node) collectLabelTargets(child, acc);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'RegularElement' && node.name === 'label' && Array.isArray(node.attributes)) {
    const wrapped = firstLabelableDescendant(node);
    const scan = scanAccessibleNameSubtree(node, wrapped);
    if (scan.named || scan.unknowable) {
      const forId = attrText(node.attributes, 'for');
      // Browsers match `for` to an `id` exactly; an empty `id` gives an element no ID.
      if (forId) acc.ids.add(forId);
      if (wrapped) acc.nodes.add(wrapped);
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectLabelTargets(node[key], acc);
  }
}

/**
 * `button`/`a href`/`input type="image"` elements with no computable accessible name
 * (a11y/accessible-name). A spread attribute on the element itself makes its rendered
 * attributes unknowable, so the element is skipped entirely rather than risk a false positive.
 *
 * `labels` carries the two `<label>` name routes, which `<a>` does not have.
 */
function collectUnnamedInteractive(
  node: Node,
  source: string,
  acc: UnnamedInteractiveFact[],
  labels: { ids: Set<string>; nodes: Set<Node> }
): void {
  if (Array.isArray(node)) {
    for (const child of node) collectUnnamedInteractive(child, source, acc, labels);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'RegularElement' && Array.isArray(node.attributes)) {
    const target = accessibleNameTarget(node);
    const hasSpread = node.attributes.some((a: Node) => a?.type === 'SpreadAttribute');
    const id = attrText(node.attributes, 'id');
    const namedByLabel = target !== 'a' && (labels.nodes.has(node) || (id !== undefined && labels.ids.has(id)));
    if (target && !hasSpread && !namedByLabel) {
      if (target === 'input') {
        if (!hasNamingAttr(node.attributes) && !hasNamingValue(node.attributes, 'alt')) {
          acc.push({ tag: node.name, line: lineOf(source, node.start) });
        }
      } else {
        const scan = scanAccessibleNameSubtree(node);
        if (!hasNamingAttr(node.attributes) && !scan.named && !scan.unknowable) {
          acc.push({ tag: node.name, line: lineOf(source, node.start) });
        }
      }
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectUnnamedInteractive(node[key], source, acc, labels);
  }
}

/** Whether `node` is a labelable element that associates a `<label>` by wrapping it
 *  (a11y/label-has-control): `input` (unless its literal `type` is `hidden`), `select`,
 *  `textarea`, `button`, `meter`, `output`, `progress`. */
const LABELABLE_TAGS = new Set(['input', 'select', 'textarea', 'button', 'meter', 'output', 'progress']);
function isLabelableDescendant(node: Node): boolean {
  if (node.type !== 'RegularElement' || !LABELABLE_TAGS.has(node.name)) return false;
  if (node.name !== 'input') return true;
  return attrText(node.attributes ?? [], 'type')?.toLowerCase() !== 'hidden';
}

/** Wrapped-control/unknowable verdict for a `<label>`'s subtree (a11y/label-has-control).
 *  `hasControl`: a descendant labelable element. `unknowable`: an expression-tag, `Component`,
 *  `{@render}`, or `{@html}` anywhere below — content the rule cannot statically resolve, so
 *  the label is skipped rather than risk a false positive. */
type LabelScan = { hasControl: boolean; unknowable: boolean };
function scanLabelSubtree(node: Node): LabelScan {
  if (Array.isArray(node)) {
    const acc = { hasControl: false, unknowable: false };
    for (const child of node) {
      const r = scanLabelSubtree(child);
      acc.hasControl ||= r.hasControl;
      acc.unknowable ||= r.unknowable;
    }
    return acc;
  }
  if (!node || typeof node !== 'object') return { hasControl: false, unknowable: false };
  // A snippet's body renders at its {@render} site — a control declared in it is not wrapped.
  if (node.type === 'SnippetBlock') return { hasControl: false, unknowable: false };
  if (
    node.type === 'ExpressionTag' ||
    node.type === 'RenderTag' ||
    node.type === 'HtmlTag' ||
    node.type === 'SlotElement' ||
    node.type === 'SvelteFragment' ||
    COMPONENT_LIKE_TYPES.has(node.type) ||
    isCustomElement(node)
  ) {
    return { hasControl: false, unknowable: true };
  }
  if (isLabelableDescendant(node)) return { hasControl: true, unknowable: false };
  const acc = { hasControl: false, unknowable: false };
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) {
      const r = scanLabelSubtree(node[key]);
      acc.hasControl ||= r.hasControl;
      acc.unknowable ||= r.unknowable;
    }
  }
  return acc;
}

/**
 * `<label>` elements with neither a `for` attribute (literal or expression — its presence is
 * enough) nor a wrapped labelable descendant (a11y/label-has-control). A spread attribute may
 * supply `for`, so it is treated the same as an explicit one.
 */
function collectUnassociatedLabels(node: Node, source: string, acc: { line: number }[]): void {
  if (Array.isArray(node)) {
    for (const child of node) collectUnassociatedLabels(child, source, acc);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'RegularElement' && node.name === 'label' && Array.isArray(node.attributes)) {
    const hasFor = findAttr(node.attributes, 'for') !== undefined;
    const hasSpread = node.attributes.some((a: Node) => a?.type === 'SpreadAttribute');
    if (!hasFor && !hasSpread) {
      const scan = scanLabelSubtree(node);
      if (!scan.hasControl && !scan.unknowable) {
        acc.push({ line: lineOf(source, node.start) });
      }
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectUnassociatedLabels(node[key], source, acc);
  }
}

/** Requires trailing whitespace after the bullet char to avoid flagging `-webkit` prose or a
 *  signed number like `-1` (a11y/use-list). */
const BULLET_TEXT_RE = /^[•・·\-*]\s/;

/** Ancestries whose text is code, keystrokes or user input rather than prose, so a leading dash
 *  is a character in the content and not a bullet (a11y/use-list). */
const VERBATIM_TEXT_TAGS = new Set(['pre', 'code', 'kbd', 'samp', 'textarea']);

/**
 * Text nodes whose trimmed content opens with a bullet character followed by whitespace,
 * outside any `li` ancestor — a plain-text bullet where a `<ul>`/`<ol>` would give assistive
 * technology a real list structure (a11y/use-list). A list is two or more items: a lone bullet
 * line (`<p>- note</p>`) is a dash, not a list, and WCAG H48 is about sequences. So bullet texts
 * count only in twos or more under one parent — either as sibling text nodes (`- one<br>- two`)
 * or as the opening text of sibling elements (`<p>• one</p><p>• two</p>`).
 */
function collectBulletTexts(
  node: Node,
  source: string,
  acc: { line: number; char: string }[],
  inert: boolean,
  afterExpression = false,
  reported: WeakSet<object> = new WeakSet()
): void {
  if (Array.isArray(node)) {
    let prevWasExpression = afterExpression;
    let group: { line: number; char: string; text: Node }[] = [];
    const flush = () => {
      if (group.length >= 2) {
        for (const b of group) {
          if (reported.has(b.text)) continue;
          reported.add(b.text);
          acc.push({ line: b.line, char: b.char });
        }
      }
      group = [];
    };
    const bulletOf = (text: Node, after: boolean) => {
      if (!text || typeof text !== 'object' || text.type !== 'Text' || after) return undefined;
      const trimmed = String(text.data ?? '').trim();
      return BULLET_TEXT_RE.test(trimmed) ? { line: lineOf(source, text.start), char: trimmed[0]!, text } : undefined;
    };
    for (const child of node) {
      if (!child || typeof child !== 'object') continue;
      if (child.type === 'Text') {
        const b = inert ? undefined : bulletOf(child, prevWasExpression);
        if (b) group.push(b);
        // Meaningful non-bullet text ends a sequence; whitespace between items does not.
        else if (String(child.data ?? '').trim()) flush();
      } else if (child.type === 'Comment' || (child.type === 'RegularElement' && child.name === 'br')) {
        // Separators inside a sequence (`- one<br>- two`).
      } else {
        // The opening text of a child element is an item of THIS parent's list too — unless the
        // element follows an interpolation, the same tail-of-a-sentence case as for text.
        let item: ReturnType<typeof bulletOf>;
        if (!inert && child.type === 'RegularElement' && child.name !== 'li' && !VERBATIM_TEXT_TAGS.has(child.name)) {
          const first = (child.fragment?.nodes ?? []).find(
            (n: Node) => !(n?.type === 'Text' && !String(n.data ?? '').trim()) && n?.type !== 'Comment'
          );
          item = bulletOf(first, prevWasExpression);
        }
        if (item) group.push(item);
        else flush(); // an element that is not an item, or an expression, ends the sequence
        collectBulletTexts(child, source, acc, inert, prevWasExpression, reported);
      }
      if (child.type !== 'Comment') prevWasExpression = child.type === 'ExpressionTag';
    }
    flush();
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Text') return;
  // A snippet's body renders at its {@render} site, so its list context is unknowable here —
  // skip it rather than judge bullet text against the declaration site's ancestors.
  if (node.type === 'SnippetBlock') return;
  const nowInert =
    inert || (node.type === 'RegularElement' && (node.name === 'li' || VERBATIM_TEXT_TAGS.has(node.name)));
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectBulletTexts(node[key], source, acc, nowInert, false, reported);
  }
}

/** Whether `<select attrs>` is subject to the placeholder-label-option requirement: `required`
 *  present (literal — a dynamic `required` makes presence unknowable), no `multiple` (literal
 *  or dynamic — either way this select is out of scope), and `size` absent or a literal ≤ 1
 *  (a dynamic `size` is unknowable, so treated the same as out of scope). */
function selectNeedsPlaceholder(attributes: Node[]): boolean {
  const requiredAttr = findAttr(attributes, 'required');
  if (!requiredAttr || attrValueOf(requiredAttr) === 'dynamic') return false;
  if (findAttr(attributes, 'multiple')) return false;
  const sizeAttr = findAttr(attributes, 'size');
  if (sizeAttr) {
    if (attrValueOf(sizeAttr) === 'dynamic') return false;
    const size = Number(attrText(attributes, 'size'));
    if (!(Number.isFinite(size) && size <= 1)) return false;
  }
  return true;
}

/** First child of a `<select>`'s fragment that isn't purely a whitespace `Text` node or a
 *  `Comment` — what the browser treats as the element's first real content. */
function firstSignificantChild(nodes: Node[] | undefined): Node | undefined {
  for (const child of nodes ?? []) {
    if (!child) continue;
    if (child.type === 'Comment') continue;
    if (child.type === 'Text' && !String(child.data ?? '').trim()) continue;
    return child;
  }
  return undefined;
}

/** Whether an `<option>` is a valid placeholder label option per the HTML spec: an empty
 *  `value` attribute, or no `value` attribute and no text content. A dynamic `value` or a
 *  dynamic text child makes the option's effective value unknowable, so it is treated the
 *  same as a valid placeholder — proving a violation is what this rule requires, not guessing one. */
function isPlaceholderOption(option: Node): boolean {
  const attributes = option.attributes ?? [];
  if (findAttr(attributes, 'value')) {
    const literal = attrText(attributes, 'value');
    return literal === undefined || literal === '';
  }
  return textFromNodes(option.fragment?.nodes ?? []) === undefined;
}

/**
 * `<select required>` (no `multiple`, display size absent or ≤ 1) whose first `option` element
 * child is not a placeholder label option (a11y/placeholder-label-option). The first significant
 * child not being a literal `option` — an `{#each}` block, a Component, an `{#if}`, etc. — makes
 * the select's first option unknowable, so it is skipped rather than risk a false positive; a
 * `<select>` with no content at all has no placeholder to find, so it is flagged. A spread
 * attribute on the `<select>` itself (may supply `multiple`/`size`) or on the first `option`
 * (may supply `value`) makes the relevant check unknowable, so it is skipped too.
 */
function collectSelectsMissingPlaceholder(node: Node, source: string, acc: { line: number }[]): void {
  if (Array.isArray(node)) {
    for (const child of node) collectSelectsMissingPlaceholder(child, source, acc);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'RegularElement' && node.name === 'select' && Array.isArray(node.attributes)) {
    const hasSpread = node.attributes.some((a: Node) => a?.type === 'SpreadAttribute');
    if (!hasSpread && selectNeedsPlaceholder(node.attributes)) {
      const first = firstSignificantChild(node.fragment?.nodes);
      if (!first) {
        acc.push({ line: lineOf(source, node.start) });
      } else if (first.type === 'RegularElement' && first.name === 'option') {
        const firstHasSpread = (first.attributes ?? []).some((a: Node) => a?.type === 'SpreadAttribute');
        if (!firstHasSpread && !isPlaceholderOption(first)) acc.push({ line: lineOf(source, node.start) });
      }
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectSelectsMissingPlaceholder(node[key], source, acc);
  }
}

/** Machine-readable literal formats a `<time>` may use without a `datetime` attribute — a
 *  permissive subset of the HTML spec's valid time-string grammar (year/month/date, time,
 *  date-time, yearless date, duration). Anything else needs an explicit `datetime`. */
/** The `<time>` content syntaxes the HTML spec permits without a `datetime` attribute. A year is
 *  four **or more** digits, and a duration has two spellings: the `PnYnMnD` form and the
 *  alternative `4h 18m 3s` form, which is what recipes and media lengths are written in. */
const MACHINE_READABLE_TIME = [
  /^\d{4,}(-\d{2}){0,2}$/, // year, yearless month, date
  /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/, // time
  /^\d{4,}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/, // local and global date-time
  /^\d{2}-\d{2}$/, // yearless date
  /^\d{4,}-W\d{2}$/, // week
  /^(Z|[+-]\d{2}:?\d{2})$/, // time-zone offset
  // Duration, `PnDTnHnMnS` form. Anchored to the character set a duration uses rather than to the
  // exact component order: rejecting trailing prose matters, over-narrowing the order would turn a
  // false negative into the false positive this rule is being repaired for.
  /^P(?=\d|T)[\d.,TYWDHMS]*$/i,
  /^\d+(\.\d+)?\s*[wdhms](\s+\d+(\.\d+)?\s*[wdhms])*$/i // duration, alternative form
];

/**
 * `<time>` elements with no `datetime` attribute whose content is plain literal text that isn't
 * itself machine-readable (a11y/require-datetime). Any non-`Text` child — an `ExpressionTag`, a
 * Component, a block — makes the rendered text unknowable, so the element is skipped rather than
 * risk a false positive. A spread attribute may itself supply `datetime`, so it is skipped too.
 */
function collectTimesMissingDatetime(node: Node, source: string, acc: { line: number; text: string }[]): void {
  if (Array.isArray(node)) {
    for (const child of node) collectTimesMissingDatetime(child, source, acc);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (
    node.type === 'RegularElement' &&
    node.name === 'time' &&
    findAttr(node.attributes ?? [], 'datetime') === undefined &&
    !(node.attributes ?? []).some((a: Node) => a?.type === 'SpreadAttribute')
  ) {
    const nodes: Node[] = node.fragment?.nodes ?? [];
    if (nodes.length > 0 && nodes.every((n) => n?.type === 'Text')) {
      const text = nodes.map((n) => String(n.data ?? '')).join('');
      const trimmed = text.trim();
      if (trimmed.length > 0 && !MACHINE_READABLE_TIME.some((re) => re.test(trimmed))) {
        acc.push({ line: lineOf(source, node.start), text: trimmed });
      }
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectTimesMissingDatetime(node[key], source, acc);
  }
}

/**
 * Fully-static text content of a node list: concatenated `Text` data, looked through static
 * regular elements (`<dt><code>HTTP</code></dt>` names "HTTP"), with comments contributing
 * nothing. `undefined` when anything dynamic appears anywhere below — an expression, a
 * component, a block, `{@html}`/`{@render}`, `<svelte:element>`, a `<slot>`, or a custom
 * element (its shadow root may supply content) — because the rendered text is then unknowable.
 */
function staticTextOf(nodes: Node[]): string | undefined {
  let out = '';
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue;
    if (n.type === 'Comment') continue;
    if (n.type === 'Text') {
      out += String(n.data ?? '');
      continue;
    }
    if (n.type === 'RegularElement' && typeof n.name === 'string' && !n.name.includes('-')) {
      const inner = staticTextOf(n.fragment?.nodes ?? []);
      if (inner === undefined) return undefined;
      out += inner;
      continue;
    }
    return undefined;
  }
  return out;
}

/**
 * Duplicate `<dt>` names within one `<dl>` (a11y/no-duplicate-dt). Candidates are `<dt>`
 * elements that are direct children of the `<dl>`, or direct children of a direct `<div>`
 * child (the spec's div-wrapped name-value groups); a dt under a logic block or component is
 * not a candidate — its multiplicity or rendered content is unknowable, and unknowable names
 * can only ever add duplicates, never fabricate one between two static non-duplicates. A
 * candidate's name is its fully-static text content (`staticTextOf` above — static phrasing
 * markup like `<dt><code>HTTP</code></dt>` is looked through, comments contribute nothing),
 * trimmed and whitespace-collapsed; an empty name is not a candidate (two empty dts are a
 * missing-content defect, not a duplicate name).
 * Comparison is case-sensitive — the spec leaves the equality undefined, so only certain
 * duplicates are reported. Namespace is tracked like `collectElements`: a `<dl>` inside
 * `<svg>` never renders as an HTML definition list, so it is skipped; `<foreignObject>`
 * children return to HTML. Nested `<dl>`s get their own scope for free — the walk recurses
 * and a nested dl's dts are never the outer dl's direct children.
 */
function collectDuplicateDts(node: Node, source: string, acc: { line: number; text: string }[], inSvg: boolean): void {
  if (Array.isArray(node)) {
    for (const child of node) collectDuplicateDts(child, source, acc, inSvg);
    return;
  }
  if (!node || typeof node !== 'object') return;
  let next = inSvg;
  if (node.type === 'RegularElement' && typeof node.name === 'string') {
    const tag = node.name.toLowerCase();
    if (tag === 'svg') next = true;
    else if (tag === 'foreignobject') next = false;
    if (!inSvg && tag === 'dl') {
      const seen = new Set<string>();
      const judge = (dt: Node) => {
        const raw = staticTextOf(dt.fragment?.nodes ?? []);
        if (raw === undefined) return;
        const name = raw.trim().replace(/\s+/g, ' ');
        if (!name) return;
        if (seen.has(name)) acc.push({ line: lineOf(source, dt.start), text: name });
        else seen.add(name);
      };
      for (const child of node.fragment?.nodes ?? []) {
        if (child?.type !== 'RegularElement' || typeof child.name !== 'string') continue;
        const childTag = child.name.toLowerCase();
        if (childTag === 'dt') judge(child);
        else if (childTag === 'div') {
          for (const inner of child.fragment?.nodes ?? []) {
            if (
              inner?.type === 'RegularElement' &&
              typeof inner.name === 'string' &&
              inner.name.toLowerCase() === 'dt'
            ) {
              judge(inner);
            }
          }
        }
      }
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectDuplicateDts(node[key], source, acc, next);
  }
}

/**
 * `<video>` with a literal `autoplay` attribute and no `muted` in any form
 * (correctness/autoplay-muted). Presence is what autoplays, so any literal value counts
 * (`autoplay="false"` still autoplays); a computed value is unknowable and is skipped.
 * `muted` passes in every form — bare, `bind:muted`, a spread that could supply it, or
 * `muted={expr}`, whose value is deliberately not evaluated (issue #580 scopes the rule to
 * attribute presence). Only `RegularElement` is checked — `<svelte:element this="video">`
 * follows the same RegularElement-only convention as `collectCheckableBindValues`. Namespace
 * is tracked like `collectElements`: a `<video>` inside `<svg>` is an SVG-namespace element,
 * not an HTML video, so it is skipped; `<foreignObject>` children return to HTML.
 */
function collectVideosAutoplayNoMuted(node: Node, source: string, acc: { line: number }[], inSvg: boolean): void {
  if (Array.isArray(node)) {
    for (const child of node) collectVideosAutoplayNoMuted(child, source, acc, inSvg);
    return;
  }
  if (!node || typeof node !== 'object') return;
  let next = inSvg;
  if (node.type === 'RegularElement' && typeof node.name === 'string') {
    const tag = node.name.toLowerCase();
    if (tag === 'svg') next = true;
    else if (tag === 'foreignobject') next = false;
    if (!inSvg && tag === 'video' && Array.isArray(node.attributes)) {
      // attrText, not attrTextOf/attrValueOf === 'static' — those trim `autoplay=""` to
      // absent, and a bare boolean attribute must still count as literal.
      const literalAutoplay = attrText(node.attributes, 'autoplay') !== undefined;
      const hasMuted =
        findAttr(node.attributes, 'muted') !== undefined ||
        node.attributes.some(
          (a: Node) => (a?.type === 'BindDirective' && a.name === 'muted') || a?.type === 'SpreadAttribute'
        );
      if (literalAutoplay && !hasMuted) acc.push({ line: lineOf(source, node.start) });
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectVideosAutoplayNoMuted(node[key], source, acc, next);
  }
}

/**
 * Root-relative `<a href="/…">` literals (correctness/base-path-navigation). Only
 * `RegularElement` anchors with a fully static href are considered, which is what makes the
 * correct forms self-excluding: `href="{base}/x"` and `href={resolve('/x')}` are more than one
 * literal, so `attrTextOf` returns undefined. `<svelte:element this="a">` is a
 * different node type and is out of static reach.
 */
function collectHrefLinks(node: Node, source: string, acc: BasePathLinkFact[]): void {
  if (Array.isArray(node)) {
    for (const child of node) collectHrefLinks(child, source, acc);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'RegularElement' && node.name === 'a' && Array.isArray(node.attributes)) {
    const attr = findAttr(node.attributes, 'href');
    const value = attr ? attrTextOf(attr) : undefined;
    if (value !== undefined && isRootRelativePath(value)) {
      acc.push({ kind: 'href', path: value, line: lineOf(source, attr?.start ?? node.start) });
    }
  }
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectHrefLinks(node[key], source, acc);
  }
}

const GOTO_NAMES = new Set(['goto']);
const INVALIDATE_NAMES = new Set(['invalidate']);

/**
 * Root-relative `goto('/…')` calls (correctness/base-path-navigation). Only a plain string
 * literal argument counts, which self-excludes the correct forms — `goto(resolve('/x'))` is a
 * CallExpression and ``goto(`${base}/x`)`` is a TemplateLiteral. `roots` are the nodes to walk
 * (the instance program plus the template fragment, so inline handlers are covered); `locals`
 * comes from the same program's imports.
 */
function collectGotoLinks(locals: Set<string>, roots: Node[], source: string, acc: BasePathLinkFact[]): void {
  if (locals.size === 0) return;
  for (const root of roots) {
    if (!root) continue;
    walkEstree(root, (n: Node) => {
      if (n.type !== 'CallExpression' || n.callee?.type !== 'Identifier' || !locals.has(n.callee.name)) return;
      const arg = n.arguments?.[0];
      if (arg?.type !== 'Literal' || typeof arg.value !== 'string' || !isRootRelativePath(arg.value)) return;
      acc.push({ kind: 'goto', path: arg.value, line: lineOf(source, n.start) });
    });
  }
}

/** The custom keys `roots` hand to the `invalidate` that `programs` import from `$app/navigation`. */
function collectInvalidations(programs: Node[], roots: Node[], source: string): { key: string; line: number }[] {
  const locals = new Set(
    programs.flatMap((p) => [...collectNamedImportAliases(p, '$app/navigation', INVALIDATE_NAMES)])
  );
  const out: { key: string; line: number }[] = [];
  if (locals.size === 0) return out;
  for (const root of roots)
    walkScoped(root, (n, shadowed) => {
      if (n.type !== 'CallExpression' || n.callee?.type !== 'Identifier') return;
      if (!locals.has(n.callee.name) || shadowed.has(n.callee.name)) return;
      const key = dependencyKey(n.arguments[0]);
      if (isCustomKey(key)) out.push({ key, line: lineOf(source, n.start) });
    });
  return out.sort((a, b) => a.line - b.line);
}

/** Whether a CallExpression is a bare `$props()` call. */
function isPropsCall(node: Node): boolean {
  return node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === '$props';
}

/** Whether a CallExpression is a `$bindable(...)` call (a destructured prop's default value). */
function isBindableCall(node: Node): boolean {
  node = unwrapTs(node);
  return node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === '$bindable';
}

/**
 * Local identifier names bound to a prop from `$props()`: plain and renamed destructured
 * names, and the `...rest` binding. `includeBindable` controls whether a prop initialized
 * with `$bindable(...)` is included — `false` excludes it (correctness/prop-mutation: mutating
 * a `$bindable` prop is the intended contract), `true` includes it (correctness/stale-prop-derivation:
 * a `$bindable` prop can still be derived-from-at-init just like any other prop). `let props
 * = $props()` (no destructuring) tracks `props` itself, since none of its fields can be
 * `$bindable` either. Returns an empty set when `$props()` appears more than once, or a
 * destructuring shape is ambiguous (nested pattern) — conservative, to avoid false positives
 * rather than chase every shape.
 */
function collectPropNames(program: Node, includeBindable: boolean): Set<string> {
  const names = new Set<string>();
  let seen = 0;
  let ambiguous = false;
  walkEstree(program, (n) => {
    if (n.type !== 'VariableDeclarator' || !n.init || !isPropsCall(unwrapTs(n.init))) return;
    seen++;
    if (n.id?.type === 'Identifier') {
      names.add(n.id.name);
      return;
    }
    if (n.id?.type !== 'ObjectPattern' || !Array.isArray(n.id.properties)) {
      ambiguous = true;
      return;
    }
    for (const p of n.id.properties) {
      if (p?.type === 'RestElement') {
        addBoundNames(p.argument, names);
      } else if (p?.type === 'Property') {
        if (p.value?.type === 'AssignmentPattern') {
          if ((includeBindable || !isBindableCall(p.value.right)) && p.value.left?.type === 'Identifier')
            names.add(p.value.left.name);
        } else if (p.value?.type === 'Identifier') {
          names.add(p.value.name);
        }
        // A nested destructuring pattern (`{ a: { b } }`) is skipped conservatively.
      }
    }
  });
  return ambiguous || seen > 1 ? new Set() : names;
}

/**
 * Local identifier names bound to a prop via legacy `export let foo` / `export let foo = default`
 * (correctness/stale-prop-derivation, correctness/prop-mutation: the same two bugs exist under
 * legacy reactivity, just with a different fix). Top-level only, plain identifiers only — a
 * component can't mix legacy `export let` props with runes-mode `$props()` in the same file
 * (a Svelte compile error), so this and `collectPropNames`'s result are never both non-empty
 * for the same component.
 */
function collectLegacyPropNames(program: Node): Set<string> {
  const names = new Set<string>();
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'ExportNamedDeclaration' || stmt.declaration?.type !== 'VariableDeclaration') continue;
    // `export const` is a read-only instance export, not a prop — in runes mode too.
    if (stmt.declaration.kind === 'const') continue;
    for (const d of stmt.declaration.declarations ?? []) {
      if (d?.id?.type === 'Identifier') names.add(d.id.name);
    }
  }
  return names;
}

/** Mutating array/Set/Map methods — a call to one of these on a non-bindable prop mutates it (correctness/prop-mutation). */
const MUTATING_METHODS = new Set([
  'push',
  'pop',
  'shift',
  'unshift',
  'splice',
  'sort',
  'reverse',
  'copyWithin',
  'fill',
  'set',
  'add',
  'delete',
  'clear'
]);

/** Built-in types whose own methods include the mutating method names above. */
const COLLECTION_TYPES = new Set([
  'Array',
  'ReadonlyArray',
  'Set',
  'ReadonlySet',
  'Map',
  'ReadonlyMap',
  'WeakMap',
  'WeakSet',
  'SvelteSet',
  'SvelteMap',
  'URLSearchParams',
  'SvelteURLSearchParams',
  'FormData',
  'Headers',
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array'
]);
const NON_COLLECTION_NODES = new Set([
  'TSStringKeyword',
  'TSNumberKeyword',
  'TSBooleanKeyword',
  'TSBigIntKeyword',
  'TSNullKeyword',
  'TSUndefinedKeyword',
  'TSFunctionType',
  'TSTypeLiteral',
  'TSLiteralType'
]);

/**
 * The props whose declared type, from the `$props()` annotation, is known not to be a collection: a
 * method called on one is its own API (`queryClient.clear()`), not an array, Set or Map mutation.
 * A named type counts unless it is a built-in collection or a same-file alias of one.
 */
function nonCollectionProps(program: Node): Set<string> {
  const decls = new Map<string, Node>();
  walkEstree(program, (n) => {
    if ((n.type === 'TSInterfaceDeclaration' || n.type === 'TSTypeAliasDeclaration') && n.id?.name)
      decls.set(n.id.name, n);
  });
  const unwrap = (t: Node | undefined) => (t?.type === 'TSTypeAnnotation' ? t.typeAnnotation : t);
  const nonCollection = (t: Node | undefined, depth: number): boolean => {
    t = unwrap(t);
    if (!t || depth > 4) return false;
    if (NON_COLLECTION_NODES.has(t.type)) return true;
    if (t.type === 'TSUnionType') return t.types.every((u: Node) => nonCollection(u, depth + 1));
    if (t.type !== 'TSTypeReference' || t.typeName?.type !== 'Identifier') return false;
    const name: string = t.typeName.name;
    if (COLLECTION_TYPES.has(name)) return false;
    const decl = decls.get(name);
    if (decl?.type === 'TSTypeAliasDeclaration') return nonCollection(decl.typeAnnotation, depth + 1);
    if (decl?.type === 'TSInterfaceDeclaration')
      return !(decl.extends ?? []).some((h: Node) => COLLECTION_TYPES.has(h.expression?.name));
    // `ReturnType<…>`, `Readonly<T[]>`: a type built from arguments may still be a collection.
    return !(t.typeArguments ?? t.typeParameters)?.params?.length;
  };
  const membersOf = (t: Node | undefined, depth: number): Node[] | undefined => {
    t = unwrap(t);
    if (t?.type === 'TSTypeLiteral') return t.members;
    if (t?.type !== 'TSTypeReference' || depth > 4) return undefined;
    const decl = decls.get(t.typeName?.name);
    if (decl?.type === 'TSInterfaceDeclaration') return decl.body?.body;
    return decl?.type === 'TSTypeAliasDeclaration' ? membersOf(decl.typeAnnotation, depth + 1) : undefined;
  };
  const names = new Set<string>();
  walkEstree(program, (n) => {
    if (n.type !== 'VariableDeclarator' || !n.init || !isPropsCall(unwrapTs(n.init))) return;
    if (n.id?.type !== 'ObjectPattern') return;
    const types = new Map<string, Node>();
    for (const m of membersOf(n.id.typeAnnotation, 0) ?? []) {
      if (m.type === 'TSPropertySignature' && m.key?.type === 'Identifier') types.set(m.key.name, m.typeAnnotation);
    }
    for (const p of n.id.properties ?? []) {
      if (p?.type !== 'Property' || p.key?.type !== 'Identifier' || !types.has(p.key.name)) continue;
      const local = p.value?.type === 'AssignmentPattern' ? p.value.left : p.value;
      if (local?.type === 'Identifier' && nonCollection(types.get(p.key.name), 0)) names.add(local.name);
    }
  });
  return names;
}

/**
 * Flag mutations of a non-`$bindable` prop (correctness/prop-mutation): a member-expression write
 * (`prop.x = …`, `prop.x += …`, `prop.x++`), `delete prop.x`, or a call to a mutating
 * method on the prop (`prop.push(...)`). Plain reassignment of the prop identifier
 * itself (`prop = 5`) is NOT flagged — Svelte's docs explicitly sanction temporary
 * reassignment for ephemeral state; only mutation is prohibited. Run over the instance
 * program AND the template fragment (inline handlers can mutate props in the template).
 * Scope-aware (issue #140): a local that shadows the prop's name is not flagged.
 * A `legacy` (export let) prop is flagged only for `delete` and mutating method calls — the legacy
 * compiler turns a member write or update into an invalidating assignment (`prop(prop().x = …, true)`).
 */
function collectPropMutations(
  root: Node,
  propNames: Set<string>,
  source: string,
  acc: { name: string; line: number }[],
  legacy: Set<string>,
  ownApi: Set<string> = new Set()
): void {
  if (propNames.size === 0) return;
  // Legacy idiom `items.push(x); items = items;` (or `delete items[k]`): a reassignment in the same
  // function or `$:` statement, closures included, invalidates the mutation.
  const exemptCalls = new Set<Node>();
  // `problem = problem.clear(name)`: a method whose result goes back into the prop may return the receiver it changed.
  const returnedToProp = new Set<Node>();
  if (legacy.size > 0) {
    walkEstree(root, (fn: Node) => {
      const body = isDeferredBody(fn)
        ? fn.body
        : fn.type === 'LabeledStatement' && fn.label?.name === '$'
          ? fn.body
          : undefined;
      if (!body) return;
      const assigned = new Set<string>();
      // Scoped: `function helper(flags) { flags = {} }` reassigns a parameter, not the prop.
      walkScoped(body, (m: Node, scope: Set<string>) => {
        if (m.type === 'AssignmentExpression' && m.left?.type === 'Identifier' && !scope.has(m.left.name)) {
          assigned.add(m.left.name);
        }
      });
      walkEstree(body, (m: Node) => {
        const r =
          m.type === 'CallExpression'
            ? rootObjectName(m.callee?.object)
            : m.type === 'UnaryExpression' && m.operator === 'delete'
              ? rootObjectName(m.argument)
              : undefined;
        if (r && legacy.has(r) && assigned.has(r)) exemptCalls.add(m);
      });
    });
  }
  // `value = value.set({ hour: 15 })`: a single patch object whose result goes straight back into
  // the prop is the immutable date/time shape (@internationalized/date). `map = map.set(k, v)` is
  // not exempt: Map#set mutates and returns the same map.
  walkEstree(root, (m: Node) => {
    const call = m.type === 'AssignmentExpression' && m.left?.type === 'Identifier' ? m.right : undefined;
    if (
      call?.type === 'CallExpression' &&
      rootObjectName(call.callee?.object) === m.left.name &&
      call.arguments?.length === 1 &&
      call.arguments[0]?.type === 'ObjectExpression'
    ) {
      exemptCalls.add(call);
    }
    // The array, Set and Map methods are synchronous: a call awaited or chained with `.then` is a
    // client's own API (`await db.items.clear()`), not a collection mutation.
    const awaited = m.type === 'AwaitExpression' ? unwrapTs(m.argument) : undefined;
    if (awaited?.type === 'CallExpression') exemptCalls.add(awaited);
    const chained =
      m.type === 'CallExpression' &&
      m.callee?.type === 'MemberExpression' &&
      !m.callee.computed &&
      ['then', 'catch', 'finally'].includes(m.callee.property?.name)
        ? unwrapTs(m.callee.object)
        : undefined;
    if (chained?.type === 'CallExpression') exemptCalls.add(chained);
    if (m.type === 'AssignmentExpression' && m.left?.type === 'Identifier') {
      let back = unwrapTs(m.right);
      if (back?.type === 'LogicalExpression') back = unwrapTs(back.left);
      if (back?.type === 'ChainExpression') back = back.expression;
      if (
        back?.type === 'CallExpression' &&
        back.callee.type === 'MemberExpression' &&
        rootObjectName(back.callee.object) === m.left.name
      )
        returnedToProp.add(back);
    }
  });
  walkScoped(root, (n: Node, scope: Set<string>) => {
    const flag = (r: string | undefined) => {
      if (r && propNames.has(r) && !scope.has(r)) acc.push({ name: r, line: lineOf(source, n.start) });
    };
    if (exemptCalls.has(n)) return;
    if (n.type === 'AssignmentExpression' && n.left?.type === 'MemberExpression') {
      const r = rootObjectName(n.left);
      if (r && !legacy.has(r)) flag(r);
    } else if (n.type === 'UpdateExpression' && n.argument?.type === 'MemberExpression') {
      const r = rootObjectName(n.argument);
      if (r && !legacy.has(r)) flag(r);
    } else if (n.type === 'UnaryExpression' && n.operator === 'delete') {
      flag(rootObjectName(n.argument));
    } else if (n.type === 'CallExpression' && n.callee?.type === 'MemberExpression') {
      const method = n.callee.property?.type === 'Identifier' ? n.callee.property.name : undefined;
      const receiver = unwrapTs(n.callee.object);
      if (receiver?.type === 'Identifier' && ownApi.has(receiver.name) && !returnedToProp.has(n)) return;
      if (method && MUTATING_METHODS.has(method)) flag(rootObjectName(n.callee.object));
    }
  });
}

/** Named props destructured from `$props()`, or 0 when unknowable (architecture/prop-count). */
function countProps(program: Node): number {
  let count = 0;
  let seen = 0;
  // Unknowable when: a non-destructured $props(), or more than one $props() call (a normal
  // component has exactly one) — either way we can't trust a count. A `...rest` element beside
  // named props is fine: counting only the `Property` entries yields a lower bound, and the
  // rule's predicate is `propCount > max`, so a lower bound can never produce a false positive.
  let uncountable = false;
  walkEstree(program, (n) => {
    if (n.type !== 'VariableDeclarator' || !n.init || !isPropsCall(unwrapTs(n.init))) return;
    seen++;
    const props = n.id?.type === 'ObjectPattern' ? n.id.properties : undefined;
    if (!Array.isArray(props)) {
      uncountable = true;
      return;
    }
    count = props.filter((p: Node) => p?.type === 'Property').length;
  });
  return uncountable || seen > 1 ? 0 : count;
}

/** Source line count, not over-counting a single trailing newline (architecture/component-size). */
function countLines(source: string): number {
  if (source.length === 0) return 0;
  return source.split('\n').length - (source.endsWith('\n') ? 1 : 0);
}

/** Whether an import declaration contributes no runtime value binding — see `ComponentFacts.importSpans`. */
function isTypeOnlyImport(n: Node): boolean {
  if (n.importKind === 'type') return true;
  const specs = n.specifiers;
  // A declaration with no specifiers is a side-effect import: the module is still loaded.
  return Array.isArray(specs) && specs.length > 0 && specs.every((s: Node) => s?.importKind === 'type');
}

/** Whether an import declaration binds only named exports — no default, `default as`, or namespace (see `ComponentFacts.importSpans`). */
function isNamedOnlyImport(n: Node): boolean {
  const specs = n.specifiers;
  return (
    Array.isArray(specs) &&
    specs.length > 0 &&
    specs.every((s: Node) => s?.type === 'ImportSpecifier' && (s.imported?.name ?? s.imported?.value) !== 'default')
  );
}

/** Module specifiers of every `import`, each with its source line (see `ComponentFacts.importSpans`). */
function collectImportSources(program: Node, source: string, acc: ComponentFacts['importSpans']): void {
  walkEstree(program, (n) => {
    if (n.type === 'ImportDeclaration' && typeof n.source?.value === 'string') {
      acc.push({
        source: n.source.value,
        line: lineOf(source, n.start),
        ...(isTypeOnlyImport(n) ? { type: true as const } : isNamedOnlyImport(n) ? { named: true as const } : {})
      });
    }
  });
}

/** A specifier is "bare" (a node_modules package) when it is not relative/absolute/alias-local. */
function isBareSpecifier(s: string): boolean {
  // `@/` and `~/` are no package name (a scope needs a name), only the usual `kit.alias` prefixes.
  return !/^([./$#]|@\/|~\/)/.test(s);
}

/**
 * Whether `name` is used anywhere in `roots` other than as the object of a static member access
 * (`X.foo`, `X['foo']`) — passing `X` on, spreading it or indexing it by a variable is what makes
 * a bundler keep the whole module. `<X.Foo />` in markup is a component name, not an identifier,
 * so it counts as static. A same-named local (`scopeIntroducedNames`) shadows the namespace.
 */
function namespaceUsedDynamically(name: string, roots: Node[]): boolean {
  const staticOrDeclaring = new Set<Node>();
  for (const root of roots) {
    walkEstree(root, (n) => {
      if (n.type === 'MemberExpression') {
        const literalKey = n.computed && n.property?.type === 'Literal' && typeof n.property.value === 'string';
        if (n.object?.type === 'Identifier' && n.object.name === name && (!n.computed || literalKey)) {
          staticOrDeclaring.add(n.object);
        }
        if (!n.computed) staticOrDeclaring.add(n.property);
      } else if (
        ((n.type === 'Property' && !n.shorthand) ||
          n.type === 'TSPropertySignature' ||
          n.type === 'TSMethodSignature') &&
        !n.computed
      ) {
        staticOrDeclaring.add(n.key);
      } else if (n.type === 'ImportNamespaceSpecifier') {
        staticOrDeclaring.add(n.local);
      } else if (n.type === 'ImportSpecifier' && n.imported !== n.local) {
        // `import { Dialog as Primitive }` names another module's export, not this namespace.
        staticOrDeclaring.add(n.imported);
      } else if (n.type === 'ExportSpecifier' && n.exported !== n.local) {
        staticOrDeclaring.add(n.exported);
      } else if (n.type === 'TSQualifiedName' || n.type === 'TSTypeQuery') {
        // Type positions (`X.Props`, `typeof X`) are erased before bundling.
        const id = n.type === 'TSQualifiedName' ? n.left : n.exprName;
        if (id?.type === 'Identifier') staticOrDeclaring.add(id);
        if (n.type === 'TSQualifiedName') staticOrDeclaring.add(n.right);
      }
    });
  }
  let dynamic = false;
  for (const root of roots) {
    walkScoped(root, (n, shadowed) => {
      if (n.type === 'Identifier' && n.name === name && !staticOrDeclaring.has(n) && !shadowed.has(name))
        dynamic = true;
    });
  }
  return dynamic;
}

/**
 * Value `import * as X from '<bare pkg>'` namespace imports (type-only excluded) that `roots` (every
 * program and template of the file) use dynamically — performance/namespace-import. Static member
 * accesses tree-shake like named imports, so a namespace used only that way is not reported.
 */
function collectNamespaceImports(
  program: Node,
  source: string,
  acc: { source: string; line: number }[],
  roots: Node[]
): void {
  walkEstree(program, (n) => {
    if (n.type !== 'ImportDeclaration' || n.importKind === 'type') return;
    const spec = n.source?.value;
    if (typeof spec !== 'string' || !isBareSpecifier(spec)) return;
    const ns = (n.specifiers ?? []).find((s: Node) => s?.type === 'ImportNamespaceSpecifier');
    if (ns?.local?.type === 'Identifier' && namespaceUsedDynamically(ns.local.name, roots)) {
      acc.push({ source: spec, line: lineOf(source, n.start) });
    }
  });
}

const MD_LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
const SCRIPT_OPEN = /<script(?:\s[^>]*)?>/;
const SCRIPT_CLOSE = /<\/script\s*>/;
const STYLE_OPEN = /<style(?:\s[^>]*)?>/;
const STYLE_CLOSE = /<\/style\s*>/;

/**
 * Markdown links inside comments. A plain text scan, like `collectSuppressions` — a link in a comment is
 * not an AST node. `//` counts as a comment opener only at the start of a line, which is what keeps the
 * scan off the `//` in `https://`; a trailing `// [x](y)` is therefore missed, and measurement found no
 * such link, so the cost is a case that does not occur rather than one this rule needs.
 *
 * `<script>`/`<style>` blocks are tracked separately (open on the tag, close on the closing tag) because
 * neither comment form applies uniformly inside them: `<!--`/`-->` are markup syntax, not script/style
 * syntax, so a `<!--` inside a script string literal (e.g. a URL comparison) must not open a markup
 * comment; and a line-leading `//` is only a comment in a script, never in markup or style, where it is
 * either content or a syntax error. The tags themselves are read from the markup *outside* any comment, so
 * a commented-out block does not open one. `wholeFileIsScript` covers `.svelte.ts`/`.svelte.js` runes
 * modules, which have no `<script>` tag at all — the entire file is script.
 */
function collectCommentLinks(
  source: string,
  { wholeFileIsScript = false }: { wholeFileIsScript?: boolean } = {}
): { url: string; line: number }[] {
  const out: { url: string; line: number }[] = [];
  let htmlOpen = false; // inside a multi-line markup <!-- … -->
  let block: 'script' | 'style' | undefined = wholeFileIsScript ? 'script' : undefined;
  source.split('\n').forEach((line, i) => {
    let text = '';
    if (block !== undefined) {
      if (block === 'script' && /^\s*\/\//.test(line)) text = line.replace(/^\s*\/\//, '');
      if (!wholeFileIsScript && (block === 'script' ? SCRIPT_CLOSE : STYLE_CLOSE).test(line)) block = undefined;
    } else {
      // The line is split into comment text and the markup around it before either is examined, so a
      // `<script>` written inside a comment cannot open a block. Opening one there would leave it open
      // for want of a matching `</script>`, silently skipping every comment in the rest of the file.
      let plain = '';
      let rest = line;
      while (rest.length > 0) {
        if (htmlOpen) {
          const end = rest.indexOf('-->');
          if (end === -1) {
            text += rest;
            break;
          }
          text += rest.slice(0, end);
          htmlOpen = false;
          rest = rest.slice(end + 3);
          continue;
        }
        const start = rest.indexOf('<!--');
        if (start === -1) {
          plain += rest;
          break;
        }
        plain += rest.slice(0, start);
        htmlOpen = true;
        rest = rest.slice(start + 4);
      }
      const opened = SCRIPT_OPEN.test(plain) ? 'script' : STYLE_OPEN.test(plain) ? 'style' : undefined;
      if (opened !== undefined && !(opened === 'script' ? SCRIPT_CLOSE : STYLE_CLOSE).test(plain)) block = opened;
    }
    for (const m of text.matchAll(MD_LINK)) {
      if (m[1] !== undefined) out.push({ url: m[1], line: i + 1 });
    }
  });
  return out;
}

/**
 * Calls matching `matcher` that run when `root` itself is evaluated (correctness/orphan-effect, correctness/orphan-lifecycle).
 * An `$effect.root(() => …)` callback needs no exemption: `walkEvalScope` never enters a function
 * body. `initialShadowed` seeds the
 * shadow set threaded through `walkEvalScope` (correctness/orphan-lifecycle uses it to seed a
 * constructor's own parameters before scanning its body).
 */
function collectEvalScopeCalls(
  root: Node,
  source: string,
  matcher: (n: Node, shadowed: Set<string>) => string | undefined,
  initialShadowed?: Set<string>
): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  walkEvalScope(
    root,
    (n, shadowed) => {
      if (n.type !== 'CallExpression') return undefined;
      const name = matcher(n, shadowed);
      if (name) out.push({ name, line: lineOf(source, n.start) });
      return undefined;
    },
    initialShadowed
  );
  return out;
}

/**
 * Matcher-parameterised orphan-call collector (correctness/orphan-effect, correctness/orphan-lifecycle): (1) matching calls that
 * run at module evaluation time, (2) a module-scope `new` (direct top-level statements
 * only, export-unwrapped) of a same-file top-level class whose constructor directly
 * makes a matching call. See `collectOrphanEffects`'s doc comment for why pattern 2 is
 * restricted to top-level `ClassDeclaration`s and top-level `new` statements.
 */
function collectOrphanCalls(
  program: Node,
  source: string,
  matcher: (n: Node, shadowed: Set<string>) => string | undefined
): { name: string; line: number; kind: 'top-level' | 'constructor-instantiated'; className?: string }[] {
  const out: { name: string; line: number; kind: 'top-level' | 'constructor-instantiated'; className?: string }[] =
    collectEvalScopeCalls(program, source, matcher).map((c) => ({ ...c, kind: 'top-level' as const }));

  const body: Node[] = program.body ?? [];

  const matchingClasses = new Map<string, string>(); // class name → canonical callee name
  for (const stmt of body) {
    const decl = unwrapExport(stmt);
    if (decl?.type !== 'ClassDeclaration' || decl.id?.type !== 'Identifier') continue;
    // A TS constructor overload signature is bodiless — require a body so the FIRST
    // matching MethodDefinition is the actual implementation, not a signature.
    const ctor = (decl.body?.body ?? []).find(
      (m: Node) => m?.type === 'MethodDefinition' && m.kind === 'constructor' && m.value?.body
    );
    if (!ctor) continue;
    // Seed the shadow set with the constructor's own parameters — a parameter that
    // shadows an imported lifecycle name makes a same-named call inside the body a
    // legal local call, not the tracked import (correctness/orphan-lifecycle false positive).
    const ctorShadow = new Set<string>();
    for (const p of ctor.value.params ?? []) addBoundNames(p, ctorShadow);
    const calls = collectEvalScopeCalls(ctor.value.body, source, matcher, ctorShadow);
    // calls are in walk (source) order — a constructor mixing callees reports the first one.
    if (calls.length > 0) matchingClasses.set(decl.id.name, calls[0]!.name);
  }

  if (matchingClasses.size > 0) {
    for (const stmt of body) {
      const decl = unwrapExport(stmt);
      // A direct top-level `VariableDeclaration`/`ExpressionStatement`/`ClassDeclaration`
      // (whose static members run where it is defined), or an `export default`, whose
      // "declaration" may be the expression itself, not wrapped in a statement node —
      // anything else (if/for/block/try, …) is a conservative miss by design.
      const isCandidate =
        decl?.type === 'VariableDeclaration' ||
        decl?.type === 'ExpressionStatement' ||
        decl?.type === 'ClassDeclaration' ||
        stmt.type === 'ExportDefaultDeclaration';
      if (!isCandidate) continue;
      walkEvalScope(decl, (n, shadowed) => {
        if (
          n.type === 'NewExpression' &&
          n.callee?.type === 'Identifier' &&
          matchingClasses.has(n.callee.name) &&
          !shadowed.has(n.callee.name)
        ) {
          out.push({
            name: matchingClasses.get(n.callee.name)!,
            line: lineOf(source, n.start),
            kind: 'constructor-instantiated',
            className: n.callee.name
          });
        }
        return undefined;
      });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * Orphan `$effect` facts for a module-context program (correctness/orphan-effect): (1) effects that run
 * at module evaluation time, (2) a module-scope `new` of a same-file class whose
 * constructor creates a bare effect. Conservative by construction — never crosses a
 * function boundary, so factory functions, IIFEs, and cross-file classes are not flagged.
 *
 * Pattern 2 (the class/`new` half) operates on DIRECT top-level statements only — it
 * never descends into blocks/if/for/try. A top-level `ClassDeclaration` name is a real
 * module-scope binding that an import can't legally share, so restricting collection to
 * `program.body` (unwrapping only `export`/`export default`) rules out two false-positive
 * vectors: a block-scoped class shadowing an imported name of the same name, and a class
 * expression's own name (`const A = class Store {…}`), which is only visible inside the
 * expression, never as a module-scope binding. This matches the design spec's own wording
 * for pattern 2: "flag top-level `new ClassName(...)` statements". Pattern 1 (top-level
 * `$effect`, including inside top-level blocks/if) is unaffected — see
 * `collectEvalScopeCalls` above. Generalised as `collectOrphanCalls` — correctness/orphan-lifecycle reuses
 * the same walk with a lifecycle-import matcher.
 */
function collectOrphanEffects(program: Node, source: string): OrphanEffectFact[] {
  return collectOrphanCalls(program, source, (n) => (isEffectCall(n) ? '$effect' : undefined)).map(
    ({ line, kind, className }) => ({ line, kind, ...(className !== undefined ? { className } : {}) })
  );
}

const ON_MOUNT = new Set(['onMount']);

/** What becomes of a value the script does not keep: gone, or handed to `onMount`/`$effect`, which call it at the end. */
type Result = 'lost' | 'cleanup';

type UnstoppedStart = Omit<NonNullable<ComponentFacts['unstoppedStarts']>[number], 'line'> & { at: number };

/** `onMount` as the instance script sees it: its own imports, and those of the module script it does not hide. */
function onMountImports(program: Node, outer: Node | undefined, names: ReadonlySet<string>) {
  const imports = collectSvelteLifecycleImports(program, ON_MOUNT);
  if (outer) {
    const { locals, namespaces } = collectSvelteLifecycleImports(outer, ON_MOUNT);
    for (const [local, canonical] of locals) if (!names.has(local)) imports.locals.set(local, canonical);
    for (const local of namespaces) if (!names.has(local)) imports.namespaces.add(local);
  }
  return imports;
}

/** What `name` holds for good in `home`, the script or block that binds it: a function declaration or a `const`. */
function fixedValue(home: Node, name: string): Node {
  for (const stmt of home.type === 'Program' ? home.body.map(unwrapExport) : blockStatements(home)) {
    if (stmt.type === 'FunctionDeclaration' && stmt.id.name === name) return stmt;
    if (stmt.type === 'VariableDeclaration' && stmt.kind === 'const')
      for (const d of stmt.declarations) if (d.id.type === 'Identifier' && d.id.name === name) return unwrapTs(d.init);
  }
  return undefined;
}

/**
 * Where an async `onMount` callback of the instance script returns a function that does something
 * (correctness/async-onmount-cleanup). `outer` is the module script, whose names the other parts see.
 */
function collectAsyncMountCleanups(program: Node, outer: Node | undefined, fragment: Node): number[] {
  const names = collectProgramBindings(program);
  const imports = onMountImports(program, outer, names);
  if (imports.locals.size === 0 && imports.namespaces.size === 0) return [];
  /** The scope or script that binds `name` for code of `root`. */
  const homeOf = (name: string, binders: ReadonlyMap<string, Node>, root: Node): Node =>
    binders.get(name) ?? (root !== outer && names.has(name) ? program : outer);
  const reassigned = new Map<Node, Set<string>>();
  for (const root of [program, outer, fragment])
    walkBound(root, (n, binders) => {
      const targets = new Set<string>();
      addReassigned(n, targets);
      for (const name of targets) {
        const home = homeOf(name, binders, root);
        reassigned.set(home, (reassigned.get(home) ?? new Set()).add(name));
      }
    });
  const functionIn = (home: Node, name: string): Node =>
    home && !reassigned.get(home)?.has(name) ? fixedValue(home, name) : undefined;
  const out: number[] = [];
  walkBound(program, (n, binders) => {
    const m = n.type === 'CallExpression' ? matchLifecycleCall(n, imports, ON_MOUNT) : undefined;
    const fn: Node = m && !binders.has(m.local) ? unwrapTs(n.arguments?.[0]) : undefined;
    if (!isFunctionNode(fn) || !fn.async) return;
    const report = (value: Node, bound: ReadonlyMap<string, Node>, at: number) => {
      let v: Node = unwrapTs(value);
      if (v?.type === 'Identifier') v = functionIn(homeOf(v.name, bound, program), v.name);
      if (isFunctionNode(v) && !(v.body.type === 'BlockStatement' && v.body.body.length === 0)) out.push(at);
    };
    const own = new Set([...scopeIntroducedNames(fn), ...hoistedVarNames(fn.body)]);
    const inner = new Map([...binders, ...[...own].map((name) => [name, fn] as const)]);
    if (fn.body.type !== 'BlockStatement') return report(fn.body, inner, fn.body.start);
    walkEvalScope(
      fn.body,
      (r, _, bound) => {
        if (r.type === 'ReturnStatement') report(r.argument, bound, r.start);
        return undefined;
      },
      own,
      undefined,
      inner
    );
  });
  return out;
}

const NO_NAMES: ReadonlyMap<string, Node> = new Map();

/** Objects that outlive every component. */
const PAGE_OBJECTS = new Set([
  'window',
  'document',
  'document.body',
  'document.documentElement',
  'navigator.serviceWorker',
  'navigator.mediaDevices',
  'window.visualViewport'
]);
/** Events a page gets about once, so a listener left behind has nothing more to do. */
const ONE_TIME_EVENTS = new Set([
  'load',
  'DOMContentLoaded',
  'beforeinstallprompt',
  'appinstalled',
  'controllerchange'
]);

/** `a.b` for a plain member chain on a name. */
function memberPath(node: Node): string | undefined {
  const n: Node = unwrapTs(node);
  if (n?.type === 'Identifier') return n.name;
  const object = n?.type === 'MemberExpression' && !n.computed ? memberPath(n.object) : undefined;
  return object && `${object}.${n.property.name}`;
}

/** Whether listener options are written out and neither end the listener by themselves nor hand it to a signal. */
function keepsListening(options: Node): boolean {
  const o: Node = unwrapTs(options);
  if (!o || o.type === 'Literal') return true;
  return (
    o.type === 'ObjectExpression' &&
    o.properties.every((p: Node) => {
      const key = p.type === 'Property' && !p.computed ? (p.key.name ?? p.key.value) : 'signal';
      return key !== 'signal' && (key !== 'once' || p.value.value === false);
    })
  );
}

/** Whether a function written in place refers to itself by name, the only way it can remove its own listener. */
function namesItself(fn: Node): boolean {
  const params = new Set<string>();
  for (const p of fn.params) addBoundNames(p, params);
  if (!fn.id || params.has(fn.id.name)) return false;
  let found = false;
  /** Property names, which are not references. Walked parent first. */
  const keys = new Set<Node>();
  walkScoped([fn.params, fn.body], (n, shadowed) => {
    if (n.type === 'MemberExpression' && !n.computed) keys.add(n.property);
    if (n.key && !n.computed && !n.shorthand) keys.add(n.key);
    found ||= n.type === 'Identifier' && n.name === fn.id.name && !shadowed.has(n.name) && !keys.has(n);
  });
  return found;
}

/**
 * The timers, page-wide listeners and store subscriptions the instance script starts by itself and keeps
 * no way to stop (correctness/missing-cleanup): the timer's id or the store's unsubscribe is dropped, the
 * listener is a function written in place, or nothing in the component removes one. Starts in an event
 * handler are not read.
 */
function collectUnstoppedStarts(program: Node, outer: Node | undefined, fragment: Node): UnstoppedStart[] {
  const own = new Set([...collectProgramBindings(program), ...hoistedVarNames(program)]);
  const names = new Set([...own, ...(outer ? collectProgramBindings(outer) : [])]);
  const imports = onMountImports(program, outer, own);
  const guards = collectBrowserGuardImports(program);
  if (outer) {
    const outerGuards = collectBrowserGuardImports(outer);
    for (const name of [...outerGuards, ...collectDerivedGuardBindings(outer, outerGuards)]) guards.add(name);
  }
  const browserOnly = browserOnlyRanges(program, guards);
  const inBrowser = (at: number) => browserOnly.some(([from, to]) => at >= from && at < to);
  let removes = false;
  const unsubscribed = new Set<string>();
  for (const root of [program, outer, fragment])
    walkScoped(root, (n, shadowed) => {
      if (n.type === 'Identifier' && n.name === 'removeEventListener') removes = true;
      if (n.type !== 'MemberExpression' || n.property.name !== 'unsubscribe') return;
      // Not only a call: `onDestroy(bus.unsubscribe)` ends it too.
      const path = memberPath(n.object);
      if (path && !shadowed.has(path.split('.')[0]!)) unsubscribed.add(path);
    });
  /** Where each imported name comes from; the instance script hides a name of the module script it binds itself. */
  const sources = new Map<string, string>();
  for (const script of [outer, program])
    for (const stmt of script?.body ?? [])
      if (stmt.type === 'ImportDeclaration' && stmt.importKind !== 'type')
        for (const { local } of stmt.specifiers)
          if (script === program || !own.has(local.name)) sources.set(local.name, stmt.source.value);
  const out = new Map<number, UnstoppedStart>();
  const entered = new Map<Node, { init: boolean; called: boolean }[]>();
  const dropped = new Map<Node, Result>();

  /** Reads an expression whose value the script does not keep; `fn` is the function it runs in. */
  const drop = (
    value: Node,
    where: UnstoppedStart['where'],
    bound: ReadonlyMap<string, Node>,
    fn: Node,
    result: Result
  ): void => {
    const at = value.start;
    let call: Node = unwrapTs(value);
    const discarded = call?.type === 'UnaryExpression' && call.operator === 'void';
    if (discarded) call = unwrapTs(call.argument);
    if (call?.type === 'ChainExpression') call = call.expression;
    if (call?.type !== 'CallExpression') return;
    // Svelte does not wait for the promise of an async function, so it never gets the cleanup in it.
    const kept = result === 'cleanup' && !discarded && !fn.async;
    dropped.set(call, kept ? 'cleanup' : 'lost');
    const server = where === 'init' && !inBrowser(at);
    if (out.has(at) && !server) return;
    const isLocal = (name: string) => names.has(name) || bound.has(name);
    const path = memberPath(call.callee);
    if (!path) return;
    const root = path.split('.')[0]!;
    if (path.endsWith('.subscribe') && sources.has(root) && !bound.has(root)) {
      const store = path.slice(0, -'.subscribe'.length);
      const run: Node = unwrapTs(call.arguments[0]);
      const reads = run?.type === 'Identifier' ? fixedValue(bound.get(run.name) ?? program, run.name) : run;
      if (kept || unsubscribed.has(store) || !isFunctionNode(reads)) return;
      // SvelteKit makes the `$app/stores` stores anew for each server render.
      const stays = server && sources.get(root) !== '$app/stores';
      out.set(at, { at, where, kind: 'subscription', store, ...(stays ? { server } : {}) });
      return;
    }
    if (isLocal(root)) return;
    const callee = path.replace(/^(window|globalThis|self)\.(?=\w+$)/, '');
    if (callee === 'setInterval') {
      out.set(at, { at, where, kind: 'timer', ...(server ? { server } : {}) });
      return;
    }
    if (out.has(at)) return;
    const target = callee === 'addEventListener' ? 'window' : callee.replace(/\.addEventListener$/, '');
    const [event, handler, options]: Node[] = call.arguments.map(unwrapTs);
    if (target === callee || !PAGE_OBJECTS.has(target) || !keepsListening(options)) return;
    if (event?.type !== 'Literal' || ONE_TIME_EVENTS.has(event.value)) return;
    if (isFunctionNode(handler) && !namesItself(handler))
      out.set(at, { at, where, kind: 'listener', event: event.value });
    if (removes || handler?.type !== 'Identifier') return;
    const named = fixedValue(bound.get(handler.name) ?? program, handler.name);
    if (!isFunctionNode(named)) return;
    // The browser adds the same function once, so one made outside the effect piles up per mount, not per run.
    const perRun = where === 'effect' && named.start >= fn.start && named.start < fn.end;
    out.set(at, { at, where: where === 'effect' && !perRun ? 'mount' : where, kind: 'listener', event: event.value });
  };

  const visit = (
    root: Node,
    where: UnstoppedStart['where'],
    binders: ReadonlyMap<string, Node>,
    fn: Node,
    called: boolean
  ): void =>
    walkEvalScope(
      root,
      (n, _, bound) => {
        if (n.type === 'ExpressionStatement') drop(n.expression, where, bound, fn, 'lost');
        if (n.type !== 'CallExpression') return undefined;
        const helper = (id: Node): Node => {
          const value = id?.type === 'Identifier' && !bound.has(id.name) ? fixedValue(program, id.name) : undefined;
          return isFunctionNode(value) ? value : undefined;
        };
        const mount = matchLifecycleCall(n, imports, ON_MOUNT);
        if ((mount && !bound.has(mount.local)) || isEffectCall(n)) {
          const callback: Node = unwrapTs(n.arguments[0]);
          const inline = isFunctionNode(callback);
          const target = inline ? callback : helper(callback);
          if (target) enter(target, mount ? 'mount' : 'effect', inline ? bound : NO_NAMES, 'cleanup', false);
          return true;
        }
        const target = called ? undefined : helper(unwrapTs(n.callee));
        // What only the browser calls starts on mount, whatever the function itself checks.
        if (target)
          enter(target, where === 'init' && inBrowser(n.start) ? 'mount' : where, NO_NAMES, dropped.get(n), true);
        return undefined;
      },
      undefined,
      undefined,
      binders
    );
  const enter = (
    fn: Node,
    where: UnstoppedStart['where'],
    around: ReadonlyMap<string, Node>,
    result: Result | undefined,
    called: boolean
  ): void => {
    const own = [...scopeIntroducedNames(fn), ...hoistedVarNames(fn.body)].map((name) => [name, fn] as const);
    const binders = new Map([...around, ...own]);
    if (result && fn.body.type !== 'BlockStatement') drop(fn.body, where, binders, fn, result);
    else if (result)
      walkEvalScope(
        fn.body,
        (n, _, bound) => {
          if (n.type === 'ReturnStatement' && n.argument) drop(n.argument, where, bound, fn, result);
          return undefined;
        },
        undefined,
        undefined,
        binders
      );
    // Read again only for what no earlier read covered: the server render, or the functions `fn` itself calls.
    const init = where === 'init';
    const reads = entered.get(fn) ?? [];
    if (reads.some((r) => (r.init || !init) && (called || !r.called))) return;
    entered.set(fn, [...reads, { init, called }]);
    visit(fn.body, where, binders, fn, called);
  };
  visit(program, 'init', NO_NAMES, program, false);
  return [...out.values()];
}

/** Orphan lifecycle-call facts for a module-context program (correctness/orphan-lifecycle). */
function collectOrphanLifecycleCalls(program: Node, source: string): OrphanLifecycleCallFact[] {
  const imports = collectSvelteLifecycleImports(program);
  if (imports.locals.size === 0 && imports.namespaces.size === 0) return [];
  return collectOrphanCalls(program, source, (n, shadowed) => {
    const m = matchLifecycleCall(n, imports);
    return m && !shadowed.has(m.local) ? m.canonical : undefined;
  });
}

/** A Svelte runes module file — the whole file is one module-scope program (correctness/orphan-effect). */
const MODULE_FILE_RE = /\.svelte\.(ts|js)$/;

/** What the per-file parsers produce — `ComponentFacts` minus `file`, with `suppressions` always present. */
type ParsedFacts = Omit<ComponentFacts, 'file' | 'suppressions'> & { suppressions: SuppressionDirective[] };

/**
 * Module-scope reactive-state declarations in a runes module (security/shared-state-import): a top-level
 * `let|const x = $state(...)` / `$state.deep(...)` / `$state.raw(...)` declaration, and a module-scope
 * `new` (in a top-level variable declaration) of a same-file top-level class with a
 * `$state` field initializer — recorded under the instance binding's name at the
 * declaration line. Direct top-level statements only (export-unwrapped), mirroring
 * correctness/orphan-effect's pattern-2 conservatism.
 */
function collectModuleStateDecls(program: Node, source: string): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  const body: Node[] = program.body ?? [];
  const statefulClasses = new Set<string>();
  for (const stmt of body) {
    const decl = unwrapExport(stmt);
    if (decl?.type === 'VariableDeclaration') {
      for (const d of decl.declarations ?? []) {
        if (d?.id?.type === 'Identifier' && d.init && isStateDeclaration(unwrapTs(d.init))) {
          out.push({ name: d.id.name, line: lineOf(source, d.start) });
        }
      }
    } else if (decl?.type === 'ClassDeclaration' && decl.id?.type === 'Identifier') {
      const hasStateField = (decl.body?.body ?? []).some(
        (m: Node) => m?.type === 'PropertyDefinition' && m.value && isStateDeclaration(unwrapTs(m.value))
      );
      if (hasStateField) statefulClasses.add(decl.id.name);
    }
  }
  if (statefulClasses.size > 0) {
    for (const stmt of body) {
      const decl = unwrapExport(stmt);
      if (decl?.type !== 'VariableDeclaration') continue;
      for (const d of decl.declarations ?? []) {
        const init = unwrapTs(d?.init);
        if (
          init?.type === 'NewExpression' &&
          init.callee?.type === 'Identifier' &&
          statefulClasses.has(init.callee.name)
        ) {
          out.push({
            name: d.id?.type === 'Identifier' ? d.id.name : init.callee.name,
            line: lineOf(source, d.start)
          });
        }
      }
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * Facts for a `.svelte.ts`/`.svelte.js` runes module (correctness/orphan-effect, correctness/orphan-lifecycle, correctness/server-browser-global,
 * performance/heavy-import, performance/namespace-import, architecture/private-scope-import, architecture/route-component-import).
 * The whole file runs at import time, so only `orphanEffects`, `orphanLifecycleCalls`, `browserGlobalRefs`,
 * `moduleStateDecls`, `imports`/`importSpans`/`namespaceImports`, and `suppressions` are populated —
 * `loc` stays 0 so architecture/component-size skips module files (there is no component to size), and
 * the rest of the component-only facts stay empty. Uses `parseModuleProgram` to get the ESTree program
 * from the wrapped source; the 1-line wrap prefix is subtracted from every reported line.
 */
function parseModuleFacts(source: string, filename: string): ParsedFacts {
  const { program, wrapped } = parseModuleProgram(source, filename);
  const shift = (line: number) => Math.max(0, line - 1);
  const orphanEffects = program
    ? collectOrphanEffects(program, wrapped).map((f) => ({ ...f, line: shift(f.line) }))
    : [];
  const orphanLifecycleCalls = program
    ? collectOrphanLifecycleCalls(program, wrapped).map((f) => ({ ...f, line: shift(f.line) }))
    : [];
  const browserGlobalRefs: BrowserGlobalRefFact[] = program
    ? collectBrowserGlobalRefs(program, wrapped).map((r) => ({ ...r, line: shift(r.line), context: 'module' as const }))
    : [];
  const moduleStateDecls = program
    ? collectModuleStateDecls(program, wrapped).map((d) => ({ ...d, line: shift(d.line) }))
    : [];
  const basePathLinks: BasePathLinkFact[] = [];
  if (program) {
    const locals = collectNamedImportAliases(program, '$app/navigation', GOTO_NAMES);
    const raw: BasePathLinkFact[] = [];
    collectGotoLinks(locals, [program], wrapped, raw);
    for (const l of raw) basePathLinks.push({ ...l, line: shift(l.line) });
    basePathLinks.sort((a, b) => a.line - b.line);
  }
  const invalidations = program
    ? collectInvalidations([program], [program], wrapped).map((i) => ({ ...i, line: shift(i.line) }))
    : [];
  const importSpans: ComponentFacts['importSpans'] = [];
  const namespaceImports: { source: string; line: number }[] = [];
  if (program) {
    const rawImportSpans: ComponentFacts['importSpans'] = [];
    collectImportSources(program, wrapped, rawImportSpans);
    for (const s of rawImportSpans) importSpans.push({ ...s, line: shift(s.line) });
    const rawNamespaceImports: { source: string; line: number }[] = [];
    collectNamespaceImports(program, wrapped, rawNamespaceImports, [program]);
    for (const n of rawNamespaceImports) namespaceImports.push({ ...n, line: shift(n.line) });
  }
  const imports = importSpans.map((s) => s.source);
  return {
    eachBlocks: [],
    effects: [],
    effectBrowserGuards: [],
    htmlTags: [],
    javascriptUrls: [],
    loc: 0,
    propCount: 0,
    imports,
    importSpans,
    namespaceImports,
    constableStates: [],
    mutatedProps: [],
    stalePropDerivations: [],
    rawableStates: [],
    nonreactiveBuiltinStates: [],
    checkableBindValues: [],
    ...(invalidations.length > 0 ? { invalidations } : {}),
    basePathLinks,
    suppressions: collectSuppressions(source),
    commentLinks: collectCommentLinks(source, { wholeFileIsScript: true }),
    orphanEffects,
    orphanLifecycleCalls,
    browserGlobalRefs,
    moduleStateDecls
  };
}

type StateFacts = Pick<
  ParsedFacts,
  'constableStates' | 'stalePropDerivations' | 'rawableStates' | 'nonreactiveBuiltinStates'
>;

/**
 * Add to `out` what `program`'s top-level declarations make of `$state` and props, read with the `fragment` that sees
 * them. The states in `held` are in hands that are not followed, so unmutated-state and state-raw leave them out.
 */
function collectStateFacts(
  program: Node,
  fragment: Node,
  propNames: Set<string>,
  source: string,
  isLegacy: boolean,
  out: StateFacts,
  held: ReadonlySet<string> = new Set()
): void {
  if (propNames.size > 0) {
    const candidates = collectStalePropCandidates(program, propNames, source);
    if (candidates.length > 0) {
      const candidateNames = new Set(candidates.map((c) => c.name));
      const disqualified = new Set<string>();
      collectStateWrites(program, candidateNames, disqualified);
      if (fragment) {
        collectStateWrites(fragment, candidateNames, disqualified);
        collectTemplateEscapes(fragment, candidateNames, disqualified);
      }
      const referenced = new Set<string>();
      if (fragment) collectFragmentRefs(fragment, candidateNames, referenced);
      // `c.name` is the derived LOCAL variable (e.g. `color`), never the prop itself (e.g.
      // `type`) — legacy-ness is a per-component property (export let vs $props(), never
      // mixed), not per-candidate, so every candidate here shares the same flag.
      for (const c of candidates) {
        if (!disqualified.has(c.name) && referenced.has(c.name)) {
          out.stalePropDerivations.push(isLegacy ? { ...c, legacy: true } : c);
        }
      }
    }
  }
  const stateNames = new Set<string>();
  const stateDecls: { name: string; line: number }[] = [];
  walkEstree(program, (n) => {
    if (n.type !== 'VariableDeclarator' || n.id?.type !== 'Identifier' || !isStateDeclaration(unwrapTs(n.init))) return;
    stateNames.add(n.id.name);
    stateDecls.push({ name: n.id.name, line: lineOf(source, n.start) });
  });
  const writtenOrEscaped = new Set<string>();
  const script = collectStateWrites(program, stateNames, writtenOrEscaped, undefined, true);
  const scriptAliases = script.aliases;
  if (fragment) {
    // A handler may run after the script or a handler rebinds the local, so a local rebound in
    // either, outside a binding of its own name, is not followed into handlers unless it is rebound
    // within the same state, nor taken for the whole state unless rebound to the whole of it. A
    // rebinding through another such local depends on that one, so walk again until nothing more is dropped.
    for (let size = -1; size !== scriptAliases.size + script.whole.size;) {
      size = scriptAliases.size + script.whole.size;
      for (const root of [program, fragment])
        walkScoped(root, (n, scope) => {
          const names = new Set<string>();
          addReassigned(n, names);
          const to = rebindRoot(n);
          const owner = to === undefined || scope.has(to) ? undefined : stateNames.has(to) ? to : scriptAliases.get(to);
          const toWhole = owner !== undefined && (stateNames.has(to!) || script.whole.has(to!));
          for (const name of names) {
            const within = to === name || (owner !== undefined && owner === scriptAliases.get(name));
            if (!scope.has(name) && !within) scriptAliases.delete(name);
            if (!scope.has(name) && !(rebindsWhole(n) && (to === name || toWhole))) script.whole.delete(name);
          }
        });
    }
    collectStateWrites(fragment, stateNames, writtenOrEscaped, undefined, true, script);
    // A script local holding a state or part of it hands the state out wherever the template hands it out.
    const handedOut = new Set([...stateNames, ...scriptAliases.keys()]);
    const escaped = new Set<string>();
    collectTemplateEscapes(fragment, handedOut, escaped);
    collectDirectiveEscapes(fragment, handedOut, escaped);
    collectEachContextTaint(fragment, handedOut, escaped, false);
    for (const name of escaped) writtenOrEscaped.add(scriptAliases.get(name) ?? name);
  }
  for (const d of stateDecls) {
    if (!writtenOrEscaped.has(d.name) && !held.has(d.name)) out.constableStates.push(d);
  }
  const rawableCandidates: { name: string; line: number }[] = [];
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations ?? []) {
      if (d?.id?.type !== 'Identifier' || !d.init) continue;
      const init: Node = unwrapTs(d.init);
      if (!isPlainStateCall(init)) continue;
      const arg = unwrapTs(init.arguments?.[0]);
      if (arg?.type === 'ObjectExpression' || arg?.type === 'ArrayExpression') {
        rawableCandidates.push({ name: d.id.name, line: lineOf(source, d.start) });
      }
    }
  }
  if (rawableCandidates.length > 0) {
    const candNames = new Set(rawableCandidates.map((c) => c.name));
    const union = new Set<string>();
    const kinds = new Map<string, Set<WriteKind>>();
    collectStateWrites(program, candNames, union, kinds);
    if (fragment) {
      collectStateWrites(fragment, candNames, union, kinds);
      collectTemplateEscapes(fragment, candNames, union, kinds);
    }
    const aliasEscapes = new Set<string>();
    collectAliasRefs(program, candNames, aliasEscapes);
    const eachTaint = new Set<string>();
    if (fragment) {
      collectFragmentAliasRefs(fragment, candNames, aliasEscapes);
      collectDirectiveEscapes(fragment, candNames, aliasEscapes);
      collectEachContextTaint(fragment, candNames, eachTaint);
    }
    for (const c of rawableCandidates) {
      const k = kinds.get(c.name);
      const reassigned = k?.has('reassign') ?? false;
      const dirty =
        (k !== undefined && [...k].some((kind) => kind !== 'reassign')) ||
        aliasEscapes.has(c.name) ||
        eachTaint.has(c.name) ||
        held.has(c.name);
      if (reassigned && !dirty) out.rawableStates.push(c);
    }
  }
  const builtinCandidates = new Map<string, { type: string; line: number }>();
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations ?? []) {
      if (d?.id?.type !== 'Identifier' || !d.init) continue;
      const init: Node = unwrapTs(d.init);
      if (!isPlainStateCall(init) && !(isStateDeclaration(init) && init.callee.property?.name === 'deep')) continue;
      const arg = unwrapTs(init.arguments?.[0]);
      if (
        arg?.type === 'NewExpression' &&
        arg.callee?.type === 'Identifier' &&
        BUILTIN_STATE_TYPES.has(arg.callee.name)
      ) {
        builtinCandidates.set(d.id.name, { type: arg.callee.name, line: lineOf(source, d.start) });
      }
    }
  }
  if (builtinCandidates.size > 0) {
    const types = new Map([...builtinCandidates].map(([n, meta]) => [n, meta.type]));
    const mutatedBuiltins = new Set<string>();
    const reassignedBuiltins = new Set<string>();
    collectBuiltinStateSignals(program, types, mutatedBuiltins, reassignedBuiltins);
    if (fragment) collectBuiltinStateSignals(fragment, types, mutatedBuiltins, reassignedBuiltins);
    for (const [name, meta] of builtinCandidates) {
      if (mutatedBuiltins.has(name) && !reassignedBuiltins.has(name)) {
        out.nonreactiveBuiltinStates.push({ name, type: meta.type, line: meta.line });
      }
    }
  }
}

/**
 * Add the state of each of `owners` (a local and the state it holds) that a `{const}`, `{let}` or `{@const}` under
 * `node` reads, directly or as an item of an `{#each}`: the local the tag declares may hold part of it. An item of a
 * nested `{#each}` that the template writes to or hands out counts too.
 */
function collectTagReads(node: Node, owners: ReadonlyMap<string, string>, acc: Set<string>): void {
  const lists = new Map<Node, Node>();
  walkScoped(node, (n, shadowed) => {
    if (n.type === 'ConstTag' || n.type === 'DeclarationTag') {
      const read = new Set<string>();
      collectAliasRefs(n.declaration, new Set(owners.keys()), read, shadowed);
      for (const name of read) acc.add(owners.get(name)!);
    } else if (n.type === 'EachBlock' && n.context) lists.set(n.expression, n);
    // The list is read where it is visited, outside the items: in `{#each rows as rows}` it is the outer `rows`.
    const each = lists.get(n);
    if (!each) return;
    const list = rootObjectName(n) ?? '';
    const owner = shadowed.has(list) ? undefined : owners.get(list);
    if (owner === undefined) return;
    const items = new Set<string>();
    addBoundNames(each.context, items);
    const taint = new Set<string>();
    collectEachContextTaint(each.body, items, taint, false);
    if (taint.size > 0) acc.add(owner);
    collectTagReads(each.body, new Map([...items].map((name) => [name, owner])), acc);
  });
}

/** A component's content or a block that may run again and so read a prop afresh: the component is not an import, the tag name or the key changes, or a snippet is rendered by such a block. */
function mayRunAgain(n: Node, imported: ReadonlySet<string>, shadowed: ReadonlySet<string>): boolean {
  if (n.type === 'Component') return !imported.has(n.name.split('.')[0]) || shadowed.has(n.name.split('.')[0]);
  return ['KeyBlock', 'AwaitBlock', 'SvelteElement', 'SvelteComponent', 'SnippetBlock'].includes(n.type);
}

/**
 * Each fragment with `{let …}` or `{const …}` tags, as the script and the template of a component of its own: only that
 * fragment sees what its tags declare, as only the template sees a script's locals. The tags are left out of
 * the template, where they would shadow the names being looked for. A prop is left out where its plain copy may be
 * made again, and `held` names the states that a tag of a nested block may hold part of.
 */
function collectTagScopes(
  root: Node,
  propNames: Set<string>,
  imported: ReadonlySet<string>
): { program: Node; fragment: Node; propNames: Set<string>; held: Set<string> }[] {
  const scopes: ReturnType<typeof collectTagScopes> = [];
  const rerun: [number, number][] = [];
  walkScoped(root, (n, shadowed) => {
    if (mayRunAgain(n, imported, shadowed)) rerun.push([n.start, n.end]);
    if (n.type !== 'Fragment') return;
    const tags = n.nodes.filter((c: Node) => c.type === 'DeclarationTag');
    if (tags.length === 0) return;
    const at = tags[0].start;
    const copiesFresh = rerun.some(([start, end]) => start <= at && at < end);
    const fragment = { ...n, nodes: n.nodes.filter((c: Node) => c.type !== 'DeclarationTag') };
    const objects = new Map<string, string>();
    for (const d of tags.flatMap((t: Node) => t.declaration.declarations)) {
      const init: Node = unwrapTs(d.init);
      const owner = objects.get(rootObjectName(init) ?? '');
      if (owner !== undefined) {
        const parts = new Set<string>();
        addBoundNames(d.id, parts);
        for (const name of parts) objects.set(name, owner);
      } else if (d.id.type === 'Identifier' && isStateDeclaration(init)) {
        if (!isPrimitiveLiteral(unwrapTs(init.arguments[0]))) objects.set(d.id.name, d.id.name);
      }
    }
    const held = new Set<string>();
    if (objects.size > 0) collectTagReads(fragment, objects, held);
    scopes.push({
      program: { type: 'Program', start: at, end: n.nodes.at(-1).end, body: tags.map((t: Node) => t.declaration) },
      fragment,
      propNames: new Set(copiesFresh ? [] : [...propNames].filter((name) => !shadowed.has(name))),
      held
    });
  });
  return scopes;
}

/**
 * Parse one source file's facts (CLI/static + vite build mode): a `.svelte` component's
 * reactivity/correctness + security + architecture facts, or a `.svelte.ts`/`.svelte.js`
 * runes module's orphan-$effect facts (correctness/orphan-effect).
 */
export function parseComponentFacts(source: string, filename: string): ParsedFacts {
  if (MODULE_FILE_RE.test(filename)) return parseModuleFacts(source, filename);

  const ast = parseSvelte(source, filename) as Node;
  const eachBlocks: EachBlockFact[] = [];
  const scriptPrograms = [ast.module?.content, ast.instance?.content].filter(Boolean) as Node[];
  const listImports = new Map<string, ImportBinding>();
  const lists = collectConstantLists(scriptPrograms, ast.fragment ?? ast, { imports: listImports });
  collectEachBlocks(ast.fragment ?? ast, source, eachBlocks, lists, listImports);
  const htmlTags: SourceSpan[] = [];
  const javascriptUrls: SourceSpan[] = [];
  collectSecurityFacts(ast.fragment ?? ast, source, htmlTags, javascriptUrls);
  const checkableBindValues: CheckableBindValueFact[] = [];
  collectCheckableBindValues(ast.fragment ?? ast, source, checkableBindValues);
  const patternQuantifiers: PatternQuantifierFact[] = [];
  collectPatternQuantifiers(ast.fragment ?? ast, source, patternQuantifiers);
  const formActions = collectFormActions(ast.fragment, scriptPrograms, source);
  const ariaElements: AriaElementFact[] = [];
  collectAriaElements(ast.fragment ?? ast, source, ariaElements);
  const elements: ElementFact[] = [];
  collectElements(ast.fragment ?? ast, source, elements, ast.options?.namespace === 'svg');
  const interactiveNestings: InteractiveNestingFact[] = [];
  collectInteractiveNestings(ast.fragment ?? ast, source, interactiveNestings, []);
  const ariaHiddenFocusables: AriaHiddenFocusFact[] = [];
  collectAriaHiddenFocusables(ast.fragment ?? ast, source, ariaHiddenFocusables, []);
  const unnamedInteractive: UnnamedInteractiveFact[] = [];
  const labelTargets = { ids: new Set<string>(), nodes: new Set<Node>() };
  collectLabelTargets(ast.fragment ?? ast, labelTargets);
  collectUnnamedInteractive(ast.fragment ?? ast, source, unnamedInteractive, labelTargets);
  const unassociatedLabels: { line: number }[] = [];
  collectUnassociatedLabels(ast.fragment ?? ast, source, unassociatedLabels);
  const bulletTexts: { line: number; char: string }[] = [];
  collectBulletTexts(ast.fragment ?? ast, source, bulletTexts, false);
  const selectsMissingPlaceholder: { line: number }[] = [];
  collectSelectsMissingPlaceholder(ast.fragment ?? ast, source, selectsMissingPlaceholder);
  const timesMissingDatetime: { line: number; text: string }[] = [];
  collectTimesMissingDatetime(ast.fragment ?? ast, source, timesMissingDatetime);
  const videosAutoplayNoMuted: { line: number }[] = [];
  collectVideosAutoplayNoMuted(ast.fragment ?? ast, source, videosAutoplayNoMuted, ast.options?.namespace === 'svg');
  const duplicateDts: { line: number; text: string }[] = [];
  collectDuplicateDts(ast.fragment ?? ast, source, duplicateDts, ast.options?.namespace === 'svg');
  const basePathLinks: BasePathLinkFact[] = [];
  collectHrefLinks(ast.fragment ?? ast, source, basePathLinks);
  const gotoPrograms = [ast.module?.content, ast.instance?.content].filter(Boolean) as Node[];
  const gotoLocals = new Set<string>();
  for (const p of gotoPrograms)
    for (const n of collectNamedImportAliases(p, '$app/navigation', GOTO_NAMES)) {
      gotoLocals.add(n);
    }
  collectGotoLinks(gotoLocals, [...gotoPrograms, ast.fragment], source, basePathLinks);
  basePathLinks.sort((a, b) => a.line - b.line);
  const invalidations = collectInvalidations(scriptPrograms, [...scriptPrograms, ast.fragment], source);
  const loc = countLines(source);
  const suppressions = collectSuppressions(source);

  // Imports live in either the instance (<script>) or module (<script module>) program.
  const moduleProgram = ast.module?.content;
  const importSpans: ComponentFacts['importSpans'] = [];
  const namespaceImports: { source: string; line: number }[] = [];
  const usageRoots = [moduleProgram, ast.instance?.content, ast.fragment].filter(Boolean) as Node[];
  if (moduleProgram) {
    collectImportSources(moduleProgram, source, importSpans);
    collectNamespaceImports(moduleProgram, source, namespaceImports, usageRoots);
  }
  const orphanEffects: OrphanEffectFact[] = moduleProgram ? collectOrphanEffects(moduleProgram, source) : [];
  const orphanLifecycleCalls: OrphanLifecycleCallFact[] = moduleProgram
    ? collectOrphanLifecycleCalls(moduleProgram, source)
    : [];
  const browserGlobalRefs: BrowserGlobalRefFact[] = [];
  // <script> can reference every top-level snippet and <script module> only a hoisted one; a snippet nested in a block is scoped to that block.
  const topSnippets = new Set<string>(
    (ast.fragment?.nodes ?? []).flatMap((n: Node) => (n.type === 'SnippetBlock' ? [n.expression.name] : []))
  );
  if (moduleProgram) {
    // The compiler hoists instance-script imports to module scope; the instance's other bindings stay out of reach.
    const hoisted = hoistableSnippets(ast.fragment, ast.instance?.content, moduleProgram);
    collectImportedLocalNames(ast.instance?.content, hoisted);
    for (const r of collectBrowserGlobalRefs(moduleProgram, source, { bound: hoisted })) {
      browserGlobalRefs.push({ ...r, context: 'module' });
    }
  }

  const sequentialAwaits = classifyAwaits(
    ast.instance?.content.body ?? [],
    (start) => lineOf(source, start),
    ast.module?.content.body
  ).independentLines;
  const effects: EffectFact[] = [];
  const effectBrowserGuards: EffectBrowserGuardFact[] = [];
  const stateFacts: StateFacts = {
    constableStates: [],
    stalePropDerivations: [],
    rawableStates: [],
    nonreactiveBuiltinStates: []
  };
  const mutatedProps: { name: string; line: number; legacy?: boolean }[] = [];
  let propCount = 0;
  const program = ast.instance?.content;
  const asyncMountCleanups = program
    ? collectAsyncMountCleanups(program, moduleProgram, ast.fragment).map((at) => lineOf(source, at))
    : [];
  const unstoppedStarts = program
    ? collectUnstoppedStarts(program, moduleProgram, ast.fragment).map(({ at, ...s }) => ({
        ...s,
        line: lineOf(source, at)
      }))
    : [];
  const derivedFunctions = program ? collectDerivedFunctions(program, ast.fragment, source) : [];
  const pageParamReads = program ? collectPageParamReads(program, scriptPrograms, ast.fragment, source) : [];
  if (program) {
    collectImportSources(program, source, importSpans);
    collectNamespaceImports(program, source, namespaceImports, usageRoots);
    propCount = countProps(program);
    // A component is either runes-mode ($props()) or legacy-mode (export let), never both —
    // Svelte rejects mixing them — so at most one of these two sets is ever non-empty.
    const legacyPropNames = collectLegacyPropNames(program);
    const nonBindableProps = new Set([...collectPropNames(program, false), ...legacyPropNames]);
    const rawMutations: { name: string; line: number }[] = [];
    const ownApi = nonCollectionProps(program);
    collectPropMutations(program, nonBindableProps, source, rawMutations, legacyPropNames, ownApi);
    if (ast.fragment)
      collectPropMutations(ast.fragment, nonBindableProps, source, rawMutations, legacyPropNames, ownApi);
    const isLegacy = legacyPropNames.size > 0;
    for (const m of rawMutations) mutatedProps.push(legacyPropNames.has(m.name) ? { ...m, legacy: true } : m);
    collectStateFacts(
      program,
      ast.fragment,
      new Set([...collectPropNames(program, true), ...legacyPropNames]),
      source,
      isLegacy,
      stateFacts
    );
    const stateNames = new Set<string>();
    const reactiveNames = new Set<string>();
    collectImportedLocalNames(program, reactiveNames);
    collectNewExprLocalNames(program, reactiveNames);
    if (moduleProgram) {
      collectImportedLocalNames(moduleProgram, reactiveNames);
      collectNewExprLocalNames(moduleProgram, reactiveNames);
      collectAliasLocalNames(moduleProgram, reactiveNames);
    }
    collectAliasLocalNames(program, reactiveNames);
    walkEstree(program, (n) => {
      if (n.type !== 'VariableDeclarator' || !n.init) return;
      const init = unwrapTs(n.init);
      if (isStateDeclaration(init) && n.id?.type === 'Identifier') stateNames.add(n.id.name);
      if (isStateDeclaration(init) || isDerivedDeclaration(init) || isPropsCall(init))
        addBoundNames(n.id, reactiveNames);
    });
    const effectRanges: Array<[number, number]> = [];
    walkEstree(program, (n) => {
      if (n.type !== 'CallExpression' || !isEffectCall(n)) return;
      const fn = n.arguments?.[0];
      const isFn = fn?.type === 'ArrowFunctionExpression' || fn?.type === 'FunctionExpression';
      effects.push({
        line: lineOf(source, n.start),
        assignsOnlyState: isFn ? bodyOnlyAssignsState(fn, stateNames) : false,
        mountOnly: isFn ? !bodyIsEmpty(fn) && !bodyReadsReactive(fn, reactiveNames) : false
      });
      if (isFn) effectRanges.push([fn.start, fn.end]);
    });
    const outerNames = new Set([...topSnippets, ...(moduleProgram ? collectProgramBindings(moduleProgram) : [])]);
    const outerGuards = moduleProgram ? collectBrowserGuardImports(moduleProgram) : new Set<string>();
    for (const g of collectBrowserChecks(program, effectRanges, outerGuards, outerNames))
      effectBrowserGuards.push({ line: lineOf(source, g.start), deadCode: g.deadCode });
    // Instance top level runs on the server during SSR (correctness/instance-browser-global). The module
    // script's guard bindings (raw browser imports + module-level derived guards)
    // and top-level bindings are visible here — pass them in.
    let moduleExtra = { guards: new Set<string>(), bound: topSnippets };
    if (moduleProgram) {
      const moduleBrowserImports = collectBrowserGuardImports(moduleProgram);
      moduleExtra = {
        guards: new Set([...moduleBrowserImports, ...collectDerivedGuardBindings(moduleProgram, moduleBrowserImports)]),
        bound: new Set([...collectProgramBindings(moduleProgram), ...topSnippets])
      };
    }
    for (const r of collectBrowserGlobalRefs(program, source, moduleExtra)) {
      browserGlobalRefs.push({ ...r, context: 'instance' });
    }
  }
  const propNames = program ? collectPropNames(program, true) : new Set<string>();
  const imported = new Set<string>();
  for (const p of scriptPrograms) collectImportedLocalNames(p, imported);
  for (const scope of collectTagScopes(ast.fragment, propNames, imported))
    collectStateFacts(scope.program, scope.fragment, scope.propNames, source, false, stateFacts, scope.held);
  const imports = importSpans.map((s) => s.source);
  return {
    eachBlocks,
    effects,
    effectBrowserGuards,
    ...(asyncMountCleanups.length > 0 ? { asyncMountCleanups } : {}),
    ...(unstoppedStarts.length > 0 ? { unstoppedStarts } : {}),
    htmlTags,
    javascriptUrls,
    loc,
    propCount,
    imports,
    importSpans,
    namespaceImports,
    ...stateFacts,
    mutatedProps,
    checkableBindValues,
    patternQuantifiers,
    ...(derivedFunctions.length > 0 ? { derivedFunctions } : {}),
    ...(pageParamReads.length > 0 ? { pageParamReads } : {}),
    ...(rendersChildrenInKey(ast.fragment) ? { keysChildren: true as const } : {}),
    ...(formActions.length > 0 ? { formActions } : {}),
    ...(invalidations.length > 0 ? { invalidations } : {}),
    basePathLinks,
    orphanEffects,
    orphanLifecycleCalls,
    browserGlobalRefs,
    moduleStateDecls: [],
    suppressions,
    commentLinks: collectCommentLinks(source),
    ariaElements,
    elements,
    interactiveNestings,
    ariaHiddenFocusables,
    unnamedInteractive,
    unassociatedLabels,
    bulletTexts,
    selectsMissingPlaceholder,
    timesMissingDatetime,
    videosAutoplayNoMuted,
    duplicateDts,
    ...(sequentialAwaits.length > 0 && { sequentialAwaits })
  };
}
