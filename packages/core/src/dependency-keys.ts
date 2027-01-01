import type { ComponentFacts } from './component.js';
import type { KitModuleFacts } from './kit-module.js';
import { parseModuleProgram, unwrapTs, walkEstree } from './module-ast.js';
import type { Runtime } from './runtime.js';

/* oxlint-disable @typescript-eslint/no-explicit-any */
type Node = any;

/** Stands for the part of a key that is not in the source. */
const HOLE = '${…}';

/** The string `node` evaluates to, with `HOLE` for each part only known at run time. */
export function dependencyKey(node: Node): string {
  const n = unwrapTs(node) as Node;
  if (n?.type === 'Literal' && typeof n.value === 'string') return n.value;
  if (n?.type === 'TemplateLiteral') return n.quasis.map((q: Node) => q.value.cooked).join(HOLE);
  if (n?.type === 'BinaryExpression' && n.operator === '+') return dependencyKey(n.left) + dependencyKey(n.right);
  return HOLE;
}

/** The key of every `depends()` call, under any receiver. Renamed out of the event, `depends` may take any key. */
export function collectDependsKeys(program: Node): string[] {
  const keys: string[] = [];
  walkEstree(program, (n) => {
    if (n.type === 'CallExpression') {
      const callee = unwrapTs(n.callee) as Node;
      const name = callee?.type === 'MemberExpression' && !callee.computed ? callee.property.name : callee?.name;
      if (name === 'depends') keys.push(...n.arguments.map(dependencyKey));
    } else if (n.type === 'ObjectPattern') {
      for (const p of n.properties)
        if (p.key?.name === 'depends' && (p.value.left ?? p.value).name !== 'depends') keys.push(HOLE);
    }
  });
  return keys;
}

/** Whether `key` is one only `depends()` can answer: SvelteKit matches a path or an http URL against what `load` fetched. */
export const isCustomKey = (key: string): boolean => /^[a-z][a-z\d+.-]*:/i.test(key) && !/^https?:/i.test(key);

/** `key` as a call spells it. */
export const quoteKey = (key: string): string => (key.includes(HOLE) ? `\`${key}\`` : `'${key}'`);

/** Whether two keys can name the same dependency. SvelteKit compares them as URLs, whose scheme ignores case. */
function mayBeSame(a: string, b: string): boolean {
  const [x, y] = [a, b].map((k) => k.replace(/^[a-z][a-z\d+.-]*:/i, (s) => s.toLowerCase()).split(HOLE)) as [
    string[],
    string[]
  ];
  if (x.length === 1 && y.length === 1) return x[0] === y[0];
  const [xs, ys, xe, ye] = [x[0]!, y[0]!, x.at(-1)!, y.at(-1)!];
  return (xs.startsWith(ys) || ys.startsWith(xs)) && (xe.endsWith(ye) || ye.endsWith(xe));
}

/** Whether a `load` in `kitModules` depends on `key`, or on a key that cannot be read there. */
export const isDependedOn = (key: string, kitModules: readonly KitModuleFacts[]): boolean =>
  kitModules.some((m) => m.parseFailed || m.dependsKeys?.some((k) => mayBeSame(k, key)));

const INVALIDATE_ARG_RE = /\binvalidate\(\s*(['"`])(?:(?!\1).)*\1/g;
const QUOTED_KEY_RE = /(['"`])([a-z][a-z\d+.-]*:(?:(?!\1)[^\\\n])*)\1/gi;

/** What `source` passes to `depends()`, and every other string in it that could be a key but for `invalidate()`'s. */
function mentionedKeys(source: string, file: string): string[] {
  const quoted = [...source.replace(INVALIDATE_ARG_RE, '').matchAll(QUOTED_KEY_RE)];
  return [
    ...(/\bdepends\b/.test(source) ? collectDependsKeys(parseModuleProgram(source, file).program) : []),
    ...quoted.map((m) => m[2]!.replace(/\$\{[^}]*\}/g, HOLE))
  ];
}

/**
 * `components` without the `invalidate()` keys that another module of the app names. A `load` can live outside the
 * route files, or hand its key to a helper that calls `depends()`. Only an app with a key that no route file depends on
 * has its modules read.
 */
export async function dropMentionedInvalidations(
  rt: Runtime,
  cwd: string,
  components: ComponentFacts[],
  kitModules: readonly KitModuleFacts[],
  sourceFiles: readonly string[]
): Promise<ComponentFacts[]> {
  const unmatched = (i: { key: string }) => !isDependedOn(i.key, kitModules);
  if (!components.some((c) => c.invalidations?.some(unmatched))) return components;
  const files = sourceFiles.filter((f) => /\.(ts|js)$/.test(f) && !/\.(test|spec|d)\.(ts|js)$/.test(f));
  const mentioned = (
    await Promise.all(
      // A module that cannot be read or parsed may name any key.
      files.map((f) =>
        rt
          .readFile(rt.join(cwd, f))
          .then((source) => mentionedKeys(source, f))
          .catch(() => [HOLE])
      )
    )
  ).flat();
  return components.map((c) =>
    c.invalidations
      ? {
          ...c,
          invalidations: c.invalidations.filter((i) => !unmatched(i) || !mentioned.some((m) => mayBeSame(m, i.key)))
        }
      : c
  );
}
