import type { AST } from 'svelte/compiler';
import type { BranchStep, HeadTag, SuppressionDirective } from '@svelte-vitals/core/internal';
import {
  collectComponentConstantLists,
  collectSuppressions,
  stripTextDirective,
  parseSvelte,
  CHILD_NODE_KEYS,
  lineOf,
  findAttr,
  valueFromNodes,
  textFromNodes,
  attrNodes,
  attrText,
  attrTextOf,
  attrValue,
  attrValueOf,
  decodeFragmentId,
  splitTokens,
  isClassicScriptType,
  resolveLandmark,
  ASIDE_DEMOTING_TAGS,
  SECTIONING_TAGS,
  ANCESTRY_DEPENDENT_TAGS,
  NAMING_ATTRS,
  IDREF_ATTRS,
  isSvgSrc,
  TS_VALUE_NODES,
  unwrapTs,
  walkBound,
  walkEstree,
  walkEvalScope
} from '@svelte-vitals/core/internal';
import {
  collectComponentResolution,
  collectImports,
  componentName,
  type ComponentCandidate,
  type ImportMap
} from './imports.js';
import type { UrlCond } from './url-cond.js';

/** A head tag parsed from one file, before layout-chain presence is assigned. */
export type ParsedTag = Omit<HeadTag, 'presence' | 'file'> & {
  /**
   * A `<meta>` with no literal key whose `name`/`property` is an expression (or a spread): it may
   * be any meta of that attribute, so the route composition only rules out "missing" for them.
   */
  dynamicKey?: { name: boolean; property: boolean };
};

/** Any template node reachable while walking a parsed component (a Fragment's node list, plus Fragment itself). */
type WalkNode = AST.Fragment | AST.Text | AST.Tag | AST.ElementLike | AST.Block | AST.Comment;

/**
 * Read a CHILD_NODE_KEYS entry off a heterogeneous template node. Each concrete node type
 * only declares some of these keys (e.g. `IfBlock.consequent`, `EachBlock.body`), so there's
 * no single interface to index into — this cast is the walker's one deliberate escape hatch.
 */
function childOf(node: WalkNode, key: string): WalkNode | WalkNode[] | null | undefined {
  return (node as WalkNode & Record<string, WalkNode | WalkNode[] | null | undefined>)[key];
}

/** Recursively collect every <svelte:head> node anywhere in the template. */
function collectSvelteHeads(node: WalkNode | WalkNode[] | null | undefined, acc: AST.SvelteHead[]): void {
  if (Array.isArray(node)) {
    for (const child of node) collectSvelteHeads(child, acc);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'SvelteHead') acc.push(node);
  // Visit the child-bearing properties used by Svelte fragments and blocks.
  for (const key of CHILD_NODE_KEYS) {
    if (key in node) collectSvelteHeads(childOf(node, key), acc);
  }
}

/**
 * Tags from the branches of an if/each/await block: which branch renders, and how often, is
 * runtime state. So each tag is dynamic with no literal claim (text, noindex, JSON-LD, hreflang)
 * — picking one branch's literal would judge a value that may never render — and a tag repeated
 * across exclusive branches counts once.
 */
function conditionalTags(
  branches: Array<AST.Fragment | null | undefined>,
  source: string,
  bind: Bind,
  jsonLdNames: ReadonlySet<string>
): ParsedTag[] {
  const unique = new Map<string, ParsedTag>();
  for (const fragment of branches) {
    for (const tag of tagsFromNodes(fragment?.nodes ?? [], source, bind, jsonLdNames)) {
      const { text: _text, noindex: _noindex, jsonld: _jsonld, hreflang: _hreflang, ...shape } = tag;
      const dynamic: ParsedTag = { ...shape, value: 'dynamic' };
      unique.set(JSON.stringify(dynamic), dynamic);
    }
  }
  return [...unique.values()];
}

/** Rewrites an element's attributes before they are read (binds prop references to call-site literals). */
type Bind = (attributes: AST.RegularElement['attributes']) => AST.RegularElement['attributes'];

/** Wording that names JSON-LD — "structured data" is the name search engines give it. */
const JSONLD_WORDS = /json-?ld|ld\+json|structured-?data/i;

/**
 * Script bindings whose initializer spells out a JSON-LD block's opening tag (`` const ld = `<script
 * type="application/ld+json">…` ``, or `"<scr" + 'ipt type="application/ld+json">'`), or is built
 * from such a binding (`OPEN + JSON.stringify(data) + CLOSE`), or calls a function named for it
 * (`jsonLd(data)`), so `{@html ld}` is read as one.
 */
function jsonLdBindings(ast: AST.Root): Set<string> {
  type Node = { type: string; [key: string]: unknown };
  // What an initializer reads (identifiers, not a name, key or binding of its own) and the text of its string parts.
  const scan = (init: unknown) => {
    const refs = new Set<string>();
    const strings: string[] = [];
    const names = new Set<unknown>();
    walkEstree(init as Node, (n) => {
      if (n.type === 'Literal' && typeof n.value === 'string') strings.push(n.value);
      if (n.type === 'TemplateElement') strings.push(String(n.value?.cooked ?? ''));
      if (n.type === 'MetaProperty') names.add(n.meta).add(n.property);
      if (n.type === 'LabeledStatement' || n.type === 'BreakStatement' || n.type === 'ContinueStatement')
        names.add(n.label);
      if (n.computed) return;
      if (n.type === 'MemberExpression') names.add(n.property);
      if (n.type === 'MethodDefinition' || n.type === 'PropertyDefinition' || n.type === 'Property') names.add(n.key);
    });
    walkEvalScope(
      init as Node,
      (n, shadowed) => {
        if (n.type.startsWith('TS') && !TS_VALUE_NODES.has(n.type)) return true;
        if (n.type === 'Identifier' && !names.has(n) && !shadowed.has(n.name)) refs.add(n.name);
        return false;
      },
      new Set(),
      new Set()
    );
    return {
      refs,
      opens: producedByJsonLdCall(init) || strings.some((t) => /\btype\s*=\s*["']?application\/ld\+json/i.test(t))
    };
  };
  // A call whose result is the value — the initializer itself, or through `$derived(…)`, `await`, a
  // conditional's arms, string concatenation or a list's items — never an argument of another call.
  const producedByJsonLdCall = (expr: unknown): boolean => {
    const e = expr as (Node & Record<string, unknown>) | null | undefined;
    switch (e?.type) {
      case 'CallExpression': {
        const callee = e.callee as (Node & { name?: string; property?: { name?: string } }) | undefined;
        const name = callee?.type === 'Identifier' ? callee.name : callee?.property?.name;
        if (name === '$derived') return producedByJsonLdCall((e.arguments as unknown[])[0]);
        // `scriptTag({ '@context': 'https://schema.org', … })`: a helper handed a schema.org graph.
        const graph = (e.arguments as Node[])[0];
        if (name !== 'stringify' && graph?.type === 'ObjectExpression') {
          const keys = (graph.properties as (Node & { key?: Node & { value?: unknown } })[]).map((p) => p.key?.value);
          if (keys.includes('@context')) return true;
        }
        return !!name && JSONLD_WORDS.test(name);
      }
      case 'AwaitExpression':
        return producedByJsonLdCall(e.argument);
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
      case 'TSNonNullExpression':
        return producedByJsonLdCall(e.expression);
      case 'ConditionalExpression':
        return producedByJsonLdCall(e.consequent) || producedByJsonLdCall(e.alternate);
      case 'LogicalExpression':
        return producedByJsonLdCall(e.left) || producedByJsonLdCall(e.right);
      case 'BinaryExpression':
        return e.operator === '+' && (producedByJsonLdCall(e.left) || producedByJsonLdCall(e.right));
      case 'TemplateLiteral':
        return (e.expressions as unknown[]).some(producedByJsonLdCall);
      case 'ArrayExpression':
        return (e.elements as unknown[]).some(producedByJsonLdCall);
      default:
        return false;
    }
  };
  const inits = new Map<string, ReturnType<typeof scan>>();
  for (const script of [ast.module, ast.instance]) {
    for (const stmt of script?.content.body ?? []) {
      if (stmt.type !== 'VariableDeclaration') continue;
      for (const d of stmt.declarations) {
        if (d.id.type === 'Identifier' && d.init) inits.set(d.id.name, scan(d.init));
      }
    }
  }
  const names = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, { refs, opens }] of inits) {
      if (names.has(name) || !(opens || [...refs].some((r) => names.has(r)))) continue;
      names.add(name);
      grew = true;
    }
  }
  return names;
}

/** Whether `expr` is one of `names`, or a string concatenation or template literal with one as a part (`open + json + close`). */
function concatenates(expr: unknown, names: ReadonlySet<string>): boolean {
  const e = expr as {
    type?: string;
    name?: string;
    operator?: string;
    left?: unknown;
    right?: unknown;
    expressions?: unknown[];
  };
  if (e?.type === 'Identifier') return names.has(e.name ?? '');
  if (e?.type === 'BinaryExpression' && e.operator === '+')
    return concatenates(e.left, names) || concatenates(e.right, names);
  return e?.type === 'TemplateLiteral' && (e.expressions ?? []).some((part) => concatenates(part, names));
}

/** `names` plus an `{#each}` item that is JSON-LD: the item of a list named for it (`{#each jsonLdScripts as script}`) or held in a JSON-LD binding; any other item shadows a binding of its name. */
function eachItemJsonLd(node: WalkNode, source: string, names: ReadonlySet<string>): ReadonlySet<string> {
  if (node.type !== 'EachBlock' || node.context?.type !== 'Identifier') return names;
  const list = node.expression;
  // Svelte's AST carries offsets on every expression node; estree's types leave them out.
  const { start, end } = list as typeof list & { start: number; end: number };
  const named = JSONLD_WORDS.test(source.slice(start, end)) || (list.type === 'Identifier' && names.has(list.name));
  const inner = new Set(names);
  if (named) inner.add(node.context.name);
  else inner.delete(node.context.name);
  return inner;
}

function tagsFromNodes(
  children: AST.Fragment['nodes'],
  source: string,
  bind: Bind = (a) => a,
  jsonLdNames: ReadonlySet<string> = new Set()
): ParsedTag[] {
  const tags: ParsedTag[] = [];
  for (const node of children) {
    if (node.type === 'KeyBlock') {
      tags.push(...tagsFromNodes(node.fragment.nodes, source, bind, jsonLdNames));
      continue;
    }
    const branches =
      node.type === 'IfBlock'
        ? [node.consequent, node.alternate]
        : node.type === 'EachBlock'
          ? [node.body, node.fallback]
          : node.type === 'AwaitBlock'
            ? [node.pending, node.then, node.catch]
            : undefined;
    if (branches) {
      tags.push(...conditionalTags(branches, source, bind, eachItemJsonLd(node, source, jsonLdNames)));
      continue;
    }
    // Outside `<svelte:head>` Svelte parses `<title>` as a regular element: the top level of a
    // component a parent renders inside `<svelte:head>`.
    if (node.type === 'TitleElement' || (node.type === 'RegularElement' && node.name === 'title')) {
      // A <title>'s fragment only ever contains literal text and {expr} tags.
      const titleNodes = node.fragment.nodes as Array<AST.Text | AST.ExpressionTag>;
      const text = textFromNodes(titleNodes);
      tags.push({ kind: 'title', value: valueFromNodes(titleNodes), ...(text !== undefined ? { text } : {}) });
      continue;
    }
    if (node.type === 'HtmlTag') {
      // A JSON-LD <script> built as a string (`{@html jsonLd(data)}`) is invisible as an element, so
      // the expression's wording, or the initializer of the binding it names, is the only signal;
      // other injections (`{@html css}`) stay unmatched.
      if (concatenates(node.expression, jsonLdNames) || JSONLD_WORDS.test(source.slice(node.start, node.end)))
        tags.push({ kind: 'jsonld', value: 'dynamic' });
      continue;
    }
    if (node.type !== 'RegularElement' && node.type !== 'SvelteElement') continue;
    // A `<svelte:element this="script">` with a determinable tag renders exactly that element.
    const resolved = node.type === 'RegularElement' ? [node.name] : svelteElementTags(node.tag);
    if (resolved?.length !== 1) continue;
    const element = resolved[0];
    // The core attr helpers only ever match `Attribute`-typed entries; SpreadAttribute/Directive/AttachTag
    // are filtered out internally, so this widening cast is safe.
    const attributes = bind(node.attributes) as AST.Attribute[];

    if (element === 'meta') {
      const charset = attrValue(attributes, 'charset');
      if (charset !== 'absent') {
        // <meta charset="…"> carries neither name nor property; model it as name:'charset' (seo/charset).
        tags.push({ kind: 'meta', name: 'charset', value: charset });
        continue;
      }
      // Like rel below: rules compare meta names literally, but HTML treats them case-insensitively.
      const name = attrText(attributes, 'name')?.toLowerCase();
      const property = attrText(attributes, 'property');
      if (!name && !property) {
        const spread = node.attributes.some((a) => a.type === 'SpreadAttribute');
        const dynamicKey = {
          name: spread || attrValue(attributes, 'name') === 'dynamic',
          property: spread || attrValue(attributes, 'property') === 'dynamic'
        };
        if (dynamicKey.name || dynamicKey.property) {
          tags.push({ kind: 'meta', value: 'dynamic', dynamicKey });
          continue;
        }
      }
      const content = name === 'robots' ? attrText(attributes, 'content') : undefined;
      const noindex = content !== undefined && /(^|[\s,])(noindex|none)([\s,]|$)/i.test(content);
      const contentValue = attrValue(attributes, 'content');
      const descText =
        name === 'description' && contentValue === 'static' ? attrText(attributes, 'content') : undefined;
      tags.push({
        kind: 'meta',
        ...(name ? { name } : {}),
        ...(property ? { property } : {}),
        value: contentValue,
        ...(noindex ? { noindex: true } : {}),
        ...(descText !== undefined ? { text: descText } : {})
      });
    } else if (element === 'link') {
      // rel/as keywords are ASCII case-insensitive per the HTML spec; rules and the head
      // composition compare them literally, so normalize once here.
      const rel = attrText(attributes, 'rel')?.toLowerCase();
      const hasAs = findAttr(attributes, 'as') !== undefined;
      const asLiteral = attrText(attributes, 'as')?.toLowerCase(); // literal keyword, or undefined for dynamic/absent
      const hasCrossorigin = findAttr(attributes, 'crossorigin') !== undefined;
      const hreflang = attrText(attributes, 'hreflang'); // literal (incl. '') or undefined for dynamic/absent
      const href = attrText(attributes, 'href'); // literal URL (for performance/preconnect origin analysis), or undefined
      tags.push({
        kind: 'link',
        ...(rel ? { rel } : {}),
        value: attrValue(attributes, 'href'),
        ...(hasAs ? { hasAs: true } : {}),
        ...(asLiteral ? { as: asLiteral } : {}),
        ...(hasCrossorigin ? { hasCrossorigin: true } : {}),
        // Keep a literal empty hreflang="" (present-but-invalid) so seo/hreflang can flag it.
        ...(hreflang !== undefined ? { hreflang } : {}),
        ...(href ? { href } : {})
      });
    } else if (element === 'script') {
      const type = attrText(attributes, 'type');
      if (type === 'application/ld+json') {
        // A JSON-LD <script>'s fragment only ever contains literal text and {expr} tags.
        const nodes = node.fragment.nodes as Array<AST.Text | AST.ExpressionTag>;
        const raw = textFromNodes(nodes);
        tags.push({ kind: 'jsonld', value: valueFromNodes(nodes), ...(raw !== undefined ? { jsonld: raw } : {}) });
      } else {
        // External <script src> in <svelte:head> (performance/render-blocking-script, performance/preconnect). Render-blocking
        // only for a classic script (isClassicScriptType) without defer/async; only literal src is modeled.
        const src = attrText(attributes, 'src');
        if (src) {
          const blocking =
            isClassicScriptType(type) &&
            findAttr(attributes, 'defer') === undefined &&
            findAttr(attributes, 'async') === undefined;
          tags.push({ kind: 'script', value: 'static', href: src, ...(blocking ? { blocking: true } : {}) });
        }
      }
    }
  }
  return tags;
}

/**
 * `document.title = …` in the component's script: a title only the browser sets. Assigning it on the
 * server throws, so it runs from `$effect`/`onMount` or behind a guard, and counts like a component
 * mounted with `import()`: on routes that are never server-rendered. A script that also reads
 * `document.title` rewrites a title something else set, and provides none.
 */
function documentTitle(ast: AST.Root): ParsedTag[] {
  const scripts = [ast.module, ast.instance].flatMap((script) => (script ? [script.content] : []));
  return setsDocumentTitle(scripts) ? [{ kind: 'title', value: 'dynamic', clientOnly: true }] : [];
}

/** Whether `nodes` assign `document.title` and never read it otherwise (see `documentTitle`). */
export function setsDocumentTitle(nodes: Parameters<typeof walkEstree>[0][]): boolean {
  let refs = 0;
  let sets = 0;
  for (const node of nodes)
    walkEstree(node, (n) => {
      if (n.type === 'AssignmentExpression' && n.operator === '=' && isDocumentTitle(unwrapTs(n.left))) sets++;
      else if (isDocumentTitle(n)) refs++;
    });
  return sets > 0 && refs === sets;
}

function isDocumentTitle(n: Parameters<Parameters<typeof walkEstree>[1]>[0]): boolean {
  return (
    n?.type === 'MemberExpression' &&
    !n.computed &&
    n.object.type === 'Identifier' &&
    n.object.name === 'document' &&
    n.property.type === 'Identifier' &&
    n.property.name === 'title'
  );
}

/** A top-level `throw`, or a call to Kit's `redirect()`/`error()` (which throw), in the instance script: it throws on every render. */
function scriptAlwaysThrows(ast: AST.Root, imports: ImportMap): boolean {
  return (ast.instance?.content.body ?? []).some((stmt) => {
    if (stmt.type === 'ThrowStatement') return true;
    const call = stmt.type === 'ExpressionStatement' ? stmt.expression : undefined;
    if (call?.type !== 'CallExpression' || call.callee.type !== 'Identifier') return false;
    const imp = imports.get(call.callee.name);
    return imp?.source === '@sveltejs/kit' && (imp.imported === 'redirect' || imp.imported === 'error');
  });
}

/** Imported bindings the component's script calls by name (`syncTitle()`), for `titleSetterCalled`. */
function importedCalls(ast: AST.Root, imports: ImportMap): string[] {
  const names = new Set<string>();
  for (const script of [ast.module, ast.instance]) {
    if (!script) continue;
    walkEstree(script.content, (n) => {
      if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && imports.has(n.callee.name))
        names.add(n.callee.name);
    });
  }
  return [...names];
}

/**
 * JSON-LD the markup renders outside `<svelte:head>`: search engines read it in `<body>` too. Only a
 * top-level `{@html}` can sit outside a block or element there (a top-level `<script>` is the component's
 * own), and nothing nested makes a literal claim, like `conditionalTags`.
 */
function bodyJsonLd(
  fragment: AST.Fragment,
  source: string,
  jsonLdNames: ReadonlySet<string>,
  snippets: RenderedSnippets
): ParsedTag[] {
  const tags: ParsedTag[] = [];
  // A snippet renders where `{@render}` or the component it is passed to places it, never where it is defined.
  const rendered = calledSnippets(snippets);
  const visit = (node: WalkNode | WalkNode[] | null | undefined, nested: boolean, names: ReadonlySet<string>): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child, nested, names);
      return;
    }
    if (!node || typeof node !== 'object' || node.type === 'SvelteHead') return;
    if (node.type === 'SnippetBlock' && !rendered.has(node)) return;
    if (node.type === 'Component' || node.type === 'SvelteComponent') {
      // A snippet in a component's tag is a prop the component renders.
      for (const child of node.fragment.nodes) visit(child.type === 'SnippetBlock' ? child.body : child, true, names);
      return;
    }
    if (
      node.type === 'HtmlTag' ||
      node.type === 'SvelteElement' ||
      (node.type === 'RegularElement' && node.name === 'script')
    ) {
      for (const tag of tagsFromNodes([node], source, undefined, names)) {
        if (tag.kind !== 'jsonld') continue;
        tags.push(nested ? { kind: 'jsonld', value: 'dynamic' } : tag);
      }
      if (node.type !== 'SvelteElement') return;
    }
    const inner = node.type === 'EachBlock' ? eachItemJsonLd(node, source, names) : names;
    for (const key of CHILD_NODE_KEYS)
      if (key in node) visit(childOf(node, key), nested || node.type !== 'Fragment', inner);
  };
  visit(fragment.nodes as WalkNode[], false, jsonLdNames);
  return tags;
}

function tagsFromHead(head: AST.SvelteHead, source: string, jsonLdNames: ReadonlySet<string>): ParsedTag[] {
  return tagsFromNodes(head.fragment.nodes, source, undefined, jsonLdNames);
}

export interface ComponentUse {
  name: string;
  attributes: AST.Component['attributes'];
  hasSpread: boolean;
  /** Inside an `{#if}`/`{#each}`/`{#await}` arm: whether it renders at all is runtime state. */
  conditional?: true;
  /** Inside `<svelte:head>`: its markup renders into the head. */
  inHead?: true;
  /** Inside an arm a flag only `onMount`/`$effect` sets decides (see `mountFlags`): it renders only in the browser. */
  clientOnly?: true;
  /** The `{#if}`/`{#await}`/`<svelte:boundary>` arms of its file it sits in, numbered as the file's heading paths. */
  path: BranchStep[];
  /** Snippet prop name (`children` for loose content) → the id of the `HOLE` step content passed in it sits below. */
  holes?: ReadonlyMap<string, number>;
  /** Where it sits in the file's document order: its tag's offset, or the `{@render}` of the snippet holding it. */
  offset: number;
  /** Its tag's offset, by which `componentUses` gives what it renders. */
  start: number;
}

/** The names a member-path component tag walks: `['pageData', 'post', 'component']` for `<pageData.post.component />` or `<svelte:component this={pageData.post.component}>`. */
function memberPath(node: AST.Component | AST.SvelteComponent): string[] {
  if (node.type === 'Component') return node.name.includes('.') ? node.name.split('.') : [];
  type Expr = AST.SvelteComponent['expression'];
  const path: string[] = [];
  let e = (node.expression.type === 'ChainExpression' ? node.expression.expression : node.expression) as Expr;
  for (; e.type === 'MemberExpression'; e = e.object as Expr) {
    const key = e.property;
    path.unshift(
      !e.computed && key.type === 'Identifier'
        ? key.name
        : key.type === 'Literal' && typeof key.value === 'string'
          ? key.value
          : ''
    );
  }
  return path.length > 0 && e.type === 'Identifier' ? [e.name, ...path] : [];
}

function collectComponents(
  node: WalkNode | WalkNode[] | null | undefined,
  acc: ComponentUse[],
  heading: Pick<ReturnType<typeof collectHeadings>, 'componentPaths' | 'componentOffsets' | 'holes'>,
  mounts: ReadonlySet<string>,
  at: Pick<ComponentUse, 'conditional' | 'inHead' | 'clientOnly'> = {}
): void {
  if (Array.isArray(node)) {
    for (const child of node) collectComponents(child, acc, heading, mounts, at);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Component' || node.type === 'SvelteComponent') {
    const attributes = node.attributes;
    const holes = heading.holes.get(node);
    acc.push({
      name: componentName(node),
      attributes,
      hasSpread: attributes.some((a) => a.type === 'SpreadAttribute'),
      path: heading.componentPaths.get(node) ?? [],
      ...(holes ? { holes } : {}),
      offset: heading.componentOffsets.get(node) ?? node.start,
      start: node.start,
      ...at
    });
  }
  const inner =
    node.type === 'IfBlock' || node.type === 'EachBlock' || node.type === 'AwaitBlock'
      ? { ...at, conditional: true as const }
      : node.type === 'SvelteHead'
        ? { ...at, inHead: true as const }
        : at;
  // On the server the flag is false: `{#if ready && …}` renders its alternate, `{#if !ready || …}` its consequent.
  const mount = node.type === 'IfBlock' ? flagGate(node.test, mounts) : undefined;
  const browserArm = mount && (mount.negate ? 'alternate' : 'consequent');
  for (const key of CHILD_NODE_KEYS) {
    if (key in node)
      collectComponents(
        childOf(node, key),
        acc,
        heading,
        mounts,
        key === browserArm ? { ...inner, clientOnly: true } : inner
      );
  }
}

/** A component use's literal props by name. A spread may override any of them, so it leaves none. */
export type PropArgs = ReadonlyMap<string, AST.Text[]>;

function literalArgs(attributes: AST.Component['attributes']): PropArgs {
  const args = new Map<string, AST.Text[]>();
  if (attributes.some((a) => a.type === 'SpreadAttribute')) return args;
  for (const a of attributes) {
    if (a.type !== 'Attribute' || a.value === true) continue;
    const nodes = attrNodes(a);
    if (nodes.every((n) => n.type === 'Text')) args.set(a.name, nodes);
  }
  return args;
}

/**
 * An `{#if}` whose test one prop decides (`{#if prop}`, `{#if !prop}`, `{#if prop === 'x'}`): its
 * first arm renders exactly when this holds for the value the component receives.
 */
export type PropGate = PropTest | { kind: 'and' | 'or'; parts: [PropGate, PropGate] } | { kind: 'opaque' };

/** One prop's test: `{#if prop}`, `prop === x`, `typeof prop === 't'`, `prop.length > n` (and the negations). */
export interface PropTest {
  prop: string;
  /** What the tested name does to the prop's value, when it is an alias that changes it. */
  steps?: readonly AliasStep[];
  kind: 'truthy' | 'equals' | 'typeof' | 'length';
  operand?: string | number | boolean | null;
  op?: string;
  negate: boolean;
}

/** `.trim()`, or a fallback to the empty string by that operator. */
type AliasStep = 'trim' | '??' | '||';

/** An `{#if FLAG}`/`{#if !FLAG}` on an imported binding, decided where the module exports it as the literal `false`; also `{#if FLAG && …}` and `{#if !FLAG || …}`. */
export interface FlagGate {
  name: string;
  negate: boolean;
}

function flagGate(test: AST.IfBlock['test'], flags: ReadonlySet<string>): FlagGate | undefined {
  // `FLAG && …` is false wherever `FLAG` is, and `!FLAG || …` true.
  if (test.type === 'LogicalExpression' && test.operator !== '??') {
    const negate = test.operator === '||';
    for (const side of [test.left, test.right]) {
      const gate = flagGate(side, flags);
      if (gate?.negate === negate) return gate;
    }
    return undefined;
  }
  const negate = test.type === 'UnaryExpression' && test.operator === '!';
  const id = test.type === 'UnaryExpression' && negate ? test.argument : test;
  return id.type === 'Identifier' && flags.has(id.name) ? { name: id.name, negate } : undefined;
}

/**
 * Locals declared `false` (`let ready = $state(false)`) whose only assignments are `= true` inside an
 * `onMount`/`$effect`/`$effect.pre` callback: false on the server, which runs neither.
 */
function mountFlags(ast: AST.Root, bound: ReadonlySet<string>, imports: ImportMap): Set<string> {
  const flags = new Set<string>();
  for (const stmt of ast.instance?.content.body ?? []) {
    if (stmt.type !== 'VariableDeclaration' || stmt.kind !== 'let') continue;
    for (const d of stmt.declarations) {
      const init = runeArgument(d.init, '$state') ?? (d.init && unwrapTs(d.init as never));
      if (d.id.type === 'Identifier' && !bound.has(d.id.name) && init?.type === 'Literal' && init.value === false)
        flags.add(d.id.name);
    }
  }
  if (flags.size === 0) return flags;
  const set = new Set<string>();
  const visit = (node: unknown, inMount: boolean): void => {
    if (Array.isArray(node)) return node.forEach((n) => visit(n, inMount));
    if (!node || typeof node !== 'object') return;
    type Expr = { type: string; name?: string; value?: unknown };
    const n = node as Expr & {
      operator?: string;
      left?: Expr;
      right?: Expr;
      argument?: Expr;
      expression?: Expr;
      callee?: Expr;
    };
    const target =
      n.type === 'AssignmentExpression'
        ? n.left
        : n.type === 'UpdateExpression'
          ? n.argument
          : n.type === 'BindDirective'
            ? n.expression
            : (n.type === 'ForOfStatement' || n.type === 'ForInStatement') && n.left?.type !== 'VariableDeclaration'
              ? n.left
              : undefined;
    const names = new Set<string>();
    patternNames(target, names);
    const setsTrue =
      inMount &&
      target?.type === 'Identifier' &&
      n.operator === '=' &&
      n.right?.type === 'Literal' &&
      n.right.value === true;
    for (const name of names) {
      if (!flags.has(name)) continue;
      if (setsTrue) set.add(name);
      else flags.delete(name);
    }
    const callee = n.type === 'CallExpression' ? calleeText(n.callee!) : '';
    const svelteImport = imports.get(callee);
    const mountCall =
      callee === '$effect' ||
      callee === '$effect.pre' ||
      (svelteImport?.source === 'svelte' && svelteImport.imported === 'onMount');
    for (const [key, value] of Object.entries(n)) {
      if (key === 'parent' || !value || typeof value !== 'object') continue;
      // Only a function passed directly is deferred to the browser: any other argument is evaluated on the server too.
      if (mountCall && key === 'arguments')
        for (const arg of value as Expr[])
          visit(arg, inMount || arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression');
      else visit(value, inMount);
    }
  };
  visit(ast.instance?.content, false);
  visit(ast.fragment, false);
  return new Set([...flags].filter((name) => set.has(name)));
}

/** For each group `gates` holds whose flag is in `falses`, whether only its first arm renders (see `decidedArms`). */
export function flagArms(
  gates: ReadonlyMap<number, FlagGate> | undefined,
  falses: ReadonlySet<string>
): Map<number, boolean> {
  const out = new Map<number, boolean>();
  for (const [group, gate] of gates ?? []) if (falses.has(gate.name)) out.set(group, gate.negate);
  return out;
}

/** A prop default: its literal value, or `'unknown'` for any other expression. */
type PropDefault = { value: string | number | boolean | null } | 'unknown';
/** A prop's default as the gates read it: a literal, or an array literal's length. */
type DefaultValue = PropDefault | { length: number };

// A `Literal` node's value when it is one a gate can compare (not a regex or bigint).
/** The conventional names of a translation function: `t`, `$t`, `_`, `$_`, `translate`, or one of those on an object (`i18n.t`). */
const TRANSLATE_CALL = /^(?:[^.]+\.)?(?:\$?t|\$?_|translate)$/;
/** A message function, whose name is its key: `m.title()`, `m.nav.title({ count })`. */
const MESSAGE_CALL = /^m\./;

/** `t`, `$_`, `i18n.t`: the dotted name of a callee, or '' for anything else. */
function calleeText(n: {
  type: string;
  name?: string;
  object?: unknown;
  property?: unknown;
  computed?: boolean;
}): string {
  if (n.type === 'Identifier') return n.name ?? '';
  if (n.type !== 'MemberExpression' || n.computed) return '';
  const object = calleeText(n.object as typeof n);
  const property = calleeText(n.property as typeof n);
  return object && property ? `${object}.${property}` : '';
}

/**
 * What a template callee is called where it is imported from: `t` for `tr('Title')` with `import { t as tr }`.
 * Kept per node, as a component passes the expressions it is given on to other files' components.
 */
const importedCallees = new WeakMap<object, string>();

function noteImportedCallees(fragment: AST.Fragment, imports: ImportMap): void {
  const renamed = new Map([...imports].filter(([local, { imported }]) => ![local, 'default'].includes(imported)));
  if (renamed.size === 0) return;
  walkBound(fragment, (n, binders) => {
    if (n.type !== 'CallExpression') return;
    const text = calleeText(n.callee);
    const root = /^\$?([^.]+)/.exec(text)?.[1] ?? '';
    const imported = binders.has(root) ? undefined : renamed.get(root)?.imported;
    if (imported) importedCallees.set(n.callee, text.replace(root, imported));
  });
}

function literalValue(node: { type: string; value?: unknown; regex?: unknown }): PropDefault {
  const v = node.value;
  return node.type === 'Literal' && !node.regex && (v === null || ['string', 'number', 'boolean'].includes(typeof v))
    ? { value: v as string | number | boolean | null }
    : 'unknown';
}

/** The identifiers a target writes, through destructuring (`({ a, b: [c] } = x)`) too. */
function patternNames(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  const n = node as {
    type: string;
    name?: string;
    properties?: unknown[];
    elements?: unknown[];
    left?: unknown;
    argument?: unknown;
    value?: unknown;
  };
  if (n.type === 'Identifier' && n.name) out.add(n.name);
  else if (n.type === 'ObjectPattern') for (const p of n.properties ?? []) patternNames(p, out);
  else if (n.type === 'Property') patternNames(n.value, out);
  else if (n.type === 'ArrayPattern') for (const e of n.elements ?? []) patternNames(e, out);
  else if (n.type === 'AssignmentPattern') patternNames(n.left, out);
  else if (n.type === 'RestElement') patternNames(n.argument, out);
}

/** Names the template binds itself (snippet parameters, `{#each}` items, `{@const}`, `{:then}` values), which may shadow an import. */
function templateBindings(fragment: AST.Fragment): Set<string> {
  const out = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown> & { type?: string };
    if (n.type === 'SnippetBlock') (n.parameters as unknown[]).forEach((p) => patternNames(p, out));
    else if (n.type === 'EachBlock') {
      patternNames(n.context, out);
      if (typeof n.index === 'string') out.add(n.index);
    } else if (n.type === 'AwaitBlock') {
      patternNames(n.value, out);
      patternNames(n.error, out);
    } else if (n.type === 'VariableDeclarator') patternNames(n.id, out);
    for (const [key, value] of Object.entries(n))
      if (key !== 'parent' && value && typeof value === 'object') visit(value);
  };
  visit(fragment);
  return out;
}

/** The snippet props a component tag's content supplies: each `{#snippet}` in it, and `children` for anything else. */
function suppliedSnippets(fragment: AST.Fragment): string[] {
  return fragment.nodes.flatMap((n) =>
    n.type === 'SnippetBlock'
      ? [n.expression.name]
      : n.type === 'Comment' || (n.type === 'Text' && !n.data.trim())
        ? []
        : ['children']
  );
}

/** Every identifier the component assigns, updates, binds or loops into: a prop it may change is never decided from outside. */
function reassignedLocals(ast: AST.Root): Set<string> {
  const out = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    const n = node as {
      type?: string;
      left?: { type: string; name?: string };
      argument?: { type: string; name?: string };
      expression?: { type: string; name?: string };
    };
    const target =
      n.type === 'AssignmentExpression'
        ? n.left
        : n.type === 'UpdateExpression'
          ? n.argument
          : n.type === 'BindDirective'
            ? n.expression
            : (n.type === 'ForOfStatement' || n.type === 'ForInStatement') && n.left?.type !== 'VariableDeclaration'
              ? n.left
              : undefined;
    if (target) patternNames(target, out);
    for (const [key, value] of Object.entries(node))
      if (key !== 'parent' && value && typeof value === 'object') visit(value);
  };
  visit(ast.instance?.content);
  visit(ast.fragment);
  return out;
}

/** The gate an `{#if}` test is, when a single prop the component never changes decides it. */
function propGate(
  test: AST.IfBlock['test'],
  props: ReadonlyMap<string, string>,
  reassigned: ReadonlySet<string>,
  depth = 0,
  // Whether an operand no prop decides joins as `opaque` (`prop === 'x' && open`) rather than undoing the gate.
  partial = false
): PropGate | undefined {
  if (depth > 4) return undefined;
  if (test.type === 'UnaryExpression' && test.operator === '!' && test.argument.type === 'UnaryExpression')
    if (test.argument.operator === '!') return propGate(test.argument.argument, props, reassigned, depth, partial);
  const propOf = (n: AST.IfBlock['test'] | { type: 'Super' }): Pick<PropTest, 'prop' | 'steps'> | undefined => {
    const name = n.type === 'Identifier' ? n.name : undefined;
    const prop = name === undefined ? wholeMember(n, props) : reassigned.has(name) ? undefined : props.get(name);
    const steps = name === undefined ? undefined : aliasSteps.get(props)?.get(name);
    return prop === undefined ? undefined : { prop, ...(steps ? { steps } : {}) };
  };
  // `{#if embedded}` on `const embedded = $derived(variant === 'embedded')`.
  const derived = test.type === 'Identifier' ? derivedTests.get(props)?.get(test.name) : undefined;
  if (derived) return propGate(derived, props, reassigned, depth + 1, partial);
  const negated =
    test.type === 'UnaryExpression' && test.operator === '!' && test.argument.type === 'Identifier'
      ? derivedTests.get(props)?.get(test.argument.name)
      : undefined;
  if (negated) {
    const gate = propGate(negated, props, reassigned, depth + 1);
    return gate && 'prop' in gate ? { ...gate, negate: !gate.negate } : undefined;
  }
  // `{#if title || header}`: decided only when every operand is a prop's test, unless `partial`.
  if (test.type === 'LogicalExpression' && test.operator !== '??') {
    const left = propGate(test.left, props, reassigned, depth, partial);
    const right = (left || partial) && propGate(test.right, props, reassigned, depth, partial);
    if (!(left && right) && !(partial && (left || right))) return undefined;
    const opaque = { kind: 'opaque' } as const;
    return { kind: test.operator === '&&' ? 'and' : 'or', parts: [left || opaque, right || opaque] };
  }
  if (test.type === 'Identifier' || test.type === 'MemberExpression') {
    const prop = propOf(test);
    return prop && { ...prop, kind: 'truthy', negate: false };
  }
  if (test.type === 'UnaryExpression' && test.operator === '!') {
    const prop = propOf(test.argument);
    return prop && { ...prop, kind: 'truthy', negate: true };
  }
  if (test.type !== 'BinaryExpression' || test.left.type === 'PrivateIdentifier') return undefined;
  const [side, lit] = test.left.type === 'Literal' ? [test.right, test.left] : [test.left, test.right];
  const value = literalValue(lit);
  if (value === 'unknown') return undefined;
  const strict = test.operator === '===' || test.operator === '!==';
  // `typeof prop === 'string'`
  if (strict && side.type === 'UnaryExpression' && side.operator === 'typeof' && typeof value.value === 'string') {
    const prop = propOf(side.argument);
    return prop && { ...prop, kind: 'typeof', operand: value.value, negate: test.operator === '!==' };
  }
  // `prop.length > 0`, with the literal on the right.
  if (
    side === test.left &&
    side.type === 'MemberExpression' &&
    !side.computed &&
    side.property.type === 'Identifier' &&
    side.property.name === 'length' &&
    typeof value.value === 'number' &&
    ['>', '>=', '<', '<=', '===', '!=='].includes(test.operator)
  ) {
    const prop = propOf(side.object);
    return prop && { ...prop, kind: 'length', op: test.operator, operand: value.value, negate: false };
  }
  if (strict) {
    const prop = propOf(side);
    return prop && { ...prop, kind: 'equals', operand: value.value, negate: test.operator === '!==' };
  }
  return undefined;
}

/**
 * For each gated `{#if}` of `parsed` a use decides: `true` when only its first arm renders, `false`
 * when its first arm never does. A prop the use passes literally, a boolean shorthand, or the
 * default (undefined without one) decides it; an expression, a spread or `bind:` does not.
 */
export function decidedArms<K = number>(
  parsed: ParsedFile,
  attributes: AST.Component['attributes'],
  gates: ReadonlyMap<K, PropGate> = parsed.headingGates as ReadonlyMap<K, PropGate>,
  // Snippet props the tag's content supplies, which no attribute names.
  supplied: readonly string[] = []
): Map<K, boolean> {
  const out = new Map<K, boolean>();
  if (gates.size === 0 || attributes.some((a) => a.type === 'SpreadAttribute')) return out;
  type Held = { value: unknown } | { type: string } | { length: number } | 'unknown';
  const called = (name: RegExp, callee: Parameters<typeof calleeText>[0]): boolean =>
    name.test(calleeText(callee)) || name.test(importedCallees.get(callee) ?? '');
  // Whether the gate's first arm renders, or undefined when the use does not decide it.
  const decide = (gate: PropGate): boolean | undefined => {
    if (gate.kind === 'opaque') return undefined;
    if ('parts' in gate) {
      const [a, b] = gate.parts.map(decide);
      const short = gate.kind === 'or';
      if (a === short || b === short) return short;
      return a === undefined || b === undefined ? undefined : !short;
    }
    if (supplied.includes(gate.prop)) {
      // A snippet is a function: truthy, and nothing else about it is known.
      return gate.kind === 'truthy' ? !gate.negate : undefined;
    }
    const passed = attributes.filter(
      (a) => (a.type === 'Attribute' || a.type === 'BindDirective') && a.name === gate.prop
    );
    if (passed.length > 1 || passed[0]?.type === 'BindDirective') return undefined;
    const attr = passed[0] as AST.Attribute | undefined;
    type Expr = NonNullable<AST.ExpressionTag['expression']>;
    // What an expression holds: its literal value, or just its type for an object or a built string.
    const heldOf = (expr: Expr): Held => {
      const first = expr.type === 'CallExpression' ? expr.arguments[0] : undefined;
      if (expr.type === 'ArrayExpression') return arrayLength(expr) ?? { type: 'object' };
      if (expr.type === 'ObjectExpression') return { type: 'object' };
      if (expr.type === 'TemplateLiteral')
        return expr.expressions.length === 0 ? { value: expr.quasis[0]!.value.cooked } : { type: 'string' };
      // A translation call given a non-empty key (`t('Title')`, `$_('Title')`) returns non-empty text.
      if (
        expr.type === 'CallExpression' &&
        called(TRANSLATE_CALL, expr.callee) &&
        first?.type === 'Literal' &&
        typeof first.value === 'string' &&
        first.value.trim()
      )
        return { type: 'text' };
      if (expr.type === 'CallExpression' && called(MESSAGE_CALL, expr.callee)) return { type: 'text' };
      return literalValue(expr);
    };
    let held: Held;
    if (!attr) {
      // An absent prop is its default, or `undefined` without one.
      const d = parsed.propDefaults.get(gate.prop);
      held = d === undefined ? { value: undefined } : d;
    } else if (attr.value === true) held = { value: true };
    else if (Array.isArray(attr.value) && attr.value.every((n) => n.type === 'Text'))
      held = { value: attr.value.map((n) => (n as AST.Text).data).join('') };
    else {
      const tag = Array.isArray(attr.value) ? (attr.value.length === 1 ? attr.value[0] : undefined) : attr.value;
      const expr = tag?.type === 'ExpressionTag' ? tag.expression : undefined;
      // `cond ? 'Edit' : 'New'` decides the gate when both arms do, alike.
      if (expr?.type === 'ConditionalExpression') {
        const [a, b] = [expr.consequent, expr.alternate].map((e) => judge(gate, heldOf(e as Expr)));
        return a === b ? a : undefined;
      }
      held = expr ? heldOf(expr) : 'unknown';
    }
    return judge(gate, held);
  };
  // What an alias made by `steps` holds for a prop holding `held`.
  const aliased = (held: Held, steps: readonly AliasStep[] = []): Held =>
    steps.reduce<Held>((h, step) => {
      if (h === 'unknown') return h;
      if (step === 'trim') {
        if (!('value' in h)) return 'type' in h && h.type !== 'object' ? h : 'unknown';
        if (typeof h.value === 'string') return { value: h.value.trim() };
        return h.value === undefined || h.value === null ? { value: undefined } : 'unknown';
      }
      return 'value' in h ? { value: step === '??' ? (h.value ?? '') : h.value || '' } : h;
    }, held);
  // Whether the gate's first arm renders for a prop holding `passed`, or undefined when that does not decide it.
  function judge(gate: PropTest, passed: Held): boolean | undefined {
    const held = aliased(passed, gate.steps);
    if (held === 'unknown') return undefined;
    if ('type' in held && held.type === 'text') return gate.kind === 'truthy' ? !gate.negate : undefined;
    if ('length' in held) {
      // An array literal: truthy, of type 'object', equal to no literal, and of a known length.
      const n = held.length;
      const m = gate.operand as number;
      const holds =
        gate.kind === 'truthy'
          ? true
          : gate.kind === 'typeof'
            ? gate.operand === 'object'
            : gate.kind === 'equals'
              ? false
              : { '>': n > m, '>=': n >= m, '<': n < m, '<=': n <= m, '===': n === m, '!==': n !== m }[gate.op!]!;
      return holds !== gate.negate;
    }
    const type = 'type' in held ? held.type : held.value === null ? 'object' : typeof held.value;
    let holds: boolean;
    if (gate.kind === 'typeof') holds = type === gate.operand;
    else if (!('value' in held)) {
      // An object is truthy and equals no literal; a template literal may be empty, so only its type is known.
      if (gate.kind === 'length' || type !== 'object') return undefined;
      holds = gate.kind === 'truthy';
    } else if (gate.kind === 'truthy') holds = Boolean(held.value);
    else if (gate.kind === 'equals') holds = held.value === gate.operand;
    else {
      if (typeof held.value !== 'string') return undefined;
      const n = held.value.length;
      const m = gate.operand as number;
      holds = { '>': n > m, '>=': n >= m, '<': n < m, '<=': n <= m, '===': n === m, '!==': n !== m }[gate.op!]!;
    }
    return holds !== gate.negate;
  }
  for (const [group, gate] of gates) {
    const holds = decide(gate);
    if (holds !== undefined) out.set(group, holds);
  }
  return out;
}

/**
 * For each `{#if}` chain of `chains` (a gate per test, in order), the arms a use rules out: one
 * whose own test it decides false, and every arm after a test it decides true (`{:else}` included).
 */
export function ruledOutArms(
  parsed: ParsedFile,
  attributes: AST.Component['attributes'],
  chains: ReadonlyMap<number, readonly (PropGate | undefined)[]>,
  supplied: readonly string[] = []
): Map<number, Set<number>> {
  const all = [...chains.values()].flat().filter((g) => g !== undefined);
  const decided = decidedArms(parsed, attributes, new Map(all.map((g) => [g, g])), supplied);
  const out = new Map<number, Set<number>>();
  for (const [group, tests] of chains) {
    const ruled = new Set<number>();
    let taken = false;
    for (let arm = 0; arm <= tests.length; arm++) {
      const holds = tests[arm] && decided.get(tests[arm]!);
      if (taken || holds === false) ruled.add(arm);
      else if (holds) taken = true;
    }
    if (ruled.size > 0) out.set(group, ruled);
  }
  return out;
}

/**
 * Per props map, the other `const x = $derived(…)` initializers (`$derived(variant === 'embedded')`):
 * `{#if x}` is decided like an `{#if}` on that expression.
 */
const derivedTests = new WeakMap<ReadonlyMap<string, string>, ReadonlyMap<string, AST.IfBlock['test']>>();
/** Per props map, the aliases that change their prop's value, and how, first step first. */
const aliasSteps = new WeakMap<ReadonlyMap<string, string>, ReadonlyMap<string, readonly AliasStep[]>>();

/** The key `collectProps` stores an undestructured `$props()` binding's name under: never an identifier. */
const WHOLE_PROPS = '...';

type Expr = AST.IfBlock['test'];

/** The argument of a call to the rune `name`, `null` for a call without one, undefined for anything else. */
function runeArgument(init: Expr | null | undefined, name: string): Expr | null | undefined {
  const call = init ? (unwrapTs(init as never) as Expr) : undefined;
  if (call?.type !== 'CallExpression' || call.callee.type !== 'Identifier' || call.callee.name !== name)
    return undefined;
  if (call.arguments.length > 1) return undefined;
  return call.arguments[0] ? (unwrapTs(call.arguments[0] as never) as Expr) : null;
}

interface PropBinding {
  key: string;
  /** Absent when the value is taken apart further. */
  local?: string;
  fallback?: Expr;
}

interface PropBindings {
  bindings: PropBinding[];
  /** The name of a binding that holds the whole object. */
  whole?: string;
}

/** The props the instance script takes from `$props()`. A whole object under a name in `untrusted` may hold something else. */
function propBindings(ast: AST.Root, untrusted: ReadonlySet<string> = new Set()): PropBindings {
  const bindings: PropBinding[] = [];
  let whole: string | undefined;
  for (const stmt of ast.instance?.content.body ?? []) {
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const { id, init } of stmt.declarations) {
      const own = runeArgument(init, '$props') !== undefined;
      if (own && id.type === 'Identifier' && !untrusted.has(id.name)) whole = id.name;
      if (id.type !== 'ObjectPattern') continue;
      const from = own ? undefined : (runeArgument(init, '$derived') ?? (init && unwrapTs(init as never)));
      if (!own && !(from?.type === 'Identifier' && from.name === whole)) continue;
      for (const p of id.properties) {
        if (p.type !== 'Property' || p.computed) continue;
        const key =
          p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : undefined;
        const { left, right } = p.value.type === 'AssignmentPattern' ? p.value : { left: p.value, right: undefined };
        // A default given to a part of the whole object is not what `props.a` reads.
        if (key === undefined || (right && !own)) continue;
        bindings.push({
          key,
          ...(left.type === 'Identifier' ? { local: left.name } : {}),
          ...(right ? { fallback: right } : {})
        });
      }
    }
  }
  return { bindings, ...(whole === undefined ? {} : { whole }) };
}

/** The `a` of `props.a`, where `props` holds the whole `$props()` object. */
function wholeMember(n: Expr | { type: 'Super' }, props: ReadonlyMap<string, string>): string | undefined {
  return n.type === 'MemberExpression' &&
    !n.computed &&
    n.object.type === 'Identifier' &&
    n.object.name === props.get(WHOLE_PROPS) &&
    n.property.type === 'Identifier'
    ? n.property.name
    : undefined;
}

/**
 * Local name → prop name for `let { a, b: local = x } = $props()` and legacy `export let a`.
 * Nested patterns and computed keys are skipped: such a local simply stays unbound (dynamic).
 */
function collectProps(ast: AST.Root, untrusted: ReadonlySet<string>): Map<string, string> {
  const props = new Map<string, string>();
  for (const stmt of ast.instance?.content.body ?? []) {
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.declaration?.type !== 'VariableDeclaration') continue;
    if (stmt.declaration.kind === 'const') continue;
    for (const { id } of stmt.declaration.declarations) if (id.type === 'Identifier') props.set(id.name, id.name);
  }
  const { bindings, whole } = propBindings(ast, untrusted);
  if (whole !== undefined) props.set(WHOLE_PROPS, whole);
  for (const { local, key } of bindings) if (local !== undefined) props.set(local, key);
  // `const t = $derived(title?.trim() ?? '')` reads as `title`, with the steps a gate has to repeat.
  const tests = new Map<string, Expr>();
  const steps = new Map<string, readonly AliasStep[]>();
  const unwrap = (raw: Expr | undefined, through: AliasStep[]): Expr | undefined => {
    if (!raw) return undefined;
    const n = unwrapTs(raw as never) as Expr;
    if (n.type === 'LogicalExpression' && n.operator !== '&&' && n.right.type === 'Literal' && n.right.value === '') {
      through.unshift(n.operator);
      return unwrap(n.left, through);
    }
    if (n.type === 'ChainExpression') return unwrap(n.expression as Expr, through);
    if (n.type === 'CallExpression' && n.arguments.length === 0 && n.callee.type === 'MemberExpression') {
      if (n.callee.computed || n.callee.property.type !== 'Identifier' || n.callee.property.name !== 'trim')
        return undefined;
      through.unshift('trim');
      return unwrap(n.callee.object as Expr, through);
    }
    return n;
  };
  for (const stmt of ast.instance?.content.body ?? []) {
    if (stmt.type !== 'VariableDeclaration' || stmt.kind !== 'const') continue;
    for (const d of stmt.declarations) {
      const derived = runeArgument(d.init, '$derived');
      if (d.id.type !== 'Identifier' || !derived) continue;
      const through: AliasStep[] = [];
      const inner = unwrap(derived, through);
      const own = inner?.type === 'Identifier' ? inner.name : undefined;
      const prop =
        own === undefined ? inner && wholeMember(inner, props) : untrusted.has(own) ? undefined : props.get(own);
      if (prop !== undefined) {
        props.set(d.id.name, prop);
        const all = [...((own !== undefined && steps.get(own)) || []), ...through];
        if (all.length > 0) steps.set(d.id.name, all);
      }
      // A test says whether its operands are truthy, not whether their combination is still once trimmed.
      else if (inner && !through.includes('trim')) tests.set(d.id.name, inner);
    }
  }
  derivedTests.set(props, tests);
  aliasSteps.set(props, steps);
  return props;
}

function heldProps(ast: AST.Root, reassigned: ReadonlySet<string>): Map<string, string> {
  const held = new Map<string, string>();
  for (const { local, key } of propBindings(ast, reassigned).bindings)
    if (local !== undefined && !reassigned.has(local)) held.set(local, key);
  return held;
}

/** What the file reads SvelteKit's page object by: `page` of `$app/state`, or the value of the `$app/stores` store. */
function pageRoots(imports: ImportMap): Set<string> {
  const roots = new Set<string>();
  for (const [local, { source, imported }] of imports) {
    if (imported !== 'page') continue;
    if (source === '$app/state') roots.add(local);
    if (source === '$app/stores') roots.add(`$${local}`);
  }
  return roots;
}

/**
 * Names a reference so the route's chain files agree on it: a field of the `load` data read through
 * the `data` prop, `page` from `$app/state`, `$page` from `$app/stores` or a `$derived` of one of
 * those becomes `page.data.<field>`; any other reference is the file's own.
 */
function chainNames(
  ast: AST.Root,
  imports: ImportMap,
  reassigned: ReadonlySet<string>,
  filename: string
): (reference: string) => string {
  const roots = new Map<string, string>();
  // Only a page or layout is handed the `load` data as `data`; a component's `data` prop is whatever its use passes.
  if (/\+(page|layout)(@[^/]*)?\.svelte$/.test(filename))
    for (const [local, prop] of heldProps(ast, reassigned)) if (prop === 'data') roots.set(local, 'page.data');
  for (const root of pageRoots(imports)) roots.set(`${root}.data`, 'page.data');
  const shared = (reference: string): string | undefined => {
    for (const [root, as] of roots)
      if (reference === root || reference.startsWith(`${root}.`)) return as + reference.slice(root.length);
    return undefined;
  };
  for (const stmt of ast.instance?.content.body ?? []) {
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations) {
      if (d.id.type !== 'Identifier' || reassigned.has(d.id.name)) continue;
      const inner = runeArgument(d.init, '$derived');
      const text = inner ? memberText(inner) : undefined;
      const as = text === undefined ? undefined : shared(text);
      if (as?.startsWith('page.data')) roots.set(d.id.name, as);
    }
  }
  return (reference) => shared(reference) ?? `${filename}#${reference}`;
}

/** `a.b.c` for a plain member chain, optional or type-asserted links included, else undefined. */
function memberText(raw: Expr): string | undefined {
  const n = unwrapTs(raw as never) as Expr;
  if (n.type === 'Identifier') return n.name;
  if (n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier') {
    const object = memberText(n.object as Expr);
    return object === undefined ? undefined : `${object}.${n.property.name}`;
  }
  return undefined;
}

/** Prop name → its default for `let { a = 'x' } = $props()` and `export let a = 'x'`. */
/** An array literal's length, when no spread or hole leaves it open (`[]`, `['a', 'b']`). */
function arrayLength(node: { type: string; elements?: unknown[] }): { length: number } | undefined {
  return node.type === 'ArrayExpression' &&
    node.elements!.every((e) => e !== null && (e as { type: string }).type !== 'SpreadElement')
    ? { length: node.elements!.length }
    : undefined;
}

function collectPropDefaults(ast: AST.Root): Map<string, DefaultValue> {
  const defaults = new Map<string, DefaultValue>();
  for (const { key, fallback } of propBindings(ast).bindings)
    if (fallback) defaults.set(key, arrayLength(fallback) ?? literalValue(fallback));
  for (const stmt of ast.instance?.content.body ?? []) {
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.declaration?.type !== 'VariableDeclaration') continue;
    if (stmt.declaration.kind === 'const') continue;
    for (const { id, init } of stmt.declaration.declarations)
      if (id.type === 'Identifier' && init) defaults.set(id.name, literalValue(init));
  }
  return defaults;
}

/** `attr={local}`, `attr="{local}"` and `{local}` where `local` is a prop the call site passes literally take that literal. */
function bindProps(props: ReadonlyMap<string, string>, args: PropArgs): Bind {
  return (attributes) =>
    attributes.map((attr) => {
      if (attr.type !== 'Attribute') return attr;
      const v = attr.value;
      const tag = Array.isArray(v) ? (v.length === 1 ? v[0] : undefined) : v === true ? undefined : v;
      if (tag?.type !== 'ExpressionTag' || tag.expression.type !== 'Identifier') return attr;
      const prop = props.get(tag.expression.name);
      const literal = prop === undefined ? undefined : args.get(prop);
      return literal ? { ...attr, value: literal } : attr;
    });
}

// Re-parsed on demand rather than kept on every ParsedFile: the dev dashboard's ParseCache lives
// as long as the server, and few components are ever rendered inside <svelte:head>.
const headRendered = new WeakMap<ParsedFile, AST.Fragment>();

/**
 * The tags `parsed`'s markup yields when a parent renders it inside `<svelte:head>` (its own
 * `<svelte:head>` is already in `headTags`), with its props bound to the call site's `args`.
 */
export function tagsInHead(parsed: ParsedFile, args: PropArgs): ParsedTag[] {
  const { source, filename, props } = parsed.template;
  let fragment = headRendered.get(parsed);
  if (!fragment) {
    fragment = parseSvelte(source, filename).fragment;
    headRendered.set(parsed, fragment);
  }
  // Its JSON-LD is already in `headTags`, which reads JSON-LD wherever the markup renders it.
  return tagsFromNodes(fragment.nodes, source, bindProps(props, args), parsed.template.jsonLdNames).filter(
    (t) => t.kind !== 'jsonld'
  );
}

/** The literal props `use` passes, after `parsed`'s own props are bound to the args it was called with. */
export function argsOf(parsed: ParsedFile, use: ComponentUse, args: PropArgs): PropArgs {
  return literalArgs(bindProps(parsed.template.props, args)(use.attributes));
}

interface ParsedImage {
  hasWidth: boolean;
  hasHeight: boolean;
  hasLoading: boolean;
  hasAlt: boolean;
  lazy: boolean;
  hasSrcset: boolean;
  svg?: boolean;
  qr?: boolean;
  /** 1-based source line, or 0 if unknown. */
  line: number;
}

/** A page-body heading (<h1>–<h6>) parsed from one file (seo/single-h1). */
interface ParsedHeading {
  /** Heading level 1–6. */
  level: number;
  /** 1-based source line, or 0 if unknown. */
  line: number;
  /** The `{#if}`/`{#await}` arms it sits in, `HOLE` steps included; absent when unconditional. */
  path?: BranchStep[];
  /** Its place in the file's document order (`HeadingInfo.order`). */
  order: number[];
  /** An ARIA heading (`HeadingInfo.aria`). */
  aria?: true;
  /** A dialog's title, which renders only while the dialog is open: read like a component's heading wherever it sits. */
  overlay?: true;
}

/**
 * Whether an <img> src is known to be an SVG. A mixed value's trailing literal carries the
 * extension (`src="{base}/rss.svg"`), `src={logo}` resolves through a `*.svg` import, and a path helper
 * keeps the file it is given (`src={asset('/rss.svg')}`).
 */
function isSvgImage(attrs: AST.Attribute[], imports: ImportMap): boolean {
  const src = findAttr(attrs, 'src');
  const nodes = src ? attrNodes(src) : [];
  const last = nodes.at(-1);
  if (last?.type === 'Text') return isSvgSrc(last.data);
  const expr = nodes.length === 1 ? last?.expression : undefined;
  if (expr?.type === 'Identifier') {
    const from = imports.get(expr.name)?.source;
    return from !== undefined && isSvgSrc(from);
  }
  const arg = expr?.type === 'CallExpression' ? expr.arguments[0] : undefined;
  return arg?.type === 'Literal' && typeof arg.value === 'string' && isSvgSrc(arg.value);
}

/**
 * A `src` that is a binding or member named for a QR code (`qrDataUrl`, `setup.qrCode`, `inviteQr`). A
 * built URL or a call (`api.qrserver.com/…`, `qrUrl(x)`) is not: what it returns is not fixed by the name.
 */
function isQrImage(attrs: AST.Attribute[]): boolean {
  const raw = findAttr(attrs, 'src')?.value;
  const tag = Array.isArray(raw) ? (raw.length === 1 && raw[0]!.type === 'ExpressionTag' ? raw[0] : undefined) : raw;
  let expr = tag && tag !== true ? tag.expression : undefined;
  while (expr?.type === 'ChainExpression') expr = expr.expression;
  const name =
    expr?.type === 'Identifier'
      ? expr.name
      : expr?.type === 'MemberExpression' && !expr.computed && expr.property.type === 'Identifier'
        ? expr.property.name
        : undefined;
  // Hardly an English word holds "qr", so the letters alone name a QR code (`twoFAQRDataUrl` too).
  return name !== undefined && /qr/i.test(name);
}

/**
 * The `{#snippet}` a `{@render name(…)}` calls, `null` when the template binds the name to a value; absent when the
 * name is a prop's. A name handed to a component is `null` too when it is a snippet's: that renders nothing here.
 */
type RenderedSnippets = ReadonlyMap<AST.RenderTag | Expr, AST.SnippetBlock | null>;

/** The expression of `attr={…}` or `{attr}`. */
function passedExpression(attr: AST.Component['attributes'][number]): Expr | undefined {
  return attr.type === 'Attribute' && attr.value !== true && !Array.isArray(attr.value)
    ? attr.value.expression
    : undefined;
}

/** The patterns a block binds for its part `key`: snippet parameters, `{#each}` items, `{:then}` and `{:catch}` values. */
function blockPatterns(node: WalkNode, key: string): unknown[] {
  if (node.type === 'SnippetBlock') return node.parameters;
  if (node.type === 'EachBlock' && key === 'body')
    return [node.context, node.index && { type: 'Identifier', name: node.index }];
  if (node.type === 'AwaitBlock') return key === 'then' ? [node.value] : key === 'catch' ? [node.error] : [];
  return [];
}

/**
 * What each `{@render name(…)}` calls. A snippet is visible beside its definition and below that, so one
 * handed to a component in its tag is not what a render outside the tag calls.
 */
function renderedSnippets(fragment: AST.Fragment): RenderedSnippets {
  const out = new Map<AST.RenderTag | Expr, AST.SnippetBlock | null>();
  type Scope = ReadonlyMap<string, AST.SnippetBlock | null>;
  const bind = (scope: Scope, patterns: unknown[], own: AST.SnippetBlock[] = []): Scope => {
    const names = new Set<string>();
    for (const pattern of patterns) patternNames(pattern, names);
    if (names.size === 0 && own.length === 0) return scope;
    const inner = new Map(scope);
    for (const name of names) inner.set(name, null);
    for (const snippet of own) inner.set(snippet.expression.name, snippet);
    return inner;
  };
  const walk = (node: WalkNode | WalkNode[] | null | undefined, scope: Scope): void => {
    if (Array.isArray(node)) {
      const constants = node.flatMap((n) =>
        n.type === 'ConstTag' || n.type === 'DeclarationTag' ? n.declaration.declarations.map((d) => d.id) : []
      );
      const inner = bind(
        scope,
        constants,
        node.filter((n) => n.type === 'SnippetBlock')
      );
      for (const child of node) walk(child, inner);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (node.type === 'RenderTag') {
      const called = scope.get(renderCallee(node) ?? '');
      if (called !== undefined) out.set(node, called);
    } else if (node.type === 'Component' || node.type === 'SvelteComponent' || node.type === 'SvelteSelf')
      for (const e of node.attributes.map(passedExpression))
        if (e?.type === 'Identifier' && scope.has(e.name)) out.set(e, null);
    for (const key of CHILD_NODE_KEYS) if (key in node) walk(childOf(node, key), bind(scope, blockPatterns(node, key)));
  };
  walk(fragment, new Map());
  return out;
}

/** The snippets some `{@render}` calls. */
function calledSnippets(snippets: RenderedSnippets): Set<AST.SnippetBlock> {
  return new Set([...snippets.values()].filter((s) => s !== null));
}

/**
 * Where to start reading snippets that nothing outside them renders (one rendering itself, handed to a
 * component by name): those that call back every snippet they are called from. What they call is read in its place.
 */
function outermostSnippets(snippets: RenderedSnippets): AST.SnippetBlock[] {
  const called = [...calledSnippets(snippets)].sort((a, b) => a.start - b.start);
  // A called snippet defined inside another is not read there, so its renders are its own.
  const calls = new Map(called.map((s) => [s, new Set<AST.SnippetBlock>()]));
  for (const [tag, to] of snippets) {
    if (!to || tag.type !== 'RenderTag') continue;
    const from = called.filter((s) => s.start < tag.start && tag.end < s.end).at(-1);
    if (from) calls.get(from)!.add(to);
  }
  const reach = (from: AST.SnippetBlock, seen = new Set<AST.SnippetBlock>()): Set<AST.SnippetBlock> => {
    for (const to of calls.get(from)!) if (!seen.has(to)) reach(to, seen.add(to));
    return seen;
  };
  const reached = new Map(called.map((s) => [s, reach(s)]));
  return called.filter((s) => called.every((t) => !reached.get(t)!.has(s) || reached.get(s)!.has(t)));
}

/**
 * `<img>` elements in render order (performance/lcp-image reads the first): a snippet's images
 * sit at its first in-file `{@render}`, not at its definition. A snippet this file never renders
 * (passed to a component) keeps its definition position, since where it renders is unknown.
 */
function collectImages(
  fragment: AST.Fragment,
  source: string,
  imports: ImportMap,
  props: ReadonlyMap<string, string>,
  snippets: RenderedSnippets
): Pick<ParsedFile, 'images' | 'imagesBeforeChildren'> {
  const acc: ParsedImage[] = [];
  // Where each `{@render children()}` (or `<slot />`) sits among the images; a layout that renders its
  // children in more than one place keeps its images first, as no one position holds for every arm.
  const childrenAt: number[] = [];
  const childrenIn = new Map<AST.SnippetBlock, number>();
  const rendered = calledSnippets(snippets);
  const emitted = new Set<AST.SnippetBlock>();
  // The nearest open `<picture>`: its `<source>`s precede its `<img>` (HTML content model), so
  // whether one carries a srcset is known by the time the walk reaches the `<img>`.
  type Picture = { srcset: boolean } | undefined;
  const walk = (node: WalkNode | WalkNode[] | null | undefined, picture?: Picture): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child, picture);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (node.type === 'SnippetBlock') {
      if (rendered.has(node)) return;
      emitted.add(node);
    }
    if (rendersChildren(node, props, snippets)) childrenAt.push(acc.length);
    if (node.type === 'RenderTag') {
      const snippet = snippets.get(node);
      if (snippet && !emitted.has(snippet)) {
        emitted.add(snippet);
        const before = childrenAt.length;
        walk(snippet.body, picture);
        childrenIn.set(snippet, childrenAt.length - before);
      } else if (snippet) {
        // Its images are already placed, but each render places the children it renders again.
        for (let i = childrenIn.get(snippet) ?? 0; i > 0; i--) childrenAt.push(acc.length);
      }
      return;
    }
    if (node.type === 'RegularElement' && node.name === 'picture') picture = { srcset: false };
    if (node.type === 'RegularElement' && node.name === 'source' && picture) {
      picture.srcset ||= node.attributes.some(
        (a) => a.type === 'SpreadAttribute' || (a.type === 'Attribute' && a.name === 'srcset')
      );
    }
    if (node.type === 'RegularElement' && node.name === 'img') {
      // The core attr helpers only ever match `Attribute`-typed entries; SpreadAttribute/Directive/AttachTag
      // are filtered out internally, so this widening cast is safe.
      const attrs = node.attributes as AST.Attribute[];
      const hasSpread = node.attributes.some((a) => a.type === 'SpreadAttribute');
      acc.push({
        hasWidth: hasSpread || Boolean(findAttr(attrs, 'width')),
        hasHeight: hasSpread || Boolean(findAttr(attrs, 'height')),
        hasLoading: hasSpread || Boolean(findAttr(attrs, 'loading')),
        hasAlt: hasSpread || Boolean(findAttr(attrs, 'alt')),
        // A literal loading="lazy" only — a spread or dynamic loading={…} must not be flagged.
        lazy: attrText(attrs, 'loading') === 'lazy',
        hasSrcset: hasSpread || Boolean(findAttr(attrs, 'srcset')) || picture?.srcset === true,
        ...(isSvgImage(attrs, imports) ? { svg: true } : {}),
        ...(isQrImage(attrs) ? { qr: true } : {}),
        line: lineOf(source, node.start)
      });
    }
    for (const key of CHILD_NODE_KEYS) {
      if (key in node) walk(childOf(node, key), picture);
    }
  };
  walk(fragment);
  // A snippet whose only {@render} sits somewhere never walked (inside itself) is still collected.
  for (const snippet of outermostSnippets(snippets)) {
    if (emitted.has(snippet)) continue;
    emitted.add(snippet);
    walk(snippet.body);
  }
  return { images: acc, ...(childrenAt.length === 1 ? { imagesBeforeChildren: childrenAt[0] } : {}) };
}

/**
 * The tag names a `<svelte:element this={…}>` can render as, or undefined when the expression
 * is not statically determinable. A string literal gives one name; a conditional whose branches
 * are both literals gives both, so the common `this={cond ? 'h1' : 'span'}` reads as the set it
 * really is rather than as an unknown.
 */
function svelteElementTags(tag: AST.SvelteElement['tag']): string[] | undefined {
  if (tag.type === 'Literal') return typeof tag.value === 'string' ? [tag.value] : undefined;
  if (tag.type === 'ConditionalExpression') {
    const branches = [tag.consequent, tag.alternate].map((b) =>
      b.type === 'Literal' && typeof b.value === 'string' ? b.value : undefined
    );
    // Deduped: `cond ? 'main' : 'main'` is one definite tag, and callers that need exactly one
    // (landmark resolution in `walkElement`) would otherwise read it as two possibilities.
    return branches.every((b) => b !== undefined) ? [...new Set(branches as string[])] : undefined;
  }
  return undefined;
}

const HEADING_TAG = /^h[1-6]$/;

/** The one heading level a resolved tag set renders as, or undefined (no heading, or two levels). */
function headingLevelOf(tags: string[]): number | undefined {
  const levels = new Set(
    tags
      .map((t) => t.toLowerCase())
      .filter((t) => HEADING_TAG.test(t))
      .map((t) => Number(t[1]))
  );
  return levels.size === 1 ? [...levels][0] : undefined;
}

/** Longest shared leading run of two branch paths. */
export function commonPrefix(a: BranchStep[], b: BranchStep[]): BranchStep[] {
  let i = 0;
  while (i < a.length && i < b.length && a[i]!.group === b[i]!.group && a[i]!.branch === b[i]!.branch) i++;
  return a.slice(0, i);
}

/** `<svelte:boundary>` arms: its `failed`/`pending` snippets replace the children, never render beside them. */
const BOUNDARY_SNIPPET_ARMS = new Map([
  ['failed', 1],
  ['pending', 2]
]);

/**
 * The `branch` of a placeholder step standing where content passed to a component renders inside
 * it; its `group` is the placeholder's id. `resolveFileTags` replaces it with the component's own
 * path to that `{@render}` once the component is resolved, and drops it otherwise.
 */
export const HOLE = -1;

/**
 * Collect page-body headings (<h1>–<h6>) anywhere in the template (seo/single-h1), each with
 * the `{#if}`/`{#await}`/`<svelte:boundary>` arms it sits in so exclusive arms are not counted
 * together; component tags get the same address (`componentPaths`). A snippet this file renders
 * is read at each `{@render}` of it; content passed to a component (its loose children, or a
 * `{#snippet}` in its tag) sits below a `HOLE` step (`holes`). `renderPaths` is where each
 * snippet prop renders (`children` also for `<slot />`), the common prefix when it renders in
 * several places. `groups` is how many group numbers the file uses.
 * `dynamic` records a `<svelte:element>` that may render a heading but whose level is not
 * statically determinable — a route carrying one cannot be reported as having no <h1>.
 */
/**
 * The request-path test each `{@render children()}` / `<slot />` renders under, keyed by the tag's
 * offset: the conjunction of its `{#if}` arms, read through `$derived` bindings of the instance script.
 * `url.pathname` of the imported page (`pageRoots`), optionally through a de-localizing call or
 * `|| '/'`, is the path; `startsWith`/`endsWith`/`includes`/`===` against a string literal are the
 * tests it reads.
 */
function childrenUrlConds(
  ast: AST.Root,
  source: string,
  props: ReadonlyMap<string, string>,
  snippets: RenderedSnippets,
  imports: ImportMap
) {
  const out = new Map<number, UrlCond>();
  // Each `{#if}` whose first test reads the request: decided per route like a flag (`urlGates`).
  const blocks = new Map<number, UrlCond>();
  if (!source.includes('pathname') && !source.includes('route.id')) return { sites: out, blocks };
  const pages = pageRoots(imports);
  const around = new Map<unknown, ReadonlyMap<string, unknown>>();
  walkBound(ast.fragment, (n, binders) => {
    if (n.type === 'IfBlock') around.set(n, binders);
  });
  let hidden: ReadonlyMap<string, unknown> | undefined;
  // Past `depth` 0 a name is read in the script, where the template's bindings do not reach.
  const hides = (name: string, depth: number) => depth === 0 && hidden?.has(name) === true;
  const derived = new Map<string, Expr>();
  // `const PUBLIC = ['/login', '/setup']` or `new Set([…])`, never changed: a list a test may search.
  const constant = collectComponentConstantLists(ast, { sets: true });
  const lists = new Map<string, Expr>();
  for (const stmt of ast.instance?.content.body ?? []) {
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const d of stmt.declarations) {
      if (d.id.type !== 'Identifier') continue;
      const value = runeArgument(d.init, '$derived');
      if (value) derived.set(d.id.name, value);
      if (d.init && constant.has(d.id.name)) lists.set(d.id.name, d.init as Expr);
    }
  }
  const strip = (n: Expr): Expr => {
    let cur = n as Expr & { expression?: Expr };
    while (cur && ((cur.type as string).startsWith('TS') || cur.type === 'ChainExpression') && cur.expression)
      cur = cur.expression as typeof cur;
    return cur;
  };
  const derivedOf = (n: Expr, depth: number) =>
    n.type === 'Identifier' && depth < 4 && !hides(n.name, depth) ? derived.get(n.name) : undefined;
  const ofPage = (n: Expr, field: string, depth: number) => {
    const chain = memberText(n);
    return [...pages].some((root) => chain === `${root}.${field}` && !hides(root.replace(/^\$/, ''), depth));
  };
  const literal = (n: Expr) => (n.type === 'Literal' && typeof n.value === 'string' ? n.value : undefined);
  // `set`: the strings of a `new Set([…])` instead of an array literal.
  const stringsOf = (raw: Expr, depth: number, set = false): string[] | undefined => {
    const n = strip(raw);
    const named = n.type !== 'Identifier' ? n : hides(n.name, depth) ? undefined : lists.get(n.name);
    let list = named && strip(named);
    if (set) {
      const isSet = list?.type === 'NewExpression' && list.callee.type === 'Identifier' && list.callee.name === 'Set';
      const arg = isSet ? (list as Expr & { arguments: Expr[] }).arguments : [];
      list = arg.length === 1 ? strip(arg[0]!) : undefined;
    }
    if (list?.type !== 'ArrayExpression') return undefined;
    const values = list.elements.map((e) => (e?.type === 'Literal' ? literal(e as Expr) : undefined));
    return values.every((v) => v !== undefined) ? (values as string[]) : undefined;
  };
  const isRouteId = (raw: Expr, depth = 0): boolean => {
    const n = strip(raw);
    if (n.type === 'MemberExpression') return ofPage(n, 'route.id', depth);
    const value = derivedOf(n, depth);
    if (value) return isRouteId(value, depth + 1);
    if (n.type === 'LogicalExpression' && n.operator !== '&&')
      return isRouteId(n.left, depth) && literal(n.right) !== undefined;
    return false;
  };
  // A template literal as path segments: a literal one, or `null` for one built from an expression.
  const template = (raw: Expr, depth = 0): (string | null)[] | undefined => {
    const n = strip(raw);
    const value = derivedOf(n, depth);
    if (value) return template(value, depth + 1);
    if (n.type !== 'TemplateLiteral' || n.expressions.length === 0) return undefined;
    const joined = n.quasis.map((q) => q.value.cooked ?? '').join('\0');
    if (!joined.startsWith('/')) return undefined;
    const segments = joined.slice(1).split('/');
    if (segments.some((seg) => seg.includes('\0') && seg !== '\0')) return undefined;
    return segments.map((seg) => (seg === '\0' ? null : seg));
  };
  const isPath = (raw: Expr, depth = 0): boolean => {
    const n = strip(raw);
    if (n.type === 'MemberExpression') return ofPage(n, 'url.pathname', depth);
    const value = derivedOf(n, depth);
    if (value) return isPath(value, depth + 1);
    if (n.type === 'LogicalExpression' && n.operator !== '&&') return isPath(n.left, depth) && literal(n.right) === '/';
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && /locali[sz]e/i.test(n.callee.name))
      return n.arguments.length === 1 && isPath(n.arguments[0] as Expr, depth);
    return false;
  };
  const cond = (raw: Expr, depth = 0): UrlCond => {
    const n = strip(raw);
    const value = derivedOf(n, depth);
    if (value) return cond(value, depth + 1);
    if (n.type === 'Literal' && typeof n.value === 'boolean') return { k: n.value };
    if (n.type === 'UnaryExpression' && n.operator === '!') return { not: cond(n.argument, depth) };
    // A page always has a route id, so `page.route.id?.startsWith('/a') ?? false` is the test itself.
    if (n.type === 'LogicalExpression' && n.operator === '??' && n.right.type === 'Literal')
      if (typeof n.right.value === 'boolean') return cond(n.left, depth);
    if (n.type === 'LogicalExpression' && n.operator !== '??')
      return n.operator === '&&'
        ? { and: [cond(n.left, depth), cond(n.right, depth)] }
        : { or: [cond(n.left, depth), cond(n.right, depth)] };
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed) {
      const name = n.callee.property.type === 'Identifier' ? n.callee.property.name : '';
      const op = ({ startsWith: 'starts', endsWith: 'ends', includes: 'includes' } as const)[name as 'includes'];
      const v = n.arguments.length === 1 ? literal(n.arguments[0] as Expr) : undefined;
      if (op && v !== undefined && isPath(n.callee.object as Expr, depth)) return { op, v };
      if (op && v !== undefined && isRouteId(n.callee.object as Expr, depth)) return { idOp: op, v };
      // `['/a', '/b'].includes(page.route.id)`, or `.has` on a `new Set([…])` of them
      const ids = stringsOf(n.callee.object as Expr, depth, name === 'has');
      if (
        (name === 'includes' || name === 'has') &&
        ids &&
        n.arguments.length === 1 &&
        isRouteId(n.arguments[0] as Expr, depth)
      )
        return { id: ids };
      // `PUBLIC.some((r) => page.url.pathname.startsWith(r))`
      const fn = n.arguments[0] as Expr;
      if (
        name === 'some' &&
        ids &&
        n.arguments.length === 1 &&
        (fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression') &&
        !fn.async &&
        !fn.generator
      ) {
        const param = fn.params.length === 1 && fn.params[0]!.type === 'Identifier' ? fn.params[0]!.name : undefined;
        const first = fn.body.type === 'BlockStatement' && fn.body.body.length === 1 ? fn.body.body[0] : undefined;
        const returned =
          fn.body.type !== 'BlockStatement' ? fn.body : first?.type === 'ReturnStatement' ? first.argument : undefined;
        const body = returned ? strip(returned as Expr) : undefined;
        if (
          param &&
          body?.type === 'CallExpression' &&
          body.callee.type === 'MemberExpression' &&
          !body.callee.computed
        ) {
          const test = body.callee.property.type === 'Identifier' ? body.callee.property.name : '';
          const each = ({ startsWith: 'starts', endsWith: 'ends', includes: 'includes' } as const)[test as 'includes'];
          const arg = body.arguments.length === 1 ? (body.arguments[0] as Expr) : undefined;
          if (each && arg?.type === 'Identifier' && arg.name === param && isPath(body.callee.object as Expr, depth))
            return { or: ids.map((v): UrlCond => ({ op: each, v })) };
        }
      }
      // `/^\/app\//.test(page.url.pathname)`
      const re = n.callee.object as Expr & { regex?: { pattern: string; flags: string } };
      if (name === 'test' && re.type === 'Literal' && re.regex && n.arguments.length === 1)
        if (isPath(n.arguments[0] as Expr, depth)) return { re: re.regex.pattern, flags: re.regex.flags };
    }
    if (n.type === 'BinaryExpression' && ['===', '!==', '==', '!='].includes(n.operator)) {
      const [side, lit] = literal(n.right as Expr) !== undefined ? [n.left, n.right] : [n.right, n.left];
      const v = literal(lit as Expr);
      const negate = (c: UrlCond): UrlCond => (n.operator.startsWith('!') ? { not: c } : c);
      if (v !== undefined && isPath(side as Expr, depth)) return negate({ op: 'eq', v });
      if (v !== undefined && isRouteId(side as Expr, depth)) return negate({ id: [v] });
      const [path, other] = isPath(n.left as Expr, depth) ? [n.left, n.right] : [n.right, n.left];
      const tpl = isPath(path as Expr, depth) ? template(other as Expr, depth) : undefined;
      if (tpl) return negate({ tpl });
    }
    return { u: true };
  };
  const walk = (node: WalkNode | WalkNode[] | null | undefined, stack: UrlCond[]): void => {
    if (Array.isArray(node)) return node.forEach((child) => walk(child, stack));
    if (!node) return;
    if (node.type === 'IfBlock') {
      hidden = around.get(node);
      const tests = ifTests(node).map((t) => cond(t));
      if (tests[0] && JSON.stringify(tests[0]) !== '{"u":true}') blocks.set(node.start, tests[0]);
      ifArms(node).forEach((arm, i) =>
        walk(arm, [...stack, ...tests.slice(0, i).map((t): UrlCond => ({ not: t })), ...(tests[i] ? [tests[i]!] : [])])
      );
      return;
    }
    if (stack.length > 0 && rendersChildren(node, props, snippets)) out.set(node.start, { and: stack });
    for (const key of CHILD_NODE_KEYS) if (key in node) walk(childOf(node, key), stack);
  };
  walk(ast.fragment, []);
  return { sites: out, blocks };
}

/** `<Dialog.Title>` of bits-ui, by its local names: a `role="heading"` element of its `level` (2 without one). */
function dialogTitles(imports: ImportMap, bound: ReadonlySet<string>): Set<string> {
  const titles = new Set<string>();
  for (const [local, { source, imported }] of imports) {
    if (source === 'bits-ui' && (imported === 'Dialog' || imported === 'AlertDialog') && !bound.has(local)) {
      titles.add(`${local}.Title`);
    }
  }
  return titles;
}

const isAriaHeading = (node: AST.RegularElement) =>
  attrText(
    node.attributes.filter((a): a is AST.Attribute => a.type === 'Attribute'),
    'role'
  )
    ?.trim()
    .toLowerCase() === 'heading';

function collectHeadings(
  fragment: AST.Fragment,
  source: string,
  props: ReadonlyMap<string, string>,
  reassigned: ReadonlySet<string> = new Set(),
  urls: ReadonlyMap<number, UrlCond> = new Map(),
  flags: ReadonlySet<string> = new Set(),
  urlBlocks: ReadonlyMap<number, UrlCond> = new Map(),
  titles: ReadonlySet<string> = new Set(),
  snippets: RenderedSnippets = new Map()
) {
  const headings: ParsedHeading[] = [];
  const bound = templateBindings(fragment);
  const gates = new Map<number, PropGate>();
  const flagGates = new Map<number, FlagGate>();
  const urlGates = new Map<number, UrlCond>();
  const componentPaths = new Map<WalkNode, BranchStep[]>();
  const componentOffsets = new Map<WalkNode, number>();
  const renderPaths = new Map<string, BranchStep[]>();
  const renderOffsets = new Map<string, number>();
  const holes = new Map<WalkNode, Map<string, number>>();
  const rendered = calledSnippets(snippets);
  const reached = new Set<AST.SnippetBlock>();
  let dynamic = false;
  let groups = 0;
  // `{#if}` groups with an `{:else}`: how many arms, for marking those where every arm renders a heading.
  const fullArms = new Map<number, number>();
  // Each block with an `{:else}`: where it sits, and the conditions its own tests give each of its arms.
  const fullWhen = new Map<number, { path: BranchStep[]; arms: Cond[][] }>();
  // `at` is the `{@render}`s a snippet body is read from, outermost first: its content sits there in
  // document order, a snippet rendered from inside another one at its own `{@render}` within that one.
  const push = (
    level: number,
    node: WalkNode & { start: number },
    path: BranchStep[],
    at: number[] | undefined,
    when: Cond[] | null,
    aria?: true,
    overlay?: true
  ): void => {
    const order = at === undefined ? [node.start] : [...at, node.start];
    const heading = {
      level,
      line: lineOf(source, node.start),
      ...(path.length > 0 ? { path } : {}),
      order,
      ...(aria ? { aria } : {}),
      ...(overlay ? { overlay } : {})
    };
    headings.push(heading);
    if (when) headingWhen.set(heading, when);
  };
  const first = <K>(map: Map<K, number>, key: K, offset: number): void => {
    if (!map.has(key)) map.set(key, offset);
  };
  // Each distinct place the children render, which `renderPaths` meets into one.
  const childrenSites: ChildrenSite[] = [];
  const site = (path: BranchStep[], offset: number, start: number): void => {
    const url = urls.get(start);
    if (!childrenSites.some(({ path: p }) => p.length === path.length && p.every((s, i) => sameStep(s, path[i]!))))
      childrenSites.push({ path, offset, ...(url ? { url } : {}) });
  };
  const meet = <K>(map: Map<K, BranchStep[]>, key: K, path: BranchStep[]): void => {
    const prev = map.get(key);
    map.set(key, prev ? commonPrefix(prev, path) : path);
  };
  const holeOf = (node: WalkNode, name: string): BranchStep => {
    let named = holes.get(node);
    if (!named) holes.set(node, (named = new Map()));
    let id = named.get(name);
    if (id === undefined) named.set(name, (id = groups++));
    return { group: id, branch: HOLE };
  };
  const shared = new Map<WalkNode, BranchStep>();
  // The `{#if}` arm conditions each heading, component and snippet render sits under (`null` inside an
  // `{#each}`, a snippet with parameters or an `{:then}`, where one test is read against several values).
  const headingWhen = new Map<ParsedHeading, Cond[]>();
  // How many arms each block walks: only a place below one-arm blocks alone may join a new block,
  // since moving any other place away from its arms would unfold them.
  const armCount = new Map<number, number>();
  const opaque = { next: 0 };
  const componentWhen = new Map<WalkNode, Cond[] | null>();
  const renderWhen = new Map<string, Cond[] | null>();
  const note = <K>(map: Map<K, Cond[] | null>, key: K, when: Cond[] | null): void => {
    map.set(key, map.has(key) ? null : when);
  };
  const walk = (
    node: WalkNode | WalkNode[] | null | undefined,
    path: BranchStep[],
    open: AST.SnippetBlock[],
    at?: number[],
    when: Cond[] | null = []
  ): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child, path, open, at, when);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (node.type === 'Fragment') {
      const eligible = (b: AST.IfBlock) =>
        !shared.has(b) && !propGate(b.test, props, reassigned) && !flagGate(b.test, flags) && !urlBlocks.has(b.start);
      for (const set of exclusiveIfs(node as AST.Fragment, source, eligible)) {
        const group = groups++;
        armCount.set(group, set.length);
        set.forEach((block, branch) => shared.set(block, { group, branch }));
      }
    }
    // Body headings only — a stray <h1> inside <svelte:head> is not a page heading.
    if (node.type === 'SvelteHead') return;
    // SVG content is never an HTML heading (an icon's `<svelte:element this={tag}>` draws a shape),
    // unless a <foreignObject> carries HTML back in.
    if (
      node.type === 'RegularElement' &&
      node.name === 'svg' &&
      !source.slice(node.start, node.end).includes('foreignObject')
    )
      return;
    if (node.type === 'SnippetBlock' && rendered.has(node)) return;
    const sibling = node.type === 'IfBlock' ? shared.get(node) : undefined;
    if (sibling && node.type === 'IfBlock') {
      walk(node.consequent, [...path, sibling], open, at, when && [...when, condOf(node.test, source, opaque)]);
      return;
    }
    if (node.type === 'IfBlock' || node.type === 'AwaitBlock') {
      const group = groups++;
      const gate = node.type === 'IfBlock' ? propGate(node.test, props, reassigned) : undefined;
      if (gate) gates.set(group, gate);
      const flag = node.type === 'IfBlock' ? flagGate(node.test, flags) : undefined;
      if (flag) flagGates.set(group, flag);
      const url = node.type === 'IfBlock' ? urlBlocks.get(node.start) : undefined;
      if (url) urlGates.set(group, url);
      const arms = node.type === 'IfBlock' ? ifArms(node) : [node.pending, node.then, node.catch];
      if (node.type === 'IfBlock' && endsInElse(node)) fullArms.set(group, arms.length);
      armCount.set(group, arms.filter(Boolean).length);
      const tests = node.type === 'IfBlock' ? ifTests(node).map((t) => condOf(t, source, opaque)) : [];
      if (node.type === 'IfBlock' && endsInElse(node) && when)
        fullWhen.set(group, {
          path,
          arms: arms.map((_, branch) => [
            ...tests.slice(0, branch).map((t): Cond => ({ not: t })),
            ...(tests[branch] ? [tests[branch]] : [])
          ])
        });
      arms.forEach((arm, branch) => {
        const armWhen =
          node.type === 'AwaitBlock'
            ? branch === 0
              ? when
              : null
            : when && [
                ...when,
                ...tests.slice(0, branch).map((t): Cond => ({ not: t })),
                ...(tests[branch] ? [tests[branch]] : [])
              ];
        walk(arm, [...path, { group, branch }], open, at, armWhen);
      });
      return;
    }
    if (node.type === 'EachBlock') {
      // A list may be empty, so its body renders only sometimes: a block with one arm.
      const group = groups++;
      armCount.set(group, 1);
      walk(node.body, [...path, { group, branch: 0, repeat: true }], open, at, null);
      walk(node.fallback, path, open, at, when);
      return;
    }
    if (node.type === 'SvelteBoundary') {
      const group = groups++;
      armCount.set(group, 2);
      for (const child of node.fragment.nodes) {
        const branch = child.type === 'SnippetBlock' ? (BOUNDARY_SNIPPET_ARMS.get(child.expression.name) ?? 0) : 0;
        walk(child, [...path, { group, branch }], open, at, when);
      }
      return;
    }
    if (node.type === 'RenderTag') {
      const snippet = snippets.get(node);
      const name = renderedProp(node, props);
      if (snippet && !open.includes(snippet)) {
        reached.add(snippet);
        walk(
          snippet.body,
          path,
          [...open, snippet],
          [...(at ?? []), node.start],
          snippet.parameters.length > 0 ? null : when
        );
      } else if (!snippets.has(node) && name !== undefined) {
        if (name === 'children') site(path, at?.[0] ?? node.start, node.start);
        meet(renderPaths, name, path);
        note(renderWhen, name, when);
        first(renderOffsets, name, at?.[0] ?? node.start);
      }
      return;
    }
    if (node.type === 'SlotElement' && !node.attributes.some((a) => a.type === 'Attribute' && a.name === 'name')) {
      site(path, at?.[0] ?? node.start, node.start);
      meet(renderPaths, 'children', path);
      note(renderWhen, 'children', when);
      first(renderOffsets, 'children', at?.[0] ?? node.start);
    }
    if (node.type === 'Component' || node.type === 'SvelteComponent') {
      if (node.type === 'Component' && titles.has(node.name)) {
        const attrs = node.attributes.filter((a): a is AST.Attribute => a.type === 'Attribute');
        const level = Number(attrs.some((a) => a.name === 'level') ? attrText(attrs, 'level') : 2);
        push(Number.isInteger(level) && level >= 1 ? level : 0, node, path, at, when, true, true);
      }
      // A component `load` hands over (`<data.post.component />`) is often a markdown module
      // found by `import.meta.glob` at run time: which headings it renders is not in the source.
      const [root, next] = memberPath(node);
      if (
        root &&
        !bound.has(root) &&
        (props.get(root) === 'data' || (root === props.get(WHOLE_PROPS) && next === 'data'))
      )
        dynamic = true;
      meet(componentPaths, node, path);
      note(componentWhen, node, when);
      first(componentOffsets, node, at?.[0] ?? node.start);
      for (const child of node.fragment.nodes) {
        const name = child.type === 'SnippetBlock' ? child.expression.name : 'children';
        const scoped = child.type === 'SnippetBlock' && child.parameters.length > 0 ? null : when;
        walk(child, [...path, holeOf(node, name)], open, at, scoped);
      }
      return;
    }
    if (node.type === 'RegularElement' && HEADING_TAG.test(node.name)) {
      push(Number(node.name[1]), node, path, at, when);
    } else if (node.type === 'RegularElement' && isAriaHeading(node)) {
      // ARIA's default level is 2; a level the source does not fix holds its place without one.
      const attrs = node.attributes.filter((a): a is AST.Attribute => a.type === 'Attribute');
      const set = attrs.some((a) => a.name === 'aria-level');
      const level = Number(set ? attrText(attrs, 'aria-level') : 2);
      push(Number.isInteger(level) && level >= 1 ? level : 0, node, path, at, when, true);
    } else if (node.type === 'SvelteElement') {
      const tags = svelteElementTags(node.tag);
      const level = tags ? headingLevelOf(tags) : undefined;
      if (level !== undefined) push(level, node, path, at, when);
      // An unresolvable tag may be a heading; two different heading levels is a heading whose
      // level is unknown. A resolved non-heading set (`cond ? 'span' : 'em'`) is neither.
      else if (!tags || tags.some((t) => HEADING_TAG.test(t.toLowerCase()))) {
        dynamic = true;
        push(0, node, path, at, when);
      }
    }
    for (const key of CHILD_NODE_KEYS) {
      if (key in node) walk(childOf(node, key), path, open, at, when);
    }
  };
  walk(fragment, [], []);
  // A snippet rendered only from inside itself is still read once.
  for (const snippet of outermostSnippets(snippets))
    if (!reached.has(snippet)) walk(snippet.body, [], [snippet], undefined, null);
  const placed = (when: Cond[], get: () => BranchStep[], put: (path: BranchStep[]) => void): Placed => ({
    when,
    get path() {
      return get();
    },
    insert: (index, step) => put([...get().slice(0, index), step, ...get().slice(index)])
  });
  const exclusive = [
    ...headings.flatMap((h) => {
      const when = headingWhen.get(h);
      return when
        ? [
            placed(
              when,
              () => h.path ?? [],
              (path) => (h.path = path)
            )
          ]
        : [];
    }),
    ...[...componentWhen].flatMap(([node, when]) =>
      when
        ? [
            placed(
              when,
              () => componentPaths.get(node)!,
              (path) => componentPaths.set(node, path)
            )
          ]
        : []
    ),
    ...[...renderWhen].flatMap(([name, when]) =>
      when
        ? [
            placed(
              when,
              () => renderPaths.get(name)!,
              (path) => renderPaths.set(name, path)
            )
          ]
        : []
    )
  ];
  const oneArmFrom = (path: BranchStep[], from: number) =>
    path.slice(from).every((s) => s.branch === HOLE || armCount.get(s.group) === 1);
  // Where each place is written, before any step is added below, and whether only blocks without an
  // `{:else}` hold it from there: `exclusiveIfs` numbers a set of those as the arms of one block.
  const written = new Map(exclusive.map((p) => [p, p.path]));
  const sets = new Set([...shared.values()].map((s) => s.group));
  const noElseFrom = (path: BranchStep[], from: number) =>
    path.slice(from).every((s) => sets.has(s.group) || oneArmFrom([s], 0));
  for (const clique of contradictingArms(exclusive.filter((p) => oneArmFrom(p.path, 0)))) {
    const group = groups++;
    clique.forEach((members, branch) => members.forEach((m) => m.insert(0, { group, branch })));
  }
  // A place whose conditions leave one arm of a block with an `{:else}` renders with that arm:
  // after `{#if !rule}…{:else}<h3>{/if}`, a heading in `{#if open && rule}` follows that `<h3>`.
  const refs = (conds: Cond[]) => new Set(JSON.stringify(conds).match(/"[te]":"[^"]*"/g));
  for (const p of exclusive) {
    const own = refs(p.when);
    if (own.size === 0) continue;
    for (const [group, block] of fullWhen) {
      if (p.path.some((s) => s.group === group)) continue;
      if (![...refs(block.arms.flat())].some((r) => own.has(r))) continue;
      // The blocks around this one whose arm `p` is not in, as written or by a step added here.
      const outside = block.path.filter((s) => !p.path.some((t) => t.group === s.group && t.branch === s.branch));
      const at = written.get(p)!;
      if (outside.length > 0 && !(noElseFrom(at, commonPrefix(at, block.path).length) && noElseFrom(outside, 0)))
        continue;
      const fits = block.arms.flatMap((w, branch) => (unsatisfiable([...p.when, ...w]) ? [] : [branch]));
      if (fits.length !== 1) continue;
      const step = { group, branch: fits[0]!, always: true as const };
      // Where only one-arm blocks hold `p` below the point the two part, it sits in that arm there, so the
      // block's other arms exclude it. Otherwise innermost: the arm folds below the blocks `p` really sits
      // in, which keeps them exclusive. It adds no condition of its own, so it never stops `p` counting
      // before a heading outside that block.
      const depth = commonPrefix(p.path, block.path).length;
      p.insert(oneArmFrom(p.path, depth) ? depth : p.path.length, step);
    }
  }
  // A block whose every arm renders a heading directly (not below a further block) always renders one.
  const armsWithHeading = new Map<number, Set<number>>();
  for (const h of headings) {
    const last = h.path?.filter((s) => !s.always).at(-1);
    if (last && fullArms.has(last.group))
      armsWithHeading.set(last.group, (armsWithHeading.get(last.group) ?? new Set()).add(last.branch));
  }
  const covered = new Set([...armsWithHeading].filter(([g, b]) => b.size === fullArms.get(g)).map(([g]) => g));
  if (covered.size > 0)
    for (const h of headings)
      if (h.path?.some((s) => covered.has(s.group)))
        h.path = h.path.map((s) => (covered.has(s.group) ? { ...s, always: true as const } : s));
  return {
    headings,
    dynamic,
    componentPaths,
    componentOffsets,
    renderPaths,
    childrenSites,
    renderOffsets,
    holes,
    groups,
    gates,
    flagGates,
    urlGates
  };
}

/** A test's truth as a formula over the file's references (`t`), their equality to a literal (`e`) and opaque parts (`o`). */
export type Cond =
  | { t: string }
  | { e: string; v: string }
  | { o: number }
  | { k: boolean }
  | { not: Cond }
  | { and: Cond[] }
  | { or: Cond[] };

function condOf(
  test: AST.IfBlock['test'],
  source: string,
  opaque: { next: number },
  name: (reference: string) => string = (reference) => reference
): Cond {
  const reference = (n: Expr): boolean =>
    n.type === 'Identifier' || (n.type === 'MemberExpression' && !n.computed && reference(n.object as Expr));
  const text = (n: Expr) => {
    const { start, end } = n as Expr & { start: number; end: number };
    return name(source.slice(start, end).replace(/\s+/g, ''));
  };
  const read = (n: Expr): Cond => {
    if (reference(n)) return { t: text(n) };
    if (n.type === 'Literal' && typeof n.value === 'boolean') return { k: n.value };
    if (n.type === 'UnaryExpression' && n.operator === '!') return { not: read(n.argument) };
    if (n.type === 'LogicalExpression' && n.operator !== '??')
      return n.operator === '&&' ? { and: [read(n.left), read(n.right)] } : { or: [read(n.left), read(n.right)] };
    if (
      n.type === 'BinaryExpression' &&
      ['===', '!==', '==', '!='].includes(n.operator) &&
      n.left.type !== 'PrivateIdentifier'
    ) {
      const [side, lit] = n.left.type === 'Literal' ? [n.right, n.left] : [n.left, n.right];
      const value = literalValue(lit);
      const strict = n.operator.length === 3;
      // As in `exclusiveIfs`: loose equality is exclusive only between numbers.
      if (value !== 'unknown' && reference(side) && (strict || typeof value.value === 'number')) {
        const eq: Cond = { e: `${strict ? '' : 'number:'}${text(side)}`, v: JSON.stringify(value.value) };
        return n.operator.startsWith('!') ? { not: eq } : eq;
      }
    }
    return { o: opaque.next++ };
  };
  return read(test);
}

/** Whether no assignment makes every condition true: references are free, one reference equals at most one literal. */
export function unsatisfiable(conds: Cond[]): boolean {
  const bools = new Set<string>();
  const equals = new Map<string, Set<string>>();
  const gather = (c: Cond): void => {
    if ('t' in c) bools.add(`t:${c.t}`);
    else if ('o' in c) bools.add(`o:${c.o}`);
    else if ('e' in c) equals.set(c.e, (equals.get(c.e) ?? new Set()).add(c.v));
    else if ('not' in c) gather(c.not);
    else if ('and' in c || 'or' in c) ('and' in c ? c.and : c.or).forEach(gather);
  };
  conds.forEach(gather);
  const names = [...bools];
  const subjects = [...equals].map(([key, values]) => [key, [...values, '']] as const);
  let combos = 2 ** names.length;
  for (const [, values] of subjects) combos *= values.length;
  // ponytail: exhaustive truth table; a condition set this large is read as satisfiable.
  if (combos > 4096) return false;
  for (let i = 0; i < combos; i++) {
    let rest = i;
    const bool = new Map(
      names.map((n) => {
        const v = rest % 2 === 1;
        rest = Math.floor(rest / 2);
        return [n, v] as const;
      })
    );
    const equal = new Map(
      subjects.map(([key, values]) => {
        const v = values[rest % values.length]!;
        rest = Math.floor(rest / values.length);
        return [key, v] as const;
      })
    );
    const holds = (c: Cond): boolean =>
      't' in c
        ? bool.get(`t:${c.t}`)!
        : 'o' in c
          ? bool.get(`o:${c.o}`)!
          : 'k' in c
            ? c.k
            : 'e' in c
              ? equal.get(c.e) === c.v
              : 'not' in c
                ? !holds(c.not)
                : 'and' in c
                  ? c.and.every(holds)
                  : c.or.some(holds);
    if (conds.every(holds)) return false;
  }
  return true;
}

type Placed = { when: Cond[]; readonly path: BranchStep[]; insert: (index: number, step: BranchStep) => void };

/**
 * Sets of places (headings, components, snippet renders) under `{#if}` arms of one file whose
 * conditions cannot all hold at once, though no block they share tells them apart: `{#if open}` and,
 * elsewhere in the file, `{#if !open}`, or `a || b` against `!a` and a nested `!b`. Places with the
 * same conditions sit together; each set gets one new block with an arm per member.
 */
function contradictingArms(places: Placed[]): Placed[][][] {
  const classes = new Map<string, Placed[]>();
  for (const p of places) {
    if (p.when.length === 0) continue;
    const key = JSON.stringify(p.when);
    classes.set(key, [...(classes.get(key) ?? []), p]);
  }
  const list = [...classes.values()];
  // ponytail: pairwise over condition classes; a file with more is left as it is.
  if (list.length < 2 || list.length > 80) return [];
  const apart = (a: Placed[], b: Placed[]) =>
    a[0]!.path.some((s) => b[0]!.path.some((t) => s.group === t.group && s.branch !== t.branch));
  const excludes = (a: Placed[], b: Placed[]) => !apart(a, b) && unsatisfiable([...a[0]!.when, ...b[0]!.when]);
  const taken = new Set<Placed[]>();
  const cliques: Placed[][][] = [];
  for (const a of list) {
    if (taken.has(a)) continue;
    const clique = [a];
    for (const b of list)
      if (!taken.has(b) && !clique.includes(b) && clique.every((c) => excludes(c, b))) clique.push(b);
    if (clique.length < 2) continue;
    clique.forEach((c) => taken.add(c));
    cliques.push(clique);
  }
  return cliques;
}

/**
 * Sets of `{#if}` blocks without an `{:else}` in one arm (reached through elements only, so no
 * block, `{#each}` or component lies between them) whose tests contradict each other on one
 * expression (`{#if pitch}` / `{#if !pitch}`, `{#if step === 0}` / `{#if step === 1}`, also as a
 * conjunct of `&&`). One render evaluates them against the same state, so at most one block of a
 * set renders.
 */
function exclusiveIfs(fragment: AST.Fragment, source: string, eligible: (b: AST.IfBlock) => boolean): AST.IfBlock[][] {
  const reference = (n: Expr): boolean =>
    n.type === 'Identifier' || (n.type === 'MemberExpression' && !n.computed && reference(n.object as Expr));
  const text = (n: Expr) => {
    const { start, end } = n as Expr & { start: number; end: number };
    return source.slice(start, end).replace(/\s+/g, '');
  };
  // What a test being truthy asserts: `t:` a reference's truthiness, `e:` its strict equality to a literal.
  const facts = (test: Expr, out = new Map<string, string>()): Map<string, string> => {
    if (test.type === 'LogicalExpression' && test.operator === '&&') {
      facts(test.left, out);
      facts(test.right, out);
    } else if (test.type === 'UnaryExpression' && test.operator === '!' && reference(test.argument)) {
      out.set(`t:${text(test.argument)}`, 'false');
    } else if (reference(test)) {
      out.set(`t:${text(test)}`, 'true');
    } else if (
      test.type === 'BinaryExpression' &&
      (test.operator === '===' || test.operator === '==') &&
      test.left.type !== 'PrivateIdentifier'
    ) {
      const [side, lit] = test.left.type === 'Literal' ? [test.right, test.left] : [test.left, test.right];
      const value = literalValue(lit);
      // Loose equality to two different numbers (`step == 0`, `step == 2`) cannot both hold; to strings
      // it can (`x == '0'` and `x == '00'` for `x = 0`), and across types too, so its key carries the type.
      // Strict equality to any two different literals (`step === 1`, `step === 'done'`) cannot.
      if (value !== 'unknown' && reference(side) && test.operator === '===')
        out.set(`e:${text(side)}`, JSON.stringify(value.value));
      else if (value !== 'unknown' && reference(side) && typeof value.value === 'number')
        out.set(`e:number:${text(side)}`, JSON.stringify(value.value));
    }
    return out;
  };
  const blocks: AST.IfBlock[] = [];
  const visit = (nodes: AST.Fragment['nodes']): void => {
    for (const node of nodes) {
      if (node.type === 'IfBlock' && !node.alternate && eligible(node)) blocks.push(node);
      else if (node.type === 'RegularElement' || node.type === 'SvelteElement' || node.type === 'KeyBlock')
        visit(node.fragment.nodes);
    }
  };
  visit(fragment.nodes);
  const known = new Map(blocks.map((block) => [block, facts(block.test)]));
  // Two blocks exclude each other when they assert different values for one key, which need not be the
  // same key for every pair: `{#if gone}`, `{#if !gone && step === 1}`, `{#if !gone && step === 2}`.
  const excludes = (a: AST.IfBlock, b: AST.IfBlock) =>
    [...known.get(a)!].some(([key, value]) => known.get(b)!.has(key) && known.get(b)!.get(key) !== value);
  const taken = new Set<AST.IfBlock>();
  const sets: AST.IfBlock[][] = [];
  for (const block of blocks) {
    if (taken.has(block)) continue;
    const set = [block];
    for (const other of blocks)
      if (!taken.has(other) && !set.includes(other) && set.every((member) => excludes(member, other))) set.push(other);
    if (set.length < 2) continue;
    for (const member of set) taken.add(member);
    sets.push(set);
  }
  return sets;
}

/** Whether an `{#if}` chain ends in a plain `{:else}`, so one of its arms always renders. */
function endsInElse(node: AST.IfBlock): boolean {
  if (!node.alternate) return false;
  const rest = node.alternate.nodes.filter((n) => n.type !== 'Text' || n.data.trim() !== '');
  const chained = rest.length === 1 && rest[0]!.type === 'IfBlock' && rest[0]!.elseif ? rest[0] : undefined;
  return chained ? endsInElse(chained) : true;
}

/** An `{#if}` chain's tests in order, one per arm before a final `{:else}`. */
function ifTests(node: AST.IfBlock): Array<AST.IfBlock['test']> {
  const rest = node.alternate?.nodes.filter((n) => n.type !== 'Text' || n.data.trim() !== '') ?? [];
  const chained = rest.length === 1 && rest[0]!.type === 'IfBlock' && rest[0]!.elseif ? rest[0] : undefined;
  return [node.test, ...(chained ? ifTests(chained) : [])];
}

// One counter for every file: a11y conditions from different files meet at composition.
const A11Y_OPAQUE = { next: 0 };

/** An `{#if}` chain's arms in order: `{:else if}` nests as an IfBlock in `alternate`, flattened here. */
function ifArms(node: AST.IfBlock): Array<AST.Fragment | null> {
  if (!node.alternate) return [node.consequent];
  const rest = node.alternate.nodes.filter((n) => n.type !== 'Text' || n.data.trim() !== '');
  const chained = rest.length === 1 && rest[0]!.type === 'IfBlock' && rest[0]!.elseif ? rest[0] : undefined;
  return [node.consequent, ...(chained ? ifArms(chained) : [node.alternate])];
}

export type { BranchStep };

export interface A11yNode {
  kind: 'landmark' | 'id' | 'idref' | 'component';
  /** landmark → 'main'|'banner'|'contentinfo'|'complementary'; id/idref → the literal id; component → component name */
  key: string;
  line: number;
  /** inside {#each} body or {#snippet} definition at any depth (excluded from duplication counting) */
  repeatable: boolean;
  /** branch address from template root (empty = unconditional) */
  path: BranchStep[];
  /** for kind 'idref': the referencing attribute ('for', 'aria-labelledby', …, 'href') */
  attr?: string;
  /** the landmark ancestor element within this file, if any */
  inLandmark?: string;
  /** the landmark ancestor within this file that is no `<header>`/`<footer>`, whose landmark-ness the layout above can revoke */
  inFixedLandmark?: string;
  /** for kind 'landmark' from <header>/<footer>: at template top level in this file (which also implies "not inside sectioning content" — depth 0 has no ancestors at all) */
  topLevel?: boolean;
  /** for kind 'component': the use's attributes, which may decide the component's prop-gated `{#if}`s (`decidedArms`) */
  attributes?: AST.Component['attributes'];
  /** for kind 'component': the snippet props its content supplies (`decidedArms`) */
  snippets?: string[];
  /** for kind 'component': its tag's offset, by which `componentUses` gives what it renders */
  at?: number;
  /** The conditions of the `{#if}` arms above it, with references the route's chain shares named alike (`chainNames`). */
  when?: Cond[];
  /** `nodes` index of the component whose content holds it, outside any snippet */
  enclosing?: number;
}

export interface ParsedA11y {
  nodes: A11yNode[];
  /** Each `{#if}` chain's gate per test, where a prop decides one, for `ruledOutArms` at each use of this file. */
  gates?: ReadonlyMap<number, readonly (PropGate | undefined)[]>;
  /** `{#if}` groups an imported flag decides, for `flagArms`. */
  flagGates?: ReadonlyMap<number, FlagGate>;
  /** `{#if}` groups whose first test reads the request path or route id, decided per route. */
  urlGates?: ReadonlyMap<number, UrlCond>;
  /** landmark ancestor of this file's <slot>/{@render children()} position, if any */
  slotInLandmark?: string;
  /** `slotInLandmark`, skipping `<header>`/`<footer>` (see `A11yNode.inFixedLandmark`) */
  slotInFixedLandmark?: string;
  /**
   * Branch address of each distinct <slot>/{@render children()} position: content rendered in two
   * arms is placed in both, where the arms fold it as one. Absent: no slot.
   */
  slotPaths?: BranchStep[][];
  /** The `slotPaths` indices that hold only a `<slot name="…">`: a layout never renders its page there. */
  namedSlots?: ReadonlySet<number>;
  /** `slotPaths`' enclosing component, by index: the `nodes` index of the component whose content holds the position. */
  slotEnclosing?: (number | undefined)[];
  /** `children` is handed to a component as a prop, which renders it at places `slotPaths` does not hold. */
  childrenPassed?: true;
  /** `slotPaths`' request-path tests, by index (`ChildrenSite.url`). */
  slotUrls?: (UrlCond | undefined)[];
  /** `slotPaths`' enclosing landmarks, by index (`slotInLandmark`, `slotInFixedLandmark`), when `slotUrls` is set. */
  slotLandmarks?: { landmark?: string; fixed?: string }[];
  /** `slotPaths`' arm conditions (`A11yNode.when`) and enclosing landmarks, by index, when any slot has conditions. */
  slotWhens?: { when: Cond[]; landmark?: string; fixed?: string }[];
  /** {@html} tags and spread attributes, located — each poisons the closed world for no-missing-id-ref */
  unknowable: { kind: 'spread' | 'html'; line: number }[];
  /** Distinct lowercased tag names of the body's `RegularElement`s (a11y/required-element's presence set). */
  elementTags: string[];
  /** file contains `{@html}` or a `<svelte:element>` — either can render an element the walk cannot see */
  elementsUnknowable: boolean;
}

/** An `aria-label`/`aria-labelledby` carrying a name: a non-blank literal, or an expression whose
 *  rendered value is unknowable. An empty or whitespace-only literal names nothing. */
function hasAccessibleName(attrs: AST.Attribute[]): boolean {
  return NAMING_ATTRS.some((name) => {
    const attr = findAttr(attrs, name);
    if (!attr) return false;
    if (attrValueOf(attr) === 'dynamic') return true;
    return (attrTextOf(attr) ?? '').trim().length > 0;
  });
}
const IDREF_ATTR_SET = new Set(IDREF_ATTRS);

/** Context threaded down the a11y walk: where in the template a node sits. */
interface A11yCtx {
  path: BranchStep[];
  /** the conditions of the `{#if}` arms above (`A11yNode.when`) */
  when: Cond[];
  /** inside an `{#each}`, a snippet or an `{:then}`: a test there is read against several values, so none is recorded */
  frozen: boolean;
  repeatable: boolean;
  /** landmark ancestors, outermost first */
  landmarks: string[];
  /** the innermost of `landmarks` that is no `<header>`/`<footer>` */
  fixedLandmark: string | undefined;
  /** open `SECTIONING_TAGS` ancestors — a `<header>`/`<footer>` below one is no landmark */
  sectioning: number;
  elementDepth: number;
  /** open `ASIDE_DEMOTING_TAGS` ancestors — an `<aside>` below one needs a name to be a landmark */
  asideDemoting: number;
  /** `nodes` index of the component whose content this is, outside any snippet */
  enclosing?: number;
}

/**
 * Collect a11y occurrences with the branch/repeat context the route-scoped fold needs.
 * Separate from the flat CHILD_NODE_KEYS walks above because those cannot distinguish
 * `{#if}` branches (which are exclusive, so counting must max) from siblings (which sum).
 */
function collectA11y(
  fragment: AST.Fragment,
  source: string,
  urls: ReadonlyMap<number, UrlCond> = new Map(),
  props: ReadonlyMap<string, string> = new Map(),
  reassigned: ReadonlySet<string> = new Set(),
  flags: ReadonlySet<string> = new Set(),
  urlBlocks: ReadonlyMap<number, UrlCond> = new Map(),
  name: (reference: string) => string = (reference) => reference,
  snippets: RenderedSnippets = new Map()
): ParsedA11y {
  const gates = new Map<number, (PropGate | undefined)[]>();
  const flagGates = new Map<number, FlagGate>();
  const urlGates = new Map<number, UrlCond>();
  const nodes: A11yNode[] = [];
  let groups = 0;
  let slotInLandmark: string | undefined;
  let slotInFixedLandmark: string | undefined;
  const slotPaths: BranchStep[][] = [];
  const slotEnclosing: (number | undefined)[] = [];
  let childrenPassed = false;
  const slotUrls: (UrlCond | undefined)[] = [];
  const slotLandmarks: { landmark?: string; fixed?: string }[] = [];
  const slotWhens: { when: Cond[]; landmark?: string; fixed?: string }[] = [];
  const namedSlots = new Set<number>();
  const noteSlot = (ctx: A11yCtx, start: number, named = false): void => {
    if (slotInLandmark === undefined && !named) {
      slotInLandmark = ctx.landmarks.at(-1);
      slotInFixedLandmark = ctx.fixedLandmark;
    }
    const same = (p: BranchStep[]) => p.length === ctx.path.length && p.every((s, i) => sameStep(s, ctx.path[i]!));
    const noted = slotPaths.findIndex((p, i) => same(p) && slotEnclosing[i] === ctx.enclosing);
    // The children take over a position noted for a named slot.
    if (noted === -1 || (!named && namedSlots.delete(noted))) {
      const at = noted === -1 ? slotPaths.length : noted;
      slotPaths[at] = ctx.path;
      slotEnclosing[at] = ctx.enclosing;
      slotUrls[at] = urls.get(start);
      slotLandmarks[at] = { landmark: ctx.landmarks.at(-1), fixed: ctx.fixedLandmark };
      slotWhens[at] = { when: ctx.when, landmark: ctx.landmarks.at(-1), fixed: ctx.fixedLandmark };
      if (named) namedSlots.add(at);
    }
  };
  const unknowable: ParsedA11y['unknowable'] = [];
  const elementTags = new Set<string>();
  let elementsUnknowable = false;

  const emit = (ctx: A11yCtx, node: Omit<A11yNode, 'repeatable' | 'path' | 'inLandmark'>): void => {
    const inLandmark = ctx.landmarks.at(-1);
    nodes.push({
      ...node,
      repeatable: ctx.repeatable,
      path: ctx.path,
      ...(ctx.when.length > 0 ? { when: ctx.when } : {}),
      ...(inLandmark ? { inLandmark } : {}),
      ...(ctx.fixedLandmark ? { inFixedLandmark: ctx.fixedLandmark } : {}),
      ...(ctx.enclosing !== undefined ? { enclosing: ctx.enclosing } : {})
    });
  };

  const noteSpread = (node: WalkNode): void => {
    const attributes = (node as { attributes?: unknown }).attributes;
    if (!Array.isArray(attributes)) return;
    const spread = attributes.find((a) => (a as { type?: string }).type === 'SpreadAttribute');
    if (spread) unknowable.push({ kind: 'spread', line: lineOf(source, (spread as { start: number }).start) });
  };

  const walk = (node: WalkNode | WalkNode[] | null | undefined, ctx: A11yCtx): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child, ctx);
      return;
    }
    if (!node || typeof node !== 'object') return;

    switch (node.type) {
      case 'SvelteHead':
        return; // head content never renders into the body
      case 'HtmlTag':
        unknowable.push({ kind: 'html', line: lineOf(source, node.start) });
        elementsUnknowable = true;
        return;
      case 'IfBlock': {
        const group = groups++;
        const chain = ifTests(node).map((t) => propGate(t, props, reassigned, 0, true));
        if (chain.some(Boolean)) gates.set(group, chain);
        const flag = flagGate(node.test, flags);
        if (flag) flagGates.set(group, flag);
        const url = urlBlocks.get(node.start);
        if (url) urlGates.set(group, url);
        // Each arm holds when the tests before it fail and its own passes.
        const tests = ifTests(node).map((t) => condOf(t, source, A11Y_OPAQUE, name));
        ifArms(node).forEach((arm, branch) =>
          walk(arm, {
            ...ctx,
            path: [...ctx.path, { group, branch }],
            when: ctx.frozen
              ? ctx.when
              : [...ctx.when, ...tests.slice(0, branch).map((t) => ({ not: t })), ...tests.slice(branch, branch + 1)]
          })
        );
        return;
      }
      case 'AwaitBlock': {
        const group = groups++;
        walk(node.pending, { ...ctx, path: [...ctx.path, { group, branch: 0 }] });
        walk(node.then, { ...ctx, path: [...ctx.path, { group, branch: 1 }], frozen: true });
        walk(node.catch, { ...ctx, path: [...ctx.path, { group, branch: 2 }] });
        return;
      }
      case 'EachBlock':
        walk(node.body, { ...ctx, repeatable: true, frozen: true });
        walk(node.fallback, ctx);
        return;
      case 'SnippetBlock':
        walk(node.body, { ...ctx, repeatable: true, frozen: true, enclosing: undefined });
        return;
      // <svelte:element>'s tag may be dynamic (then no tag-derived landmark) but its literal
      // id/idref attributes are real — dropping them would make no-missing-id-ref report
      // phantom misses.
      case 'RegularElement':
      case 'SvelteElement': {
        const tags = node.type === 'SvelteElement' ? svelteElementTags(node.tag) : [node.name];
        // A tag the expression does not pin down can render any element, so the presence set is
        // no longer closed. Resolved names join it like a literal element's: branch reachability
        // is already ignored here (an element inside {#if} counts), so a conditional's branches
        // are added for the same reason.
        if (!tags) elementsUnknowable = true;
        else for (const tag of tags) elementTags.add(tag.toLowerCase());
        walkElement(node, ctx);
        return;
      }
      case 'Component':
      case 'SvelteComponent':
      case 'SvelteSelf':
        noteSpread(node);
        for (const attr of node.attributes) {
          const e = passedExpression(attr);
          if (!e || snippets.has(e)) continue;
          const prop = e.type === 'Identifier' ? (props.get(e.name) ?? e.name) : wholeMember(e, props);
          if (prop === 'children') childrenPassed = true;
        }
        emit(ctx, {
          kind: 'component',
          key: componentName(node),
          line: lineOf(source, node.start),
          at: node.start,
          ...(node.type === 'Component'
            ? { attributes: node.attributes, snippets: suppliedSnippets(node.fragment) }
            : {})
        });
        walk(node.fragment, { ...ctx, elementDepth: ctx.elementDepth + 1, enclosing: nodes.length - 1 });
        return;
      case 'SlotElement':
        noteSpread(node);
        noteSlot(ctx, node.start, !rendersChildren(node, props, snippets));
        walk(node.fragment, ctx);
        return;
      case 'RenderTag':
        if (rendersChildren(node, props, snippets)) noteSlot(ctx, node.start);
        return;
      default:
        noteSpread(node);
        for (const key of CHILD_NODE_KEYS) {
          if (key in node) walk(childOf(node, key), ctx);
        }
    }
  };

  const walkElement = (node: AST.RegularElement | AST.SvelteElement, ctx: A11yCtx): void => {
    noteSpread(node);
    const line = lineOf(source, node.start);
    // The core attr helpers only ever match `Attribute`-typed entries; SpreadAttribute/Directive/AttachTag
    // are filtered out internally, so this widening cast is safe.
    const attrs = node.attributes as AST.Attribute[];
    const roleAttr = findAttr(attrs, 'role');
    // The element this node renders as: the tag itself, or a <svelte:element this="…"> literal.
    // Lowercased because HTML tag names are ASCII case-insensitive and Svelte's SSR output
    // normalizes them — the rendered provider sees <heaDer> as a banner, so this walk must too.
    // A conditional between two tags yields no single element, so landmark/role resolution
    // — which needs one definite tag — stays out of it.
    const resolved = node.type === 'SvelteElement' ? svelteElementTags(node.tag) : [node.name];
    const literalTag = resolved?.length === 1 ? resolved[0] : undefined;
    const tag = literalTag?.toLowerCase();
    // Only in-file sectioning ancestry is visible here; the layout's main/aside is applied at
    // composition (routes.ts), and countsAsLandmark adds the topLevel approximation on top.
    const landmark = resolveLandmark({
      tag,
      roleTokens: roleAttr ? splitTokens(attrTextOf(roleAttr)) : undefined,
      named: tag === 'aside' && hasAccessibleName(attrs),
      insideSectioning: ctx.sectioning > 0,
      insideAsideDemoting: ctx.asideDemoting > 0
    });
    // Only ancestry-dependent tags carry the per-file top-level approximation: their landmark-ness
    // depends on sectioning ancestry the composition cannot see. `<main>` and `<aside>` are
    // landmarks wherever they sit, so tagging them would drop every nested one.
    const headerFooter = landmark !== undefined && !roleAttr && tag !== undefined && ANCESTRY_DEPENDENT_TAGS.has(tag);
    if (landmark) {
      emit(ctx, {
        kind: 'landmark',
        key: landmark,
        line,
        ...(headerFooter ? { topLevel: ctx.elementDepth === 0 } : {})
      });
    }
    for (const attr of node.attributes) {
      if (attr.type !== 'Attribute') continue;
      if (attr.name === 'id') {
        // Expression id → key '' (the dynamic-id marker that poisons the closed world). An
        // empty/whitespace literal id is fully known but references nothing — emit no node,
        // so one `id=""` in a layout cannot silently disable a11y/no-missing-id-ref.
        const v = attrValueOf(attr);
        if (v === 'dynamic') emit(ctx, { kind: 'id', key: '', line });
        else if (v === 'static') emit(ctx, { kind: 'id', key: attrTextOf(attr)!, line });
      } else if (attr.name === 'href') {
        const href = attrTextOf(attr);
        const fragment = href?.startsWith('#') ? stripTextDirective(href.slice(1)) : '';
        if (fragment) {
          // Navigation percent-decodes the fragment before matching an id (#caf%C3%A9 → café).
          emit(ctx, { kind: 'idref', key: decodeFragmentId(fragment), line, attr: 'href' });
        }
      } else if (IDREF_ATTR_SET.has(attr.name)) {
        for (const token of splitTokens(attrTextOf(attr))) {
          emit(ctx, { kind: 'idref', key: token, line, attr: attr.name });
        }
      }
    }
    // <template> contents are inert (not in the rendered document until instantiated), so ids
    // and landmarks inside never resolve or duplicate. The element's OWN attributes are live.
    // A <svelte:element this="template"> with a literal tag resolves to the same element.
    if (tag === 'template') return;
    walk(node.fragment, {
      ...ctx,
      elementDepth: ctx.elementDepth + 1,
      asideDemoting: ctx.asideDemoting + (tag !== undefined && ASIDE_DEMOTING_TAGS.has(tag) ? 1 : 0),
      sectioning: ctx.sectioning + (tag !== undefined && SECTIONING_TAGS.has(tag) ? 1 : 0),
      landmarks: landmark ? [...ctx.landmarks, landmark] : ctx.landmarks,
      fixedLandmark: landmark && !headerFooter ? landmark : ctx.fixedLandmark
    });
  };

  walk(fragment, {
    path: [],
    when: [],
    frozen: false,
    repeatable: false,
    landmarks: [],
    fixedLandmark: undefined,
    sectioning: 0,
    elementDepth: 0,
    asideDemoting: 0
  });
  return {
    nodes,
    ...(slotInLandmark ? { slotInLandmark } : {}),
    ...(slotInFixedLandmark ? { slotInFixedLandmark } : {}),
    ...(slotPaths.length > 0 ? { slotPaths } : {}),
    ...(namedSlots.size > 0 ? { namedSlots } : {}),
    ...(slotEnclosing.some((i) => i !== undefined) ? { slotEnclosing } : {}),
    ...(childrenPassed ? { childrenPassed: true as const } : {}),
    ...(gates.size > 0 ? { gates } : {}),
    ...(flagGates.size > 0 ? { flagGates } : {}),
    ...(urlGates.size > 0 ? { urlGates } : {}),
    ...(slotUrls.some(Boolean) ? { slotUrls, slotLandmarks } : {}),
    ...(slotWhens.some((s) => s.when.length > 0) ? { slotWhens } : {}),
    unknowable,
    elementTags: [...elementTags],
    elementsUnknowable
  };
}

function sameStep(a: BranchStep, b: BranchStep): boolean {
  return a.group === b.group && a.branch === b.branch;
}

/** The name a `{@render name(…)}` / `{@render name?.(…)}` calls, when the callee is a plain identifier. */
function renderCallee(node: AST.RenderTag): string | undefined {
  const call = node.expression.type === 'ChainExpression' ? node.expression.expression : node.expression;
  return call.callee.type === 'Identifier' ? call.callee.name : undefined;
}

/** Whether a node renders the file's `children`, under the local name the script gives them, or an unnamed `<slot />`. */
function rendersChildren(
  node: WalkNode,
  props: ReadonlyMap<string, string>,
  snippets: RenderedSnippets
): node is AST.RenderTag | AST.SlotElement {
  if (node.type === 'SlotElement') return !node.attributes.some((a) => a.type === 'Attribute' && a.name === 'name');
  return node.type === 'RenderTag' && !snippets.has(node) && renderedProp(node, props) === 'children';
}

/** The prop a `{@render}` calls: `children` of `{@render kids()}` on `let { children: kids } = $props()`, and of `{@render props.children()}`. */
function renderedProp(node: AST.RenderTag, props: ReadonlyMap<string, string>): string | undefined {
  const name = renderCallee(node);
  if (name !== undefined) return props.get(name) ?? name;
  const call = node.expression.type === 'ChainExpression' ? node.expression.expression : node.expression;
  return wholeMember(call.callee as Expr, props);
}

/** One place a layout renders `children`: its branch path and its offset in document order. */
export interface ChildrenSite {
  path: BranchStep[];
  offset: number;
  /** The request-path test it renders under, when an `{#if}` around it reads one. */
  url?: UrlCond;
}

export interface ParsedFile {
  headTags: ParsedTag[];
  components: ComponentUse[];
  imports: ImportMap;
  /** Locals holding a component chosen at runtime → what they can hold (see `ComponentCandidate`). */
  componentBindings: Map<string, ComponentCandidate[]>;
  /** What each use of a name a template tag declares renders, by the offset of its tag. */
  componentUses: Map<number, ComponentCandidate[]>;
  images: ParsedImage[];
  /** How many of `images` render before the one `{@render children()}` (or `<slot />`); unset without exactly one. */
  imagesBeforeChildren?: number;
  headings: ParsedHeading[];
  /** How many branch-group numbers this file's heading and component paths use. */
  headingGroups: number;
  /** Where each snippet prop renders (`children` also for `<slot />`), `HOLE` steps included. */
  renderPaths: ReadonlyMap<string, BranchStep[]>;
  /** Each distinct place `children` renders, when there is more than one. */
  childrenSites?: ChildrenSite[];
  /** Where each snippet prop first renders in the file's document order. */
  renderOffsets: ReadonlyMap<string, number>;
  /** This file has a `<svelte:element>` that may render a heading of an undetermined level. */
  dynamicHeading: boolean;
  /** Heading groups (`{#if}`s) a single prop decides, for `decidedArms`. */
  headingGates: ReadonlyMap<number, PropGate>;
  /** Heading groups an imported flag decides, for `flagArms`. */
  headingFlagGates?: ReadonlyMap<number, FlagGate>;
  /** Heading groups whose first test reads the request path or route id, decided per route. */
  headingUrlGates?: ReadonlyMap<number, UrlCond>;
  /** Imported bindings the script calls by name, for `titleSetterCalled`. */
  scriptCalls?: string[];
  /** The instance script throws on every render, so no route through this file renders. */
  alwaysThrows?: true;
  /** Literal prop defaults, for `decidedArms`. */
  propDefaults: ReadonlyMap<string, DefaultValue>;
  /** Local → prop name for `let { a, b: c } = $props()` bindings the component never reassigns: they hold what the parent passed. */
  heldProps: ReadonlyMap<string, string>;
  a11y: ParsedA11y;
  /** What `tagsInHead` re-reads when a parent renders this file inside `<svelte:head>`. */
  template: { source: string; filename: string; props: ReadonlyMap<string, string>; jsonLdNames: ReadonlySet<string> };
  /** Inline `svelte-vitals-disable-next-line` directives in this file, for the central
   *  suppression pass. Collected here because a route-scoped finding can be located in any file
   *  the composition reads, including ones no component-fact collection visited (`--route`). */
  suppressions: SuppressionDirective[];
}

/**
 * A markdown component module (mdsvex `.md`/`.svx`) as the headings it compiles to: each ATX heading
 * outside front matter and fenced code becomes `<hN>` on its own line, every other line is blank.
 */
// ponytail: ATX headings only; setext underlines, inline HTML and components in the markdown are not read.
function markdownTemplate(source: string): string {
  let fence: string | undefined;
  let frontMatter = /^---\s*$/.test(source.split('\n', 1)[0] ?? '');
  return source
    .split('\n')
    .map((line, i) => {
      if (frontMatter) {
        if (i > 0 && /^---\s*$/.test(line)) frontMatter = false;
        return '';
      }
      if (fence) {
        // Only a run of the opening character, at least as long, with nothing after it closes the block.
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
        if (close && close[0] === fence[0] && close.length >= fence.length) fence = undefined;
        return '';
      }
      fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) return '';
      const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
      if (!atx) return '';
      const level = atx[1]!.length;
      return `<h${level}>${(atx[2] ?? '').replace(/[<>{}&]/g, ' ')}</h${level}>`;
    })
    .join('\n');
}

/** Parse a .svelte source into its layer-1 head tags, component usages, and imports. */
export function parseFile(raw: string, filename: string): ParsedFile {
  const source = /\.(md|svx)$/.test(filename) ? markdownTemplate(raw) : raw;
  const ast = parseSvelte(source, filename);
  const heads: AST.SvelteHead[] = [];
  collectSvelteHeads(ast.fragment, heads);
  const bound = templateBindings(ast.fragment);
  const reassigned = reassignedLocals(ast);
  const ungated = new Set([...reassigned, ...bound]);
  const props = collectProps(ast, reassigned);
  // `{#each tabs as props}` may hide the whole object where the template reads a member of it.
  if (bound.has(props.get(WHOLE_PROPS) ?? '')) props.delete(WHOLE_PROPS);
  const snippets = renderedSnippets(ast.fragment);
  const imports = collectImports(ast);
  noteImportedCallees(ast.fragment, imports);
  const urls = childrenUrlConds(ast, source, props, snippets, imports);
  const flags = new Set([...imports.keys()].filter((name) => !bound.has(name)));
  const mounts = mountFlags(ast, bound, imports);
  const headingAcc = collectHeadings(
    ast.fragment,
    source,
    props,
    ungated,
    urls.sites,
    flags,
    urls.blocks,
    dialogTitles(imports, bound),
    snippets
  );
  const components: ComponentUse[] = [];
  collectComponents(ast.fragment, components, headingAcc, mounts);
  const jsonLdNames = jsonLdBindings(ast);
  const calls = importedCalls(ast, imports);
  return {
    headTags: [
      ...heads.flatMap((h) => tagsFromHead(h, source, jsonLdNames)),
      ...bodyJsonLd(ast.fragment, source, jsonLdNames, snippets),
      ...documentTitle(ast)
    ],
    ...(calls.length > 0 ? { scriptCalls: calls } : {}),
    ...(scriptAlwaysThrows(ast, imports) ? { alwaysThrows: true } : {}),
    components,
    imports,
    ...(({ bindings, uses }) => ({ componentBindings: bindings, componentUses: uses }))(
      collectComponentResolution(ast)
    ),
    ...collectImages(ast.fragment, source, imports, props, snippets),
    headings: headingAcc.headings,
    headingGroups: headingAcc.groups,
    renderPaths: headingAcc.renderPaths,
    ...(headingAcc.childrenSites.length > 1 ? { childrenSites: headingAcc.childrenSites } : {}),
    renderOffsets: headingAcc.renderOffsets,
    dynamicHeading: headingAcc.dynamic,
    headingGates: headingAcc.gates,
    ...(headingAcc.flagGates.size > 0 ? { headingFlagGates: headingAcc.flagGates } : {}),
    ...(headingAcc.urlGates.size > 0 ? { headingUrlGates: headingAcc.urlGates } : {}),
    propDefaults: collectPropDefaults(ast),
    heldProps: heldProps(ast, reassigned),
    a11y: collectA11y(
      ast.fragment,
      source,
      urls.sites,
      props,
      ungated,
      flags,
      urls.blocks,
      chainNames(ast, imports, reassigned, filename),
      snippets
    ),
    template: { source, filename, props, jsonLdNames },
    suppressions: collectSuppressions(source)
  };
}

/**
 * Parse a .svelte source and extract the head tags declared in its
 * <svelte:head> blocks (detection layer 1 — literal svelte:head, design §11).
 */
export function parseHeadTags(source: string, filename: string): ParsedTag[] {
  const ast = parseSvelte(source, filename);
  const heads: AST.SvelteHead[] = [];
  collectSvelteHeads(ast.fragment, heads);
  const jsonLdNames = jsonLdBindings(ast);
  return heads.flatMap((h) => tagsFromHead(h, source, jsonLdNames));
}
