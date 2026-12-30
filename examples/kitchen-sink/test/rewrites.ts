import { compile, parse } from 'svelte/compiler';

interface Node {
  type: string;
  start: number;
  end: number;
  name: string;
  [key: string]: unknown;
}

type Insertion = [at: number, text: string, replaced?: number];

export const ALIAS_SUFFIX = '_alias';

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';

function walk(value: unknown, visit: (node: Node, parent?: Node, key?: string) => void, parent?: Node, key?: string) {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit, parent, key);
  } else if (isNode(value)) {
    visit(value, parent, key);
    for (const [childKey, child] of Object.entries(value)) walk(child, visit, value, childKey);
  }
}

const BINDING_KEYS = new Map([
  ['VariableDeclarator', ['id']],
  ['FunctionDeclaration', ['id', 'params']],
  ['FunctionExpression', ['id', 'params']],
  ['ArrowFunctionExpression', ['params']],
  ['ClassDeclaration', ['id']],
  ['CatchClause', ['param']],
  ['EachBlock', ['context']],
  ['SnippetBlock', ['expression', 'parameters']],
  ['AwaitBlock', ['value', 'error']],
  ['LetDirective', ['expression']]
]);

/** Names `importAlias` leaves alone: also bound by something else, or used in a shorthand. */
function unrenamable(root: Node, source: string): Set<string> {
  // An import named `state` read as `$state` would stop being the rune once renamed.
  const names = new Set(['state', 'derived', 'effect', 'props', 'bindable', 'inspect', 'host']);
  const add = (value: unknown) =>
    walk(value, (node) => {
      if (node.type === 'Identifier') names.add(node.name.replace(/^\$/, ''));
    });
  walk(root, (node) => {
    for (const key of BINDING_KEYS.get(node.type) ?? []) add(node[key]);
    if (typeof node.index === 'string') names.add(node.index);
    if (/^(Bind|Class|Style|Let)Directive$/.test(node.type)) names.add(node.name);
    if (node.type === 'Property' && node.shorthand) add(node.value);
    if (node.type === 'Attribute' && source[node.start] === '{') add(node.value);
    if (node.type === 'ExportSpecifier') add(node.local);
  });
  return names;
}

const isPropertyName = (parent: Node, key: string) =>
  ['key', 'property', 'label', 'meta'].includes(key) && !parent.computed && parent.type !== 'EachBlock';

function importAlias(root: Node, source: string): Insertion[] {
  const skip = unrenamable(root, source);
  const renamed = new Set<string>();
  const insertions: Insertion[] = [];
  walk(root, (node, parent) => {
    if (node.type !== 'ImportSpecifier' || node.importKind === 'type' || parent?.importKind === 'type') return;
    if (!isNode(node.local) || skip.has(node.local.name)) return;
    renamed.add(node.local.name);
    const hasAlias = node.local.start !== node.start;
    insertions.push([node.end, hasAlias ? ALIAS_SUFFIX : ` as ${node.local.name}${ALIAS_SUFFIX}`]);
  });
  const rename = (name: string, start: number) => {
    const base = name.split('.')[0]!;
    if (renamed.has(base.replace(/^\$/, ''))) insertions.push([start + base.length, ALIAS_SUFFIX]);
  };
  walk(root, (node, parent, key) => {
    if (node.type === 'Identifier') {
      if (parent && key && parent.type !== 'ImportSpecifier' && !isPropertyName(parent, key))
        rename(node.name, node.start);
    } else if (/^(Use|Transition|Animate)Directive$/.test(node.type)) {
      rename(node.name, source.indexOf(':', node.start) + 1);
    } else if (node.type === 'Component') {
      rename(node.name, node.start + 1);
      const closing = source.lastIndexOf('</', node.end - 1);
      if (closing > node.start && source.startsWith(node.name, closing + 2)) rename(node.name, closing + 2);
    }
  });
  return insertions;
}

function castToAny(root: Node, source: string): Insertion[] {
  const insertions: Insertion[] = [];
  if (!/<script[^>]*\blang="ts"/.test(source)) return insertions;
  walk(root, (node) => {
    if (node.type === 'VariableDeclarator' && isNode(node.init))
      insertions.push([node.init.start, '('], [node.init.end, ') as any']);
  });
  return insertions;
}

function wrapInIfTrue(root: Node): Insertion[] {
  const insertions: Insertion[] = [];
  const nodes = isNode(root.fragment) && Array.isArray(root.fragment.nodes) ? root.fragment.nodes : [];
  for (const node of nodes) {
    if (/^(RegularElement|Component|SvelteElement)$/.test(node.type))
      insertions.push([node.start, '{#if true}'], [node.end, '{/if}']);
  }
  return insertions;
}

function arrowBlockBody(root: Node, source: string): Insertion[] {
  const insertions: Insertion[] = [];
  walk(root, (node) => {
    if (node.type !== 'ArrowFunctionExpression' || !isNode(node.body) || node.body.type === 'BlockStatement') return;
    const afterArrow = source.lastIndexOf('=>', node.body.start) + 2;
    const gap = source.slice(afterArrow, node.body.start);
    // A comment here can put a line break after `return`, which would then return nothing.
    if (gap.includes('/')) return;
    insertions.push([afterArrow + /^\s*/.exec(gap)![0].length, '{ return '], [node.end, ' }']);
  });
  return insertions;
}

const hasBinding = (node?: Node) =>
  Array.isArray(node?.attributes) && node.attributes.some((a) => isNode(a) && a.type === 'BindDirective');

function attributeAsExpression(root: Node, source: string): Insertion[] {
  const insertions: Insertion[] = [];
  walk(root.fragment, (node, parent) => {
    if (node.type !== 'Attribute' || !Array.isArray(node.value) || node.value.length > 1) return;
    // Svelte takes only plain text here.
    if (node.name === 'slot' || (node.name === 'type' && hasBinding(parent))) return;
    const [text]: unknown[] = node.value;
    // These characters read differently in a template literal.
    if (!isNode(text) || text.type !== 'Text' || /[&\\`$]/.test(String(text.raw))) return;
    const quote = /["']/.test(source[text.start - 1]!) ? 1 : 0;
    insertions.push([text.start - quote, '{`', quote], [text.end, '`}', quote]);
  });
  return insertions;
}

/** Each rewrite keeps what a component does and the line every construct is on. */
export const rewrites = {
  'import alias': importAlias,
  'cast to any': castToAny,
  '{#if true} wrapper': wrapInIfTrue,
  'arrow block body': arrowBlockBody,
  'attribute as an expression': attributeAsExpression
};

/** `source` rewritten, or unchanged when the compiler rejects it or its rewritten form. */
export function rewrite(source: string, kind: keyof typeof rewrites): string {
  // The compiler drops a byte order mark, so its offsets start after it.
  const text = source.replace(/^\uFEFF/, '');
  let result = source.slice(0, source.length - text.length);
  try {
    const root: unknown = parse(text, { modern: true });
    if (!isNode(root)) return source;
    let from = 0;
    for (const [at, inserted, replaced = 0] of rewrites[kind](root, text).sort((a, b) => a[0] - b[0])) {
      result += text.slice(from, at) + inserted;
      from = at + replaced;
    }
    result += text.slice(from);
    compile(result, { generate: false });
    return result;
  } catch {
    return source;
  }
}
