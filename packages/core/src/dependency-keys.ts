import type { ComponentFacts } from './component.js';
import type { KitModuleFacts } from './kit-module.js';
import { unwrapTs } from './module-ast.js';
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

/** A `depends()` call whose argument is more than one string. `depends(...)` is how comments name the function. */
const COMPUTED_DEPENDS_RE = /\bdepends(?:\?\.)?\((?!\s*(?:(['"`])(?:(?!\1).)*\1\s*[,)]|(?:\.{3}\s*)?\)))/;

/** Every string in `source` that could be a key, apart from the ones it hands to `invalidate()`. */
function mentionedKeys(source: string): string[] {
  if (COMPUTED_DEPENDS_RE.test(source)) return [HOLE];
  return [...source.replace(INVALIDATE_ARG_RE, '').matchAll(QUOTED_KEY_RE)].map((m) =>
    m[2]!.replace(/\$\{[^}]*\}/g, HOLE)
  );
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
      // A module that cannot be read may name any key.
      files.map((f) => rt.readFile(rt.join(cwd, f)).then(mentionedKeys, () => [HOLE]))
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
