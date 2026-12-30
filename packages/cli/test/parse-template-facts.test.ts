import { describe, it, expect } from 'vitest';
import { argsOf, decidedArms, parseFile, parseHeadTags } from '../src/providers/source/parse.js';

const head = (inner: string) => `<svelte:head>${inner}</svelte:head>`;
const OPEN = `const open = '<script type="application/ld+json">';`;
const DYNAMIC_LD = [{ kind: 'jsonld', value: 'dynamic' }];

describe('parse: script bindings that hold a JSON-LD block', () => {
  const found = (script: string, use = 'html') =>
    parseHeadTags(`<script lang="ts">${script}</script>${head(`{@html ${use}}`)}`, 'x.svelte').filter(
      (t) => t.kind === 'jsonld'
    );

  it('follows a binding through an identifier or a computed key, but not a property name or object key', () => {
    expect(found(`${OPEN} const html = open;`)).toStrictEqual(DYNAMIC_LD);
    expect(found(`${OPEN} const html = lookup[open];`)).toStrictEqual(DYNAMIC_LD);
    expect(found(`${OPEN} const html = Object.keys({ [open]: 1 }).join('');`)).toStrictEqual(DYNAMIC_LD);
    expect(found(`${OPEN} const html = open.trim();`)).toStrictEqual(DYNAMIC_LD);
    expect(found(`${OPEN} const html = Object.values({ a: open }).join('');`)).toStrictEqual(DYNAMIC_LD);
    expect(found(`${OPEN} const html = [, open].join('');`)).toStrictEqual(DYNAMIC_LD);
    expect(found(`${OPEN} const html = data.open;`)).toStrictEqual([]);
    expect(found(`${OPEN} const html = Object.keys({ open: 1 }).join('');`)).toStrictEqual([]);
    expect(found(`${OPEN} const html = String(class { #open = 1 });`)).toStrictEqual([]);
  });

  it('follows a binding declared before the one it is built from', () => {
    expect(found(`const html = open + 'x'; ${OPEN}`)).toStrictEqual(DYNAMIC_LD);
  });

  it('reads the opening tag whatever its spacing, quoting and case', () => {
    expect(found(`const html = '<script type = "application/ld+json">';`)).toStrictEqual(DYNAMIC_LD);
    expect(found(`const html = '<script type=application/ld+json>';`)).toStrictEqual(DYNAMIC_LD);
    expect(found(`const html = '<SCRIPT TYPE="APPLICATION/LD+JSON">';`)).toStrictEqual(DYNAMIC_LD);
  });

  it('reads a call named for JSON-LD through the expression forms that yield its result', () => {
    const yields = [
      'await jsonLd(x)',
      'jsonLd(x) as string',
      'jsonLd(x) satisfies string',
      'jsonLd(x)!',
      'cond ? jsonLd(x) : ""',
      'cond ? "" : jsonLd(x)',
      'a || jsonLd(x)',
      'jsonLd(x) ?? a',
      '"a" + jsonLd(x)',
      'jsonLd(x) + "a"',
      '`${a}${jsonLd(x)}`',
      '[a, jsonLd(x)]'
    ];
    for (const init of yields) expect(found(`const html = ${init};`), init).toStrictEqual(DYNAMIC_LD);
    const none = ['cond ? other(x) : ""', 'a || b', 'n - jsonLd(x)', 'jsonLd(x) - n', '`${a}${b}`', '[a, b]'];
    for (const init of none) expect(found(`const html = ${init};`), init).toStrictEqual([]);
  });

  it('reads {@html} only of an expression that holds a JSON-LD binding as a string part', () => {
    expect(found(OPEN, 'open - 1')).toStrictEqual([]);
    expect(found(OPEN, '(0, open)')).toStrictEqual([]);
  });

  it('reads the item of a list held in a JSON-LD binding', () => {
    const src = `<script>const scripts = ['<script type="application/ld+json">'];</script>${head('{#each scripts as s}{@html s}{/each}')}`;
    expect(parseHeadTags(src, 'x.svelte')).toStrictEqual(DYNAMIC_LD);
  });
});

describe('parse: head tags carry only the facts the markup states', () => {
  const tags = (inner: string) => parseHeadTags(head(inner), 'x.svelte');

  it('gives a dynamic title no text', () => {
    expect(tags('<title>{t}</title>')).toStrictEqual([{ kind: 'title', value: 'dynamic' }]);
  });

  it('reads a meta of no name or property as a plain tag, and a spread or dynamic key as unknown', () => {
    expect(tags('<meta content="x">')).toStrictEqual([{ kind: 'meta', value: 'static' }]);
    expect(tags('<meta name={n} {...s}>')).toStrictEqual([
      { kind: 'meta', value: 'dynamic', dynamicKey: { name: true, property: true } }
    ]);
    expect(tags('<meta property={p} content="x">')).toStrictEqual([
      { kind: 'meta', value: 'dynamic', dynamicKey: { name: false, property: true } }
    ]);
  });

  it('keeps name, property and description text only where present', () => {
    expect(tags('<meta property="og:title" content={t}>')).toStrictEqual([
      { kind: 'meta', property: 'og:title', value: 'dynamic' }
    ]);
    expect(tags('<meta name="viewport" content="a">')).toStrictEqual([
      { kind: 'meta', name: 'viewport', value: 'static' }
    ]);
    expect(tags('<meta name="description" content="hello">')).toStrictEqual([
      { kind: 'meta', name: 'description', value: 'static', text: 'hello' }
    ]);
  });

  it('reads noindex or none as a whole word of a robots content only', () => {
    const noindex = (name: string, content: string) =>
      (tags(`<meta name="${name}" content="${content}">`)[0] as { noindex?: true }).noindex;
    for (const content of ['noindex', 'index, noindex', 'none,nofollow', 'NOINDEX']) {
      expect(noindex('robots', content), content).toBe(true);
    }
    for (const content of ['xnoindex', 'noindexx', 'index'])
      expect(noindex('robots', content), content).toBeUndefined();
    expect(noindex('description', 'noindex')).toBeUndefined();
  });

  it('gives a bare link only its kind and href state', () => {
    expect(tags('<link>')).toStrictEqual([{ kind: 'link', value: 'absent' }]);
  });

  it('reads a rel written as a string in an expression', () => {
    const plain = tags('<link rel="canonical" href="/x">');
    expect(plain).toMatchObject([{ kind: 'link', rel: 'canonical', value: 'static' }]);
    expect(tags("<link rel={'canonical'} href={'/x'}>")).toStrictEqual(plain);
  });

  it('ignores an element that is not a meta, link or script even with a src', () => {
    expect(tags('<img src="/x.js">')).toStrictEqual([]);
  });
});

describe('parse: a title only the browser sets', () => {
  const title = (script: string) => parseFile(`<script>${script}</script>`, 'x.svelte').headTags;
  const CLIENT = [{ kind: 'title', value: 'dynamic', clientOnly: true }];

  it('reads an assignment to document.title as a client-only title', () => {
    expect(title(`document.title = 'x';`)).toStrictEqual(CLIENT);
  });

  it('does not read a compound assignment, a read, or another object or property', () => {
    expect(title(`document.title += '!';`)).toStrictEqual([]);
    expect(title(`const t = document.title + '!';`)).toStrictEqual([]);
    expect(title(`window.title = 'x';`)).toStrictEqual([]);
    expect(title(`document.body = 'x';`)).toStrictEqual([]);
    expect(title(`class A { #title = 1; f() { document.#title = 1; } }`)).toStrictEqual([]);
    expect(title(`document.title = 'x'; log(document.title);`)).toStrictEqual([]);
  });
});

describe('parse: a script that throws on every render', () => {
  const throws = (script: string) => parseFile(`<script>${script}</script>`, 'x.svelte').alwaysThrows;

  it('reads a top-level redirect() or error() from @sveltejs/kit', () => {
    expect(throws(`import { redirect } from '@sveltejs/kit'; redirect(302, '/');`)).toBe(true);
    expect(throws(`import { error } from '@sveltejs/kit'; error(404);`)).toBe(true);
  });

  it('does not read another export of @sveltejs/kit', () => {
    expect(throws(`import { json } from '@sveltejs/kit'; json({});`)).toBeUndefined();
  });
});

describe('parse: JSON-LD outside <svelte:head>', () => {
  const LD = `<script>const ld = '<script type="application/ld+json">';</script>`;
  const body = (markup: string, script = LD) => parseFile(script + markup, 'x.svelte').headTags;

  it('keeps the literal text of a JSON-LD element only where it is not nested', () => {
    expect(body('<svelte:element this="script" type="application/ld+json">"x"</svelte:element>', '')).toStrictEqual([
      { kind: 'jsonld', value: 'static', jsonld: '"x"' }
    ]);
  });

  it('gives a JSON-LD element with an expression no raw text', () => {
    expect(body('<svelte:element this="script" type="application/ld+json">{data}</svelte:element>', '')).toStrictEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
  });

  it('reads JSON-LD inside a component tag as dynamic, a snippet in it included', () => {
    expect(body('<Wrap><script type="application/ld+json">{}</script></Wrap>', '')).toStrictEqual(DYNAMIC_LD);
    expect(body('<svelte:component this={X}>{#snippet s()}{@html ld}{/snippet}</svelte:component>')).toStrictEqual(
      DYNAMIC_LD
    );
  });

  it('reads JSON-LD inside the children of a <svelte:element>', () => {
    expect(body('<svelte:element this="div">{@html ld}</svelte:element>')).toStrictEqual(DYNAMIC_LD);
  });

  it('reads no tag other than JSON-LD', () => {
    expect(body('<div><script src="/a.js"></script></div>', '')).toStrictEqual([]);
  });
});

describe('parse: component tags', () => {
  it('records snippet holes only for a tag with content', () => {
    const [plain] = parseFile('<A />', 'x.svelte').components;
    expect(Object.keys(plain!)).not.toContain('holes');
  });

  it('keeps only the props given a literal text', () => {
    const child = parseFile('<div></div>', 'c.svelte');
    const [use] = parseFile('<A a="x{b}" c="d" e="{f}{g}" h={i} />', 'x.svelte').components;
    expect([...argsOf(child, use!, new Map()).keys()]).toStrictEqual(['c']);
  });
});

describe('parse: a component chosen through a member path', () => {
  const dynamic = (src: string) => parseFile(src, 'x.svelte').dynamicHeading;

  it('reads a path rooted in the data prop as unknown headings', () => {
    expect(dynamic('<script>let { data } = $props();</script><data.post.component />')).toBe(true);
    expect(dynamic('<script>let { data } = $props();</script><svelte:component this={data.post.component} />')).toBe(
      true
    );
  });

  it('reads a path through data of the whole props object', () => {
    expect(dynamic('<script>let props = $props();</script><svelte:component this={props.data.post.component} />')).toBe(
      true
    );
    expect(dynamic('<script>let props = $props();</script><props.data.post.component />')).toBe(true);
  });

  it('does not read a bare component held in the data prop', () => {
    expect(dynamic('<script>let { data: Foo } = $props();</script><Foo />')).toBe(false);
    expect(dynamic('<script>let { data: Foo } = $props();</script><svelte:component this={Foo} />')).toBe(false);
  });
});

describe('parse: components that render only in the browser', () => {
  const clientOnly = (script: string, template = '') =>
    parseFile(
      `<script>import { onMount, onDestroy } from 'svelte'; import A from './A.svelte'; ${script}</script>${template}{#if ready}<A />{/if}`,
      'x.svelte'
    ).components[0]!.clientOnly;
  const SET = `onMount(() => { ready = true; });`;

  it('reads a flag only a mount callback sets', () => {
    expect(clientOnly(`let ready = $state(false); ${SET}`)).toBe(true);
    expect(clientOnly(`let ready = $state(false); $effect(() => { ready = true; });`)).toBe(true);
    expect(clientOnly(`let ready = $state(false); onMount(function () { ready = true; });`)).toBe(true);
    expect(clientOnly(`let ready = false; const xs = [, 1]; ${SET}`)).toBe(true);
  });

  it('reads a flag with a type assertion around its value', () => {
    const typed = (init: string) =>
      parseFile(
        `<script lang="ts">import { onMount } from 'svelte'; import A from './A.svelte'; let ready = ${init}; ${SET}</script>{#if ready}<A />{/if}`,
        'x.svelte'
      ).components[0]!.clientOnly;
    expect(typed('$state(false) as boolean')).toBe(true);
    expect(typed('$state(false as boolean)')).toBe(true);
    expect(typed('false as boolean')).toBe(true);
  });

  it('does not read a binding that is not a let declared false', () => {
    expect(clientOnly(`var ready = $state(false); ${SET}`)).toBeUndefined();
    expect(clientOnly(`let ready = foo(false); ${SET}`)).toBeUndefined();
    expect(clientOnly(`let ready = true; ${SET}`)).toBeUndefined();
  });

  it('does not read a flag set outside a mount callback or never set', () => {
    expect(clientOnly(`let ready = $state(false);`)).toBeUndefined();
    expect(clientOnly(`let ready = $state(false); onDestroy(() => { ready = true; });`)).toBeUndefined();
    expect(
      clientOnly(`let ready = $state(false);`, '<button onclick={() => (ready = true)}>x</button>')
    ).toBeUndefined();
  });

  it('does not read a flag anything else writes', () => {
    const others = [
      'ready++;',
      'ready = false;',
      '[ready] = true;',
      'ready ||= true;',
      'for (ready of xs) {}',
      'for (ready in xs) {}'
    ];
    for (const other of others) {
      expect(clientOnly(`let ready = $state(false); ${SET} function f(xs) { ${other} }`), other).toBeUndefined();
    }
    expect(clientOnly(`let ready = $state(false); onMount(() => { ready = true; ready = false; });`)).toBeUndefined();
    expect(clientOnly(`let ready = $state(false); onMount(() => { ready = true; ready ||= true; });`)).toBeUndefined();
    expect(clientOnly(`let ready = $state(false); onMount(() => { ready = true; [ready] = true; });`)).toBeUndefined();
    expect(clientOnly(`let ready = $state(false); ${SET}`, '<input bind:checked={ready} />')).toBeUndefined();
  });
});

describe('parse: flag gates on an imported binding', () => {
  const flagGates = (test: string) => [
    ...(
      parseFile(`<script>import { FLAG } from './flags';</script>{#if ${test}}<h1>x</h1>{/if}`, 'x.svelte')
        .headingFlagGates ?? new Map()
    ).values()
  ];

  it('reads the flag, its negation, and the operand of && or || that decides the test', () => {
    expect(flagGates('FLAG')).toStrictEqual([{ name: 'FLAG', negate: false }]);
    expect(flagGates('!FLAG')).toStrictEqual([{ name: 'FLAG', negate: true }]);
    expect(flagGates('FLAG && x')).toStrictEqual([{ name: 'FLAG', negate: false }]);
    expect(flagGates('!FLAG || x')).toStrictEqual([{ name: 'FLAG', negate: true }]);
  });

  it('reads nothing from a test that is not the flag or a boolean operator on it', () => {
    for (const test of ['FLAG ?? x', 'typeof FLAG', '+FLAG', '-FLAG', 'FLAG || x']) {
      expect(flagGates(test), test).toStrictEqual([]);
    }
  });
});

describe('parse: prop gates', () => {
  const gates = (test: string, script = '') => [
    ...parseFile(
      `<script>let { title, variant } = $props(); let local = $state(false); ${script}</script>{#if ${test}}<h1>x</h1>{/if}`,
      'x.svelte'
    ).headingGates.values()
  ];
  const equals = (operand: unknown, negate = false) => [{ prop: 'variant', kind: 'equals', operand, negate }];

  it('reads a literal comparison on either side, strict and negated', () => {
    expect(gates(`variant === 'x'`)).toStrictEqual(equals('x'));
    expect(gates(`'x' === variant`)).toStrictEqual(equals('x'));
    expect(gates(`variant !== 'x'`)).toStrictEqual(equals('x', true));
    expect(gates(`variant === null`)).toStrictEqual(equals(null));
  });

  it('reads a typeof test', () => {
    expect(gates(`typeof title === 'string'`)).toStrictEqual([
      { prop: 'title', kind: 'typeof', operand: 'string', negate: false }
    ]);
    expect(gates(`typeof title !== 'string'`)).toStrictEqual([
      { prop: 'title', kind: 'typeof', operand: 'string', negate: true }
    ]);
  });

  it('reads a length comparison with each operator', () => {
    for (const op of ['>', '>=', '<', '<=', '===', '!==']) {
      expect(gates(`title.length ${op} 1`), op).toStrictEqual([
        { prop: 'title', kind: 'length', op, operand: 1, negate: false }
      ]);
    }
  });

  it('reads a double negation as the prop itself', () => {
    expect(gates('!!title')).toStrictEqual([{ prop: 'title', kind: 'truthy', negate: false }]);
  });

  it('reads nothing from a test no single prop decides', () => {
    const undecided = [
      'title && local',
      'local && title',
      'title || local',
      'title ?? variant',
      '!-title',
      '-!title',
      '-title',
      'typeof title',
      `title == 'x'`,
      `title < 'x'`,
      `-title === 'x'`,
      'typeof title === 5',
      '0 < title.length',
      'title.size > 0',
      `title.length > 'x'`,
      'variant === 10n'
    ];
    for (const test of undecided) expect(gates(test), test).toStrictEqual([]);
    expect(gates('typeof d', `const d = $derived(variant === 'x');`)).toStrictEqual([]);
  });

  it('records no gate for an {#if} chain whose tests no prop decides', () => {
    expect(parseFile('{#if a && b}<main></main>{/if}', 'x.svelte').a11y.gates).toBeUndefined();
  });

  it('joins two props with and or or', () => {
    const t = { prop: 'title', kind: 'truthy', negate: false };
    const v = { prop: 'variant', kind: 'truthy', negate: false };
    expect(gates('title && variant')).toStrictEqual([{ kind: 'and', parts: [t, v] }]);
    expect(gates('title || variant')).toStrictEqual([{ kind: 'or', parts: [t, v] }]);
  });

  it('reads a test through a chain of derived aliases of up to four, and its negation', () => {
    const chain = (n: number) =>
      `const d1 = $derived(variant === 'x');` +
      Array.from({ length: n - 1 }, (_, i) => `const d${i + 2} = $derived(d${i + 1});`).join('');
    expect(gates('d4', chain(4))).toStrictEqual(equals('x'));
    expect(gates('!d4', chain(4))).toStrictEqual(equals('x', true));
    expect(gates('d5', chain(5))).toStrictEqual([]);
  });

  it('reads nothing from derived aliases that refer to themselves', () => {
    expect(gates('a', 'const a = $derived(b); const b = $derived(a);')).toStrictEqual([]);
    expect(gates('!a', 'const a = $derived(!a);')).toStrictEqual([]);
  });

  it('reads nothing from a prop the component changes', () => {
    expect(gates('title')).toHaveLength(1);
    const writes = [
      '[title] = xs;',
      '({ a: title } = o);',
      '({ title = 1 } = o);',
      '({ ...title } = o);',
      '[...title] = xs;',
      'title++;',
      'for (title in o) {}'
    ];
    for (const write of writes) expect(gates('title', write), write).toStrictEqual([]);
  });

  it('reads nothing from a prop the markup binds', () => {
    const gated = (markup: string) =>
      parseFile(`<script>let { show } = $props();</script>${markup}{#if show}<h1>x</h1>{/if}`, 'x.svelte').headingGates
        .size;
    expect(gated('<input />')).toBe(1);
    expect(gated('<input type="checkbox" bind:checked={show} />')).toBe(0);
  });

  it('reads nothing from a name the template rebinds', () => {
    const inBlock = (open: string, close: string) => [
      ...parseFile(
        `<script>let { title } = $props();</script>${open}{#if title}<h1>x</h1>{/if}${close}`,
        'x.svelte'
      ).headingGates.values()
    ];
    expect(inBlock('{#each xs as other}', '{/each}')).toHaveLength(1);
    expect(inBlock('{#each xs as title}', '{/each}')).toStrictEqual([]);
    expect(inBlock('{#each xs as x}{@const title = x}', '{/each}')).toStrictEqual([]);
    expect(inBlock('{#await p then title}', '{/await}')).toStrictEqual([]);
    expect(inBlock('{#await p then v}{:catch title}', '{/await}')).toStrictEqual([]);
  });

  it('keeps reading a prop whose name only a function or class expression in the markup carries', () => {
    const inBlock = (expression: string) =>
      parseFile(`<script>let { title } = $props();</script>{#if title}<h1>x</h1>{/if}{${expression}}`, 'x.svelte')
        .headingGates.size;
    expect(inBlock('(function title() {})()')).toBe(1);
    expect(inBlock('(class title {}).name')).toBe(1);
  });

  it('parses a template with an array hole', () => {
    expect(() => parseFile('<p>{[, 1].length}</p>', 'x.svelte')).not.toThrow();
  });
});

describe('parse: snippets a component tag supplies', () => {
  const snippets = (markup: string) =>
    parseFile(markup, 'x.svelte').a11y.nodes.find((n) => n.kind === 'component')!.snippets;

  it('names each snippet, and children for any other content', () => {
    expect(snippets('<C>{#snippet foo()}x{/snippet}</C>')).toStrictEqual(['foo']);
    expect(snippets('<C>hello</C>')).toStrictEqual(['children']);
  });

  it('counts neither a comment nor blank text as content', () => {
    expect(snippets('<C><!-- c --></C>')).toStrictEqual([]);
    expect(snippets('<C>   </C>')).toStrictEqual([]);
  });
});

describe('parse: a prop given a translated message', () => {
  const child = parseFile('<script>let { title } = $props();</script>{#if title}<h1>x</h1>{/if}', 'c.svelte');
  const decided = (call: string) => {
    const [use] = parseFile(`<C title={${call}} />`, 'x.svelte').components;
    return [...decidedArms(child, use!.attributes)];
  };

  it('reads a call to a translation function with a non-empty key as truthy text', () => {
    for (const call of [
      `t('T')`,
      `$t('T')`,
      `_('T')`,
      `$_('T')`,
      `translate('T')`,
      `i18n.t('T')`,
      'm.title()',
      'm.nav.title()'
    ]) {
      expect(decided(call), call).toStrictEqual([[0, true]]);
    }
  });

  it('reads a name with letters outside ASCII', () => {
    for (const call of ['m.título()', 'm.見出し()', 'm.nav.überschrift()', `übersetzung.t('T')`]) {
      expect(decided(call), call).toStrictEqual([[0, true]]);
    }
  });

  it('does not read a call of another name', () => {
    for (const call of [`translated('T')`, `xt('T')`, `a.b.t('T')`, 'item.title()', 'm()', 'mé.title()']) {
      expect(decided(call), call).toStrictEqual([]);
    }
  });
});
