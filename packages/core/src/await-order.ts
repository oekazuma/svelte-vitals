import {
  addBoundNames,
  isFunctionNode,
  rootObjectName,
  TS_VALUE_NODES,
  unwrapTs,
  WALK_IGNORED_KEYS,
  walkEstree,
  walkEvalScope
} from './module-ast.js';

// Same pragmatic typing stance as component-parse.ts.
/* oxlint-disable @typescript-eslint/no-explicit-any */
type Node = any;

/** The methods that put what they are given into their object. */
export const MUTATING_METHODS = new Set(['push', 'unshift', 'splice', 'add', 'set']);
/** The methods whose result shows the order of the calls even when each is given a constant. */
const ORDERED_METHODS = new Set(['push', 'unshift', 'splice', 'append']);
/** The promise methods whose callbacks run once it has settled. */
const SETTLED_METHODS = new Set(['then', 'catch', 'finally']);

/** What a piece of code does to the names around it, its nested functions included. */
interface Effects {
  /** The names it reads, each as the path it reads: `locals.user` in `f(locals.user)`. */
  reads: Set<string>;
  /** The objects whose method it waits for, which are not in `reads`: `session` in `await session.load()`. */
  owners: Set<string>;
  /** The paths it writes: `data.posts` in `data.posts = …`. */
  writes: Set<string>;
  /** Where it gives a path a constant or runs other code, which decides the constant each path is left with. */
  steps: Step[];
}

/**
 * A step of a piece of code, at the offset it runs at: it gives a path a constant (`false` in `loading = false`), runs
 * a function of that code, or names something declared around it. `late` once the code has waited, `maybe` when it
 * may not run though the code does, `leaves` when the function around the code always returns or throws after it.
 */
type Step = { at: number; late: boolean; maybe: boolean; leaves: boolean } & (
  | { path: string; value: string }
  | { runs: Step[] }
  | { name: string }
);

const noEffects = (): Effects => ({
  reads: new Set(),
  owners: new Set(),
  writes: new Set(),
  steps: []
});

const bare = (e: Node): Node => (e?.type === 'ChainExpression' ? unwrapTs(e.expression) : unwrapTs(e));
const rootName = (path: string): string => path.split('.', 1)[0]!;
const RUNE = /^\$(?:state|derived|effect|props|bindable|inspect|host)$/;
/** `$user` reads and writes the store `user`. */
const storeName = (name: string): string => (RUNE.test(name) ? name : name.replace(/^\$(?=[^$])/, ''));

function rootOf(e: Node): Node {
  let cur = bare(e);
  while (cur?.type === 'MemberExpression') cur = bare(cur.object);
  return cur?.type === 'Identifier' ? cur : undefined;
}

/** `locals.user` for `locals.user` and `locals['user']`, `rows` for `rows[0]`; undefined when no name is at the root. */
function pathOf(e: Node): string | undefined {
  const cur = bare(e);
  if (cur?.type === 'Identifier') return storeName(cur.name);
  if (cur?.type !== 'MemberExpression') return undefined;
  const object = pathOf(cur.object);
  const key = cur.computed ? cur.property.value : cur.property.name;
  return object && typeof key === 'string' ? `${object}.${key}` : object;
}

/** The names and members a write to `target` ends at: `a` and `b.c` in `[a, b.c] = …`. */
function leavesOf(target: Node): Node[] {
  const t: Node = unwrapTs(target);
  switch (t?.type) {
    case 'ObjectPattern':
      return t.properties.flatMap((p: Node) => leavesOf(p.type === 'Property' ? p.value : p.argument));
    case 'ArrayPattern':
      return t.elements.flatMap(leavesOf);
    case 'AssignmentPattern':
      return leavesOf(t.left);
    case 'RestElement':
      return leavesOf(t.argument);
    default:
      return rootOf(t) ? [t] : [];
  }
}

/** Whether evaluating `code` waits, outside its nested functions. */
function hasAwait(code: Node): boolean {
  let found = false;
  walkEvalScope(code, (n) => {
    found ||= n.type === 'AwaitExpression' || (n.type === 'ForOfStatement' && n.await);
    return found;
  });
  return found;
}

/** What `n` writes to: the targets of an assignment, `++` or `for…of`, `list` in `list.push(…)`, `o` in `Object.assign(o, …)`, `api` in the statement `api.use(x);`. */
function writeLeaves(n: Node): Node[] {
  if (n.type === 'AssignmentExpression') return leavesOf(n.left);
  if (n.type === 'UpdateExpression') return leavesOf(n.argument);
  if (n.type === 'ForOfStatement' || n.type === 'ForInStatement')
    return n.left.type === 'VariableDeclaration' ? [] : leavesOf(n.left);
  // `api.setToken(token)` as a statement of its own is there for what it does to `api`.
  const call: Node = n.type === 'ExpressionStatement' ? bare(n.expression) : n;
  const callee: Node = call.type === 'CallExpression' ? unwrapTs(call.callee) : undefined;
  if (callee?.type !== 'MemberExpression' || callee.computed) return [];
  if (call !== n) return call.arguments.length > 0 && rootOf(callee)?.name !== 'console' ? leavesOf(callee.object) : [];
  const method = callee.property.name;
  if (method === 'assign' && callee.object.name === 'Object') return leavesOf(n.arguments[0]);
  // `form.append(…)` and `session.use(await getUser())`: the shared set is what performance/load-waterfall reads.
  return MUTATING_METHODS.has(method) || method === 'append' || hasAwait(n.arguments) ? leavesOf(callee.object) : [];
}

/** The objects whose methods `await arg` waits for: `session` in `session.load()`, both in `Promise.all([a.load(), b.load()])`. */
function awaitedOwners(arg: Node): Node[] {
  const e = bare(arg);
  if (e?.type === 'Identifier') return [e];
  if (e?.type === 'MemberExpression') return rootOf(e) ? [e.object] : [];
  const callee = e?.type === 'CallExpression' ? bare(e.callee) : undefined;
  // `event.parent()` fills nothing in `event`.
  if (callee?.type !== 'MemberExpression' || callee.property.name === 'parent') return [];
  if (callee.object.name === 'Promise') return (bare(e.arguments[0])?.elements ?? []).flatMap(awaitedOwners);
  return rootOf(callee) ? [callee.object] : awaitedOwners(callee.object);
}

/**
 * Calls `visit` with the path of each write in a piece of code. A method that is itself waited for
 * (`await redis.set(…)`) writes none: it is read as an effect on its object (`filled`).
 */
function walkWrites(code: Node, visit: (path: string, by: Node) => void): void {
  const awaited = new Set<Node>();
  walkEvalScope(code, (n, shadowed) => {
    if (n.type === 'AwaitExpression') awaited.add(bare(n.argument));
    else if (!awaited.has(n))
      for (const leaf of writeLeaves(n)) if (!shadowed.has(rootOf(leaf).name)) visit(pathOf(leaf)!, n);
    return undefined;
  });
}

/** Whether `target` is an entry looked up by a key that may differ each time: `byId[id]`, `byId[id].name`. */
function isKeyed(target: Node): boolean {
  let cur = bare(target);
  while (cur?.type === 'MemberExpression' && (!cur.computed || cur.property.type === 'Literal')) cur = bare(cur.object);
  return cur?.type === 'MemberExpression';
}

/** Adds to `late` the nodes of `code`, outside its nested functions, that run after something it waited for. */
function markLate(code: Node, late: Set<Node>, waited = false): void {
  const waits: [number, number][] = [];
  /** The bindings of a `for await`, which take each value once it has been waited for. */
  const bindings: [number, number][] = [];
  walkEvalScope(code, (n) => {
    if (n.type === 'AwaitExpression') waits.push([n.start, n.end]);
    else if (n.type === 'ForOfStatement' && n.await) {
      waits.push([n.start, n.right.end]);
      bindings.push([n.left.start, n.left.end]);
    }
    return undefined;
  });
  if (waits.length === 0 && !waited) return;
  // What is awaited runs before the wait, and a call runs after the waits in its arguments.
  walkEvalScope(code, (n) => {
    if (
      waited ||
      waits.some(([start, end]) => end <= n.start || (n.start <= start && end <= n.end)) ||
      bindings.some(([start, end]) => start <= n.start && n.end <= end)
    )
      late.add(n);
    return undefined;
  });
}

/** The children of a node that may not run when it does. */
const MAYBE_KEYS = {
  IfStatement: ['consequent', 'alternate'],
  ConditionalExpression: ['consequent', 'alternate'],
  LogicalExpression: ['right'],
  ChainExpression: ['expression'],
  SwitchStatement: ['cases'],
  ForStatement: ['body', 'update'],
  ForInStatement: ['body'],
  ForOfStatement: ['body'],
  WhileStatement: ['body'],
  TryStatement: ['handler'],
  AssignmentPattern: ['right']
} satisfies Record<string, string[]>;
const LOGICAL_ASSIGNMENTS = new Set(['||=', '&&=', '??=']);
const BREAKABLE = new Set([
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'WhileStatement',
  'DoWhileStatement',
  'SwitchStatement'
]);

const EXITS = new Set(['ReturnStatement', 'ThrowStatement']);

/** Whether a `throw` in the `key` of `node` ends in a `catch` that lets the code go on; `caught` is the same for one in `node`. */
function isCaught(node: Node, key: string, caught: boolean): boolean {
  if (node.type !== 'TryStatement' || key !== 'block' || !node.handler) return caught;
  const body: Node[] = node.handler.body.body;
  const end = body.findIndex((n) => EXITS.has(n.type));
  // A `continue` before the last `throw` of a retry loop goes on too.
  if (end === -1 || mayLeave(body.slice(0, end))) return true;
  return body[end].type === 'ThrowStatement' && caught;
}

/** Whether running `node` may end the code around it early: by a `return` or `throw`, or a `break` or `continue` out of it. */
function mayLeave(node: Node, inLoop = false, caught = false): boolean {
  if (Array.isArray(node)) return node.some((n) => mayLeave(n, inLoop, caught));
  if (!node || typeof node !== 'object' || typeof node.type !== 'string' || isFunctionNode(node)) return false;
  if (node.type === 'ReturnStatement') return true;
  if (node.type === 'ThrowStatement') return !caught;
  if (node.type === 'BreakStatement' || node.type === 'ContinueStatement') return !inLoop || node.label !== null;
  const loop = inLoop || BREAKABLE.has(node.type);
  return Object.keys(node).some(
    (key) => !WALK_IGNORED_KEYS.has(key) && mayLeave(node[key], loop, isCaught(node, key, caught))
  );
}

/**
 * Add the nodes of `node` that may not run when it does to `out.maybe`, those after a statement that may leave early
 * included, and to `out.leaves` those outside its functions that run only on the way to a `return` or `throw` that
 * leaves it: the statement itself and those before it in its block.
 */
function markMaybe(
  node: Node,
  out: { maybe: Set<Node>; leaves: Set<Node> },
  at = { maybe: false, leaves: false, caught: false, inFunction: false }
): void {
  const exits = (n: Node): boolean =>
    !at.inFunction && (n?.type === 'ReturnStatement' || (n?.type === 'ThrowStatement' && !at.caught));
  if (Array.isArray(node)) {
    let { maybe } = at;
    const end = node.findIndex(exits);
    node.forEach((child, i) => {
      markMaybe(child, out, { ...at, maybe, leaves: at.leaves || i < end });
      maybe ||= mayLeave(child);
    });
    return;
  }
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  const leaves = at.leaves || exits(node);
  if (at.maybe) out.maybe.add(node);
  if (leaves) out.leaves.add(node);
  const fn = isFunctionNode(node);
  const keys: readonly string[] = MAYBE_KEYS[node.type as keyof typeof MAYBE_KEYS] ?? [];
  for (const key of Object.keys(node))
    if (!WALK_IGNORED_KEYS.has(key))
      markMaybe(node[key], out, {
        // A function runs whole each time it is called.
        maybe:
          (at.maybe && !fn) ||
          keys.includes(key) ||
          (key === 'right' && node.type === 'AssignmentExpression' && LOGICAL_ASSIGNMENTS.has(node.operator)),
        leaves: leaves && !fn,
        caught: isCaught(node, key, at.caught),
        inFunction: at.inFunction || fn
      });
}

/**
 * The functions of `code` that run after something was waited for: the callbacks of `.then()`, `.catch()` and
 * `.finally()`, and the functions a function makes, calls or hands over after its own await. Names are compared without
 * regard to scope.
 */
function lateFunctionsOf(code: Node[]): Set<Node> {
  const found = new Set<Node>();
  const functions: Node[] = [];
  const named = new Map<string, Node[]>();
  const callbacks: Node[] = [];
  walkEstree(code, (n) => {
    if (isFunctionNode(n)) functions.push(n);
    const [name, value] =
      n.type === 'FunctionDeclaration'
        ? [n.id?.name, n]
        : n.type === 'VariableDeclarator'
          ? [n.id.name, unwrapTs(n.init)]
          : n.type === 'AssignmentExpression'
            ? [n.left.name, unwrapTs(n.right)]
            : [];
    if (name && isFunctionNode(value)) named.set(name, [...(named.get(name) ?? []), value]);
    if (n.type === 'CallExpression' && SETTLED_METHODS.has(bare(n.callee).property?.name))
      callbacks.push(...n.arguments);
  });
  const add = (value: Node): void => {
    const v = bare(value);
    for (const fn of isFunctionNode(v) ? [v] : (named.get(v?.name) ?? [])) found.add(fn);
  };
  const enter = (fn: Node, waited: boolean): void => {
    const late = new Set<Node>();
    markLate(fn.body, late, waited);
    for (const n of late) {
      if (isFunctionNode(n)) found.add(n);
      else if (n.type === 'CallExpression' || n.type === 'NewExpression') [n.callee, ...n.arguments].forEach(add);
    }
  };
  callbacks.forEach(add);
  for (const fn of functions) enter(fn, false);
  for (const fn of found) enter(fn, true);
  return found;
}

/** Whether a write stores more than a constant: `view.user = user` and `rows.push('a')`, not `loading = false`, `loading.set(false)`, `hits += 1` or `log.info(id)`. */
function storesValue(by: Node): boolean {
  const call: Node = by.type === 'ExpressionStatement' ? bare(by.expression) : by;
  if (call.type === 'CallExpression' && ORDERED_METHODS.has(bare(call.callee).property?.name)) return true;
  const stored = call.type === 'AssignmentExpression' ? call.right : writeLeaves(call).length > 0 && call.arguments;
  let named = false;
  if (stored) walkEvalScope(stored, (n) => (named ||= n.type === 'Identifier'), new Set(), new Set());
  return named;
}

/** The constant a write leaves in its target, as text that tells two of them apart: in `step = 1` and `steps.set('k', 1)`. */
function constantOf(by: Node): string | undefined {
  if (storesValue(by)) return undefined;
  const assigned =
    by.type === 'AssignmentExpression' && by.operator === '=' && !isKeyed(by.left) ? by.right : undefined;
  const given = by.type === 'CallExpression' && MUTATING_METHODS.has(bare(by.callee).property?.name);
  const stored = assigned ?? (given ? by.arguments : undefined);
  const skipped = new Set(['start', 'end', 'loc', 'raw']);
  return (
    stored && JSON.stringify(stored, (key, v) => (skipped.has(key) ? undefined : typeof v === 'bigint' ? String(v) : v))
  );
}

/**
 * Whether a write needs the order it runs in: `total += await n()`, `rows.push(...(await page()))` and
 * `view.user = await load()` do, and so does `view.user = user` once the code has waited (`late`);
 * `hits += 1` and `byId[id] = await load(id)` do not.
 */
function needsOrder(by: Node, late: ReadonlySet<Node>): boolean {
  if (by.type === 'AssignmentExpression' && by.operator === '=' && isKeyed(by.left)) return false;
  return hasAwait(by) || (late.has(by) && storesValue(by));
}

/** The functions in `node` that a declaration names, by name, and the identifiers that name them elsewhere in `node`. */
function namedFunctions(node: Node) {
  const functions = new Map<string, Node[]>();
  const ids = new Set<Node>();
  const identifiers: Node[] = [];
  walkEstree(node, (n) => {
    if (n.type === 'Identifier') identifiers.push(n);
    const [id, fn] =
      n.type === 'FunctionDeclaration'
        ? [n.id, n]
        : n.type === 'VariableDeclarator' && n.id.type === 'Identifier'
          ? [n.id, unwrapTs(n.init)]
          : [];
    if (id && isFunctionNode(fn) && fn !== node) {
      ids.add(id);
      functions.set(id.name, [...(functions.get(id.name) ?? []), fn]);
    }
  });
  return { functions, uses: identifiers.filter((n) => functions.has(n.name) && !ids.has(n)) };
}

function effectsOf(node: Node, lateFunctions: ReadonlySet<Node>): Effects {
  const out = noEffects();
  // What a function of `node` that a declaration names does is placed where `node` names it, and nowhere when it never does.
  const { functions, uses } = namedFunctions(node);
  const nested = [...functions.values()].flat();
  const ownerOf = (n: Node): Node | undefined =>
    nested.reduce<Node | undefined>(
      (best, fn) => (fn.start <= n.start && n.end <= fn.end && (!best || fn.start >= best.start) ? fn : best),
      undefined
    );
  const stepsOf = new Map<Node | undefined, Step[]>([[undefined, out.steps]]);
  for (const fn of nested) stepsOf.set(fn, []);
  const put = (n: Node, step: Step): void => void stepsOf.get(ownerOf(n))!.push(step);
  const notRead = new Set<Node>();
  const owners = new Map<Node, string>();
  const awaited = new Set<Node>();
  const paths = new Map<Node, string>();
  const late = new Set<Node>();
  markLate(node, late);
  const maybe = new Set<Node>();
  const leaves = new Set<Node>();
  markMaybe(node, { maybe, leaves });
  const flags = (n: Node) => ({ late: late.has(n), maybe: maybe.has(n), leaves: leaves.has(n) });
  // A function runs once its arguments have: `inner` before `outer` in `outer(inner())`.
  const calledAt = new Map<Node, number>();
  walkEstree(node, (n) => {
    if (n.type !== 'CallExpression' && n.type !== 'NewExpression') return;
    let callee: Node = unwrapTs(n.callee);
    while (callee?.type === 'MemberExpression') callee = unwrapTs(callee.object);
    if (callee?.type === 'Identifier') calledAt.set(callee, n.end);
  });
  const at = (n: Node): number => calledAt.get(n) ?? n.start;
  const waitsFor = (arg: Node): void => {
    for (const owner of awaitedOwners(arg)) owners.set(rootOf(owner), pathOf(owner)!);
  };
  walkEvalScope(
    node,
    (n, shadowed) => {
      if (n.type.startsWith('TS') && !TS_VALUE_NODES.has(n.type)) return true;
      if (n.type === 'AwaitExpression') awaited.add(bare(n.argument));
      if (n.type === 'AwaitExpression' || n.type === 'ReturnStatement') waitsFor(n.argument);
      else if (n.type === 'ArrowFunctionExpression' && n.expression) waitsFor(n.body);
      if (isFunctionNode(n)) markLate(n.body, late, lateFunctions.has(n));
      if (!awaited.has(n))
        for (const leaf of writeLeaves(n)) {
          const root = rootOf(leaf);
          if (!needsOrder(n, late)) notRead.add(root);
          if (shadowed.has(root.name)) continue;
          out.writes.add(pathOf(leaf)!);
          const value = constantOf(n);
          if (value) put(n, { path: pathOf(leaf)!, value, at: n.start, ...flags(n) });
        }
      if (n.type === 'MemberExpression') {
        if (!n.computed) notRead.add(n.property);
        const root = rootOf(n);
        if (root && !paths.has(root)) paths.set(root, pathOf(n)!);
      } else if (n.type === 'Property' && !n.computed && !n.shorthand) notRead.add(n.key);
      else if (n.type === 'Identifier' && !notRead.has(n) && !shadowed.has(n.name)) {
        const owner = owners.get(n);
        const path = owner ?? paths.get(n) ?? storeName(n.name);
        (owner ? out.owners : out.reads).add(path);
        if (!functions.has(n.name)) put(n, { name: rootName(path), at: at(n), ...flags(n) });
      }
      return undefined;
    },
    new Set(),
    new Set()
  );
  for (const n of uses)
    for (const fn of functions.get(n.name)!) put(n, { runs: stepsOf.get(fn)!, at: at(n), ...flags(n) });
  return out;
}

/** Paths with a quick test for whether one of them is, holds or lies in a given path. */
class PathSet {
  readonly paths = new Set<string>();
  readonly #outer = new Set<string>();

  add(path: string): void {
    this.paths.add(path);
    for (let i = path.lastIndexOf('.'); i > 0; i = path.lastIndexOf('.', i - 1)) this.#outer.add(path.slice(0, i));
  }

  touches(path: string): boolean {
    if (this.paths.has(path) || this.#outer.has(path)) return true;
    for (let i = path.lastIndexOf('.'); i > 0; i = path.lastIndexOf('.', i - 1))
      if (this.paths.has(path.slice(0, i))) return true;
    return false;
  }
}

export function isDerivedCall(init: Node): boolean {
  const e: Node = unwrapTs(init);
  return e?.type === 'CallExpression' && rootObjectName(e.callee) === '$derived';
}

/**
 * Finds the awaits that may depend on an earlier one in a way the statements themselves do not show:
 * through a function, a `$derived` or a callback that writes or reads a name of the scope. It errs on
 * the side of a dependency, since a wrong "run these together" breaks the code that follows it.
 * `outer` is the code around `body` whose functions it may call: the module of a `load`, or a component's module script.
 */
export function trackAwaitOrder(body: Node[], tainted: Set<string>, outer: Node[] = []) {
  /** Paths that may hold or use something of an earlier await. */
  const linked = new PathSet();
  /** Paths a method was awaited on for its effect alone: `session` after `await session.load()`. */
  const filled = new PathSet();
  /** The constant each path was last given once something was waited for, undefined when it cannot be told. */
  const constants = new Map<string, string | undefined>();
  let waited = false;
  const declared = new Map<string, Effects>();
  /** `constantPaths` of each piece of code, until a name is declared again. */
  const pathsOf = new Map<Step[], Set<string>>();
  const lateFunctions = lateFunctionsOf([...outer, ...body]);
  const effects = (node: Node): Effects => effectsOf(node, lateFunctions);
  const functions = new Set<string>();
  /** The declared names that read each name. */
  const readers = new Map<string, Set<string>>();
  /** Names newly tainted, linked or filled whose readers are still to be looked at. */
  let fresh: string[] = [];
  let taintedSeen = 0;

  const grow = (set: PathSet, path: string): void => {
    if (set.paths.has(path)) return;
    set.add(path);
    fresh.push(rootName(path));
  };
  const isPathLinked = (path: string): boolean =>
    tainted.has(rootName(path)) || tainted.has(`$${rootName(path)}`) || linked.touches(path);
  // An owner is not looked up in `filled`: `await db.a(); await db.b()` are two calls on one object.
  const isLinked = (e: Effects): boolean =>
    [...e.reads].some((path) => isPathLinked(path) || filled.touches(path)) || [...e.owners].some(isPathLinked);

  const declare = (name: string, own: Effects): void => {
    const seen = declared.get(name) ?? noEffects();
    declared.set(name, seen);
    for (const path of own.reads) seen.reads.add(path);
    for (const path of own.owners) seen.owners.add(path);
    // Being written to is not something the name itself does.
    for (const path of own.writes) if (rootName(path) !== name) seen.writes.add(path);
    seen.steps.push(...own.steps);
    pathsOf.clear();
    for (const path of [...own.reads, ...own.owners]) {
      const root = rootName(path);
      if (!readers.has(root)) readers.set(root, new Set());
      readers.get(root)!.add(name);
    }
  };
  walkEvalScope([...outer, ...body], (n) => {
    // `export default function () {}` has no name.
    if ((n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') && n.id) declare(n.id.name, effects(n));
    if (isFunctionNode(n.type === 'VariableDeclarator' ? unwrapTs(n.init) : n) && n.id?.type === 'Identifier')
      functions.add(n.id.name);
    if (n.type === 'VariableDeclarator' && n.init) {
      const names = new Set<string>();
      addBoundNames(n.id, names);
      const own = effects(n.init);
      for (const name of names) declare(name, own);
    }
    return undefined;
  });

  /** What the functions do that `from` leads to. */
  const reachedFrom = (from: Effects): Effects[] => {
    const seen = new Set([...from.reads, ...from.owners].map(rootName));
    const reached: Effects[] = [];
    for (const name of seen) {
      const d = declared.get(name);
      if (!d) continue;
      for (const path of [...d.reads, ...d.owners]) seen.add(rootName(path));
      reached.push(d);
    }
    return reached;
  };

  const runBy = (step: Step): Step[] | undefined =>
    'runs' in step ? step.runs : 'name' in step ? declared.get(step.name)?.steps : undefined;
  /** The paths that `code` and what it runs give a constant. */
  const constantPaths = (code: Step[]): Set<string> => {
    const known = pathsOf.get(code);
    if (known) return known;
    const paths = new Set<string>();
    const reached = new Set([code]);
    for (const steps of reached)
      for (const step of steps) {
        const next = runBy(step);
        if (next) reached.add(next);
        else if ('path' in step) paths.add(step.path);
      }
    pathsOf.set(code, paths);
    return paths;
  };
  /**
   * The constant `code` leaves `path` with: that of the last step that gives it one, followed into what the step runs.
   * It is unknown when that leads back to code on the way, since which of the functions ends last depends on the run,
   * and when that step may not run, which would leave the constant of a step before it.
   */
  const lastConstant = (code: Step[], path: string) => {
    const seen = new Set<Step[]>();
    let late = false;
    for (let steps = code; !seen.has(steps);) {
      seen.add(steps);
      // The innermost run of a function that calls itself does not reach that call, so it is no last step.
      const gives = (step: Step): boolean => {
        const next = runBy(step);
        return next ? next !== steps && constantPaths(next).has(path) : 'path' in step && step.path === path;
      };
      const last = steps.filter(gives).reduce((a, b) => (b.at >= a.at ? b : a));
      late ||= last.late;
      if (last.maybe) break;
      if ('path' in last) return { value: last.value, late };
      steps = runBy(last)!;
    }
    return { value: undefined, late: true };
  };

  /** Whether `node` may need what an earlier await gave, or gives a path another constant than the code before it. */
  const dependsOnEarlier = (node: Node): boolean => {
    const own = effects(node);
    return (
      isLinked(own) ||
      [...constantPaths(own.steps)].some((path) => {
        if (!constants.has(path)) return false;
        const { value } = lastConstant(own.steps, path);
        return value === undefined || value !== constants.get(path);
      })
    );
  };

  return {
    dependsOnEarlier,
    /** Take in a statement that has run. */
    follow(stmt: Node): void {
      if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') return;
      const code =
        stmt.type === 'VariableDeclaration'
          ? stmt.declarations.map((d: Node) => d.init).filter((init: Node) => !isFunctionNode(unwrapTs(init)))
          : stmt;
      const own = effects(code);
      if (hasAwait(code) || isLinked(own) || [...own.writes].some(isPathLinked)) {
        for (const { writes } of reachedFrom(own)) for (const path of writes) grow(linked, path);
        walkEvalScope(code, (n, shadowed) => {
          if (n.type === 'ForOfStatement' && n.await) {
            const names = new Set<string>();
            addBoundNames(n.left.declarations?.[0].id, names);
            for (const name of names) grow(linked, name);
          }
          const callback = isFunctionNode(n);
          if (callback) for (const path of effects(n).writes) if (!shadowed.has(rootName(path))) grow(linked, path);
          return callback;
        });
        // A write the statement makes itself matters only for what it writes: `params.set('open', true)` does not.
        walkWrites(code, (path, by) => {
          if (hasAwait(by) || isLinked(effects(by))) grow(linked, path);
        });
      }
      const waits = hasAwait(code);
      waited ||= waits;
      // What a branch that leaves the function does is never seen by the statements after it.
      const seen = own.steps.filter((step) => !step.leaves);
      if (waited)
        for (const path of constantPaths(seen)) {
          const { value, late } = lastConstant(seen, path);
          if (late || !waits) constants.set(path, value);
        }
      // `load = async () => …`, `jobs.push(load())` and `auth.subscribe((u) => …)` give a name something to run or hold.
      walkWrites(code, (path, by) => {
        const given =
          by.type === 'ExpressionStatement'
            ? bare(by.expression).arguments.filter((a: Node) => isFunctionNode(a) || functions.has(a.name))
            : by;
        declare(rootName(path), effects(given));
      });
      walkEvalScope(stmt, (n) => {
        if (n.type !== 'ExpressionStatement' || unwrapTs(n.expression)?.type === 'AssignmentExpression')
          return undefined;
        walkEvalScope(n.expression, (e) => {
          if (e.type === 'AwaitExpression') for (const owner of awaitedOwners(e.argument)) grow(filled, pathOf(owner)!);
          return undefined;
        });
        return true;
      });
      fresh.push(...[...tainted].slice(taintedSeen).map(storeName));
      taintedSeen = tainted.size;
      // `fresh` grows while it is walked: a name that joins may link its own readers.
      for (const name of fresh)
        for (const reader of readers.get(name) ?? [])
          if (!linked.paths.has(reader) && isLinked(declared.get(reader)!)) grow(linked, reader);
      fresh = [];
    }
  };
}
