import type { Expression, Node, Pattern, Program, VariableDeclarator } from 'estree';
import type { AST } from 'svelte/compiler';
import {
  addBoundNames,
  addReassigned,
  collectProgramBindings,
  unwrapTs,
  walkBound,
  walkEstree
} from '@svelte-vitals/core/internal';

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

/** The name a component tag renders: `<svelte:component this={X}>` renders whatever `X` holds, like `<X>`. */
export function componentName(node: AST.Component | AST.SvelteComponent | AST.SvelteSelf): string {
  if (node.type !== 'SvelteComponent') return node.name;
  const e = node.expression;
  if (e.type === 'Identifier') return e.name;
  if (
    e.type === 'MemberExpression' &&
    !e.computed &&
    e.object.type === 'Identifier' &&
    e.property.type === 'Identifier'
  )
    return `${e.object.name}.${e.property.name}`;
  return node.name;
}

/**
 * The identifiers a component expression can evaluate to (`cond ? A : B`, `a ?? B`), with `'undefined'`
 * standing for a value that renders nothing and `''` for any other one, which is not followed.
 */
function candidatesOf(raw: Expression): string[] {
  const expr = unwrapTs(raw);
  if (expr.type === 'Identifier') return [expr.name];
  if (expr.type === 'Literal' && expr.value === null && expr.raw === 'null') return ['undefined'];
  if (expr.type === 'ConditionalExpression') return [...candidatesOf(expr.consequent), ...candidatesOf(expr.alternate)];
  if (expr.type === 'LogicalExpression') {
    // `a && B` renders `a`'s falsy value when it does not render B.
    return [...(expr.operator === '&&' ? ['undefined'] : candidatesOf(expr.left)), ...candidatesOf(expr.right)];
  }
  return [''];
}

function isDerivedCall(raw: Expression | null | undefined): boolean {
  const init = unwrapTs(raw ?? undefined);
  return init?.type === 'CallExpression' && init.callee.type === 'Identifier' && init.callee.name === '$derived';
}

function addBinding(
  decl: VariableDeclarator,
  out: Map<string, string[]>,
  isImport: (name: string) => boolean = () => true
): void {
  if (decl.id.type !== 'Identifier' || !decl.init) return;
  const init = unwrapTs(decl.init);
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

/** A top-level binding: of the instance script, which the template sees, or of the module script. */
type Script = 'instance' | 'module';

/** How often a binding is assigned: one a block of the template introduces, or one of a script. */
type AssignmentCount = (name: string, binder: Node | Script) => number;

/** What one use of a name the template binds renders: what a tag or block binds, or, without `candidates`, what the script does. */
interface TagNameUse {
  name: string;
  candidates?: string[];
}

/**
 * What the template binds: by name what its tags declare, and by use what a name means there, which is what a tag of
 * the block declares, what the script declares at the top level, or `''` under any other binding. By name, a name the
 * template uses gets what it means at its uses, and one it does not use keeps everything its declarations may hold.
 */
function addTagBindings(
  fragment: AST.Fragment,
  assignments: AssignmentCount,
  out: Map<string, string[]>
): Map<number, TagNameUse> {
  const script = new Map(out);
  /** What each tag declares, by the block it declares it in. */
  const declared = new Map<string, Map<Node, string[]>>();
  walkBound(fragment, (n, binders) => {
    if (n.type !== 'ConstTag' && n.type !== 'DeclarationTag') return;
    const { kind, declarations } = (n as AST.ConstTag | AST.DeclarationTag).declaration;
    const add = (name: string, block: Node, candidates: string[]) => {
      const blocks = declared.get(name) ?? new Map<Node, string[]>();
      declared.set(name, blocks.set(block, [...(blocks.get(block) ?? []), ...candidates]));
    };
    for (const decl of declarations) {
      const { id, init } = decl;
      if (id.type !== 'Identifier') {
        const names = new Set<string>();
        addBoundNames(id, names);
        // Each name of `{const { A } = x}` hides the import of that name, with a value that is not followed.
        for (const name of names) if (binders.get(name)) add(name, binders.get(name)!, ['']);
        continue;
      }
      const block = binders.get(id.name);
      if (!block) continue;
      const own = new Map<string, string[]>();
      // An `{#each}` item, a snippet parameter or another tag hides the import of that name.
      if (kind === 'const' || (isDerivedCall(init) && assignments(id.name, block) === 0))
        addBinding(decl, own, (name) => !binders.has(name));
      // A plain `let` is not followed.
      add(id.name, block, own.get(id.name) ?? ['']);
    }
  });
  const meanings = new Map<string, { script: boolean; blocks: Set<Node>; other: boolean }>();
  const uses = new Map<number, TagNameUse>();
  walkBound(fragment, (n, _, outer) => {
    const use = n as AST.TemplateNode;
    if (use.type !== 'Component' && use.type !== 'SvelteComponent') return;
    const name = componentName(use);
    const [root = name] = name.split('.');
    const blocks = declared.get(root);
    if (!blocks || root !== name) {
      // `<C>` is the import `C`, and `<Ui.Title>` a member of the import `Ui`, only where no block binds the name.
      if (outer.has(root)) uses.set(use.start, { name, candidates: [''] });
      return;
    }
    const meaning = meanings.get(name) ?? { script: false, blocks: new Set<Node>(), other: false };
    meanings.set(name, meaning);
    // The component's own `let:` directives bind its content, not its name.
    const binder = outer.get(name);
    if (!binder) meaning.script = true;
    else if (blocks.has(binder)) meaning.blocks.add(binder);
    else meaning.other = true;
    uses.set(use.start, { name, ...(binder ? { candidates: blocks.get(binder) ?? [''] } : {}) });
  });
  for (const [name, blocks] of declared) {
    const meaning = meanings.get(name);
    const own = [...blocks].filter(([block]) => !meaning || meaning.blocks.has(block)).flatMap(([, c]) => c);
    const outside = meaning?.script ? (script.has(name) ? [] : [name]) : [];
    const before = !meaning || meaning.script ? (script.get(name) ?? []) : [];
    out.set(name, [...new Set([...before, ...own, ...outside, ...(meaning?.other ? [''] : [])])]);
  }
  return uses;
}

/**
 * What a component local may hold: an identifier (`'undefined'`: nothing, `''`: anything else), or a module a function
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

/** What a `let` may hold before anything is assigned to it, read through `$state()`. */
function initialCandidates(init: Expression | null | undefined): string[] {
  let value = unwrapTs(init ?? undefined);
  if (value?.type === 'CallExpression') {
    const callee = value.callee.type === 'MemberExpression' ? value.callee.object : value.callee;
    if (callee.type !== 'Identifier' || callee.name !== '$state') return [''];
    value = unwrapTs(value.arguments[0] as Expression | undefined);
  }
  return value ? candidatesOf(value) : ['undefined'];
}

/**
 * Top-level `let`s (`$state`) a function assigns a component loaded with `import()` —
 * `onMount(async () => { C = (await import('./C.svelte')).default })`. The value they start with is what the
 * server renders. A write other than `C = …` adds an unknown value.
 */
function addDynamicBindings(ast: AST.Root, assignments: AssignmentCount, out: Map<string, ComponentCandidate[]>): void {
  const lets = new Map<string, string[]>();
  for (const node of ast.instance?.content.body ?? []) {
    if (node.type !== 'VariableDeclaration' || node.kind !== 'let') continue;
    for (const { id, init } of node.declarations)
      if (id.type === 'Identifier') lets.set(id.name, initialCandidates(init));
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
  const followed = new Map<string, number>();
  walkBound(roots, (n, binders) => {
    if (n.type !== 'AssignmentExpression' || n.operator !== '=' || n.left.type !== 'Identifier') return;
    if (!lets.has(n.left.name) || binders.has(n.left.name)) return;
    const loaded = deferred.has(n) ? dynamicExport(n.right, locals, keyIn(binders)) : undefined;
    followed.set(n.left.name, (followed.get(n.left.name) ?? 0) + 1);
    const list = found.get(n.left.name) ?? lets.get(n.left.name)!;
    found.set(n.left.name, [...list, ...(loaded ? [loaded] : candidatesOf(n.right))]);
  });
  for (const [name, candidates] of found) {
    if (candidates.every((c) => typeof c === 'string')) continue;
    const unknown = assignments(name, 'instance') > followed.get(name)! ? [''] : [];
    out.set(name, [...(out.get(name) ?? []), ...candidates, ...unknown]);
  }
}

/**
 * Locals that hold a component chosen at runtime — `const C = $derived(cond ? A : B)`, a plain
 * `const`, `{@const C = …}`, `{const C = …}`, a `let` holding `$derived`, or a `let` a function fills from
 * `import()` — mapped to what they can hold. Any other `let` is not followed: it can be reassigned to a component this cannot see.
 */
export function collectComponentBindings(ast: AST.Root): Map<string, ComponentCandidate[]> {
  return collectComponentResolution(ast).bindings;
}

/** What each component local may hold, and what each use of a name the template binds renders, by the offset of its tag. */
export interface ComponentResolution {
  bindings: Map<string, ComponentCandidate[]>;
  /** A name a tag declares may mean something else at another use. */
  uses: Map<number, ComponentCandidate[]>;
}

export function collectComponentResolution(ast: AST.Root): ComponentResolution {
  const out = new Map<string, string[]>();
  const counts = new Map<Node | Script, Map<string, number>>();
  const instanceNames = ast.instance ? collectProgramBindings(ast.instance.content) : new Set<string>();
  const moduleNames = ast.module ? collectProgramBindings(ast.module.content) : new Set<string>();
  for (const [root, inModule] of [
    [ast.instance?.content, false],
    [ast.module?.content, true],
    [ast.fragment, false]
  ] as const) {
    walkBound(root, (n, binders) => {
      const names = new Set<string>();
      addReassigned(n, names);
      // `bind:value={C}` lets the child set `C`.
      const bound = n.type === 'BindDirective' ? unwrapTs(n.expression as Expression) : undefined;
      if (bound?.type === 'Identifier') names.add(bound.name);
      for (const name of names) {
        // The instance script and the template see a module script variable that the instance script does not hide.
        const program = inModule || (moduleNames.has(name) && !instanceNames.has(name)) ? 'module' : 'instance';
        const binder = binders.get(name) ?? program;
        const own = counts.get(binder) ?? new Map<string, number>();
        counts.set(binder, own.set(name, (own.get(name) ?? 0) + 1));
      }
    });
  }
  const assignments: AssignmentCount = (name, binder) => counts.get(binder)?.get(name) ?? 0;
  for (const [program, key] of [
    [ast.instance?.content, 'instance'],
    [ast.module?.content, 'module']
  ] as const) {
    if (!program) continue;
    const declared = new Set<string>();
    for (const node of program.body) {
      if (node.type !== 'VariableDeclaration') continue;
      for (const decl of node.declarations) {
        if (decl.id.type === 'Identifier') declared.add(decl.id.name);
        // A `let` holding `$derived` is as fixed as a `const` unless something overrides it.
        const fixed =
          node.kind === 'const' ||
          (isDerivedCall(decl.init) && decl.id.type === 'Identifier' && assignments(decl.id.name, key) === 0);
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
      if (!declared.has(name) && assignments(name, key) === 1)
        addBinding({ type: 'VariableDeclarator', id: assign.left, init: assign.right } as VariableDeclarator, out);
    }
  }
  const script = new Map<string, ComponentCandidate[]>(out);
  addDynamicBindings(ast, assignments, script);
  const tagUses = addTagBindings(ast.fragment, assignments, out);
  // A name left out is looked up as an import of that name, which a tag local may hide.
  const imported = collectImports(ast);
  for (const [name, candidates] of out)
    if (candidates.every((c) => c === '' || c === 'undefined') && !imported.has(name)) out.delete(name);
  const bindings = new Map<string, ComponentCandidate[]>(out);
  addDynamicBindings(ast, assignments, bindings);
  const uses = new Map(
    [...tagUses].map(([at, { name, candidates }]) => [at, candidates ?? script.get(name) ?? [name]] as const)
  );
  return { bindings, uses };
}
