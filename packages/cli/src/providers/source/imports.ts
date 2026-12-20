import type { Expression, Node, Pattern, Program, VariableDeclarator } from 'estree';
import type { AST } from 'svelte/compiler';
import { addReassigned, unwrapTs, walkBound, walkEstree } from '@svelte-vitals/core/internal';

/** A resolved import binding: which module, and which export ('default' for default imports, '*' for a namespace). */
export interface ImportInfo {
  source: string;
  imported: string;
}

/** local identifier -> import binding. */
export type ImportMap = Map<string, ImportInfo>;

export function addImportsFromProgram(program: Program | null | undefined, map: ImportMap): void {
  for (const node of program?.body ?? []) {
    if (node.type !== 'ImportDeclaration') continue;
    const source = String(node.source.value ?? '');
    for (const spec of node.specifiers) {
      const local = spec.local?.name;
      if (!local) continue;
      if (spec.type === 'ImportDefaultSpecifier') {
        map.set(local, { source, imported: 'default' });
      } else if (spec.type === 'ImportNamespaceSpecifier') {
        map.set(local, { source, imported: '*' });
      } else if (spec.type === 'ImportSpecifier') {
        // `imported` is an Identifier (`.name`) for normal specifiers, or a string
        // Literal (`.value`) for string-literal specifiers (`import { 'a-b' as c }`).
        // Falling back to `local` would mislabel the latter (`c` instead of `a-b`).
        const imported = spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value;
        map.set(local, { source, imported: typeof imported === 'string' ? imported : local });
      }
    }
  }
}

/** Collect import bindings from both the instance and module `<script>` blocks. */
export function collectImports(ast: AST.Root): ImportMap {
  const map: ImportMap = new Map();
  addImportsFromProgram(ast.instance?.content, map);
  addImportsFromProgram(ast.module?.content, map);
  return map;
}

/** The binding a component tag names: a plain import, or a member of a namespace import (`<Page.Title>`). */
export function importOf(imports: ImportMap, name: string): ImportInfo | undefined {
  const direct = imports.get(name);
  if (direct) return direct;
  const dot = name.indexOf('.');
  if (dot < 0) return undefined;
  const ns = imports.get(name.slice(0, dot));
  const member = name.slice(dot + 1);
  return ns?.imported === '*' && !member.includes('.') ? { source: ns.source, imported: member } : undefined;
}

/**
 * The identifiers a component expression can evaluate to (`cond ? A : B`, `a ?? B`), with `''`
 * standing for any other value — nothing rendered, or something not followed.
 */
function candidatesOf(expr: Expression): string[] {
  if (expr.type === 'Identifier') return expr.name === 'undefined' ? [''] : [expr.name];
  if (expr.type === 'ConditionalExpression') return [...candidatesOf(expr.consequent), ...candidatesOf(expr.alternate)];
  if (expr.type === 'LogicalExpression') {
    // `a && B` renders `a`'s falsy value when it does not render B.
    return [...(expr.operator === '&&' ? [''] : candidatesOf(expr.left)), ...candidatesOf(expr.right)];
  }
  return [''];
}

function isDerivedCall(init: Expression | null | undefined): boolean {
  return init?.type === 'CallExpression' && init.callee.type === 'Identifier' && init.callee.name === '$derived';
}

function addBinding(
  decl: VariableDeclarator,
  out: Map<string, string[]>,
  isImport: (name: string) => boolean = () => true
): void {
  if (decl.id.type !== 'Identifier' || !decl.init) return;
  const init = decl.init;
  const derived =
    init.type === 'CallExpression' &&
    init.callee.type === 'Identifier' &&
    init.callee.name === '$derived' &&
    init.arguments.length === 1
      ? (init.arguments[0] as Expression)
      : init;
  // `{@const}` and `{const}` are block-scoped, so one name can hold a different component in each arm.
  const candidates = candidatesOf(derived).map((name) => (isImport(name) ? name : ''));
  out.set(decl.id.name, [...new Set([...(out.get(decl.id.name) ?? []), ...candidates])]);
}

/** How often a binding is assigned: one a block of the template introduces, or one of the script (no `binder`). */
type AssignmentCount = (name: string, binder?: Node) => number;

function addTagBindings(fragment: AST.Fragment, assignments: AssignmentCount, out: Map<string, string[]>) {
  const add = (name: string, candidates: string[]) =>
    out.set(name, [...new Set([...(out.get(name) ?? []), ...candidates])]);
  const script = new Set(out.keys());
  /** The blocks whose tags declare each name. */
  const blocks = new Map<string, Set<Node | undefined>>();
  walkBound(fragment, (n, binders) => {
    if (n.type !== 'ConstTag' && n.type !== 'DeclarationTag') return;
    const { kind, declarations } = (n as AST.ConstTag | AST.DeclarationTag).declaration;
    for (const decl of declarations) {
      const { id, init } = decl;
      if (id.type !== 'Identifier') continue;
      blocks.set(id.name, (blocks.get(id.name) ?? new Set()).add(binders.get(id.name)));
      // An `{#each}` item, a snippet parameter or another tag hides the import of that name.
      if (kind === 'const' || (isDerivedCall(init) && assignments(id.name, binders.get(id.name)) === 0))
        addBinding(decl, out, (name) => !binders.has(name));
      // A plain `let` is not followed, and it may be what a use of this name in another block refers to.
      else add(id.name, ['']);
    }
  });
  // Uses are looked up by name alone, so a name also gets what it means outside the blocks of its tags.
  walkBound(fragment, (n, binders) => {
    const use = n as AST.TemplateNode;
    const e = use.type === 'SvelteComponent' ? use.expression : undefined;
    const name = use.type === 'Component' ? use.name : e?.type === 'Identifier' ? e.name : '';
    const own = blocks.get(name);
    if (!own || own.has(binders.get(name))) return;
    if (binders.has(name)) add(name, ['']);
    else if (!script.has(name)) add(name, [name]);
  });
}

/**
 * What a component local may hold: an identifier (`''`: anything else), or a module a function
 * body loads with `import()` — mounted only in the browser, after that function runs.
 */
export type ComponentCandidate = string | ImportInfo;

/** The literal specifier of `import('<literal>')`, awaited or not. */
function importSpec(expr: Node | null | undefined): string | undefined {
  const e = expr?.type === 'AwaitExpression' ? expr.argument : expr;
  return e?.type === 'ImportExpression' && e.source.type === 'Literal' && typeof e.source.value === 'string'
    ? e.source.value
    : undefined;
}

/** Names a local by its name and the scope that declares it. */
type KeyOf = (name: string) => string;

/** `import()` results held in locals, by `KeyOf`: whole modules (`const m = await import(…)`, `Promise.all`) and destructured exports. */
interface DynamicLocals {
  modules: Map<string, string>;
  exports: Map<string, ImportInfo>;
}

function addDynamicLocals(id: Pattern, init: Expression | null | undefined, out: DynamicLocals, keyOf: KeyOf): void {
  const spec = importSpec(init);
  if (id.type === 'Identifier' && spec) out.modules.set(keyOf(id.name), spec);
  else if (id.type === 'ObjectPattern' && spec) {
    for (const p of id.properties) {
      if (p.type !== 'Property' || p.computed || p.value.type !== 'Identifier') continue;
      const key = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : undefined;
      if (key) out.exports.set(keyOf(p.value.name), { source: spec, imported: key });
    }
  } else if (id.type === 'ArrayPattern' && init?.type === 'AwaitExpression') {
    const call = init.argument;
    const isAll =
      call.type === 'CallExpression' &&
      call.callee.type === 'MemberExpression' &&
      call.callee.object.type === 'Identifier' &&
      call.callee.object.name === 'Promise' &&
      call.callee.property.type === 'Identifier' &&
      call.callee.property.name === 'all' &&
      call.arguments[0]?.type === 'ArrayExpression';
    if (!isAll) return;
    const elements = (call.arguments[0] as { elements: (Node | null)[] }).elements;
    id.elements.forEach((el, i) => {
      const s = importSpec(elements[i]);
      if (el?.type === 'Identifier' && s) out.modules.set(keyOf(el.name), s);
    });
  }
}

/** The export an assigned value names: `(await import(…)).X`, `m.X` for an `import()` module local, or a destructured export. */
function dynamicExport(expr: Expression, locals: DynamicLocals, keyOf: KeyOf): ImportInfo | undefined {
  if (expr.type === 'Identifier') return locals.exports.get(keyOf(expr.name));
  if (expr.type !== 'MemberExpression' || expr.computed || expr.property.type !== 'Identifier') return undefined;
  const spec =
    expr.object.type === 'Identifier' ? locals.modules.get(keyOf(expr.object.name)) : importSpec(expr.object);
  return spec ? { source: spec, imported: expr.property.name } : undefined;
}

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

/**
 * Top-level `let`s (`$state`) a function assigns a component loaded with `import()` —
 * `onMount(async () => { C = (await import('./C.svelte')).default })`. Every other value they may
 * hold counts as `''`, since a `let` is runtime state.
 */
function addDynamicBindings(ast: AST.Root, out: Map<string, ComponentCandidate[]>): void {
  const lets = new Set<string>();
  for (const node of ast.instance?.content.body ?? []) {
    if (node.type !== 'VariableDeclaration' || node.kind !== 'let') continue;
    for (const decl of node.declarations) if (decl.id.type === 'Identifier') lets.add(decl.id.name);
  }
  if (lets.size === 0) return;
  const roots = [ast.instance?.content, ast.fragment];
  const locals: DynamicLocals = { modules: new Map(), exports: new Map() };
  const scopes = new Map<Node | undefined, number>();
  const keyIn =
    (binders: ReadonlyMap<string, Node>): KeyOf =>
    (name) => {
      const scope = binders.get(name);
      if (!scopes.has(scope)) scopes.set(scope, scopes.size);
      return `${scopes.get(scope)}:${name}`;
    };
  /** The nodes inside a function body. */
  const deferred = new Set<Node>();
  walkBound(roots, (n, binders) => {
    if (n.type === 'VariableDeclarator') addDynamicLocals(n.id, n.init, locals, keyIn(binders));
    if (FUNCTION_TYPES.has(n.type) && !deferred.has(n)) walkEstree(n, (inner) => deferred.add(inner));
  });
  const found = new Map<string, ComponentCandidate[]>();
  walkBound(roots, (n, binders) => {
    if (n.type !== 'AssignmentExpression' || n.operator !== '=' || n.left.type !== 'Identifier') return;
    if (!lets.has(n.left.name) || binders.has(n.left.name)) return;
    const loaded = deferred.has(n) ? dynamicExport(n.right, locals, keyIn(binders)) : undefined;
    const list = found.get(n.left.name) ?? [''];
    found.set(n.left.name, [...list, ...(loaded ? [loaded] : candidatesOf(n.right))]);
  });
  for (const [name, candidates] of found) {
    if (candidates.some((c) => typeof c !== 'string')) out.set(name, [...(out.get(name) ?? []), ...candidates]);
  }
}

/**
 * Locals that hold a component chosen at runtime — `const C = $derived(cond ? A : B)`, a plain
 * `const`, `{@const C = …}`, `{const C = …}`, a `let` holding `$derived`, or a `let` a function fills from
 * `import()` — mapped to what they can hold. Any other `let` is not followed: it can be reassigned to a component this cannot see.
 */
export function collectComponentBindings(ast: AST.Root): Map<string, ComponentCandidate[]> {
  const out = new Map<string, string[]>();
  const counts = new Map<Node | undefined, Map<string, number>>();
  walkBound([ast.instance?.content, ast.module?.content, ast.fragment], (n, binders) => {
    const names = new Set<string>();
    addReassigned(n, names);
    // `bind:value={C}` lets the child set `C`.
    const bound = n.type === 'BindDirective' ? unwrapTs(n.expression as Expression) : undefined;
    if (bound?.type === 'Identifier') names.add(bound.name);
    for (const name of names) {
      const binder = binders.get(name);
      const own = counts.get(binder) ?? new Map<string, number>();
      counts.set(binder, own.set(name, (own.get(name) ?? 0) + 1));
    }
  });
  const assignments: AssignmentCount = (name, binder) => counts.get(binder)?.get(name) ?? 0;
  for (const program of [ast.instance?.content, ast.module?.content]) {
    if (!program) continue;
    const declared = new Set<string>();
    for (const node of program.body) {
      if (node.type !== 'VariableDeclaration') continue;
      for (const decl of node.declarations) {
        if (decl.id.type === 'Identifier') declared.add(decl.id.name);
        // A `let` holding `$derived` is as fixed as a `const` unless something overrides it.
        const fixed =
          node.kind === 'const' ||
          (isDerivedCall(decl.init) && decl.id.type === 'Identifier' && assignments(decl.id.name) === 0);
        if (fixed) addBinding(decl, out);
      }
    }
    // `$: Content = …` declares `Content` when nothing else does, and is then its only assignment.
    for (const node of program.body) {
      const assign =
        node.type === 'LabeledStatement' && node.label.name === '$' && node.body.type === 'ExpressionStatement'
          ? node.body.expression
          : undefined;
      if (assign?.type !== 'AssignmentExpression' || assign.operator !== '=' || assign.left.type !== 'Identifier')
        continue;
      const name = assign.left.name;
      if (!declared.has(name) && assignments(name) === 1)
        addBinding({ type: 'VariableDeclarator', id: assign.left, init: assign.right } as VariableDeclarator, out);
    }
  }
  addTagBindings(ast.fragment, assignments, out);
  for (const [name, candidates] of out) if (candidates.every((c) => c === '')) out.delete(name);
  const bindings = new Map<string, ComponentCandidate[]>(out);
  addDynamicBindings(ast, bindings);
  return bindings;
}
