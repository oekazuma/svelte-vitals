import { describe, it, expect } from 'vitest';
import { defineConfig } from '@svelte-vitals/core';
import { chainFiles, collectLayouts, collectRoutes, deriveRoute } from '../src/providers/source/routes.js';
import { createMemoryRuntime } from './helpers/memory-runtime.js';

const L = (dir: string, file = '+layout.svelte') => [dir, `${dir}/${file}`] as const;
const rels = (page: string, map: Map<string, string>) => chainFiles(page, map).map((f) => f.rel);

describe('deriveRoute', () => {
  it('drops only a whole (group) segment', () => {
    expect(deriveRoute('src/routes/x(app)/+page.svelte')).toBe('/x(app)');
    expect(deriveRoute('src/routes/(app)x/+page.svelte')).toBe('/(app)x');
    expect(deriveRoute('src/routes/(app)/blog/+page.svelte')).toBe('/blog');
  });

  it('reads a bare file name as the root route', () => {
    expect(deriveRoute('+page.svelte')).toBe('/');
  });
});

describe('chainFiles @-targets', () => {
  it('reads only a file named +page@ or +layout@ as a breakout', () => {
    const map = new Map<string, string>([L('src/routes'), L('src/routes/(app)'), L('src/routes/(app)/item')]);
    const full = [
      'src/routes/+layout.svelte',
      'src/routes/(app)/+layout.svelte',
      'src/routes/(app)/item/+layout.svelte'
    ];
    expect(rels('src/routes/(app)/item/foo+page@.svelte', map)).toEqual([
      ...full,
      'src/routes/(app)/item/foo+page@.svelte'
    ]);
    expect(rels('src/routes/(app)/item/+page@.svelte.bak', map)).toEqual([
      ...full,
      'src/routes/(app)/item/+page@.svelte.bak'
    ]);
  });

  it('lets a page attach to the layout of its own directory by name', () => {
    const map = new Map<string, string>([L('src/routes/a'), L('src/routes/a/x'), L('src/routes/a/x/a')]);
    expect(rels('src/routes/a/x/a/+page@a.svelte', map)).toEqual([
      'src/routes/a/+layout.svelte',
      'src/routes/a/x/+layout.svelte',
      'src/routes/a/x/a/+layout.svelte',
      'src/routes/a/x/a/+page@a.svelte'
    ]);
  });

  it('resets a +layout@name to any strict ancestor, not only the nearest ones', () => {
    const map = new Map<string, string>([
      L('src/routes/x'),
      L('src/routes/x/a'),
      L('src/routes/x/a/y'),
      L('src/routes/x/a/y/z', '+layout@a.svelte')
    ]);
    expect(rels('src/routes/x/a/y/z/q/+page.svelte', map)).toEqual([
      'src/routes/x/+layout.svelte',
      'src/routes/x/a/+layout.svelte',
      'src/routes/x/a/y/z/+layout@a.svelte',
      'src/routes/x/a/y/z/q/+page.svelte'
    ]);
  });
});

describe('collectLayouts', () => {
  it('indexes plain and @-breakout layouts by directory', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': '',
      'src/routes/a/+layout@.svelte': '',
      'src/routes/a/b/+layout.svelte': '',
      'src/routes/a/b/+page.svelte': ''
    });
    expect([...(await collectLayouts(rt, ''))]).toEqual([
      ['src/routes', 'src/routes/+layout.svelte'],
      ['src/routes/a/b', 'src/routes/a/b/+layout.svelte'],
      ['src/routes/a', 'src/routes/a/+layout@.svelte']
    ]);
  });
});

const routes = (files: Record<string, string>, config?: Parameters<typeof collectRoutes>[2]) =>
  collectRoutes(createMemoryRuntime(files), '', config);
const a11yOf = async (files: Record<string, string>, route = '/') =>
  (await routes(files)).a11y.find((a) => a.route === route)!;
const mains = (a: { landmarks: Record<string, unknown[]> }) => a.landmarks.main?.length ?? 0;

describe('a11y composition: branch groups of separate files', () => {
  const A1 = `{#if q}<main>a</main>{/if}`;
  const cases: [string, string, string, number][] = [
    [
      'a block after the page blocks',
      `{#if p}<i></i>{/if}{#if p2}<span></span>{:else}<main>page</main>{/if}<A />`,
      A1,
      2
    ],
    [
      'a block after a page block that ends one group earlier',
      `{#if p}<span></span>{:else}<main>page</main>{/if}<A />`,
      `{#if r}<i></i>{/if}{#if q}<main>a</main>{/if}`,
      2
    ],
    [
      'a block when the page has two',
      `{#if p}<span></span>{:else}<main>page</main>{/if}{#if p2}<i></i>{/if}<A />`,
      A1,
      2
    ],
    [
      'the third block of a component',
      `{#if p}<span></span>{:else}<main>page</main>{/if}{#if p2}<i></i>{/if}<A />`,
      `{#if r1}<i></i>{/if}{#if r2}<i></i>{/if}{#if q}<main>a</main>{/if}`,
      2
    ]
  ];
  it.each(cases)('numbers %s apart, so the two <main>s both render', async (_, page, comp, count) => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte';</script>${page}`,
      'src/lib/A.svelte': comp
    });
    expect(mains(a11y)).toBe(count);
  });
});

describe('a11y composition: following components', () => {
  const chain = (n: number) =>
    Object.fromEntries([
      ['src/routes/+page.svelte', `<script>import C1 from '$lib/C1.svelte';</script><C1 />`],
      ...Array.from({ length: n }, (_, k) => [
        `src/lib/C${k + 1}.svelte`,
        k + 1 === n ? `<main>leaf</main>` : `<script>import C${k + 2} from './C${k + 2}.svelte';</script><C${k + 2} />`
      ])
    ]);

  it('follows components five levels below the page', async () => {
    const a11y = await a11yOf(chain(5));
    expect(a11y.fullyResolved).toBe(true);
    expect(a11y.unresolvedCauses).toBeUndefined();
    expect(mains(a11y)).toBe(1);
  });

  it('stops at the sixth level and reports the component it did not follow', async () => {
    const a11y = await a11yOf(chain(6));
    expect(a11y.fullyResolved).toBe(false);
    expect(a11y.unresolvedCauses).toEqual([{ kind: 'component', detail: 'C6', file: 'src/lib/C5.svelte', line: 1 }]);
    expect(mains(a11y)).toBe(0);
  });

  it('counts a component once when components import each other', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte';</script><A />`,
      'src/lib/A.svelte': `<script>import B from './B.svelte';</script><main>a</main><B />`,
      'src/lib/B.svelte': `<script>import A from './A.svelte';</script><A />`
    });
    expect(mains(a11y)).toBe(1);
    expect(a11y.fullyResolved).toBe(false);
  });

  it('counts a page once when a component imports the page back', async () => {
    const files = {
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte';</script><svelte:head><link rel="preload" href="/a" as="font" crossorigin="anonymous" /></svelte:head><main>p</main><A />`,
      'src/lib/A.svelte': `<script>import P from '../routes/+page.svelte';</script><P />`
    };
    const result = await routes(files);
    expect(mains(result.a11y[0]!)).toBe(1);
    expect(result.heads[0]!.tags.filter((t) => t.kind === 'link')).toHaveLength(1);
  });

  it('lists one cause per component name and location, in encounter order', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import A from 'pkg-a'; import B from 'pkg-b';</script><A /><B /><A />`
    });
    expect(a11y.unresolvedCauses).toEqual([
      { kind: 'component', detail: 'A', file: 'src/routes/+page.svelte', line: 1 },
      { kind: 'component', detail: 'B', file: 'src/routes/+page.svelte', line: 1 }
    ]);
  });

  it('reports a component that does not parse and still follows the other candidate', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import Bad from '$lib/Bad.svelte'; import A from '$lib/A.svelte'; const C = $derived(x ? Bad : A);</script><C />`,
      'src/lib/Bad.svelte': `<script>let = ;</script>`,
      'src/lib/A.svelte': `<main>a</main>`
    });
    expect(a11y.fullyResolved).toBe(false);
    expect(a11y.landmarks.main).toEqual([{ file: 'src/lib/A.svelte', line: 1 }]);
  });
});

describe('a11y composition: content passed to a component', () => {
  const layout = (content: string) =>
    `<script>import Shell from '$lib/Shell.svelte'; let { children } = $props();</script><Shell>${content}</Shell>`;

  it('places the content in the arm the component renders it in', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': layout('<main>x</main>'),
      'src/routes/+page.svelte': '<p>p</p>',
      'src/lib/Shell.svelte': `<script>let { children } = $props();</script>{#if !ready}<main>Loading</main>{:else}{@render children()}{/if}`
    });
    expect(mains(a11y)).toBe(1);
  });

  it('keeps the content beside the component when it renders it in every arm', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': layout('<main>x</main>'),
      'src/routes/+page.svelte': '<p>p</p>',
      'src/lib/Shell.svelte': `<script>let { children } = $props();</script>{#if a}{@render children()}{:else}<main>L</main>{@render children()}{/if}`
    });
    expect(mains(a11y)).toBe(2);
  });
});

describe('a11y composition: content a component does not render', () => {
  const PROPS = `<script>let { open = false, children } = $props();</script>`;
  const Shell = `${PROPS}{#if open}<div>{@render children()}</div>{:else}<main>Closed</main>{/if}`;
  const imports = `<script>import Shell from '$lib/Shell.svelte'; import Card from '$lib/Card.svelte'; let { data } = $props();</script>`;
  const page = (markup: string, shell = Shell) => ({
    'src/routes/+page.svelte': `${imports}${markup}`,
    'src/lib/Shell.svelte': shell,
    'src/lib/Card.svelte': `<script>let { children } = $props();</script><section>{@render children?.()}<main>card</main></section>`
  });

  it.each([
    ['a prop of the use', '<Shell open={false}><main>x</main></Shell>'],
    ['the default of a prop', '<Shell><main>x</main></Shell>'],
    ['a prop of a component around it', '<Shell><Shell open><main>x</main></Shell></Shell>'],
    ['a prop, for a component inside it', '<Shell><Card /></Shell>'],
    ['a prop, for content of a component inside it', '<Shell><Card><main>x</main></Card></Shell>']
  ])('leaves out content ruled out by %s', async (_, markup) => {
    expect((await a11yOf(page(markup))).landmarks.main).toEqual([{ file: 'src/lib/Shell.svelte', line: 1 }]);
  });

  it('keeps content when the prop that gates it is not decided, in its arm', async () => {
    const a11y = await a11yOf(page('<Shell open={data.open}><main>x</main><main>y</main></Shell>'));
    expect(a11y.landmarks.main).toEqual([
      { file: 'src/routes/+page.svelte', line: 1 },
      { file: 'src/routes/+page.svelte', line: 1 }
    ]);
  });

  it('leaves out content a component hands on to one that does not render it', async () => {
    const a11y = await a11yOf({
      ...page('<Outer><main>x</main></Outer>'.replaceAll('Outer', 'Card')),
      'src/lib/Card.svelte': `<script>import Shell from './Shell.svelte'; let { children } = $props();</script><Shell>{@render children()}</Shell>`
    });
    expect(a11y.landmarks.main).toEqual([{ file: 'src/lib/Shell.svelte', line: 1 }]);
  });

  it.each([
    [
      'none of the places it hands it to renders it',
      '<Shell>{@render children()}</Shell><Shell>{@render children()}</Shell>',
      2,
      0
    ],
    [
      'one of the places it hands it to renders it',
      '<Shell>{@render children()}</Shell><Shell open>{@render children()}</Shell>',
      1,
      1
    ]
  ])('counts content a component hands on twice by where it ends up: %s', async (_, uses, shells, pages) => {
    const a11y = await a11yOf({
      ...page('<Card><main>x</main></Card>'),
      'src/lib/Card.svelte': `<script>import Shell from './Shell.svelte'; let { children } = $props();</script>${uses}`
    });
    const files = a11y.landmarks.main?.map((m) => m.file) ?? [];
    expect([
      files.filter((f) => f === 'src/lib/Shell.svelte').length,
      files.filter((f) => f.includes('+page')).length
    ]).toEqual([shells, pages]);
  });

  it('keeps the page below a layout whose component does not render it', async () => {
    const a11y = await a11yOf({
      ...page('<main>page</main>'),
      'src/routes/+layout.svelte': `<script>import Shell from '$lib/Shell.svelte'; let { children } = $props();</script><Shell>{@render children()}</Shell>`
    });
    expect(mains(a11y)).toBe(2);
  });

  it('still takes the ids and references of such content into account', async () => {
    const a11y = await a11yOf(
      page(
        '<Shell><Card>{#snippet label()}<label for="a">l</label>{/snippet}<input id="a" /></Card></Shell><a href="#a">a</a>'
      )
    );
    expect([a11y.idCandidates, a11y.idRefs.map((r) => r.attr)]).toEqual([['a'], ['for', 'href']]);
  });

  it('counts content once for each candidate component that renders it', async () => {
    const a11y = await a11yOf({
      ...page('<C><main>x</main></C>'),
      'src/routes/+page.svelte': `<script>import Shell from '$lib/Shell.svelte'; import Card from '$lib/Plain.svelte'; let { x } = $props(); const C = $derived(x ? Shell : Card);</script><C><main>x</main></C>`,
      'src/lib/Plain.svelte': `<script>let { children } = $props();</script><div>{@render children()}</div>`
    });
    expect(mains(a11y)).toBe(1);
  });
});

describe('a11y composition: a page its layout renders in two arms', () => {
  it('lists an id reference of the page once', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<script>let { data, children } = $props();</script>{#if data.a}<div>{@render children()}</div>{:else}{@render children()}{/if}`,
      'src/routes/+page.svelte': '<label for="x">l</label><label for="y">l</label>'
    });
    expect(a11y.idRefs.map((r) => r.id)).toEqual(['x', 'y']);
  });
});

describe('a11y composition: content passed to a component that is not fully followed', () => {
  const shell = `<script>let { children } = $props();</script>{#if a}{@render children()}{/if}<main>m</main>`;
  const pick = (other: string) =>
    `<script>import L from '$lib/L.svelte'; import O from '${other}'; const C = $derived(x ? L : O);</script><C><main>x</main></C>`;

  it('counts content passed to a package component beside the component', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import D from 'some-pkg';</script><D><main>x</main></D><main>y</main>`
    });
    expect(mains(a11y)).toBe(2);
  });

  it('counts the passed content and the landmark of the one candidate that is followed', async () => {
    for (const other of ['some-pkg', '$lib/Bad.svelte']) {
      const a11y = await a11yOf({
        'src/routes/+page.svelte': pick(other),
        'src/lib/L.svelte': shell,
        'src/lib/Bad.svelte': `<script>let = ;</script>`
      });
      expect(mains(a11y)).toBe(2);
    }
  });
});

describe('nested landmarks', () => {
  it('reports a landmark inside another landmark of the same file', async () => {
    const a11y = await a11yOf({ 'src/routes/+page.svelte': `<main><aside>x</aside></main>` });
    expect(a11y.nestedLandmarks).toEqual([
      { kind: 'complementary', within: 'main', file: 'src/routes/+page.svelte', line: 1 }
    ]);
  });

  it('reports only landmarks of the chain files, not those of components or other nodes', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<script>let { children } = $props();</script><main>{@render children()}</main>`,
      'src/routes/+page.svelte': `<script>import Side from '$lib/Side.svelte';</script><Side /><p id="p">x</p>`,
      'src/lib/Side.svelte': `<aside>x</aside>`
    });
    expect(a11y.nestedLandmarks).toEqual([]);
  });

  it('does not report an element that is no landmark', async () => {
    const a11y = await a11yOf({ 'src/routes/+page.svelte': `<main><p id="p">x</p><a href="#p">p</a></main>` });
    expect(a11y.nestedLandmarks).toEqual([]);
    expect(Object.keys(a11y.landmarks)).toEqual(['main']);
  });
});

describe('route facts', () => {
  it('lists the routes a page or layout script throws on, and no others', async () => {
    const result = await routes({
      'src/routes/+page.svelte': `<p>home</p>`,
      'src/routes/gone/+page.svelte': `<script>import { redirect } from '@sveltejs/kit'; redirect(302, '/');</script>`,
      'src/routes/other/+layout.svelte': `<script>throw new Error('x');</script>{@render children()}`,
      'src/routes/other/+page.svelte': `<p>other</p>`
    });
    expect(result.neverRenders).toEqual(['/gone', '/other']);
    expect((await routes({ 'src/routes/+page.svelte': `<p>home</p>` })).neverRenders).toEqual([]);
  });

  it('reports the headings of a plain route without a client-only or dynamic marker', async () => {
    const result = await routes({ 'src/routes/+page.svelte': `<h1>Title</h1>` });
    expect(result.headings).toEqual([
      {
        route: '/',
        headings: [{ level: 1, line: 1, order: [0], file: 'src/routes/+page.svelte' }],
        componentHeadings: []
      }
    ]);
  });

  it('keeps id references to the top fragment out of the references', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<a href="#top">t</a><a href="#n">n</a><label for="top">l</label><p aria-labelledby="top">x</p><nav id="n"></nav>`
    });
    expect(a11y.idRefs.map((r) => `${r.attr}=${r.id}`)).toEqual(['href=n', 'for=top', 'aria-labelledby=top']);
  });
});

describe('title set by an imported function', () => {
  const setter = `export function syncTitle() { document.title = 'App'; }`;
  const caller = `<script>import { syncTitle } from '$lib/title'; $effect(() => syncTitle());</script>`;
  const titleTags = async (files: Record<string, string>) =>
    (await routes({ 'src/lib/title.ts': setter, ...files })).heads[0]!.tags.filter((t) => t.kind === 'title');

  it('marks a title the page sets as its own, and one a layout sets as inherited', async () => {
    expect(await titleTags({ 'src/routes/+page.svelte': `${caller}<p>x</p>` })).toEqual([
      { kind: 'title', value: 'dynamic', clientOnly: true, presence: 'own', file: 'src/routes/+page.svelte' }
    ]);
    expect(
      await titleTags({
        'src/routes/+layout.svelte': `${caller}{@render children()}`,
        'src/routes/+page.svelte': `<p>x</p>`
      })
    ).toEqual([
      { kind: 'title', value: 'dynamic', clientOnly: true, presence: 'inherited', file: 'src/routes/+layout.svelte' }
    ]);
  });

  it('takes the title from the page when the layout sets one too', async () => {
    const [title] = await titleTags({
      'src/routes/+layout.svelte': `${caller}{@render children()}`,
      'src/routes/+page.svelte': `${caller}<p>x</p>`
    });
    expect(title).toMatchObject({ presence: 'own', file: 'src/routes/+page.svelte' });
  });

  it('leaves a literal title alone', async () => {
    expect(
      await titleTags({ 'src/routes/+page.svelte': `${caller}<svelte:head><title>Hi</title></svelte:head>` })
    ).toMatchObject([{ kind: 'title', value: 'static', text: 'Hi', presence: 'own' }]);
  });

  it('ignores a script below a layout that renders its children in no reachable arm', async () => {
    const tags = await titleTags({
      'src/lib/flags.ts': 'export const OFF = false;\n',
      'src/routes/+layout.svelte': `<script>import { OFF } from '$lib/flags'; let { children } = $props();</script>{#if OFF}{@render children()}{/if}`,
      'src/routes/+page.svelte': `${caller}<img src="/a.png" alt="" />`
    });
    expect(tags).toEqual([]);
  });
});

describe('head tags from the shell and from opaque meta components', () => {
  const withShell = (files: Record<string, string>, tags: Parameters<typeof collectRoutes>[7]) =>
    collectRoutes(createMemoryRuntime(files), '', undefined, undefined, undefined, undefined, undefined, tags);

  it('keeps a shell title below the page title and every robots meta beside the page one', async () => {
    const { heads } = await withShell(
      {
        'src/routes/+page.svelte': `<svelte:head><title>Page</title><meta name="robots" content="noindex" /></svelte:head>`
      },
      [
        { kind: 'title', value: 'static', text: 'Shell' },
        { kind: 'meta', name: 'robots', value: 'static', text: 'index' }
      ]
    );
    const tags = heads[0]!.tags;
    expect(tags.filter((t) => t.kind === 'title').map((t) => t.text)).toEqual(['Page']);
    expect(tags.filter((t) => t.kind === 'meta' && t.name === 'robots')).toHaveLength(2);
  });

  it('fills the missing kinds for an opaque meta component, as inherited from a layout and own from a page', async () => {
    const meta = { metaComponents: ['Seo'] };
    const { heads } = await collectRoutes(
      createMemoryRuntime({
        'src/routes/+layout.svelte': `<script>import { Seo } from 'seo-pkg'; let { children } = $props();</script><Seo />{@render children()}`,
        'src/routes/own/+page.svelte': `<script>import { Seo } from 'seo-pkg';</script><Seo />`,
        'src/routes/plain/+page.svelte': `<p>x</p>`
      }),
      '',
      defineConfig(meta)
    );
    const presence = (route: string) =>
      heads.find((h) => h.route === route)!.tags.find((t) => t.kind === 'title')!.presence;
    expect(presence('/plain')).toBe('inherited');
    expect(presence('/own')).toBe('own');
  });

  it('keeps a literal title over the one an opaque meta component stands for', async () => {
    const { heads } = await collectRoutes(
      createMemoryRuntime({
        'src/routes/+page.svelte': `<script>import { Seo } from 'seo-pkg';</script><Seo /><svelte:head><title>Literal</title></svelte:head>`
      }),
      '',
      defineConfig({ metaComponents: ['Seo'] })
    );
    expect(heads[0]!.tags.filter((t) => t.kind === 'title')).toMatchObject([{ value: 'static', text: 'Literal' }]);
  });
});

describe('the landmark a layout renders the page in', () => {
  const pageLayout = (arms: string) =>
    `<script>import { page } from '$app/state'; let { children } = $props();</script>${arms}`;
  const nestedAt = async (layout: string, route: string, dir: string, pageSrc = '<aside>x</aside>') =>
    (
      await a11yOf({ 'src/routes/+layout.svelte': layout, [`src/routes/${dir}+page.svelte`]: pageSrc }, route)
    ).nestedLandmarks.map((n) => `${n.kind} in ${n.within}`);

  it('keeps the landmark of the only position when no arm fits the route', async () => {
    const layout = pageLayout(`{#if page.url.pathname === '/zzz'}<main>{@render children()}</main>{/if}`);
    expect(await nestedAt(layout, '/x', 'x/')).toEqual(['complementary in main']);
  });

  it('takes the landmark of the position the route is rendered at', async () => {
    const layout = pageLayout(
      `{#if page.url.pathname.startsWith('/login')}{@render children()}{:else}<main>{@render children()}</main>{/if}`
    );
    expect(await nestedAt(layout, '/login', 'login/')).toEqual([]);
    expect(await nestedAt(layout, '/shop', 'shop/')).toEqual(['complementary in main']);
    const flipped = pageLayout(
      `{#if page.url.pathname.startsWith('/login')}<main>{@render children()}</main>{:else}{@render children()}{/if}`
    );
    expect(await nestedAt(flipped, '/shop', 'shop/')).toEqual([]);
    expect(await nestedAt(flipped, '/login', 'login/')).toEqual(['complementary in main']);
  });
});

describe('where a layout places the headings of the page below it', () => {
  const headingCount = async (layout: string, route = '/', dir = '') =>
    (
      await routes({
        'src/routes/+layout.svelte': layout,
        [`src/routes/${dir}+page.svelte`]: '<h1>T</h1>'
      })
    ).headings.find((h) => h.route === route)!.headings.length;
  const kArms = (n: number) =>
    `<script>let { children, data } = $props();</script>` +
    Array.from(
      { length: n },
      (_, i) => `${i === 0 ? '{#if' : '{:else if'} data.k === ${i}}<p>{@render children()}</p>`
    ).join('') +
    '{/if}';

  it('places the page in each of eight arms and, as a known approximation, in one place beyond that', async () => {
    expect(await headingCount(kArms(8))).toBe(8);
    expect(await headingCount(kArms(9))).toBe(1);
  });

  it('places the page once when the arms that render it do not exclude each other', async () => {
    const layout = `<script>let { children, data } = $props();</script>{#if data.a}{@render children()}{/if}{#if data.b}{@render children()}{/if}`;
    expect(await headingCount(layout)).toBe(1);
  });

  it('places the page only in the arms its route can satisfy', async () => {
    const layout = `<script>import { page } from '$app/state'; let { children } = $props();</script>{#if page.url.pathname.startsWith('/login')}{@render children()}{:else}<main>{@render children()}</main>{/if}`;
    expect(await headingCount(layout, '/login', 'login/')).toBe(1);
    expect(await headingCount(layout, '/shop', 'shop/')).toBe(1);
    expect(await headingCount(layout, '/[slug]', '[slug]/')).toBe(2);
  });

  it('places the page in every arm when none fits its route', async () => {
    const layout = `<script>import { page } from '$app/state'; let { children } = $props();</script>{#if page.url.pathname === '/zzz'}{@render children()}{:else if page.url.pathname === '/yyy'}<main>{@render children()}</main>{/if}`;
    expect(await headingCount(layout, '/x', 'x/')).toBe(2);
  });
});

describe('a11y composition: where content and landmarks are counted', () => {
  it('leaves out the landmarks of a component rendered inside {#each}', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte';</script>{#each items as it}<A />{/each}`,
      'src/lib/A.svelte': `<main>a</main>`
    });
    expect(a11y.landmarks).toEqual({});
  });

  it('lists the landmark representatives in chain order, then by component path and line', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<script>let { children } = $props();</script><main>l</main>{@render children()}`,
      'src/routes/+page.svelte': `<script>import Z from '$lib/Z.svelte'; import A from '$lib/A.svelte';</script><Z /><A /><A /><main>p</main>`,
      'src/lib/A.svelte': `<main>a1</main>\n<p></p>\n<main>a3</main>`,
      'src/lib/Z.svelte': `<main>z</main>`
    });
    expect(a11y.landmarks.main).toEqual([
      { file: 'src/routes/+layout.svelte', line: 1 },
      { file: 'src/routes/+page.svelte', line: 1 },
      { file: 'src/lib/A.svelte', line: 1 },
      { file: 'src/lib/A.svelte', line: 1 },
      { file: 'src/lib/A.svelte', line: 3 },
      { file: 'src/lib/A.svelte', line: 3 },
      { file: 'src/lib/Z.svelte', line: 1 }
    ]);
  });

  it('counts the page when a layout renders no children', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<p>no children</p>`,
      'src/routes/+page.svelte': `<main>p</main>`
    });
    expect(a11y.landmarks.main).toEqual([{ file: 'src/routes/+page.svelte', line: 1 }]);
  });

  it('places content at the common ancestor of the places a component renders it without excluding each other', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<script>import Shell from '$lib/Shell.svelte';</script><Shell><main>x</main></Shell>`,
      'src/routes/+page.svelte': `<p>p</p>`,
      'src/lib/Shell.svelte': `<script>let { children } = $props();</script>{#if a}<main>Loading</main>{:else}<div>{#if b}{@render children()}{/if}{#if c}{@render children()}{/if}</div>{/if}`
    });
    expect(mains(a11y)).toBe(1);
  });

  it('keeps the arms of a component apart from the arm that renders it', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte'; import B from '$lib/B.svelte'; const C = $derived(x ? A : B);</script>{#if p}<span></span>{:else}<main>page</main>{/if}<C />`,
      'src/lib/A.svelte': `{#if q}<main>a</main>{/if}`,
      'src/lib/B.svelte': `<p>b</p>`
    });
    expect(a11y.landmarks.main).toEqual([
      { file: 'src/routes/+page.svelte', line: 1 },
      { file: 'src/lib/A.svelte', line: 1 }
    ]);
  });

  it('keeps a component landmark that sits under the arms of its use', async () => {
    const layout = `<script>import Sign from '$lib/Sign.svelte'; let { data, children } = $props();</script>{#if data.user}<main>{@render children()}</main>{:else}{@render children()}{/if}`;
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': layout,
      'src/routes/+page.svelte': `<script>import Sign from '$lib/Sign.svelte'; let { data } = $props();</script>{#if !data.user}<Sign />{/if}`,
      'src/lib/Sign.svelte': `<main>Sign in</main>`
    });
    expect(mains(a11y)).toBe(1);
  });
});

describe('a11y composition: the places a layout renders its children', () => {
  const fields = (layout: string, page: string) => ({
    'src/routes/+layout.svelte': `<script>let { data, children } = $props();</script>${layout}`,
    'src/routes/+page.svelte': `<script>let { data } = $props();</script>${page}`
  });

  it('places a page landmark in a position the arms of a layout without arms around it do not contradict', async () => {
    const a11y = await a11yOf(
      fields(
        `{#if data.k}<p>{@render children()}</p>{:else}{@render children()}{/if}`,
        `{#if data.k}<main>x</main>{/if}`
      )
    );
    expect(mains(a11y)).toBe(1);
  });

  it('reports a page landmark nested in a layout landmark only for the arms that render it there', async () => {
    const nested = async (layout: string, page: string) =>
      (await a11yOf(fields(layout, page))).nestedLandmarks.map((n) => `${n.kind} in ${n.within}`);
    const arms = `{#if data.k}{@render children()}{:else}<p>{@render children()}</p>{/if}`;
    expect(await nested(arms, `{#if data.k}<main><aside>x</aside></main>{/if}`)).toEqual(['complementary in main']);
  });

  it('keeps the page when the arms of two layouts exclude every position', async () => {
    const a11y = await a11yOf(
      {
        'src/routes/+layout.svelte': `<script>let { data, children } = $props();</script>{#if data.k}{@render children()}{/if}`,
        'src/routes/sub/+layout.svelte': `<script>let { data, children } = $props();</script>{#if !data.k}{@render children()}{/if}`,
        'src/routes/sub/+page.svelte': `<main>p</main>`
      },
      '/sub'
    );
    expect(mains(a11y)).toBe(1);
  });

  it('a layout position with no arm conditions places the page landmark unconditionally', async () => {
    const a11y = await a11yOf(
      fields(
        `{#if data.a}{@render children()}{/if}{#if data.b}{@render children()}{/if}`,
        `{#if !data.a}<main>x</main>{/if}`
      )
    );
    expect(mains(a11y)).toBe(1);
  });

  it('places a landmark of the page by the arms of eight positions and, as a known approximation, ignores the arms beyond that', async () => {
    const arms = (n: number) =>
      Array.from(
        { length: n },
        (_, i) =>
          `${i === 0 ? '{#if' : '{:else if'} data.k === ${i}}${i === 0 ? '<main>' : '<p>'}{@render children()}${i === 0 ? '</main>' : '</p>'}`
      ).join('') + '{/if}';
    const nested = async (n: number) =>
      (await a11yOf(fields(arms(n), `{#if data.k === 5}<aside>x</aside>{/if}`))).nestedLandmarks.length;
    expect(await nested(8)).toBe(0);
    expect(await nested(9)).toBe(1);
  });
});

describe('a layout that renders its children only behind a false flag', () => {
  const flags = { 'src/lib/flags.ts': 'export const OFF = false;\nexport const ON = true;\n' };
  const layout = (body: string) =>
    `<script>import { OFF, ON } from '$lib/flags'; let { children } = $props();</script>${body}`;
  const page = `<script>import H from '$lib/H.svelte';</script><h1>Page</h1><H /><img src="/p.png" alt="" /><main>p</main>`;
  const files = (body: string) => ({
    ...flags,
    'src/routes/+layout.svelte': layout(`<img src="/l.png" alt="" />${body}`),
    'src/routes/+page.svelte': page,
    'src/lib/H.svelte': `<h2>Part</h2>`
  });

  it('drops the images, headings and landmarks of the page below it', async () => {
    const result = await routes(files(`{#if OFF}{@render children()}{/if}`));
    expect(result.images[0]!.images.map((i) => i.file)).toEqual(['src/routes/+layout.svelte']);
    expect(result.headings[0]!.headings).toEqual([]);
    expect(result.headings[0]!.componentHeadings).toEqual([]);
    expect(result.a11y[0]!.landmarks).toEqual({});
  });

  it('keeps the page when one arm that renders it is left', async () => {
    const result = await routes(files(`{#if OFF}{@render children()}{:else}<p>{@render children()}</p>{/if}`));
    expect(result.images[0]!.images.map((i) => i.file)).toEqual([
      'src/routes/+layout.svelte',
      'src/routes/+page.svelte'
    ]);
    expect(result.headings[0]!.headings).toHaveLength(1);
    expect(mains(result.a11y[0]!)).toBe(1);
  });

  it('keeps the page when the flag decides an arm that does not render it', async () => {
    const result = await routes(files(`{#if OFF}<p>off</p>{/if}{@render children()}`));
    expect(result.headings[0]!.headings).toHaveLength(1);
    expect(mains(result.a11y[0]!)).toBe(1);
  });

  it('shows a component heading only when its flag arm is not ruled out', async () => {
    const page = (flag: string) => ({
      ...flags,
      'src/routes/+page.svelte': `<script>import { OFF, ON } from '$lib/flags'; import H from '$lib/H.svelte';</script>{#if ${flag}}<H />{/if}`,
      'src/lib/H.svelte': `<h2>Part</h2>`
    });
    expect((await routes(page('OFF'))).headings[0]!.componentHeadings).toEqual([]);
    expect((await routes(page('ON'))).headings[0]!.componentHeadings).toHaveLength(1);
  });
});

describe('headings below a layout that uses <slot />', () => {
  it('orders the page heading at the position of the slot', async () => {
    const result = await routes({
      'src/routes/+layout.svelte': `<h2>L</h2><slot /><h3>after</h3>`,
      'src/routes/+page.svelte': `<h1>P</h1>`
    });
    expect(result.headings[0]!.headings.map((h) => [h.level, h.order])).toEqual([
      [2, [0]],
      [3, [18]],
      [1, [10, 0]]
    ]);
  });
});

describe('heading paths across chain files', () => {
  it('gives the headings of each file their own group numbers', async () => {
    const result = await routes({
      'src/routes/+layout.svelte': `<script>let { children } = $props();</script>{#if a}<h2>x</h2>{/if}{@render children()}`,
      'src/routes/+page.svelte': `{#if p}<h2>1</h2>{/if}{#if q}<h2>2</h2>{/if}`
    });
    expect(result.headings[0]!.headings.map((h) => h.path)).toEqual([
      [{ group: 0, branch: 0 }],
      [{ group: 1, branch: 0 }],
      [{ group: 2, branch: 0 }]
    ]);
  });
});

describe('which render places of a layout exclude each other', () => {
  const placesOf = async (layout: string) =>
    (
      await routes({
        'src/routes/+layout.svelte': `<script>let { children, data } = $props();</script>${layout}`,
        'src/routes/+page.svelte': '<h1>T</h1>'
      })
    ).headings[0]!.headings.length;

  it('places the page in both arms of an {#if} that holds a nested {#if} on one side', async () => {
    expect(
      await placesOf(`{#if data.x}{#if data.y}{@render children()}{/if}{:else}<p>{@render children()}</p>{/if}`)
    ).toBe(2);
  });

  it('places the page once when two places sit in different blocks, whatever their arms', async () => {
    expect(await placesOf(`{#if data.a}{@render children()}{/if}{#if data.b}{:else}{@render children()}{/if}`)).toBe(1);
  });

  it('places the page once when only some of the places exclude each other', async () => {
    expect(
      await placesOf(
        `{#if data.a}{@render children()}{:else}{@render children()}{#if data.b}{@render children()}{/if}{/if}`
      )
    ).toBe(1);
  });
});

describe('head tags with a dynamic key', () => {
  it('fills the matching kinds as inherited when a layout sets them', async () => {
    const { heads } = await routes({
      'src/routes/+layout.svelte': `<script>let { children } = $props();</script><svelte:head><meta name={key} content="x" /></svelte:head>{@render children()}`,
      'src/routes/+page.svelte': `<p>x</p>`
    });
    const tag = heads[0]!.tags.find((t) => t.kind === 'meta' && t.name === 'description');
    expect(tag).toMatchObject({ presence: 'inherited', value: 'dynamic' });
    expect(tag!.clientOnly).toBeUndefined();
  });
});

describe('request-path arms of a layout', () => {
  const urlLayout = (arms: string) =>
    `<script>import { page } from '$app/state'; let { children } = $props();</script>${arms}`;
  const a11yAt = (layout: string, route: string, extra: Record<string, string> = {}) =>
    a11yOf(
      {
        'src/routes/+layout.svelte': layout,
        [`src/routes/${route.slice(1)}/+page.svelte`]: '<main>page</main>',
        ...extra
      },
      route
    );

  it('places the page only in the arms its route reaches, even when an earlier arm shares its first test', async () => {
    const layout = urlLayout(
      `{#if page.url.pathname === '/a'}<p>{@render children()}</p>{:else if page.url.pathname === '/b'}<main>{@render children()}</main>{:else}{@render children()}{/if}`
    );
    expect(mains(await a11yAt(layout, '/c'))).toBe(1);
    expect(mains(await a11yAt(layout, '/b'))).toBe(2);
  });

  it('places the page in every arm when no arm reaches its route', async () => {
    const layout = urlLayout(
      `{#if page.url.pathname === '/a'}{@render children()}{:else if page.url.pathname === '/b'}<p>{@render children()}</p>{:else}<main>layout</main>{/if}`
    );
    expect(mains(await a11yAt(layout, '/c'))).toBe(1);
  });

  it('counts the header of a layout below as a banner unless the arm that holds the page is a main', async () => {
    const files = (route: string) => ({
      'src/routes/+layout.svelte': urlLayout(
        `{#if page.url.pathname.startsWith('/login')}<main>{@render children()}</main>{:else}{@render children()}{/if}`
      ),
      'src/routes/(app)/+layout.svelte': `<script>let { children } = $props();</script><header>site</header>{@render children()}`,
      [`src/routes/(app)${route}/+page.svelte`]: '<p>page</p>'
    });
    expect((await a11yOf(files('/shop'), '/shop')).landmarks.banner).toHaveLength(1);
    expect((await a11yOf(files('/login'), '/login')).landmarks.banner).toBeUndefined();
  });

  it('reads a header or footer arm of a layout below a main as no landmark around the page', async () => {
    const files = (arms: string) => ({
      'src/routes/+layout.svelte': `<script>let { children } = $props();</script><main>{@render children()}</main>`,
      'src/routes/x/+layout.svelte': urlLayout(arms),
      'src/routes/x/+page.svelte': '<aside>x</aside>'
    });
    const nested = async (arms: string) =>
      (await a11yOf(files(arms), '/x')).nestedLandmarks.map((n) => `${n.kind} in ${n.within}`);
    const header = `{#if page.url.pathname === '/x'}<header>{@render children()}</header>{:else}{@render children()}{/if}`;
    expect(await nested(header)).toEqual(['complementary in main']);
  });

  it('reads the header arm of a layout with no landmark above it as a landmark around the page', async () => {
    const a11y = await a11yOf(
      {
        'src/routes/+layout.svelte': urlLayout(
          `{#if page.url.pathname === '/x'}<header>{@render children()}</header>{:else}{@render children()}{/if}`
        ),
        'src/routes/x/+page.svelte': '<aside>x</aside>'
      },
      '/x'
    );
    expect(a11y.nestedLandmarks.map((n) => `${n.kind} in ${n.within}`)).toEqual(['complementary in banner']);
  });
});

describe('positions of a layout beyond the first eight', () => {
  const arms = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `${i === 0 ? '{#if' : '{:else if'} data.k === ${i}}<p>{@render children()}</p>`
    ).join('') + '{:else}<main>layout</main>{/if}';
  const mainsAt = async (n: number) =>
    mains(
      await a11yOf({
        'src/routes/+layout.svelte': `<script>let { data, children } = $props();</script>${arms(n)}`,
        'src/routes/+page.svelte': `<main>page</main>`
      })
    );

  it('keeps the page in each of eight arms, apart from the arm that holds a layout landmark', async () => {
    expect(await mainsAt(8)).toBe(1);
  });

  it('places the page beside the layout landmark once there are nine, as a known approximation', async () => {
    expect(await mainsAt(9)).toBe(2);
  });

  it('still reports a landmark of the page nested in its own landmark with nine positions', async () => {
    for (const n of [8, 9]) {
      const a11y = await a11yOf({
        'src/routes/+layout.svelte': `<script>let { data, children } = $props();</script>${arms(n)}`,
        'src/routes/+page.svelte': `<main><aside>x</aside></main>`
      });
      expect(a11y.nestedLandmarks.map((l) => `${l.kind} in ${l.within}`)).toEqual(['complementary in main']);
    }
  });
});

describe('numbering of the arms of a runtime-chosen component', () => {
  it('keeps the blocks of later components apart from the arms of the component before them', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte'; import B from '$lib/B.svelte'; import D from '$lib/D.svelte'; const C = $derived(x ? A : B);</script>{#if p}<span></span>{:else}<main>page</main>{/if}<C /><D />`,
      'src/lib/A.svelte': `<p>a</p>`,
      'src/lib/B.svelte': `<p>b</p>`,
      'src/lib/D.svelte': `{#if q}<main>d</main>{/if}`
    });
    expect(mains(a11y)).toBe(2);
  });
});

describe('landmark representatives from components in different files', () => {
  it('lists a component file that sorts later after the one that sorts earlier when it is used second', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import Z from '$lib/Z.svelte'; import A from '$lib/A.svelte';</script><A /><Z />`,
      'src/lib/A.svelte': `<main>a</main>`,
      'src/lib/Z.svelte': `<main>z</main>`
    });
    expect(a11y.landmarks.main).toEqual([
      { file: 'src/lib/A.svelte', line: 1 },
      { file: 'src/lib/Z.svelte', line: 1 }
    ]);
  });
});

describe('dynamically keyed meta rendered only in the browser', () => {
  const files = (page: string) => ({
    'src/routes/+page.svelte': `<script>import { onMount } from 'svelte'; let Meta = $state(null); onMount(async () => { Meta = (await import('$lib/Meta.svelte')).default; });</script>${page}`,
    'src/lib/Meta.svelte': `<script>let { n } = $props();</script><svelte:head><meta name={n} content="x" /></svelte:head>`
  });
  const tags = async (page: string) => (await routes(files(page))).heads[0]!.tags;

  it('stands in for the named kinds as client-only tags', async () => {
    const found = (await tags(`{#if Meta}<Meta />{/if}`)).filter((t) => t.clientOnly);
    expect(found.map((t) => t.name)).toEqual(['description', 'twitter:card', 'robots']);
  });

  it('leaves a literal tag of the same kind alone', async () => {
    const description = (
      await tags(`<svelte:head><meta name="description" content="Literal" /></svelte:head>{#if Meta}<Meta />{/if}`)
    ).find((t) => t.name === 'description');
    expect(description).toMatchObject({ value: 'static', text: 'Literal' });
    expect(description!.clientOnly).toBeUndefined();
  });
});

describe('layout positions and page content that the arms rule out', () => {
  it('reports no landmark of the page nested in a position whose arm the page contradicts', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<script>let { data, children } = $props();</script>{#await p}{#if data.k}<main>{@render children()}</main>{/if}{:then}{@render children()}{/await}`,
      'src/routes/+page.svelte': `<script>let { data } = $props();</script>{#if !data.k}<aside>x</aside>{/if}`
    });
    expect(a11y.nestedLandmarks).toEqual([]);
  });

  it('keeps the landmark of a component page when the arms of two layouts exclude every position', async () => {
    const a11y = await a11yOf(
      {
        'src/routes/+layout.svelte': `<script>let { data, children } = $props();</script>{#if data.k}{@render children()}{/if}`,
        'src/routes/sub/+layout.svelte': `<script>let { data, children } = $props();</script>{#if !data.k}{@render children()}{/if}`,
        'src/routes/sub/+page.svelte': `<script>import M from '$lib/M.svelte';</script><M />`,
        'src/lib/M.svelte': `<main>p</main>`
      },
      '/sub'
    );
    expect(mains(a11y)).toBe(1);
  });

  it('counts both mains when the page and the layout inner arm can render together', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<script>let { data, children } = $props();</script>{#if data.a}{@render children()}{#if data.b}<main>x</main>{/if}{/if}`,
      'src/routes/+page.svelte': `<script>let { data } = $props();</script>{#if data.p}<span></span>{:else}<main>page</main>{/if}`
    });
    expect(mains(a11y)).toBe(2);
  });

  it('orders the page headings after the layout heading that precedes the position it renders in on the route', async () => {
    const result = await routes({
      'src/routes/+layout.svelte': `<script>import { page } from '$app/state'; let { children } = $props();</script>{#if page.url.pathname.startsWith('/login')}{@render children()}<h2>L</h2>{:else}<h3>before</h3>{@render children()}{/if}`,
      'src/routes/shop/+page.svelte': `<h4>P</h4>`
    });
    const headings = result.headings.find((h) => h.route === '/shop')!.headings;
    const before = headings.find((h) => h.level === 3)!;
    const page = headings.find((h) => h.level === 4)!;
    expect(page.order![0]).toBeGreaterThan(before.order![0]!);
  });
});
