import { describe, it, expect } from 'vitest';
import { parseFile } from '../src/providers/source/parse.js';

const PAGE = "import { page } from '$app/state';";
// A file that never mentions the path or the route id is not read for these tests at all.
const MENTION = 'const seen = [page.url.pathname, page.route.id];';
const gateOf = (test: string, script = '') =>
  parseFile(
    `<script lang="ts">${PAGE} ${MENTION} ${script}</script>{#if ${test}}<h1>x</h1>{/if}`,
    'x.svelte'
  ).headingUrlGates?.get(0);
const eq = (v: string) => ({ op: 'eq', v });
const PATH = 'page.url.pathname';

describe('parse: a request-path test on an {#if}', () => {
  it('reads a comparison of the path with a string literal', () => {
    expect(gateOf(`${PATH} === '/a'`)).toStrictEqual(eq('/a'));
    expect(gateOf(`'/a' === ${PATH}`)).toStrictEqual(eq('/a'));
    expect(gateOf(`${PATH} == '/a'`)).toStrictEqual(eq('/a'));
    expect(gateOf(`${PATH} !== '/a'`)).toStrictEqual({ not: eq('/a') });
    expect(gateOf(`${PATH} != '/a'`)).toStrictEqual({ not: eq('/a') });
    expect(gateOf(`${PATH} === 5`)).toBeUndefined();
  });

  it('reads startsWith, endsWith and includes of a literal', () => {
    expect(gateOf(`${PATH}.startsWith('/a')`)).toStrictEqual({ op: 'starts', v: '/a' });
    expect(gateOf(`${PATH}.endsWith('/a')`)).toStrictEqual({ op: 'ends', v: '/a' });
    expect(gateOf(`${PATH}.includes('/a')`)).toStrictEqual({ op: 'includes', v: '/a' });
    expect(gateOf(`${PATH}.startsWith('/a', 1)`)).toBeUndefined();
    expect(gateOf(`${PATH}.startsWith(x)`)).toBeUndefined();
    expect(gateOf(`${PATH}.trim('/a')`)).toBeUndefined();
  });

  it('reads the path from $page, a local alias and a de-localizing call', () => {
    const stores = parseFile(
      "<script>import { page } from '$app/stores';</script>{#if $page.url.pathname === '/a'}<h1>x</h1>{/if}",
      'x.svelte'
    );
    expect(stores.headingUrlGates?.get(0)).toStrictEqual(eq('/a'));
    expect(gateOf("p === '/a'", `const p = $derived(${PATH});`)).toStrictEqual(eq('/a'));
    expect(gateOf("localizeHref(page.url.pathname) === '/a'")).toStrictEqual(eq('/a'));
    expect(gateOf("deLocalizeHref(page.url.pathname) === '/a'")).toStrictEqual(eq('/a'));
    expect(gateOf("delocalise(page.url.pathname) === '/a'")).toStrictEqual(eq('/a'));
    expect(gateOf("normalize(page.url.pathname) === '/a'")).toBeUndefined();
    expect(gateOf("delocalize(page.url.pathname, 1) === '/a'")).toBeUndefined();
    expect(gateOf("delocalize() === '/a'")).toBeUndefined();
    expect(gateOf("delocalize(other) === '/a'")).toBeUndefined();
  });

  it('reads page under any name it is imported by', () => {
    const file = (script: string, test: string, body = '<h1>x</h1>') =>
      parseFile(`<script lang="ts">${script}</script>{#if ${test}}${body}{/if}`, 'x.svelte').headingUrlGates?.get(0);
    const state = "import { page as appPage } from '$app/state';";
    expect(file(state, "appPage.url.pathname === '/a'")).toStrictEqual(eq('/a'));
    expect(file(state, "appPage.route.id === '/a'")).toStrictEqual({ id: ['/a'] });
    expect(file(`${state} const home = $derived(appPage.url.pathname === '/');`, 'home')).toStrictEqual(eq('/'));
    const stores = "import { page as current } from '$app/stores';";
    expect(file(stores, "$current.url.pathname === '/a'")).toStrictEqual(eq('/a'));
    expect(file(stores, "$current.route.id === '/a'")).toStrictEqual({ id: ['/a'] });
  });

  it('reads no path from a page that is not the one SvelteKit exports', () => {
    const file = (script: string, template: string) =>
      parseFile(`<script lang="ts">${script}</script>${template}`, 'x.svelte').headingUrlGates;
    const test = (root: string) => `{#if ${root}.url.pathname === '/a'}<h1>x</h1>{/if}`;
    expect(file('let { page } = $props();', test('page'))).toBeUndefined();
    expect(file("import { page } from '$lib/cms';", test('page'))).toBeUndefined();
    expect(file("import { navigating as page } from '$app/state';", test('page'))).toBeUndefined();
    // The store itself, not its value, and a rune-era `page` read as a store.
    expect(file("import { page } from '$app/stores';", test('page'))).toBeUndefined();
    expect(file(PAGE, test('$page'))).toBeUndefined();
    expect(file(PAGE, `{#each pages as page}${test('page')}{/each}`)).toBeUndefined();
    expect(
      file(`${PAGE} const home = $derived(${PATH} === '/');`, '{#each homes as home}{#if home}<h1>x</h1>{/if}{/each}')
    ).toBeUndefined();
  });

  it('hides a name only inside the block that binds it', () => {
    const gates = (script: string, template: string) =>
      parseFile(`<script lang="ts">${PAGE} ${script}</script>${template}`, 'x.svelte').headingUrlGates;
    const loop = (name: string) => `{#each xs as ${name}}<p>{${name}}</p>{/each}`;
    const home = `const home = $derived(${PATH} === '/a');`;
    const list = "const PUBLIC = ['/a', '/b'];";
    const listed = '{#if PUBLIC.includes(page.route.id)}<h1>x</h1>{/if}';
    expect(gates('', `{#if ${PATH} === '/a'}<h1>x</h1>{/if}${loop('page')}`)?.get(0)).toStrictEqual(eq('/a'));
    expect(gates(home, `{#if home}<h1>x</h1>{/if}${loop('home')}`)?.get(0)).toStrictEqual(eq('/a'));
    expect(gates(list, `${listed}${loop('PUBLIC')}`)?.get(0)).toStrictEqual({ id: ['/a', '/b'] });
    expect(gates(list, `{#each xs as PUBLIC}${listed}{/each}`)).toBeUndefined();
    const suffixed = "import { page as page$ } from '$app/state';";
    const own = "{#if page$.url.pathname === '/a'}<h1>x</h1>{/if}";
    expect(gates(suffixed, own)?.get(0)).toStrictEqual(eq('/a'));
    expect(gates(suffixed, `{#each xs as page$}${own}{/each}`)).toBeUndefined();
    // The script's own reads are not under the template's binding. The loop is group 0 here.
    const alias = `${home} const isA = $derived(home);`;
    expect(gates(alias, '{#each xs as home}{#if isA}<h1>x</h1>{/if}{/each}')?.get(1)).toStrictEqual(eq('/a'));
  });

  it('reads a $derived with a type assertion around it', () => {
    expect(gateOf('home', `const home = $derived(${PATH} === '/a') as boolean;`)).toStrictEqual(eq('/a'));
    expect(gateOf('home', `const home = $derived(${PATH} === '/a') satisfies boolean;`)).toStrictEqual(eq('/a'));
    expect(gateOf('home', `const home = $derived((${PATH} === '/a') as boolean);`)).toStrictEqual(eq('/a'));
  });

  it('reads the path through a fallback to the root only', () => {
    expect(gateOf(`(${PATH} || '/').startsWith('/a')`)).toStrictEqual({ op: 'starts', v: '/a' });
    expect(gateOf(`(${PATH} ?? '/').startsWith('/a')`)).toStrictEqual({ op: 'starts', v: '/a' });
    expect(gateOf(`(${PATH} || '/x').startsWith('/a')`)).toBeUndefined();
    expect(gateOf(`(${PATH} || x).startsWith('/a')`)).toBeUndefined();
    expect(gateOf(`(${PATH} && '/').startsWith('/a')`)).toBeUndefined();
    expect(gateOf(`(x || '/').startsWith('/a')`)).toBeUndefined();
  });

  it('reads the path only from page.url.pathname', () => {
    expect(gateOf("page.url.pathnames === '/a'")).toBeUndefined();
    expect(gateOf("mypage.url.pathname === '/a'")).toBeUndefined();
    expect(gateOf("other.pathname === '/a'")).toBeUndefined();
    expect(gateOf("page.\n  url.\n  pathname === '/a'")).toStrictEqual(eq('/a'));
    expect(gateOf("(page.url.pathname as string) === '/a'")).toStrictEqual(eq('/a'));
    expect(gateOf("page.url.pathname! === '/a'")).toStrictEqual(eq('/a'));
    expect(gateOf("page.url!.pathname === '/a'")).toStrictEqual(eq('/a'));
    expect(gateOf("page.url?.pathname === '/a'")).toStrictEqual(eq('/a'));
  });

  it('follows a chain of four aliases and no more', () => {
    const chain = (k: number, init: string) =>
      [
        `const p0 = $derived(${init});`,
        ...Array.from({ length: k }, (_, i) => `const p${i + 1} = $derived(p${i});`)
      ].join(' ');
    expect(gateOf("p3 === '/a'", chain(3, PATH))).toStrictEqual(eq('/a'));
    expect(gateOf("p4 === '/a'", chain(4, PATH))).toBeUndefined();
    const route = (k: number) => chain(k, 'page.route.id').replace(/\bp(\d)/g, 'r$1');
    expect(gateOf("r3 === '/a'", route(3))).toStrictEqual({ id: ['/a'] });
    expect(gateOf("r4 === '/a'", route(4))).toBeUndefined();
  });

  it('reads a test held in a chain of four aliases and no more', () => {
    const chain = (k: number) =>
      [
        `const b0 = $derived(${PATH} === '/a');`,
        ...Array.from({ length: k }, (_, i) => `const b${i + 1} = $derived(b${i});`)
      ].join(' ');
    expect(gateOf('b3', chain(3))).toStrictEqual(eq('/a'));
    expect(gateOf('b4', chain(4))).toBeUndefined();
  });

  it('reads nothing through a cycle of aliases', () => {
    const cycle = 'const a = $derived(b); const b = $derived(a);';
    expect(gateOf("a === '/x'", cycle)).toBeUndefined();
    expect(gateOf('a', cycle)).toBeUndefined();
    expect(gateOf(`${PATH} === a`, cycle)).toBeUndefined();
  });

  it('reads a $derived given a function as no alias', () => {
    const src = `<script>${PAGE} const f = $derived(() => page.url.pathname);</script>{#if f}<h1>x</h1>{/if}`;
    expect(() => parseFile(src, 'x.svelte')).not.toThrow();
    expect(parseFile(src, 'x.svelte').headingUrlGates).toBeUndefined();
  });

  it('reads an alias chain that ends on the route id', () => {
    expect(gateOf("a === '/x'", 'const a = $derived(b); const b = $derived(page.route.id);')).toStrictEqual({
      id: ['/x']
    });
  });

  it('reads a path against a template literal as its segments', () => {
    expect(gateOf(`${PATH} === \`/blog/\${slug}\``)).toStrictEqual({ tpl: ['blog', null] });
    expect(gateOf(`\`/a/b/\${x}\` === ${PATH}`)).toStrictEqual({ tpl: ['a', 'b', null] });
    expect(gateOf(`${PATH} !== \`/\${x}\``)).toStrictEqual({ not: { tpl: [null] } });
    expect(gateOf(`${PATH} === \`/a-\${x}/b\``)).toBeUndefined();
    expect(gateOf(`${PATH} === \`a/\${x}\``)).toBeUndefined();
    expect(gateOf(`${PATH} === \`/a\``)).toBeUndefined();
    expect(gateOf(`${PATH} === t`, 'const t = $derived(`/a/${x}`);')).toStrictEqual({ tpl: ['a', null] });
    expect(gateOf('foo === `/b/${y}`', 'const foo = $derived(`/a/${x}`);')).toBeUndefined();
  });

  it('follows a chain of four aliases of a template literal and no more', () => {
    const chain = (k: number) =>
      [
        'const t0 = $derived(`/a/${x}`);',
        ...Array.from({ length: k }, (_, i) => `const t${i + 1} = $derived(t${i});`)
      ].join(' ');
    expect(gateOf(`${PATH} === t3`, chain(3))).toStrictEqual({ tpl: ['a', null] });
    expect(gateOf(`${PATH} === t4`, chain(4))).toBeUndefined();
  });

  it('reads a regex test of the path', () => {
    expect(gateOf(`/^\\/app\\//i.test(${PATH})`)).toStrictEqual({ re: '^\\/app\\/', flags: 'i' });
    expect(gateOf('/^\\/app\\//.test(other)')).toBeUndefined();
    expect(gateOf(`/^\\/app\\//.test(${PATH}, 1)`)).toBeUndefined();
    expect(gateOf(`other.test(${PATH})`)).toBeUndefined();
    expect(gateOf(`/^\\/app\\//.exec(${PATH})`)).toBeUndefined();
  });

  it('reads negation and the logical operators over its parts', () => {
    expect(gateOf(`!(${PATH} === '/a')`)).toStrictEqual({ not: eq('/a') });
    expect(gateOf(`${PATH} === '/a' && ${PATH} === '/b'`)).toStrictEqual({ and: [eq('/a'), eq('/b')] });
    expect(gateOf(`${PATH} === '/a' || ${PATH} === '/b'`)).toStrictEqual({ or: [eq('/a'), eq('/b')] });
    expect(gateOf(`typeof ${PATH}`)).toBeUndefined();
    expect(gateOf('true', `const p = ${PATH};`)).toStrictEqual({ k: true });
    expect(gateOf('false', `const p = ${PATH};`)).toStrictEqual({ k: false });
  });

  it('keeps the unknown parts of a compound test as unknown', () => {
    expect(gateOf(`${PATH} === '/a' && x`)).toStrictEqual({ and: [eq('/a'), { u: true }] });
    expect(gateOf('x')).toBeUndefined();
  });

  it('reads a $derived boolean by its initializer, and only a $derived', () => {
    expect(gateOf('bare', `const bare = $derived(${PATH} === '/login');`)).toStrictEqual(eq('/login'));
    expect(gateOf("p === '/a'", `const p = other(${PATH});`)).toBeUndefined();
    expect(gateOf("p === '/a'", `const p = $derived(${PATH}, 1);`)).toBeUndefined();
  });
});

describe('parse: a route-id test on an {#if}', () => {
  it('reads a comparison with a literal and the string methods on the id', () => {
    expect(gateOf("page.route.id === '/a'")).toStrictEqual({ id: ['/a'] });
    expect(gateOf("page.route.id !== '/a'")).toStrictEqual({ not: { id: ['/a'] } });
    expect(gateOf("page.route.id?.startsWith('/a') ?? false")).toStrictEqual({ idOp: 'starts', v: '/a' });
    expect(gateOf("page.route.id?.startsWith('/a') ?? true")).toStrictEqual({ idOp: 'starts', v: '/a' });
    expect(gateOf("page.route.id?.endsWith('/a')")).toStrictEqual({ idOp: 'ends', v: '/a' });
    expect(gateOf("page.route.id?.includes('/a')")).toStrictEqual({ idOp: 'includes', v: '/a' });
  });

  it('reads the id from $page and an alias, and nothing else', () => {
    const stores = parseFile(
      "<script>import { page } from '$app/stores';</script>{#if $page.route.id === '/a'}<h1>x</h1>{/if}",
      'x.svelte'
    );
    expect(stores.headingUrlGates?.get(0)).toStrictEqual({ id: ['/a'] });
    expect(gateOf("r === '/a'", 'const r = $derived(page.route.id);')).toStrictEqual({ id: ['/a'] });
    expect(gateOf("page.route.idx === '/a'")).toBeUndefined();
    expect(gateOf("mypage.route.id === '/a'")).toBeUndefined();
    expect(gateOf("page.\n route.\n id === '/a'", 'const i = page.route.id;')).toStrictEqual({ id: ['/a'] });
    expect(gateOf("other.id === '/a'")).toBeUndefined();
  });

  it('reads a fallback to a literal, and no other', () => {
    expect(gateOf("(page.route.id || '/').startsWith('/a')")).toStrictEqual({ idOp: 'starts', v: '/a' });
    expect(gateOf('(page.route.id || other).startsWith("/a")')).toBeUndefined();
    expect(gateOf("(other || '/').startsWith('/a')")).toBeUndefined();
    expect(gateOf("(page.route.id && '/').startsWith('/a')")).toBeUndefined();
  });

  it('keeps what a boolean fallback leaves open', () => {
    expect(gateOf("page.route.id?.startsWith('/a') || false")).toStrictEqual({
      or: [{ idOp: 'starts', v: '/a' }, { k: false }]
    });
    expect(gateOf("page.route.id?.startsWith('/a') ?? 'x'")).toBeUndefined();
    expect(gateOf("page.route.id?.startsWith('/a') ?? other")).toBeUndefined();
    expect(gateOf("page.route.id?.startsWith('/a') ?? 1")).toBeUndefined();
  });

  it('reads a list of ids that holds the id', () => {
    expect(gateOf("['/a', '/b'].includes(page.route.id)")).toStrictEqual({ id: ['/a', '/b'] });
    expect(gateOf("new Set(['/a']).has(page.route.id)")).toStrictEqual({ id: ['/a'] });
    expect(gateOf('PUBLIC.includes(page.route.id)', "const PUBLIC = ['/a', '/b'];")).toStrictEqual({
      id: ['/a', '/b']
    });
    expect(gateOf('PUBLIC.has(page.route.id)', "const PUBLIC = new Set(['/a']);")).toStrictEqual({ id: ['/a'] });
    expect(gateOf("['/a'].has(page.route.id)")).toBeUndefined();
    expect(gateOf("new Set(['/a']).includes(page.route.id)")).toBeUndefined();
    expect(gateOf("new Map(['/a']).has(page.route.id)")).toBeUndefined();
    expect(gateOf("new Set(['/a'], x).has(page.route.id)")).toBeUndefined();
    expect(gateOf('new Set().has(page.route.id)')).toBeUndefined();
    expect(gateOf("['/a'].indexOf(page.route.id)")).toBeUndefined();
    expect(gateOf("['/a'].includes(page.route.id, 1)")).toBeUndefined();
    expect(gateOf("['/a'].includes(other)")).toBeUndefined();
  });

  it('reads a list only of string literals', () => {
    expect(gateOf("['/a', x].includes(page.route.id)")).toBeUndefined();
    expect(gateOf("[x, '/a'].includes(page.route.id)")).toBeUndefined();
    expect(gateOf("[1, '/a'].includes(page.route.id)")).toBeUndefined();
    expect(gateOf("['/a', , '/b'].includes(page.route.id)")).toBeUndefined();
  });

  it('reads a list searched by a path test per entry', () => {
    const list = "const PUBLIC = ['/login', '/setup'];";
    const some = (body: string, params = 'r') => gateOf(`PUBLIC.some((${params}) => ${body})`, list);
    expect(some(`${PATH}.startsWith(r)`)).toStrictEqual({
      or: [
        { op: 'starts', v: '/login' },
        { op: 'starts', v: '/setup' }
      ]
    });
    expect(some(`${PATH}.endsWith(r)`)).toStrictEqual({
      or: [
        { op: 'ends', v: '/login' },
        { op: 'ends', v: '/setup' }
      ]
    });
    expect(some(`${PATH}.includes(r)`)).toStrictEqual({
      or: [
        { op: 'includes', v: '/login' },
        { op: 'includes', v: '/setup' }
      ]
    });
    expect(some(`${PATH}.startsWith(r)`, 'r, i')).toBeUndefined();
    expect(some(`${PATH}.startsWith(r)`, '')).toBeUndefined();
    expect(some(`${PATH}.startsWith(s)`)).toBeUndefined();
    expect(some(`${PATH}.startsWith('/a')`)).toBeUndefined();
    expect(some(`${PATH}.startsWith(r, 1)`)).toBeUndefined();
    expect(some(`${PATH}.trim(r)`)).toBeUndefined();
    expect(some(`other.startsWith(r)`)).toBeUndefined();
    expect(some(`r`)).toBeUndefined();
    const starts = some(`${PATH}.startsWith(r)`);
    expect(some(`{ return ${PATH}.startsWith(r); }`)).toStrictEqual(starts);
    expect(gateOf(`PUBLIC.some(function (r) { return ${PATH}.startsWith(r); })`, list)).toStrictEqual(starts);
    expect(some(`{ if (x) return false; return ${PATH}.startsWith(r); }`)).toBeUndefined();
    expect(some(`{ return ${PATH}.startsWith(r); function r() {} }`)).toBeUndefined();
    expect(some(`{ return; }`)).toBeUndefined();
    expect(gateOf(`PUBLIC.some(async (r) => ${PATH}.startsWith(r))`, list)).toBeUndefined();
    expect(gateOf(`PUBLIC.some(function* (r) { return ${PATH}.startsWith(r); })`, list)).toBeUndefined();
    expect(some(`{}`)).toBeUndefined();
    expect(gateOf(`PUBLIC.some((r) => ${PATH}.startsWith(r), 1)`, list)).toBeUndefined();
    expect(gateOf(`PUBLIC.some(x)`, list)).toBeUndefined();
    expect(gateOf(`PUBLIC.map((r) => ${PATH}.startsWith(r))`, list)).toBeUndefined();
    expect(gateOf(`PUBLIC.filter((r) => ${PATH}.startsWith(r))`, list)).toBeUndefined();
  });

  it('reads no test of a list the component changes', () => {
    expect(gateOf('PUBLIC.includes(page.route.id)', "let PUBLIC = ['/a']; PUBLIC = [];")).toBeUndefined();
  });
});

describe('parse: where the children render under a request-path test', () => {
  const slots = (markup: string, script = `${PAGE} ${MENTION}`) =>
    parseFile(`<script>${script}</script>${markup}`, 'x.svelte').a11y.slotUrls;
  const A = `${PATH} === '/a'`;

  it('records the arms above each place the children render', () => {
    expect(slots(`{#if ${A}}{@render children()}{:else}<main>{@render children()}</main>{/if}`)).toStrictEqual([
      { and: [eq('/a')] },
      { and: [{ not: eq('/a') }] }
    ]);
    expect(
      slots(
        `{#if ${A}}{@render children()}{:else if ${PATH} === '/b'}{@render children()}{:else}{@render children()}{/if}`
      )
    ).toStrictEqual([
      { and: [eq('/a')] },
      { and: [{ not: eq('/a') }, eq('/b')] },
      { and: [{ not: eq('/a') }, { not: eq('/b') }] }
    ]);
  });

  it('records a place under a nested arm with every test above it', () => {
    expect(slots(`{#if ${A}}{#if ${PATH} === '/b'}<slot />{/if}{/if}`)).toStrictEqual([{ and: [eq('/a'), eq('/b')] }]);
  });

  it('records no place outside an arm, and none for a render of anything but the children', () => {
    expect(slots('{@render children()}')).toBeUndefined();
    expect(slots(`{#if ${A}}{@render other()}{/if}`)).toBeUndefined();
    expect(slots(`{#if ${A}}{@render children?.()}{/if}`)).toStrictEqual([{ and: [eq('/a')] }]);
    expect(slots('{#if x}{@render children()}{/if}')).toStrictEqual([{ and: [{ u: true }] }]);
  });

  it('follows the children by the name the script gives them', () => {
    const markup = `{#if ${A}}{@render kids()}{:else}<main>{@render kids()}</main>{/if}`;
    expect(slots(markup, `${PAGE} ${MENTION} let { children: kids } = $props();`)).toStrictEqual([
      { and: [eq('/a')] },
      { and: [{ not: eq('/a') }] }
    ]);
  });

  it('counts an unnamed <slot /> as the children, and a named one not', () => {
    expect(slots(`{#if ${A}}<slot />{/if}`)).toStrictEqual([{ and: [eq('/a')] }]);
    expect(slots(`{#if ${A}}<slot foo="b" />{/if}`)).toStrictEqual([{ and: [eq('/a')] }]);
    expect(slots(`{#if ${A}}<slot name="a" />{/if}`)).toBeUndefined();
    expect(slots(`{#if ${A}}<slot name="a" foo="b" />{/if}`)).toBeUndefined();
  });
});
