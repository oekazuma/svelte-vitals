import { addBoundNames, isFunctionNode, rootObjectName, unwrapTs, walkEvalScope, walkScoped } from './module-ast.js';

// Same pragmatic typing stance as component-parse.ts.
/* oxlint-disable @typescript-eslint/no-explicit-any */
type Node = any;

/** The methods that put what they are given into their object. */
export const MUTATING_METHODS = new Set(['push', 'unshift', 'splice', 'add', 'set']);

/** What a piece of code does to the names around it, its nested functions included. */
interface Effects {
  reads: Set<string>;
  /** The reads other than as the object of a method call: `session` in `f(session.user)`, not in `session.load()`. */
  values: Set<string>;
  writes: Set<string>;
}

/** The identifiers a write to `target` ends at: `a` and `b` in `[a, b.c] = …`. */
function targetRoots(target: Node): Node[] {
  const t: Node = unwrapTs(target);
  switch (t?.type) {
    case 'Identifier':
      return [t];
    case 'MemberExpression':
      return targetRoots(t.object);
    case 'ObjectPattern':
      return t.properties.flatMap((p: Node) => targetRoots(p.type === 'Property' ? p.value : p.argument));
    case 'ArrayPattern':
      return t.elements.flatMap(targetRoots);
    case 'AssignmentPattern':
      return targetRoots(t.left);
    case 'RestElement':
      return targetRoots(t.argument);
    default:
      return [];
  }
}

/** The targets `n` writes: of an assignment, `++`, a `for…of` without a declaration, `list.push(…)` or `Object.assign(…)`. */
function writeTargets(n: Node): Node[] {
  if (n.type === 'AssignmentExpression') return [n.left];
  if (n.type === 'UpdateExpression') return [n.argument];
  if (n.type === 'ForOfStatement' || n.type === 'ForInStatement')
    return n.left.type === 'VariableDeclaration' ? [] : [n.left];
  const callee: Node = n.type === 'CallExpression' ? unwrapTs(n.callee) : undefined;
  if (callee?.type !== 'MemberExpression' || callee.computed) return [];
  if (MUTATING_METHODS.has(callee.property.name)) return [callee.object];
  return callee.property.name === 'assign' && callee.object.name === 'Object' ? n.arguments.slice(0, 1) : [];
}

/** A name that is only written to, `hits` in `hits += 1` included, is not one of the `reads`. */
function effectsOf(node: Node): Effects {
  const out: Effects = { reads: new Set(), values: new Set(), writes: new Set() };
  const notRead = new Set<Node>();
  const callees = new Set<Node>();
  walkScoped(node, (n, shadowed) => {
    for (const root of writeTargets(n).flatMap(targetRoots)) {
      notRead.add(root);
      if (!shadowed.has(root.name)) out.writes.add(root.name);
    }
    if (n.type === 'MemberExpression' && !n.computed) notRead.add(n.property);
    else if (n.type === 'Property' && !n.computed && !n.shorthand) notRead.add(n.key);
    else if (n.type === 'CallExpression' && unwrapTs(n.callee)?.type === 'MemberExpression')
      for (const root of targetRoots(n.callee)) callees.add(root);
    else if (n.type === 'Identifier' && !notRead.has(n) && !shadowed.has(n.name)) {
      out.reads.add(n.name);
      if (!callees.has(n)) out.values.add(n.name);
    }
  });
  return out;
}

const overlaps = (a: Set<string>, b: Set<string>): boolean => [...a].some((name) => b.has(name));

export function isDerivedCall(init: Node): boolean {
  const e: Node = unwrapTs(init);
  return e?.type === 'CallExpression' && rootObjectName(e.callee) === '$derived';
}

/** Whether evaluating `code` waits, outside its nested functions. */
function hasAwait(code: Node): boolean {
  let found = false;
  walkEvalScope(code, (n) => {
    found ||= n.type === 'AwaitExpression';
    return found;
  });
  return found;
}

/** Whether `init` reads its names later than where it stands: a function, what holds one, or a `$derived`. */
function readsLater(init: Node): boolean {
  let later = isDerivedCall(init) || unwrapTs(init)?.type === 'NewExpression';
  walkScoped(init, (n) => {
    later ||= isFunctionNode(n);
  });
  return later;
}

/**
 * Finds the awaits that may depend on an earlier one in a way the statements themselves do not show:
 * through a function, a `$derived` or a callback that writes or reads a name of the scope. It errs on
 * the side of a dependency, since a wrong "run these together" breaks the code that follows it.
 */
export function trackAwaitOrder(body: Node[], tainted: Set<string>) {
  const declared = new Map<string, Effects & { later: boolean }>();
  const declare = (id: Node, code: Node, later: boolean): void => {
    const names = new Set<string>();
    addBoundNames(id, names);
    const own = effectsOf(code);
    for (const name of names) {
      const seen = declared.get(name);
      declared.set(name, {
        reads: new Set([...own.reads, ...(seen?.reads ?? [])]),
        values: new Set([...own.values, ...(seen?.values ?? [])]),
        writes: new Set([...own.writes, ...(seen?.writes ?? [])]),
        later: later || !!seen?.later
      });
    }
  };
  walkEvalScope(body, (n) => {
    if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') declare(n.id, { ...n, id: null }, true);
    else if (n.type === 'VariableDeclarator' && n.init) declare(n.id, n.init, readsLater(n.init));
    return undefined;
  });

  /** Names that may hold or use something of an earlier await. */
  const linked = new Set<string>();
  /** Objects a method was awaited on for its effect alone: `session` after `await session.load()`. */
  const filled = new Set<string>();

  const isLinked = (e: Effects): boolean =>
    overlaps(e.reads, tainted) || overlaps(e.reads, linked) || overlaps(e.values, filled);

  /** Everything `names` may write, through the functions they lead to. */
  const writesThrough = (names: Set<string>): Set<string> => {
    const seen = new Set(names);
    const writes = new Set<string>();
    for (const name of seen) {
      const d = declared.get(name);
      for (const read of d?.reads ?? []) seen.add(read);
      for (const write of d?.writes ?? []) writes.add(write);
    }
    return writes;
  };

  return {
    linked,
    /** Whether `node` may need what an earlier await gave. */
    dependsOnEarlier: (node: Node): boolean => isLinked(effectsOf(node)),
    /** Take in a statement that has run. */
    follow(stmt: Node): void {
      if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') return;
      const code =
        stmt.type === 'VariableDeclaration'
          ? stmt.declarations.map((d: Node) => d.init).filter((init: Node) => !isFunctionNode(unwrapTs(init)))
          : stmt;
      const own = effectsOf(code);
      if (hasAwait(code) || isLinked(own)) {
        for (const name of writesThrough(own.reads)) linked.add(name);
        walkEvalScope(code, (n, shadowed) => {
          const callback = isFunctionNode(n);
          // A write the statement makes itself matters only for what it writes: `params.set('open', true)` does not.
          if (callback || (writeTargets(n).length > 0 && (hasAwait(n) || isLinked(effectsOf(n)))))
            for (const name of effectsOf(n).writes) if (!shadowed.has(name)) linked.add(name);
          return callback;
        });
      }
      const expr: Node = stmt.type === 'ExpressionStatement' ? unwrapTs(stmt.expression) : undefined;
      const call: Node = expr?.type === 'AwaitExpression' ? unwrapTs(expr.argument) : undefined;
      if (call?.type === 'CallExpression' && unwrapTs(call.callee)?.type === 'MemberExpression')
        for (const root of targetRoots(call.callee)) filled.add(root.name);
      for (let size = -1; size !== linked.size;) {
        size = linked.size;
        for (const [name, d] of declared) if (d.later && !linked.has(name) && isLinked(d)) linked.add(name);
      }
    }
  };
}
