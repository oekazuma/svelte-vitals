import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { type Config, type Detection, defineConfig } from '@svelte-vitals/core';
import {
  performancePreconnect,
  performanceRenderBlockingScript,
  seoHreflang,
  seoHeadingLevelSkip,
  seoJsonLdValidity,
  seoSingleH1,
  seoTitlePresence,
  type HeadTag,
  type ImageInfo,
  type ResolvedHead,
  type Runtime,
  defaultConfig,
  defaultProject
} from '@svelte-vitals/core/internal';
import { createNodeRuntime } from '../src/runtime/node.js';
import { collectRoutes } from '../src/providers/source/routes.js';
import { createMemoryRuntime } from './helpers/memory-runtime.js';
import { foldOccurrences } from '@svelte-vitals/core/internal';

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'basic-project');

/** The head half of static-mode collection — what the deleted sourceHeadProvider wrapped. */
async function collectHeads(rt: Runtime, cwd: string, config?: Config): Promise<ResolvedHead[]> {
  return (await collectRoutes(rt, cwd, config)).heads;
}

function titleDetection(head: ResolvedHead): Detection {
  const title = head.tags.find((t) => t.kind === 'title');
  return title ? { presence: title.presence, value: title.value } : { presence: 'none', value: 'absent' };
}

describe('SourceHeadProvider (Node runtime, real fixture)', () => {
  it('resolves title detection per route across the layout chain', async () => {
    const rt = createNodeRuntime();
    const heads = await collectHeads(rt, fixtureDir);
    const byRoute = new Map(heads.map((h) => [h.route, h]));

    expect([...byRoute.keys()].sort()).toEqual([
      '/blog',
      '/dynamic',
      '/img',
      '/none',
      '/smt',
      '/smt-spread',
      '/static',
      '/widget',
      '/wrapper'
    ]);

    expect(titleDetection(byRoute.get('/static')!)).toEqual({ presence: 'own', value: 'static' });
    expect(titleDetection(byRoute.get('/dynamic')!)).toEqual({ presence: 'own', value: 'dynamic' });
    expect(titleDetection(byRoute.get('/none')!)).toEqual({ presence: 'none', value: 'absent' });
    // /blog has no own <title>; it inherits from blog/+layout.svelte.
    expect(titleDetection(byRoute.get('/blog')!)).toEqual({ presence: 'inherited', value: 'static' });
  });

  it('feeds seo/title-presence to produce one critical failure (the missing title)', async () => {
    const rt = createNodeRuntime();
    const heads = await collectHeads(rt, fixtureDir);
    const results = await seoTitlePresence.check({ heads, project: defaultProject, config: defineConfig({}) });
    const failing = results.filter((r) => r.detection.presence === 'none');
    expect(failing).toHaveLength(2);
    expect(failing.map((r) => r.route).sort()).toEqual(['/none', '/widget']);
  });

  it('detects svelte-meta-tags openGraph/twitter/JsonLd tags on the /smt route (issue #91)', async () => {
    const rt = createNodeRuntime();
    const heads = await collectHeads(rt, fixtureDir);
    const smt = new Map(heads.map((h) => [h.route, h])).get('/smt')!;
    const has = (pred: (t: HeadTag) => boolean) => smt.tags.some(pred);
    expect(has((t) => t.kind === 'meta' && t.property === 'og:url')).toBe(true);
    expect(has((t) => t.kind === 'meta' && t.property === 'og:description')).toBe(true);
    expect(has((t) => t.kind === 'meta' && t.name === 'twitter:card')).toBe(true);
    expect(has((t) => t.kind === 'jsonld')).toBe(true);
  });
});

describe('SourceHeadProvider (in-memory runtime)', () => {
  it('runs with no real files and detects dynamic titles', async () => {
    const rt = createMemoryRuntime({
      'src/routes/static/+page.svelte': '<svelte:head><title>Hi</title></svelte:head>',
      'src/routes/dynamic/+page.svelte': '<svelte:head><title>{data.title}</title></svelte:head>'
    });
    const heads = await collectHeads(rt, '');
    const byRoute = new Map(heads.map((h) => [h.route, h]));
    expect(titleDetection(byRoute.get('/static')!)).toEqual({ presence: 'own', value: 'static' });
    expect(titleDetection(byRoute.get('/dynamic')!)).toEqual({ presence: 'own', value: 'dynamic' });
  });
});

describe('SourceHeadProvider component detection (layers 2-4)', () => {
  it('resolves a MetaTags title via the in-memory runtime', async () => {
    const rt = createMemoryRuntime({
      'src/routes/page/+page.svelte': `<script>import { MetaTags } from 'svelte-meta-tags';</script><MetaTags title={data.title} />`
    });
    const [head] = await collectHeads(rt, '', defaultConfig);
    expect(titleDetection(head!)).toEqual({ presence: 'own', value: 'dynamic' });
  });

  it('keeps a missing title as none when only an unknown component is present', async () => {
    const rt = createMemoryRuntime({
      'src/routes/page/+page.svelte': `<script>import Button from '$lib/Button.svelte';</script><Button />`,
      'src/lib/Button.svelte': `<button>x</button>`
    });
    const [head] = await collectHeads(rt, '', defaultConfig);
    expect(titleDetection(head!)).toEqual({ presence: 'none', value: 'absent' });
  });

  it('suppresses missing title for a metaComponents-declared component', async () => {
    const rt = createMemoryRuntime({
      'src/routes/page/+page.svelte': `<Widget />`
    });
    const config = defineConfig({ metaComponents: ['Widget'] });
    const [head] = await collectHeads(rt, '', config);
    expect(titleDetection(head!)).toEqual({ presence: 'own', value: 'dynamic' });
  });
});

describe('collectRoutes: <meta> with a dynamic name/property', () => {
  const metaKeys = async (files: Record<string, string>) => {
    const [head] = await collectHeads(createMemoryRuntime(files), '');
    return head!.tags
      .filter((t) => t.kind === 'meta')
      .map((t) => `${t.name ? `name=${t.name}` : `property=${t.property}`} ${t.presence} ${t.value}`)
      .sort();
  };

  it('treats a dynamic property as possibly any Open Graph property, or twitter:card', async () => {
    const page = `<svelte:head>{#each Object.entries(og) as [property, content]}<meta {property} {content} />{/each}</svelte:head>`;
    expect(await metaKeys({ 'src/routes/+page.svelte': page })).toEqual([
      'name=twitter:card own dynamic',
      'property=og:description own dynamic',
      'property=og:image own dynamic',
      'property=og:title own dynamic',
      'property=og:url own dynamic'
    ]);
  });

  it('treats a dynamic name as possibly any named meta, but not an Open Graph property', async () => {
    const page = `<svelte:head><meta name={key} content="x" /></svelte:head>`;
    expect(await metaKeys({ 'src/routes/+page.svelte': page })).toEqual([
      'name=description own dynamic',
      'name=robots own dynamic',
      'name=twitter:card own dynamic'
    ]);
  });

  it('treats a spread as either attribute', async () => {
    const keys = await metaKeys({ 'src/routes/+page.svelte': `<svelte:head><meta {...tag} /></svelte:head>` });
    expect(keys).toContain('name=description own dynamic');
    expect(keys).toContain('property=og:image own dynamic');
  });

  it('keeps a literal tag of the same key, from the same file or a layout', async () => {
    const head = await collectHeads(
      createMemoryRuntime({
        'src/routes/+layout.svelte': `<svelte:head><meta property="og:title" content="" /></svelte:head><slot />`,
        'src/routes/+page.svelte': `<svelte:head><meta name="description" content="Hello" /><meta {name} {property} content="x" /></svelte:head>`
      }),
      ''
    );
    const tags = head[0]!.tags;
    expect(tags.find((t) => t.property === 'og:title')).toMatchObject({ presence: 'inherited', value: 'absent' });
    expect(tags.find((t) => t.name === 'description')).toMatchObject({ value: 'static', text: 'Hello' });
  });

  it('reads a key bound from a literal prop as that key, not as dynamic', async () => {
    const keys = await metaKeys({
      'src/routes/+page.svelte': `<script>import Meta from '$lib/Meta.svelte';</script><svelte:head><Meta property="og:title" /></svelte:head>`,
      'src/lib/Meta.svelte': `<script>let { name, property } = $props();</script><meta {name} {property} content="x" />`
    });
    expect(keys).toEqual(['property=og:title own static']);
  });
});

describe('collectRoutes image collection (in-memory runtime)', () => {
  it('collects images from layout and page per route', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': '<img src="/logo.png" width="100" height="100" loading="lazy" />',
      'src/routes/blog/+page.svelte': '<img src="/hero.png" />'
    });
    const { images: resolved } = await collectRoutes(rt, '');
    const byRoute = new Map(resolved.map((r) => [r.route, r]));
    const blog = byRoute.get('/blog')!;
    expect(blog).toBeDefined();
    // layout image (with all attrs) + page image (missing attrs)
    expect(blog.images).toHaveLength(2);
    const layoutImg = blog.images.find((i: ImageInfo) => i.file === 'src/routes/+layout.svelte');
    expect(layoutImg).toMatchObject({ hasWidth: true, hasHeight: true, hasLoading: true });
    const pageImg = blog.images.find((i: ImageInfo) => i.file === 'src/routes/blog/+page.svelte');
    expect(pageImg).toMatchObject({ hasWidth: false, hasHeight: false, hasLoading: false });
  });
});

describe('collectRoutes (single-pass heads + images)', () => {
  it('returns heads and images for the same routes from one collection', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': '<svelte:head><title>Home</title></svelte:head>',
      'src/routes/blog/+page.svelte': '<img src="/hero.png" />'
    });
    const { heads, images } = await collectRoutes(rt, '');
    expect(heads.map((h) => h.route).sort()).toEqual(['/', '/blog']);
    expect(images.map((i) => i.route).sort()).toEqual(['/', '/blog']);

    // The image-bearing route exposes its <img>; the image-less route is empty.
    const byRoute = new Map(images.map((i) => [i.route, i]));
    expect(byRoute.get('/blog')!.images).toHaveLength(1);
    expect(byRoute.get('/')!.images).toHaveLength(0);

    // Head composition is intact alongside image collection.
    const home = heads.find((h) => h.route === '/')!;
    expect(home.tags.some((t) => t.kind === 'title')).toBe(true);
  });
});

describe('collectRoutes headings from <svelte:element> (issue #700)', () => {
  const headingsFor = async (page: string) => {
    const rt = createMemoryRuntime({ 'src/routes/+page.svelte': page });
    const { headings } = await collectRoutes(rt, '');
    return headings;
  };
  const check = async (headings: Awaited<ReturnType<typeof headingsFor>>) =>
    (await seoSingleH1.check({ heads: [], headings, project: defaultProject, config: defaultConfig })).map(
      (r) => r.message
    );

  it('reads a literal tag as the heading it resolves to', async () => {
    const headings = await headingsFor(`<main><svelte:element this={'h1'} class="sr-only">T</svelte:element></main>`);
    expect(headings[0]!.headings).toEqual([
      { level: 1, line: expect.any(Number), file: 'src/routes/+page.svelte', order: expect.any(Array) }
    ]);
    expect(await check(headings)).toEqual(['Heading hierarchy']);
  });

  it('reads a conditional whose branches are literals, counting its one heading level', async () => {
    const headings = await headingsFor(`<svelte:element this={p === 1 ? 'h1' : 'span'}>Title</svelte:element>`);
    expect(headings[0]!.headings.map((h) => h.level)).toEqual([1]);
    expect(await check(headings)).toEqual(['Heading hierarchy']);
  });

  it('skips the route instead of reporting "Missing <h1>" when the tag is not determinable', async () => {
    const headings = await headingsFor('<svelte:element this={`h${level}`}>Title</svelte:element>');
    expect(headings[0]!.dynamicHeading).toBe(true);
    expect(await check(headings)).toEqual([]);
  });

  it('treats a conditional between two heading levels as undeterminable, not as either level', async () => {
    const headings = await headingsFor(`<svelte:element this={top ? 'h1' : 'h2'}>Title</svelte:element>`);
    // Level 0 holds its place in the outline without a level.
    expect(headings[0]!.headings.map((h) => h.level)).toEqual([0]);
    expect(headings[0]!.dynamicHeading).toBe(true);
  });

  it('leaves a resolvable non-heading tag reporting the missing <h1> it really is', async () => {
    const headings = await headingsFor(`<svelte:element this={'span'}>Title</svelte:element>`);
    expect(headings[0]!.dynamicHeading).toBeUndefined();
    expect(await check(headings)).toEqual(['Missing <h1>']);
  });

  it('skips the route instead of reporting "Missing <h1>" for a component that load data provides', async () => {
    for (const usage of [
      '<script>let { data } = $props();</script><data.post.component />',
      '<script>let { data: page } = $props();</script><page.content />',
      '<script>export let data;</script><svelte:component this={data.post.component} />',
      '<script>let props = $props();</script><props.data.post.component />',
      `<script>let props = $props();</script><svelte:component this={props['data'].post.component} />`,
      '<script>let { data } = $props();</script><svelte:component this={data.post?.component} />'
    ]) {
      const headings = await headingsFor(usage);
      expect(headings[0]!.dynamicHeading).toBe(true);
      expect(await check(headings)).toEqual([]);
    }
  });

  it('still reports "Missing <h1>" for a namespace import that happens to be named data', async () => {
    const headings = await headingsFor(`<script>import * as data from '$lib/data';</script><data.Card />`);
    expect(headings[0]!.dynamicHeading).toBeUndefined();
    expect(await check(headings)).toEqual(['Missing <h1>']);
  });

  it('still reports "Missing <h1>" when a template binding named data shadows the prop', async () => {
    const headings = await headingsFor(
      '<script>let { data } = $props();</script>{#each data.icons as data}<data.component />{/each}'
    );
    expect(headings[0]!.dynamicHeading).toBeUndefined();
    expect(await check(headings)).toEqual(['Missing <h1>']);
  });

  it('still reports "Multiple <h1>" beside a component that load data provides', async () => {
    const headings = await headingsFor('<script>let { data } = $props();</script><h1>A</h1><h1>B</h1><data.content />');
    expect(await check(headings)).toEqual(['Multiple <h1> (2); a single <h1> is the conventional signal']);
  });

  it('sees a dynamic heading inside a child component', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<script>import Heading from '$lib/Heading.svelte';</script><Heading />`,
      'src/lib/Heading.svelte': '<svelte:element this={`h${level}`}>T</svelte:element>'
    });
    const { headings } = await collectRoutes(rt, '');
    expect(headings[0]!.dynamicHeading).toBe(true);
    expect(await check(headings)).toEqual([]);
  });

  it('skips the route when an unresolvable component is given a literal heading tag', async () => {
    const headings = await headingsFor(
      `<script>import { Heading } from '@immich/ui';</script><Heading tag="h1" size="large">Welcome</Heading>`
    );
    expect(headings[0]!.dynamicHeading).toBe(true);
    expect(await check(headings)).toEqual([]);
  });

  it('still reports an unresolvable component whose element prop is not a literal h1', async () => {
    for (const usage of [
      '<Heading tag={level}>W</Heading>',
      '<Heading size="h1-ish">W</Heading>',
      '<Heading tag="h3">W</Heading>',
      '<Toggle value="h1">H1</Toggle>'
    ]) {
      const headings = await headingsFor(`<script>import { Heading } from '@immich/ui';</script>${usage}`);
      expect(headings[0]!.dynamicHeading).toBeUndefined();
      expect(await check(headings)).toEqual(['Missing <h1>']);
    }
  });

  it('follows a resolvable component instead of trusting its heading prop', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<script>import Heading from '$lib/Heading.svelte';</script><Heading tag="h1" />`,
      'src/lib/Heading.svelte': '<p>not a heading</p>'
    });
    const { headings } = await collectRoutes(rt, '');
    expect(headings[0]!.dynamicHeading).toBeUndefined();
    expect(await check(headings)).toEqual(['Missing <h1>']);
  });
});

describe('collectRoutes componentHeadings (issue #425)', () => {
  it('lets seo/single-h1 see an <h1> rendered by an imported child component', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<script>import SiteHeader from '$lib/SiteHeader.svelte';</script><SiteHeader />`,
      'src/lib/SiteHeader.svelte': `<h1>Welcome</h1>`
    });
    const { headings } = await collectRoutes(rt, '');
    const route = headings.find((h) => h.route === '/')!;
    // No <h1> in the chain files themselves — it lives only in the child component.
    expect(route.headings).toEqual([]);
    expect(route.componentHeadings).toEqual([
      { level: 1, line: expect.any(Number), file: 'src/lib/SiteHeader.svelte', order: expect.any(Array) }
    ]);

    const results = await seoSingleH1.check({ heads: [], headings, project: defaultProject, config: defaultConfig });
    expect(results.map((r) => r.message)).not.toContain('Missing <h1>');
  });

  it('keeps componentHeadings separate from the chain-file headings array (no double count)', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': `<script>import Card from '$lib/Card.svelte';</script><h2>Layout</h2><Card /><slot />`,
      'src/routes/+page.svelte': `<h3>Page</h3>`,
      'src/lib/Card.svelte': `<h1>Card</h1>`
    });
    const { headings } = await collectRoutes(rt, '');
    const route = headings.find((h) => h.route === '/')!;
    // Chain-file `headings` stay component-free, so seo/single-h1 counts the Card's <h1> once.
    expect(route.headings).toEqual([
      { level: 2, line: expect.any(Number), file: 'src/routes/+layout.svelte', order: expect.any(Array) },
      { level: 3, line: expect.any(Number), file: 'src/routes/+page.svelte', order: expect.any(Array) }
    ]);
    expect(route.componentHeadings).toEqual([
      { level: 1, line: expect.any(Number), file: 'src/lib/Card.svelte', order: expect.any(Array) }
    ]);
  });
});

describe('collectRoutes: heading document order across layouts, components and snippets', () => {
  const skips = async (files: Record<string, string>) => {
    const { headings } = await collectRoutes(createMemoryRuntime(files), '');
    const results = await seoHeadingLevelSkip.check({
      heads: [],
      headings,
      project: defaultProject,
      config: defaultConfig
    });
    return results.filter((r) => r.message !== 'Heading order').map((r) => [r.message, r.location]);
  };
  const layout = `<script>let { children } = $props();</script><h1>Site</h1>{@render children()}`;
  it('reads a component heading where the component renders', async () => {
    const page = (body: string) => ({
      'src/routes/+layout.svelte': layout,
      'src/routes/+page.svelte': `<script>import Card from '$lib/Card.svelte';</script>${body}`,
      'src/lib/Card.svelte': '<h2>Card</h2>'
    });
    expect(await skips(page('<Card /><h3>Page</h3>'))).toEqual([]);
    expect(await skips(page('<h3>Page</h3><Card />'))).toEqual([
      ['Heading level skipped (<h1> to <h3>)', 'src/routes/+page.svelte']
    ]);
  });
  it('reads a component heading in an {#each} as rendering only when the list is not empty', async () => {
    const page = `<script>import Card from '$lib/Card.svelte'; let { items } = $props();</script>{#each items as item}<Card />{/each}<h3>Page</h3>`;
    expect(
      await skips({
        'src/routes/+layout.svelte': layout,
        'src/routes/+page.svelte': page,
        'src/lib/Card.svelte': '<h2>Item</h2>'
      })
    ).toEqual([['Heading level skipped (<h1> to <h3>)', 'src/routes/+page.svelte']]);
  });
  it('judges no skip right after a heading whose level the source does not determine', async () => {
    const page = `<script>let { n } = $props();</script><h1>Page</h1><svelte:element this={\`h\${n}\`}>Sub</svelte:element><h3>Detail</h3>`;
    expect(await skips({ 'src/routes/+page.svelte': page })).toEqual([]);
  });
  it('reads content passed to a component it cannot follow as rendering only sometimes', async () => {
    const page = `<script>import Card from '$lib/Card.svelte'; import { Dialog } from 'bits-ui';</script>
      <Dialog.Root><Dialog.Content><Card /></Dialog.Content></Dialog.Root><h3>Page</h3>`;
    const files = {
      'src/routes/+layout.svelte': layout,
      'src/routes/+page.svelte': page,
      'src/lib/Card.svelte': '<h2>In a dialog</h2>'
    };
    expect(await skips(files)).toEqual([['Heading level skipped (<h1> to <h3>)', 'src/routes/+page.svelte']]);
  });
  it("reads the page at the layout's children, and a snippet heading at its {@render}", async () => {
    const footer = `<script>let { children } = $props();</script>{@render children()}<h3>Footer</h3>`;
    expect(await skips({ 'src/routes/+layout.svelte': footer, 'src/routes/+page.svelte': '<h1>Page</h1>' })).toEqual([
      ['Heading level skipped (<h1> to <h3>)', 'src/routes/+layout.svelte']
    ]);
    const page = `{#snippet intro()}<h2>Intro</h2>{/snippet}<h1>Page</h1>{@render intro()}`;
    expect(await skips({ 'src/routes/+layout.svelte': footer, 'src/routes/+page.svelte': page })).toEqual([]);
  });
});

describe('collectRoutes: <h1>s in exclusive arms across files', () => {
  const singleH1 = async (files: Record<string, string>, route = '/') => {
    const { headings } = await collectRoutes(createMemoryRuntime(files), '');
    const rs = await seoSingleH1.check({
      heads: [],
      headings: headings.filter((h) => h.route === route),
      project: defaultProject,
      config: defaultConfig
    });
    return rs.map((r) => r.message);
  };
  const header = `<h1>Header</h1>`;

  it('decides a component arm on a $derived comparison of a prop', async () => {
    const h1s = async (test: string, attrs: string) => {
      const thread = `<script>let { variant = 'page' } = $props(); const embedded = $derived(variant === 'embedded');</script>{#if ${test}}<h2>Discussion</h2>{:else}<h1>Thread</h1>{/if}`;
      const page = `<script>import Thread from '$lib/Thread.svelte';</script><h1>Session</h1><Thread ${attrs} />`;
      const files = { 'src/lib/Thread.svelte': thread, 'src/routes/+page.svelte': page };
      return singleH1(files);
    };
    expect(await h1s('embedded', 'variant="embedded"')).toEqual(['Heading hierarchy']);
    expect(await h1s('!embedded', 'variant="page"')).toEqual(['Heading hierarchy']);
    // Without the literal, both arms still count.
    expect(await h1s('embedded', '')).not.toEqual(['Heading hierarchy']);
  });

  it('decides a component arm on a $derived with a type assertion around it', async () => {
    const h1s = async (derived: string, attrs: string) => {
      const thread = `<script lang="ts">let { variant = 'page', title } = $props(); const embedded = ${derived};</script>{#if embedded}<h2>Discussion</h2>{:else}<h1>Thread</h1>{/if}`;
      const page = `<script>import Thread from '$lib/Thread.svelte';</script><h1>Session</h1><Thread ${attrs} />`;
      return singleH1({ 'src/lib/Thread.svelte': thread, 'src/routes/+page.svelte': page });
    };
    const only = ['Heading hierarchy'];
    expect(await h1s("$derived(variant === 'embedded') as boolean", 'variant="embedded"')).toEqual(only);
    expect(await h1s("$derived((variant === 'embedded') as boolean)", 'variant="embedded"')).toEqual(only);
    expect(await h1s('$derived((title as string)?.trim())', 'title="Notes"')).toEqual(only);
  });

  it('decides a component arm on a double negation of a prop test', async () => {
    const h1s = async (derived: string, attrs: string) => {
      const thread = `<script>let { title, heading } = $props(); const embedded = $derived(${derived});</script>{#if embedded}<h2>Discussion</h2>{:else}<h1>Thread</h1>{/if}`;
      const page = `<script>import Thread from '$lib/Thread.svelte';</script><h1>Session</h1><Thread ${attrs} />`;
      return singleH1({ 'src/lib/Thread.svelte': thread, 'src/routes/+page.svelte': page });
    };
    expect(await h1s('!!(title || heading)', 'title="Notes"')).toEqual(['Heading hierarchy']);
    expect(await h1s('!!title', 'title="Notes"')).toEqual(['Heading hierarchy']);
    expect(await h1s('!!title', '')).not.toEqual(['Heading hierarchy']);
  });

  it('counts a component in one {#if} arm against the <h1> of the other arm', async () => {
    const page = `<script>import Header from '$lib/Header.svelte';</script>{#if a}<h1>Own</h1>{:else}<Header />{/if}`;
    expect(await singleH1({ 'src/routes/+page.svelte': page, 'src/lib/Header.svelte': header })).toEqual([
      'Heading hierarchy'
    ]);
  });

  it('keeps each instance of a component its own block: one per arm renders once', async () => {
    const page = `<script>import Header from '$lib/Header.svelte';</script>{#if a}<Header />{:else}<div><Header /></div>{/if}`;
    expect(await singleH1({ 'src/routes/+page.svelte': page, 'src/lib/Header.svelte': header })).toEqual([
      'Heading hierarchy'
    ]);
  });

  it('counts a component in an {#await} arm against the <h1> of another arm', async () => {
    const page = `<script>import Header from '$lib/Header.svelte';</script>{#await p}<h1>Loading</h1>{:then}<Header />{/await}`;
    expect(await singleH1({ 'src/routes/+page.svelte': page, 'src/lib/Header.svelte': header })).toEqual([
      'Heading hierarchy'
    ]);
  });

  it('follows arms through nested components', async () => {
    const page = `<script>import View from '$lib/View.svelte';</script>{#if a}<h1>Own</h1>{:else}<View />{/if}`;
    const view = `<script>import Header from '$lib/Header.svelte';</script>{#if b}<Header />{:else}<h1>Other</h1>{/if}`;
    expect(
      await singleH1({ 'src/routes/+page.svelte': page, 'src/lib/View.svelte': view, 'src/lib/Header.svelte': header })
    ).toEqual(['Heading hierarchy']);
  });

  it('still adds up a component outside any arm and the page <h1>', async () => {
    const page = `<script>import Header from '$lib/Header.svelte';</script>{#if a}<h1>Own</h1>{/if}<Header />`;
    expect(await singleH1({ 'src/routes/+page.svelte': page, 'src/lib/Header.svelte': header })).toEqual([
      'Multiple <h1> (2); a single <h1> is the conventional signal'
    ]);
  });

  it("does not add a layout's <svelte:boundary> failed <h1> to the page's", async () => {
    const layout = `<svelte:boundary><slot />{#snippet failed(e)}<h1>Something went wrong</h1>{/snippet}</svelte:boundary>`;
    expect(await singleH1({ 'src/routes/+layout.svelte': layout, 'src/routes/+page.svelte': `<h1>Page</h1>` })).toEqual(
      ['Heading hierarchy']
    );
  });

  const boundary = `<script>import Error from './Error.svelte'; let { children } = $props();</script>
<svelte:boundary>{@render children?.()}{#snippet failed(e)}<Error />{/snippet}</svelte:boundary>`;
  const wrapped = {
    'src/lib/ErrorBoundary.svelte': boundary,
    'src/lib/Error.svelte': `<h1>Something went wrong</h1>`,
    'src/routes/+page.svelte': `<h1>Page</h1>`
  };

  it("places a page passed to a component's <svelte:boundary> in the boundary's children arm", async () => {
    const layout = `<script>import ErrorBoundary from '$lib/ErrorBoundary.svelte'; let { children } = $props();</script>
<ErrorBoundary>{@render children()}</ErrorBoundary>`;
    expect(await singleH1({ ...wrapped, 'src/routes/+layout.svelte': layout })).toEqual(['Heading hierarchy']);
  });

  it('follows the hole through a snippet the layout passes to another component', async () => {
    const layout = `<script>import Shell from '$lib/Shell.svelte'; import ErrorBoundary from '$lib/ErrorBoundary.svelte'; let { children } = $props();</script>
<Shell>{#snippet main()}<ErrorBoundary>{@render children()}</ErrorBoundary>{/snippet}</Shell>`;
    const shell = `<script>let { main } = $props();</script><div>{@render main()}</div>`;
    expect(await singleH1({ ...wrapped, 'src/routes/+layout.svelte': layout, 'src/lib/Shell.svelte': shell })).toEqual([
      'Heading hierarchy'
    ]);
  });

  it('keeps a snippet prop in the arm the component renders it in, apart from its children', async () => {
    const layout = `<script>import Guard from '$lib/Guard.svelte'; import Off from '$lib/Off.svelte'; let { children } = $props();</script>
<Guard>{@render children()}{#snippet fallback()}<Off />{/snippet}</Guard>`;
    const guard = `<script>let { children, fallback } = $props();</script>{#if ok}{@render children()}{:else if fallback}{@render fallback()}{/if}`;
    const files = {
      'src/routes/+layout.svelte': layout,
      'src/lib/Guard.svelte': guard,
      'src/lib/Off.svelte': `<h1>Disabled</h1>`,
      'src/routes/+page.svelte': `<h1>Page</h1>`
    };
    expect(await singleH1(files)).toEqual(['Heading hierarchy']);
  });

  it('still adds up content passed to a component that renders it beside its own <h1>', async () => {
    const layout = `<script>import Card from '$lib/Card.svelte'; let { children } = $props();</script><Card>{@render children()}</Card>`;
    const card = `<script>let { children } = $props();</script><h1>Card</h1>{@render children()}`;
    const files = {
      'src/routes/+layout.svelte': layout,
      'src/lib/Card.svelte': card,
      'src/routes/+page.svelte': `<h1>Page</h1>`
    };
    expect(await singleH1(files)).toEqual(['Multiple <h1> (2); a single <h1> is the conventional signal']);
  });

  it('adds up content passed to a component it cannot follow, as before', async () => {
    const layout = `<script>import Boundary from 'some-package'; import Error from '$lib/Error.svelte'; let { children } = $props();</script>
<Boundary>{@render children()}</Boundary><Error />`;
    const files = { ...wrapped, 'src/routes/+layout.svelte': layout };
    expect(await singleH1(files)).toEqual(['Multiple <h1> (2); a single <h1> is the conventional signal']);
  });

  it("counts a snippet's <h1> in each {#if} arm that renders it, not where it is defined", async () => {
    const page = `{#if a}{@render hero()}{:else if b}<h1>Other</h1>{:else}{@render hero()}{/if}{#snippet hero()}<h1>Hero</h1>{/snippet}`;
    expect(await singleH1({ 'src/routes/+page.svelte': page })).toEqual(['Heading hierarchy']);
  });

  it('reads an <h1> in a one-arm {#if} as exclusive with the arms of an {:else} block its test rules out', async () => {
    const page = (other: string) =>
      `<header><div>{#if signedIn}<h1>Chats</h1>{#if unread}<button>Read</button>{/if}{/if}</div></header><div>{#if signedIn}<p>List</p>${other}{:else}<div><h1>Welcome</h1></div>{/if}</div>`;
    expect(await singleH1({ 'src/routes/+page.svelte': page('') })).toEqual(['Heading hierarchy']);
    expect(await singleH1({ 'src/routes/+page.svelte': page('<h1>List</h1>') })).toEqual([
      'Multiple <h1> (2); a single <h1> is the conventional signal'
    ]);
    // A test that leaves two arms open places the heading in neither.
    const several = `{#if !a && !b}<h1>Sign in</h1>{/if}{#if !c && !a && !b}<p>Form</p>{:else if a}<h1>Recover</h1>{:else if b}<p>First</p>{:else}<p>Code</p>{/if}`;
    expect(await singleH1({ 'src/routes/+page.svelte': several })).toEqual([
      'Multiple <h1> (2); a single <h1> is the conventional signal'
    ]);
  });

  describe('an {:else} block inside another block', () => {
    const two = ['Multiple <h1> (2); a single <h1> is the conventional signal'];
    const page = async (body: string, files: Record<string, string> = {}) =>
      singleH1({ 'src/routes/+page.svelte': body, ...files });
    const block = (open: string, close: string, first = '<p>x</p>') =>
      `${open}{#if a}${first}{:else}<h1>Out</h1>{/if}${close}`;

    it("reads an <h1> outside it as exclusive with the arm the <h1>'s test rules out", async () => {
      for (const [open, close] of [
        ['{#if show}', '{/if}'],
        ['{#if show}<div>{#if more}', '{/if}</div>{/if}'],
        ['{#await promise}', '{/await}']
      ]) {
        const inner = block(open!, close!);
        expect(await page(`{#if a}<h1>In</h1>{/if}${inner}`)).toEqual(['Heading hierarchy']);
        expect(await page(`${inner}{#if a}<h1>In</h1>{/if}`)).toEqual(['Heading hierarchy']);
        expect(await page(`{#if a}<h1>In</h1>{/if}<div>{#if !a}<h2>No</h2>{/if}</div>${inner}`)).toEqual([
          'Heading hierarchy'
        ]);
      }
    });

    it('reads an <h1> whose test leaves one arm of the outer block and one of the inner', async () => {
      const both = '{#if a}{#if c}<p>x</p>{:else}<h1>B</h1>{/if}{:else}<h1>C</h1>{/if}';
      const outside = '{#if a && c}<h1>D</h1>{/if}';
      expect(await page(both + outside)).toEqual(['Heading hierarchy']);
      expect(await page(`{#if show}${both}{/if}${outside}`)).toEqual(['Heading hierarchy']);
      expect(await page(`${both}{#if b}<p>x</p>{:else}${outside}{/if}`)).toEqual(['Heading hierarchy']);
      expect(await page(`${both}{#if a}<h1>D</h1>{/if}`)).toEqual(two);
    });

    it('still counts an <h1> outside it with the arm that renders beside it', async () => {
      expect(await page(`{#if a}<h1>In</h1>{/if}${block('{#if show}', '{/if}', '<h1>A</h1>')}`)).toEqual(two);
      expect(await page(`{#if b}<h1>In</h1>{/if}${block('{#if show}', '{/if}')}`)).toEqual(two);
      // `!show || a` holds with `a` false whenever the outer block is closed, so it selects no arm.
      expect(await page(`{#if !show || a}<h1>In</h1>{/if}${block('{#if show}', '{/if}', '<h1>A</h1>')}`)).toEqual(two);
    });

    it('keeps its own arms exclusive beside a heading outside it', async () => {
      const arms = block('{#if show}', '{/if}', '<h1>A</h1>');
      expect(await page(`{#if a}<h2>In</h2>{/if}${arms}`)).toEqual(['Heading hierarchy']);
    });

    it('keeps an <h1> outside it on a route that closes the outer block', async () => {
      const body = '{#if !show || a}<h1>In</h1>{/if}{#if show}{#if a}<p>x</p>{:else}<h1>Out</h1>{/if}{/if}';
      const card = `<script>let { show = false, a = false } = $props();</script>${body}`;
      const use = `<script>import Card from '$lib/Card.svelte';</script><Card show={false} a={false} />`;
      expect(await page(use, { 'src/lib/Card.svelte': card })).toEqual(['Heading hierarchy']);
      const flags = `<script>import { show, a } from '$lib/flags';</script>${body}`;
      expect(
        await page(flags, { 'src/lib/flags.ts': 'export const show = false;\nexport const a = false;\n' })
      ).toEqual(['Heading hierarchy']);
    });

    it('does not compare a heading in the arm ruled out with one outside it', async () => {
      const files = {
        'src/routes/+page.svelte': `<h1>T</h1><h2>U</h2>{#if a}<h1>In</h1>{/if}{#if show}{#if a}<p>x</p>{:else}<h3>Out</h3>{/if}{/if}`
      };
      const { headings } = await collectRoutes(createMemoryRuntime(files), '');
      const rs = await seoHeadingLevelSkip.check({
        heads: [],
        headings,
        project: defaultProject,
        config: defaultConfig
      });
      expect(rs.map((r) => r.message)).toEqual(['Heading order']);
    });
  });

  it('reads the headings of a markdown module rendered as a component', async () => {
    const skips = async (files: Record<string, string>) => {
      const { headings } = await collectRoutes(createMemoryRuntime(files), '');
      const rs = await seoHeadingLevelSkip.check({
        heads: [],
        headings,
        project: defaultProject,
        config: defaultConfig
      });
      return rs.map((r) => r.message);
    };
    const essay = '---\ntitle: Essay\n---\n\nIntro.\n\n```md\n# not a heading\n```\n\n## Part one\n\nText.\n';
    const page = (script: string, use: string) =>
      `<script>import En from './en.md'; import Sv from './sv.md'; ${script}</script><h1>Essay</h1><div>${use}</div><div><h3>Reference</h3></div>`;
    const files = (sv: string, script: string, use: string) => ({
      'src/routes/en.md': essay,
      'src/routes/sv.md': sv,
      'src/routes/+page.svelte': page(script, use)
    });
    expect(await skips(files(essay, '', '<En />'))).toEqual(['Heading order']);
    expect(
      await skips(files(essay, 'let sv = $state(false); let Content = $derived(sv ? Sv : En);', '<Content />'))
    ).toEqual(['Heading order']);
    expect(
      await skips(
        files(essay, 'export let sv = false; $: Content = sv ? Sv : En;', '<svelte:component this={Content} />')
      )
    ).toEqual(['Heading order']);
    // A `let` the script overrides may hold another component, so it is not followed.
    expect(
      await skips(
        files(
          essay,
          'let sv = $state(false); let Content = $derived(sv ? Sv : En); const reset = () => { Content = En; };',
          '<Content />'
        )
      )
    ).toEqual(['Heading level skipped (<h1> to <h3>)']);
    // A fence line with an info string inside a fenced block is code, not its end.
    const fenced = '```md\n## In code\n```js\n## Still code\n```\n';
    expect(await skips(files(fenced, '', '<Sv />'))).toEqual(['Heading level skipped (<h1> to <h3>)']);
    // One alternative without a heading leaves the <h3> after the <h1>.
    expect(
      await skips(
        files('No headings.\n', 'let sv = $state(false); let Content = $derived(sv ? Sv : En);', '<Content />')
      )
    ).toEqual(['Heading level skipped (<h1> to <h3>)']);
  });

  it('composes each use of a name with what it means there, not with a tag of that name elsewhere', async () => {
    const files = {
      'src/lib/Panel.svelte': '<script>let { open } = $props();</script>{#if open}<div id="panel">p</div>{/if}',
      'src/lib/Plain.svelte': '<p>plain</p>',
      'src/routes/+page.svelte':
        "<script>import C from '$lib/Plain.svelte'; import Panel from '$lib/Panel.svelte';</script>" +
        '<C open />{#if x}{const C = Panel}<C />{/if}<a href="#panel">p</a>'
    };
    const { a11y } = await collectRoutes(createMemoryRuntime(files), '');
    expect(a11y.find((a) => a.route === '/')!.ids.panel).toBeUndefined();
  });

  it('follows a heading with the one arm of an earlier {:else} block its own conditions select', async () => {
    const page = `<script>import Title from '$lib/Title.svelte';</script><h1>Rule</h1>{#if !rule}<p>None</p>{:else}<Title />{/if}{#if open && rule}<h3>Save</h3>{/if}`;
    const files = { 'src/lib/Title.svelte': '<h2>Schedule</h2>', 'src/routes/+page.svelte': page };
    const { headings } = await collectRoutes(createMemoryRuntime(files), '');
    const rs = await seoHeadingLevelSkip.check({ heads: [], headings, project: defaultProject, config: defaultConfig });
    expect(rs.map((r) => r.message)).toEqual(['Heading order']);
  });

  it("decides a layout's own {#if} by the route's path, route id, a regex test or a template", async () => {
    const layout = `<script>import { page } from '$app/state'; let { children, data } = $props(); const base = $derived(\`/c/\${data.slug}\`); const onIndex = $derived(page.url.pathname === base); const shell = $derived(!['/c/[slug]/admin'].includes(page.route.id ?? '') && !/\\/c\\/x\\//.test(page.url.pathname));</script>{#if !onIndex}<h1>Conference</h1>{/if}{#if shell}<nav id="shell">n</nav>{/if}{@render children()}`;
    const { headings, a11y } = await collectRoutes(
      createMemoryRuntime({
        'src/routes/c/[slug]/+layout.svelte': layout,
        'src/routes/c/[slug]/+page.svelte': '<h1>Home</h1>',
        'src/routes/c/[slug]/admin/+page.svelte': '<nav id="shell">admin</nav><p>a</p>'
      }),
      ''
    );
    expect(headings.find((h) => h.route === '/c/[slug]')!.headings.map((h) => h.level)).toEqual([1]);
    expect(a11y.find((a) => a.route === '/c/[slug]/admin')!.ids.shell).toHaveLength(1);
  });

  it('counts no heading for a title that is blank once trimmed, or given by a call that is not a translation call', async () => {
    const card = `<script>let { title, children } = $props(); const shown = $derived(title?.trim() ?? '');</script>{#if shown}<h2>{shown}</h2>{/if}{@render children?.()}`;
    const skipOf = async (use: string) => {
      const page = `<script>import Card from '$lib/Card.svelte'; import { format } from '$lib/fmt';</script><h1>Crew</h1>${use}`;
      const files = {
        'src/lib/Card.svelte': card,
        'src/lib/fmt.ts': 'export const format = (s) => s;',
        'src/routes/+page.svelte': page
      };
      const { headings } = await collectRoutes(createMemoryRuntime(files), '');
      return (
        await seoHeadingLevelSkip.check({ heads: [], headings, project: defaultProject, config: defaultConfig })
      ).map((r) => r.message);
    };
    expect(await skipOf(`<Card title="   "><h3>Split</h3></Card>`)).toEqual(['Heading level skipped (<h1> to <h3>)']);
    expect(await skipOf(`<Card title={format('Receipts')}><h3>Split</h3></Card>`)).toEqual([
      'Heading level skipped (<h1> to <h3>)'
    ]);
  });

  it('decides route-tested blocks one by one, not as arms of one block', async () => {
    const layout = `<script>import { page } from '$app/state'; let { children } = $props();</script>{#if page.route.id === '/a'}<h1>A</h1>{/if}{#if page.route.id === '/b'}<h1>B</h1>{/if}{@render children()}`;
    const files = { 'src/routes/+layout.svelte': layout, 'src/routes/c/+page.svelte': '<h1>C</h1>' };
    const { headings } = await collectRoutes(createMemoryRuntime(files), '');
    expect(headings.find((h) => h.route === '/c')!.headings.map((h) => h.level)).toEqual([1]);
  });

  it('decides a .some over a constant list of paths, and leaves one over a list the file changes undecided', async () => {
    const counts = async (extra: string) => {
      const layout = `<script>import { page } from '$app/state'; let { children } = $props(); const BARE = ['/a'];${extra}</script>{#if BARE.some((r) => page.url.pathname.startsWith(r))}{@render children()}{:else}<h1>Shell</h1>{@render children()}{/if}`;
      const files = { 'src/routes/+layout.svelte': layout, 'src/routes/a/+page.svelte': '<h1>A</h1>' };
      const { headings } = await collectRoutes(createMemoryRuntime(files), '');
      return headings.find((h) => h.route === '/a')!.headings.length;
    };
    expect(await counts('')).toBe(1);
    expect(await counts(" BARE.push('/b');")).toBeGreaterThan(1);
  });

  it('decides .has on a constant Set of route ids, and leaves one the file changes undecided', async () => {
    const counts = async (extra: string, cast = '') => {
      const layout = `<script lang="ts">import { page } from '$app/state'; let { children } = $props(); const FULL = new Set(['/', '/play/[id]'])${cast};${extra} const full = $derived(FULL.has(page.route.id ?? ''));</script>{#if full}{@render children()}{:else}<h1>Shell</h1>{@render children()}{/if}`;
      const files = { 'src/routes/+layout.svelte': layout, 'src/routes/play/[id]/+page.svelte': '<h1>Board</h1>' };
      const { headings } = await collectRoutes(createMemoryRuntime(files), '');
      return headings.find((h) => h.route === '/play/[id]')!.headings.length;
    };
    expect(await counts('')).toBe(1);
    expect(await counts(" FULL.add('/x');")).toBeGreaterThan(1);
    expect(await counts('', ' as ReadonlySet<string>')).toBe(1);
  });

  it('decides startsWith, endsWith and includes on the route id, through ?. and ?? false', async () => {
    const counts = async (test: string, route = '/admin/users') => {
      const layout = `<script lang="ts">import { page } from '$app/state'; let { children } = $props(); const own = $derived(${test});</script>{#if own}{@render children()}{:else}<h1>Site</h1>{@render children()}{/if}`;
      const files = {
        'src/routes/+layout.svelte': layout,
        'src/routes/admin/users/+page.svelte': '<h1>Users</h1>',
        'src/routes/(shop)/cart/+page.svelte': '<h1>Cart</h1>'
      };
      const { headings } = await collectRoutes(createMemoryRuntime(files), '');
      return headings.find((h) => h.route === route)!.headings.length;
    };
    expect(await counts("page.route.id?.startsWith('/admin') ?? false")).toBe(1);
    expect(await counts("page.route.id?.endsWith('/users') ?? false")).toBe(1);
    expect(await counts("(page.route.id ?? '').includes('/admin/')")).toBe(1);
    expect(await counts("page.route.id?.startsWith('/cart') ?? false", '/cart')).toBeGreaterThan(1);
    expect(await counts("page.route.id?.startsWith('/(shop)') ?? false", '/cart')).toBe(1);
  });

  it('reads a trimmed $derived of a prop, and a translation call passed to it, as deciding its arm', async () => {
    const card = `<script>let { title, children } = $props(); const shown = $derived(title?.trim() ?? '');</script>{#if shown}<h2>{shown}</h2>{/if}{@render children?.()}`;
    const page = `<script>import Card from '$lib/Card.svelte'; import { t } from '$lib/i18n';</script><h1>Crew</h1><Card title={t('Receipts')}><h3>Split</h3></Card>`;
    const files = {
      'src/lib/Card.svelte': card,
      'src/lib/i18n.ts': 'export const t = (s) => s;',
      'src/routes/+page.svelte': page
    };
    const { headings } = await collectRoutes(createMemoryRuntime(files), '');
    const rs = await seoHeadingLevelSkip.check({ heads: [], headings, project: defaultProject, config: defaultConfig });
    expect(rs.map((r) => r.message)).toEqual(['Heading order']);
  });

  it('reads a translation or message function by the name it is imported under', async () => {
    const card = `<script>let { title, children } = $props();</script>{#if title}<h2>{title}</h2>{:else}<b id="x">x</b>{/if}{@render children?.()}`;
    const read = async (imported: string, title: string) => {
      const page = `<script>import Card from '$lib/Card.svelte'; import ${imported} from '$lib/i18n';</script><h1>Crew</h1><i id="x">y</i><Card title={${title}}><h3>Split</h3></Card>`;
      const files = { 'src/lib/Card.svelte': card, 'src/routes/+page.svelte': page };
      const { headings, a11y } = await collectRoutes(createMemoryRuntime(files), '');
      const rs = await seoHeadingLevelSkip.check({
        heads: [],
        headings,
        project: defaultProject,
        config: defaultConfig
      });
      return { skips: rs.some((r) => r.message !== 'Heading order'), ids: a11y[0]!.ids.x!.length };
    };
    const decided = { skips: false, ids: 1 };
    expect(await read('{ t as tr }', "tr('Receipts')")).toEqual(decided);
    expect(await read('{ _ as msg }', "$msg('Receipts')")).toEqual(decided);
    expect(await read('{ m as messages }', 'messages.receipts()')).toEqual(decided);
    expect(await read('{ i18nText as t }', "t('Receipts')")).toEqual(decided);
    const undecided = { skips: true, ids: 2 };
    expect(await read('{ label as tr }', "tr('Receipts')")).toEqual(undecided);
    expect(await read('{ t as tr }', "other('Receipts')")).toEqual(undecided);
    expect(await read('{ t as tr }', "tr('')")).toEqual(undecided);
  });

  it('reads a renamed function in the file that writes the call, not where a component passes it on', async () => {
    const card = `<script>let { title } = $props();</script>{#if title}<h2>{title}</h2>{:else}<h1>Untitled</h1>{/if}`;
    const importCard = `import Card from '$lib/Card.svelte';`;
    const count = async (script: string, body: string, wrapper = '') =>
      singleH1({
        'src/lib/Card.svelte': card,
        'src/lib/Wrapper.svelte': `<script>${importCard} ${wrapper} let { title } = $props();</script><Card {title} />`,
        'src/lib/Slotted.svelte': `<slot tr={() => ''} />`,
        'src/routes/+page.svelte': `<script>import Wrapper from '$lib/Wrapper.svelte'; import Slotted from '$lib/Slotted.svelte'; ${importCard} ${script}</script><h1>Crew</h1>${body}`
      });
    const renamed = `import { t as tr } from '$lib/i18n';`;
    const decided = ['Heading hierarchy'];
    const undecided = ['Multiple <h1> (2); a single <h1> is the conventional signal'];
    expect(await count(renamed, `<Card title={tr('Split')} />`)).toEqual(decided);
    expect(await count(renamed, `<Wrapper title={tr('Split')} />`)).toEqual(decided);
    expect(await count(`const tr = () => '';`, `<Wrapper title={tr('Split')} />`, renamed)).toEqual(undecided);
    for (const [open, close] of [
      [`{#if ready}{@const tr = () => ''}`, '{/if}'],
      ['{#each labels as tr}', '{/each}'],
      ['{#snippet row(tr)}', '{/snippet}{@render row(label)}'],
      ['<Slotted let:tr>', '</Slotted>'],
      ['<Slotted let:row={{ cells: { tr } }}>', '</Slotted>']
    ])
      expect(await count(renamed, `${open}<Card title={tr('Split')} />${close}`)).toEqual(undecided);
    const elsewhere = `{#each labels as tr}<p>{tr}</p>{/each}`;
    expect(await count(renamed, `${elsewhere}<Card title={tr('Split')} />`)).toEqual(decided);
  });

  it('reads a message function passed to a prop as non-empty text, and a call on anything else as undecided', async () => {
    const skips = async (title: string) => {
      const panel = `<script>let { title, children } = $props();</script>{#if title}<h2>{title}</h2>{/if}{@render children?.()}`;
      const page = `<script>import Panel from '$lib/Panel.svelte';</script><h1>Items</h1><Panel title={${title}}><h3>Held</h3></Panel>`;
      const files = { 'src/lib/Panel.svelte': panel, 'src/routes/+page.svelte': page };
      const { headings } = await collectRoutes(createMemoryRuntime(files), '');
      const rs = await seoHeadingLevelSkip.check({
        heads: [],
        headings,
        project: defaultProject,
        config: defaultConfig
      });
      return rs.some((r) => r.message !== 'Heading order');
    };
    expect(await skips('m.heldItems()')).toBe(false);
    expect(await skips('m.bag.title({ count: 2 })')).toBe(false);
    expect(await skips('label.get()')).toBe(true);
  });

  it("reads bits-ui's dialog title as an ARIA heading that renders only with the dialog", async () => {
    const skips = async (body: string, source = 'bits-ui') => {
      const page = `<script>import { Dialog } from '${source}';</script>${body}`;
      const { headings } = await collectRoutes(createMemoryRuntime({ 'src/routes/+page.svelte': page }), '');
      const rs = await seoHeadingLevelSkip.check({
        heads: [],
        headings,
        project: defaultProject,
        config: defaultConfig
      });
      return rs.filter((r) => r.message !== 'Heading order').length;
    };
    const dialog = (title: string, inside = '') =>
      `<Dialog.Root><Dialog.Content>${title}${inside}</Dialog.Content></Dialog.Root>`;
    const title = '<Dialog.Title>Edit</Dialog.Title>';

    expect(await skips(`<h1>T</h1>${dialog(title, '<h3>Part</h3>')}`)).toBe(0);
    expect(await skips(`<h1>T</h1>${dialog(title, '<h4>Part</h4>')}`)).toBe(1);
    expect(await skips(`<h1>T</h1>${dialog('<Dialog.Title level={3}>Edit</Dialog.Title>', '<h4>Part</h4>')}`)).toBe(0);
    expect(await skips(`<h1>T</h1>${dialog('<Dialog.Title level={3}>Edit</Dialog.Title>', '<h5>Part</h5>')}`)).toBe(1);
    expect(await skips(`<h1>T</h1>${dialog('<Dialog.Title level="3">Edit</Dialog.Title>', '<h4>Part</h4>')}`)).toBe(0);
    expect(await skips(`<h1>T</h1>${dialog('<Dialog.Title {level}>Edit</Dialog.Title>', '<h5>Part</h5>')}`)).toBe(0);

    expect(await skips(`<h1>T</h1>${dialog(title)}<h3>Part</h3>`)).toBe(1);
    expect(await skips(`<h1>T</h1><h2>A</h2><h3>B</h3>${dialog(title)}<h4>Part</h4>`)).toBe(0);

    expect(await skips(`<h1>T</h1>${dialog(title, '<h3>Part</h3>')}`, '$lib/dialog')).toBe(1);
    expect(
      await skips(
        `{#snippet x(Dialog)}<h1>T</h1><Dialog.Title>Edit</Dialog.Title><h3>Part</h3>{/snippet}{@render x(d)}`
      )
    ).toBe(1);
  });

  it("reads bits-ui's dialog title through a component that wraps it", async () => {
    const skips = async (body: string) => {
      const files = {
        'src/lib/DialogTitle.svelte': `<script>import { Dialog as Primitive } from 'bits-ui'; let { children } = $props();</script><Primitive.Title>{@render children?.()}</Primitive.Title>`,
        'src/routes/+page.svelte': `<script>import DialogTitle from '$lib/DialogTitle.svelte'; let open = $state(false);</script><h1>T</h1>${body}`
      };
      const { headings } = await collectRoutes(createMemoryRuntime(files), '');
      const rs = await seoHeadingLevelSkip.check({
        heads: [],
        headings,
        project: defaultProject,
        config: defaultConfig
      });
      return rs.filter((r) => r.message !== 'Heading order').length;
    };
    expect(await skips('{#if open}<DialogTitle>Edit</DialogTitle><h3>Part</h3>{/if}')).toBe(0);
    expect(await skips('{#if open}<DialogTitle>Edit</DialogTitle>{/if}<h3>Part</h3>')).toBe(1);
  });

  it('places a heading of a snippet rendered from inside another snippet at that inner render', async () => {
    const page = `<h1>Workflow</h1><h2>Queue</h2>{#snippet inner()}<h4>Assigned</h4>{/snippet}{#snippet card()}<h3>Assign</h3>{@render inner()}{/snippet}{@render card()}`;
    const { headings } = await collectRoutes(createMemoryRuntime({ 'src/routes/+page.svelte': page }), '');
    const rs = await seoHeadingLevelSkip.check({ heads: [], headings, project: defaultProject, config: defaultConfig });
    expect(rs.filter((r) => r.message !== 'Heading order')).toEqual([]);
  });

  it('decides a prop passed a ternary of two literals when both arms decide it alike', async () => {
    const skips = async (title: string) => {
      const modal = `<script>let { title, children } = $props();</script>{#if title}<h2>{title}</h2>{/if}{@render children?.()}`;
      const page = `<script>import Modal from '$lib/Modal.svelte'; let editing = $state(false);</script><h1>Orders</h1><Modal title={${title}}><h3>Item</h3></Modal>`;
      const files = { 'src/lib/Modal.svelte': modal, 'src/routes/+page.svelte': page };
      const { headings } = await collectRoutes(createMemoryRuntime(files), '');
      const rs = await seoHeadingLevelSkip.check({
        heads: [],
        headings,
        project: defaultProject,
        config: defaultConfig
      });
      return rs.filter((r) => r.message !== 'Heading order').length;
    };
    expect(await skips("editing ? 'Edit' : 'New'")).toBe(0);
    expect(await skips("editing ? 'Edit' : ''")).toBe(1);
  });

  it('keeps a heading before a later heading the selected arm does not reach', async () => {
    const page = `<script>import Title from '$lib/Title.svelte';</script><h1>T</h1>{#if flag}<Title />{#if flag}<p>a</p>{:else}<p>b</p>{/if}{#each items as item}<h3>{item}</h3>{/each}{/if}`;
    const files = { 'src/lib/Title.svelte': '<h2>Schedule</h2>', 'src/routes/+page.svelte': page };
    const { headings } = await collectRoutes(createMemoryRuntime(files), '');
    const rs = await seoHeadingLevelSkip.check({ heads: [], headings, project: defaultProject, config: defaultConfig });
    expect(rs.map((r) => r.message)).toEqual(['Heading order']);
  });

  it('keeps arms exclusive when a heading also sits under an earlier {:else} block', async () => {
    const page = `{#if org}<p>Seo</p>{:else}<p>Fallback</p>{/if}{#if loading}<p>…</p>{:else if error}<h1>Error</h1>{:else if org}<h1>Org</h1>{/if}`;
    expect(await singleH1({ 'src/routes/+page.svelte': page })).toEqual(['Heading hierarchy']);
  });

  it('places the page inside the layout arm that renders {@render children()}', async () => {
    const layout = `{#if user}{@render children()}{:else}<h1>Sign in</h1>{/if}`;
    const files = { 'src/routes/+layout.svelte': layout, 'src/routes/+page.svelte': `<h3>Card</h3>` };
    const { headings } = await collectRoutes(createMemoryRuntime(files), '');
    const rs = await seoHeadingLevelSkip.check({ heads: [], headings, project: defaultProject, config: defaultConfig });
    expect(rs.map((r) => r.message)).toEqual(['Heading order']);
  });
});

describe('collectRoutes JSON-LD additivity (issue #443)', () => {
  it('keeps both application/ld+json scripts in one <svelte:head>, each feeding seo/json-ld-validity separately', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<svelte:head>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Site","url":"https://example.com"}</script>
  <script type="application/ld+json">{not valid json}</script>
</svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    expect(head!.tags.filter((t) => t.kind === 'jsonld')).toHaveLength(2);

    const results = await seoJsonLdValidity.check({ heads: [head!], project: defaultProject, config: defaultConfig });
    expect(results).toHaveLength(2);
    expect(results.filter((r) => r.detection.presence === 'own')).toHaveLength(1); // the valid WebSite document
    const finding = results.find((r) => r.detection.presence === 'none');
    expect(finding?.message).toBe('JSON-LD is not valid JSON');
  });

  it('keeps a layout jsonld tag (inherited) alongside a page jsonld tag (own)', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': `<svelte:head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script></svelte:head>`,
      'src/routes/+page.svelte': `<svelte:head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Hi"}</script></svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    const jsonldOnHead = head!.tags.filter((t) => t.kind === 'jsonld');
    expect(jsonldOnHead).toHaveLength(2);
    expect(jsonldOnHead.find((t) => t.file === 'src/routes/+layout.svelte')?.presence).toBe('inherited');
    expect(jsonldOnHead.find((t) => t.file === 'src/routes/+page.svelte')?.presence).toBe('own');
  });

  it('keeps a $lib component jsonld tag alongside the page own jsonld tag', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<script>import Seo from '$lib/Seo.svelte';</script><Seo /><svelte:head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Hi"}</script></svelte:head>`,
      'src/lib/Seo.svelte': `<svelte:head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script></svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    expect(head!.tags.filter((t) => t.kind === 'jsonld')).toHaveLength(2);
  });

  it('still overrides the layout <title> with the page <title> (composed-path regression pin)', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': `<svelte:head><title>Layout title</title></svelte:head>`,
      'src/routes/+page.svelte': `<svelte:head><title>Page title</title></svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    expect(titleDetection(head!)).toEqual({ presence: 'own', value: 'static' });
    expect(head!.tags.filter((t) => t.kind === 'title')).toHaveLength(1);
  });

  it('overrides a layout rel="canonical" with a page rel="Canonical" (rel is case-insensitive)', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': `<svelte:head><link rel="canonical" href="https://example.com/layout" /></svelte:head>`,
      'src/routes/+page.svelte': `<svelte:head><link rel="Canonical" href="https://example.com/page" /></svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    const canonicals = head!.tags.filter((t) => t.kind === 'link' && t.rel === 'canonical');
    expect(canonicals).toHaveLength(1);
    expect(canonicals[0]!.presence).toBe('own');
    expect(canonicals[0]!.href).toBe('https://example.com/page');
  });

  it('overrides a layout canonical with a page link whose rel lists canonical among other keywords', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': `<svelte:head><link rel="canonical" href="https://example.com/layout" /></svelte:head>`,
      'src/routes/+page.svelte': `<svelte:head><link rel="alternate canonical" href="https://example.com/page" /></svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    const canonicals = head!.tags.filter((t) => t.kind === 'link' && t.rel?.split(' ').includes('canonical'));
    expect(canonicals.map((t) => [t.presence, t.href])).toEqual([['own', 'https://example.com/page']]);
  });

  it('attributes a broken layout jsonld finding to the layout file, not the page', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': `<svelte:head><script type="application/ld+json">{not valid json}</script></svelte:head>`,
      'src/routes/+page.svelte': `<svelte:head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Hi"}</script></svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    const results = await seoJsonLdValidity.check({ heads: [head!], project: defaultProject, config: defaultConfig });
    const finding = results.find((r) => r.message === 'JSON-LD is not valid JSON');
    expect(finding?.location).toBe('src/routes/+layout.svelte');
  });
});

describe('collectRoutes <link> additivity', () => {
  const links = (head: ResolvedHead, rel: string) => head.tags.filter((t) => t.kind === 'link' && t.rel === rel);

  it('keeps two <link rel="preload"> with different `as` in one <svelte:head>', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<svelte:head>
  <link rel="preload" href="/font.woff2" as="font" crossorigin />
  <link rel="preload" href="/app.css" as="style" />
</svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    expect(links(head!, 'preload').map((t) => t.as)).toEqual(['font', 'style']);
  });

  it('keeps both Google Fonts preconnects so performance/preconnect reports no missing origin', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<svelte:head>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />
  <link rel="preload" href="https://fonts.gstatic.com/s/inter.woff2" as="font" crossorigin />
</svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    expect(links(head!, 'preconnect')).toHaveLength(2);
    const results = await performancePreconnect.check({
      heads: [head!],
      project: defaultProject,
      config: defaultConfig
    });
    expect(results.map((r) => r.message)).toEqual(['Third-party origins are preconnected']);
  });

  it('keeps every hreflang alternate so seo/hreflang sees the full set', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<svelte:head>
  <link rel="alternate" hreflang="en" href="https://example.com/en" />
  <link rel="alternate" hreflang="ja" href="https://example.com/ja" />
</svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    expect(links(head!, 'alternate').map((t) => t.hreflang)).toEqual(['en', 'ja']);
    const results = await seoHreflang.check({ heads: [head!], project: defaultProject, config: defaultConfig });
    expect(results.map((r) => r.message)).toEqual(['Multiple hreflang alternates with no x-default declared']);
  });

  it('keeps a layout preload (inherited) alongside a page preload (own)', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': `<svelte:head><link rel="preload" href="/font.woff2" as="font" crossorigin /></svelte:head>`,
      'src/routes/+page.svelte': `<svelte:head><link rel="preload" href="/hero.jpg" as="image" /></svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    const preloads = links(head!, 'preload');
    expect(preloads).toHaveLength(2);
    expect(preloads.find((t) => t.file === 'src/routes/+layout.svelte')?.presence).toBe('inherited');
    expect(preloads.find((t) => t.file === 'src/routes/+page.svelte')?.presence).toBe('own');
  });
});

describe('collectRoutes <script src> additivity', () => {
  const scripts = (head: ResolvedHead) => head.tags.filter((t) => t.kind === 'script');

  it('keeps a layout blocking script alongside the page copy of the same src with defer', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+layout.svelte': `<svelte:head><script src="https://cdn.example/x.js"></script></svelte:head>`,
      'src/routes/+page.svelte': `<svelte:head><script src="https://cdn.example/x.js" defer></script></svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    expect(scripts(head!).map((t) => [t.file, t.presence, t.blocking ?? false])).toEqual([
      ['src/routes/+layout.svelte', 'inherited', true],
      ['src/routes/+page.svelte', 'own', false]
    ]);
    const results = await performanceRenderBlockingScript.check({
      heads: [head!],
      project: defaultProject,
      config: defaultConfig
    });
    expect(results.map((r) => [r.message, r.location])).toEqual([
      ['Render-blocking <script> (https://cdn.example/x.js) in <head>', 'src/routes/+layout.svelte']
    ]);
  });

  it('keeps two same-src scripts in one <svelte:head>', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<svelte:head>
  <script src="/a.js"></script>
  <script src="/a.js" async></script>
</svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    expect(scripts(head!).map((t) => t.blocking ?? false)).toEqual([true, false]);
  });

  it('models only literal src: dynamic src={expr} scripts produce no script tag', async () => {
    const rt = createMemoryRuntime({
      'src/routes/+page.svelte': `<script>let a = '/a.js'; let b = '/b.js';</script>
<svelte:head><script src={a}></script><script src={b}></script></svelte:head>`
    });
    const [head] = await collectHeads(rt, '');
    expect(scripts(head!)).toEqual([]);
  });
});

describe('SourceHeadProvider real fixtures (component detection)', () => {
  it('resolves component-based titles across the project', async () => {
    const rt = createNodeRuntime();
    const heads = await collectHeads(rt, fixtureDir, defaultConfig);
    const byRoute = new Map(heads.map((h) => [h.route, h]));

    expect(titleDetection(byRoute.get('/smt')!)).toEqual({ presence: 'own', value: 'dynamic' });
    expect(titleDetection(byRoute.get('/smt-spread')!)).toEqual({ presence: 'own', value: 'dynamic' });
    expect(titleDetection(byRoute.get('/wrapper')!)).toEqual({ presence: 'own', value: 'dynamic' });
    // /none and /widget have no meta source -> still none.
    expect(titleDetection(byRoute.get('/none')!)).toEqual({ presence: 'none', value: 'absent' });
  });
});

describe('collectRoutes a11y composition', () => {
  const a11yOf = async (files: Record<string, string>, appHtmlIds?: { id: string; line: number }[]) =>
    (await collectRoutes(createMemoryRuntime(files), '', undefined, undefined, undefined, appHtmlIds)).a11y.find(
      (a) => a.route === '/'
    )!;

  it('counts a layout <main> and a page <main> as two representatives', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<main><slot /></main>`,
      'src/routes/+page.svelte': `<main>page</main>`
    });
    expect(a11y.landmarks.main).toEqual([
      { file: 'src/routes/+layout.svelte', line: 1 },
      { file: 'src/routes/+page.svelte', line: 1 }
    ]);
    expect(a11y.fullyResolved).toBe(true);
  });

  it('maps <aside> per HTML-AAM: complementary in body/main, demoted unnamed in sectioning content', async () => {
    const nested = async (page: string) =>
      (
        await a11yOf({ 'src/routes/+layout.svelte': `<main><slot /></main>`, 'src/routes/+page.svelte': page })
      ).nestedLandmarks.map((n) => n.kind);
    // Depth inside the page does not matter: an <aside> is a landmark wherever it sits, unlike
    // <header>/<footer>, whose landmark-ness depends on sectioning ancestry.
    expect(await nested('<aside>Related</aside>')).toEqual(['complementary']);
    expect(await nested('<div><aside>Related</aside></div>')).toEqual(['complementary']);
    expect(await nested('<article><aside>unnamed</aside></article>')).toEqual([]);
    expect(await nested('<article><aside aria-label="Notes">n</aside></article>')).toEqual(['complementary']);
    // An empty or whitespace-only label names nothing; an expression's value is unknowable.
    expect(await nested('<article><aside aria-label="">e</aside></article>')).toEqual([]);
    expect(await nested('<article><aside aria-labelledby="   ">w</aside></article>')).toEqual([]);
    expect(await nested('<article><aside aria-label={n}>d</aside></article>')).toEqual(['complementary']);
  });

  it('composes a metaComponents-declared component that is still resolvable (declaration is not an override)', async () => {
    const files = {
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte';</script><A />`,
      'src/lib/A.svelte': `<main>a</main>`
    };
    const a11y = (
      await collectRoutes(createMemoryRuntime(files), '', defineConfig({ metaComponents: ['A'] }))
    ).a11y.find((a) => a.route === '/')!;
    expect(a11y.landmarks.main).toEqual([{ file: 'src/lib/A.svelte', line: 1 }]);
    expect(a11y.fullyResolved).toBe(true);
  });

  it('takes the max across exclusive branches, including across components', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte';import B from '$lib/B.svelte';</script>{#if x}<A />{:else}<B />{/if}`,
      'src/lib/A.svelte': `<main>a</main>`,
      'src/lib/B.svelte': `<main>b</main>`
    });
    expect(a11y.landmarks.main).toEqual([{ file: 'src/lib/A.svelte', line: 1 }]);
  });

  it('composes a component reached through a barrel or a namespace import, keeping the world closed', async () => {
    for (const script of [`import { A } from '$lib';`, `import * as Ui from '$lib';`]) {
      const tag = script.includes('*') ? 'Ui.A' : 'A';
      const a11y = await a11yOf({
        'src/routes/+page.svelte': `<script>${script}</script><${tag} />`,
        'src/lib/index.ts': `export { default as A } from './A.svelte';`,
        'src/lib/A.svelte': `<main id="m">a</main>`
      });
      expect(a11y.landmarks.main).toEqual([{ file: 'src/lib/A.svelte', line: 1 }]);
      expect(a11y.fullyResolved).toBe(true);
    }
  });

  it('composes the candidates of a runtime-chosen component as exclusive arms', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte';import B from '$lib/B.svelte';const C = $derived(x ? A : B);</script><C />`,
      'src/lib/A.svelte': `<main>a</main>`,
      'src/lib/B.svelte': `<main>b</main>`
    });
    expect(a11y.landmarks.main).toEqual([{ file: 'src/lib/A.svelte', line: 1 }]);
    expect(a11y.fullyResolved).toBe(true);
  });

  it('keeps the conditionals of two components apart instead of folding them as one block', async () => {
    // Both <main>s render together; they are exclusive only if the two files' block
    // numbering is allowed to collide (A's branch 0 vs B's branch 1 of "group 0").
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import A from '$lib/A.svelte';import B from '$lib/B.svelte';</script><A /><B />`,
      'src/lib/A.svelte': `{#if x}<main>a</main>{/if}`,
      'src/lib/B.svelte': `{#if x}<span>b</span>{:else}<main>b</main>{/if}`
    });
    expect(a11y.landmarks.main).toHaveLength(2);
  });

  it('places content a layout passes a component in the arm the component renders it in', async () => {
    const shell = (arms: string) => ({
      'src/routes/+layout.svelte': `<script>import Shell from '$lib/Shell.svelte'; let { children } = $props();</script><Shell>{@render children()}</Shell>`,
      'src/routes/+page.svelte': '<main id="m">page</main>',
      'src/lib/Shell.svelte': `<script>let { children } = $props();</script>${arms}`
    });
    const apart = await a11yOf(shell('{#if !ready}<main id="m">Loading</main>{:else}{@render children()}{/if}'));
    expect(apart.landmarks.main).toHaveLength(1);
    expect(apart.ids.m).toHaveLength(1);
    const together = await a11yOf(
      shell('{#if !ready}<p>Loading</p>{:else}<main id="m">x</main>{@render children()}{/if}')
    );
    expect(together.landmarks.main).toHaveLength(2);
    expect(together.ids.m).toHaveLength(2);
    const own = await a11yOf({
      ...shell('{#if !ready}<main>Loading</main>{:else}{@render children()}{/if}'),
      'src/routes/+layout.svelte': `<script>import Shell from '$lib/Shell.svelte'; let { children } = $props();</script><Shell><main>{@render children()}</main></Shell>`,
      'src/routes/+page.svelte': '<p>page</p>'
    });
    expect(own.landmarks.main).toHaveLength(1);
    const twice = await a11yOf({
      ...shell('{#if !ready}<main>Loading</main>{:else}{@render children()}{/if}'),
      'src/routes/+layout.svelte': `<script>import Shell from '$lib/Shell.svelte'; let { children } = $props();</script><Shell>{@render children()}</Shell>{@render children()}`
    });
    expect(twice.landmarks.main).toHaveLength(2);
    const nested = await a11yOf({
      ...shell('{#if !ready}<main>Loading</main>{:else}<Gate>{@render children()}</Gate>{/if}'),
      'src/lib/Shell.svelte': `<script>import Gate from './Gate.svelte'; let { children } = $props();</script>{#if !ready}<main>Loading</main>{:else}<Gate>{@render children()}</Gate>{/if}`,
      'src/lib/Gate.svelte': `<script>let { children } = $props();</script>{#if ok}{@render children()}{:else}<main>Denied</main>{/if}`
    });
    expect(nested.landmarks.main).toHaveLength(1);
    const passed = await a11yOf({
      ...shell('{#if mobile}<Items {children} />{:else}{@render children()}{/if}'),
      'src/lib/Shell.svelte': `<script>import Items from './Items.svelte'; let { children } = $props();</script>{#if mobile}<Items {children} />{:else}{@render children()}{/if}`,
      'src/lib/Items.svelte': `<script>let { children } = $props();</script><main id="m">{@render children()}</main>`
    });
    expect(passed.landmarks.main).toHaveLength(2);
  });

  it('counts <header> only from a chain file at top level', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<script>import Bar from '$lib/Bar.svelte';</script><header>site</header><Bar /><slot />`,
      'src/routes/+page.svelte': `<section><header>card</header></section>`,
      'src/lib/Bar.svelte': `<header>bar</header>`
    });
    expect(a11y.landmarks.banner).toEqual([{ file: 'src/routes/+layout.svelte', line: 1 }]);
  });

  it('places the page only in the arms whose request-path test its route can satisfy', async () => {
    const layout = `<script>import { page } from '$app/state'; const bare = $derived(page.url.pathname.startsWith('/login') || page.url.pathname === '/');</script>{#if bare}{@render children()}{:else}<main>{@render children()}</main>{/if}`;
    const a11yAt = async (route: string, dir: string) =>
      (
        await collectRoutes(
          createMemoryRuntime({
            'src/routes/+layout.svelte': layout,
            [`src/routes/${dir}+page.svelte`]: '<main>page</main>'
          }),
          ''
        )
      ).a11y.find((a) => a.route === route)!;
    const landmarksOf = async (route: string, dir: string) => (await a11yAt(route, dir)).landmarks.main ?? [];
    expect(await landmarksOf('/login', 'login/')).toHaveLength(1);
    expect(await landmarksOf('/', '')).toHaveLength(1);
    expect(await landmarksOf('/products', 'products/')).toHaveLength(2);
    // A parameter the test cannot see past keeps both arms, which fold to the larger one.
    expect(await landmarksOf('/[slug]', '[slug]/')).toHaveLength(2);
    // The page's <main> sits in the layout's <main> only on a route rendered in that arm.
    expect((await a11yAt('/login', 'login/')).nestedLandmarks).toEqual([]);
    expect((await a11yAt('/products', 'products/')).nestedLandmarks).toHaveLength(1);
  });

  it('places a page landmark only where its arm agrees with the layout arm on the same load field', async () => {
    const at = async (layout: string, page: string) =>
      (
        await collectRoutes(
          createMemoryRuntime({ 'src/routes/+layout.svelte': layout, 'src/routes/admin/+page.svelte': page }),
          ''
        )
      ).a11y.find((a) => a.route === '/admin')!;
    const layout = `<script>let { data, children } = $props();</script>{#if data.user}<main>{@render children()}</main>{:else}{@render children()}{/if}`;
    const signIn = `<script>let { data } = $props();</script>{#if !data.user}<main>Sign in</main>{:else}<div>Panel</div>{/if}`;
    const same = await at(layout, signIn);
    expect(same.landmarks.main).toHaveLength(1);
    expect(same.nestedLandmarks).toEqual([]);
    // A different field decides nothing about the layout's arm.
    const other = await at(layout, signIn.replace('!data.user', '!data.other'));
    expect(other.landmarks.main).toHaveLength(2);
    expect(other.nestedLandmarks).toHaveLength(1);
    // `page` from $app/state, a `$derived` alias with a type assertion, and a compound layout test.
    const state = `<script>import { page } from '$app/state'; let { children } = $props(); let authRoute = $derived(page.url.pathname === '/login');</script>{#if authRoute || !page.data.user}{@render children()}{:else}<main>{@render children()}</main>{/if}`;
    const aliased = `<script lang="ts">import { page } from '$app/state'; let user = $derived(page.data.user as { name: string } | null);</script>{#if user}<p>Hi</p>{:else}<main>Sign in</main>{/if}`;
    const smart = await at(state, aliased);
    expect(smart.landmarks.main).toHaveLength(1);
    expect(smart.nestedLandmarks).toEqual([]);
    // A local of the same name in each file is two values.
    const local = await at(
      `<script>let { children } = $props(); let open = $state(false);</script>{#if open}<main>{@render children()}</main>{:else}{@render children()}{/if}`,
      `<script>let open = $state(false);</script>{#if !open}<main>x</main>{/if}`
    );
    expect(local.landmarks.main).toHaveLength(2);
    // A component's own `data` prop is whatever its use passes, not the load data.
    const card = await collectRoutes(
      createMemoryRuntime({
        'src/routes/+layout.svelte': layout,
        'src/routes/admin/+page.svelte': `<script>import Card from '$lib/Card.svelte';</script><Card data={{ user: false }} />`,
        'src/lib/Card.svelte': `<script>let { data } = $props();</script>{#if !data.user}<main>Card</main>{/if}`
      }),
      ''
    );
    expect(card.a11y.find((a) => a.route === '/admin')!.landmarks.main).toHaveLength(2);
    // A layout below whose own arm contradicts the arm it is rendered in leaves the page no place there.
    const nested = await collectRoutes(
      createMemoryRuntime({
        'src/routes/+layout.svelte': layout,
        'src/routes/admin/+layout.svelte': `<script>let { data, children } = $props();</script>{#if !data.user}{@render children()}{:else}<p>Panel</p>{/if}`,
        'src/routes/admin/+page.svelte': '<main>Sign in</main>'
      }),
      ''
    );
    const signedOut = nested.a11y.find((a) => a.route === '/admin')!;
    expect(signedOut.landmarks.main).toHaveLength(1);
    expect(signedOut.nestedLandmarks).toEqual([]);
  });

  it('leaves out a component arm the use decides by its props when counting ids', async () => {
    const { a11y } = await collectRoutes(
      createMemoryRuntime({
        'src/lib/Field.svelte': `<script>let { title = '' } = $props();</script>{#if title !== ''}<span id="label">{title}</span>{/if}`,
        'src/routes/+page.svelte': `<script>import Field from '$lib/Field.svelte';</script><Field /><Field title="On" />`
      }),
      ''
    );
    expect(a11y[0]!.ids.label).toHaveLength(1);
  });

  it('decides a component arm on a member of an undestructured $props() binding', async () => {
    const { a11y } = await collectRoutes(
      createMemoryRuntime({
        'src/lib/List.svelte': `<script>let props = $props();</script>{#if props.withHeading}<h3 id="items">Items</h3>{/if}`,
        'src/routes/+page.svelte': `<script>import List from '$lib/List.svelte';</script><h3 id="items">Items</h3><List />`
      }),
      ''
    );
    expect(a11y[0]!.ids.items).toHaveLength(1);
  });

  it('leaves a prop arm undecided when a loop assigns the binding', async () => {
    const ids = async (script: string, test: string) => {
      const { a11y } = await collectRoutes(
        createMemoryRuntime({
          'src/lib/List.svelte': `<script>${script}</script>{#if ${test}}<h3 id="items">Items</h3>{/if}`,
          'src/routes/+page.svelte': `<script>import List from '$lib/List.svelte';</script><h3 id="items">Items</h3><List />`
        }),
        ''
      );
      return a11y[0]!.ids.items?.length;
    };
    expect(await ids('let props = $props(); for (props of [{ withHeading: true }]);', 'props.withHeading')).toBe(2);
    expect(await ids('let { withHeading } = $props(); for (withHeading in { a: 1 });', 'withHeading')).toBe(2);
  });

  it('decides a component arm on the length of an array-literal prop, passed or defaulted', async () => {
    const { a11y } = await collectRoutes(
      createMemoryRuntime({
        'src/lib/Keys.svelte': `<script>let { keys = [] } = $props();</script>{#if keys.length > 0}<datalist id="keys"></datalist>{/if}`,
        'src/routes/+page.svelte': `<script>import Keys from '$lib/Keys.svelte';</script><Keys /><Keys keys={[]} /><Keys keys={['a']} /><Keys keys={list} />`
      }),
      ''
    );
    // Only the `['a']` use, and the `list` the source does not fix, may render the id.
    expect(a11y[0]!.ids.keys).toHaveLength(2);
  });

  it('decides a component arm whose test joins prop tests with || or &&', async () => {
    const ids = async (test: string) => {
      const { a11y } = await collectRoutes(
        createMemoryRuntime({
          'src/lib/Card.svelte': `<script>let { showcase = false, layout = 'centered' } = $props();</script>{#if ${test}}<main id="card">x</main>{/if}`,
          'src/routes/+page.svelte': `<script>import Card from '$lib/Card.svelte';</script><Card /><Card layout="cover" />`
        }),
        ''
      );
      return a11y[0]!.ids.card?.length ?? 0;
    };
    expect(await ids("showcase && layout === 'cover'")).toBe(0);
    expect(await ids("showcase || layout === 'cover'")).toBe(1);
    // An operand no prop decides leaves the arm counted unless the other operand settles the test.
    expect(await ids("open && layout === 'cover'")).toBe(1);
    expect(await ids("open || layout === 'cover'")).toBe(2);
    // A long chain of prop tests is decided like a short one.
    expect(await ids("showcase && layout === 'cover' && !showcase && !showcase && !showcase && !showcase")).toBe(0);
  });

  it('decides each {:else if} arm of a component on the props its use passes', async () => {
    const { a11y } = await collectRoutes(
      createMemoryRuntime({
        'src/lib/Limits.svelte': `<script>let { section = 'spend' } = $props();</script>{#if !limits}<p>Loading</p>{:else if section === 'spend'}<input id="spend" />{:else if section === 'authority' && view}<input id="authority" />{:else}<input id="other" />{/if}`,
        'src/routes/+page.svelte': `<script>import Limits from '$lib/Limits.svelte';</script><Limits /><Limits section="authority" /><Limits section="computer" />`
      }),
      ''
    );
    const ids = a11y[0]!.ids;
    expect([ids.spend?.length, ids.authority?.length, ids.other?.length]).toEqual([1, 1, 2]);
  });

  it('does not decide a component arm on a template binding that shadows a prop', async () => {
    const { a11y } = await collectRoutes(
      createMemoryRuntime({
        'src/lib/Row.svelte': `<script>let { open, load } = $props();</script>{#await load then open}{#if open}<input id="row" />{/if}{/await}`,
        'src/routes/+page.svelte': `<script>import Row from '$lib/Row.svelte';</script><Row /><Row />`
      }),
      ''
    );
    expect(a11y[0]!.ids.row).toHaveLength(2);
  });

  it('keeps a component arm its tag content supplies the snippet prop for', async () => {
    const { a11y } = await collectRoutes(
      createMemoryRuntime({
        'src/lib/Box.svelte': `<script>let { children } = $props();</script>{#if children}<main>{@render children()}</main>{/if}`,
        'src/routes/+page.svelte': `<script>import Box from '$lib/Box.svelte';</script><Box><p>Text</p></Box><main>page</main>`
      }),
      ''
    );
    expect(a11y[0]!.landmarks.main).toHaveLength(2);
  });

  it('reads a flag arm through a renamed children prop, but not a snippet parameter shadowing the flag', async () => {
    const { a11y, headings } = await collectRoutes(
      createMemoryRuntime({
        'src/lib/flags.ts': 'export const FLAG = false;\n',
        'src/routes/renamed/+layout.svelte': `<script>import { FLAG } from '$lib/flags'; let { children: content } = $props();</script>{#if FLAG}{@render content()}{/if}`,
        'src/routes/renamed/+page.svelte': '<main>page</main>',
        'src/routes/shadowed/+page.svelte': `<script>import { FLAG } from '$lib/flags';</script>{#snippet body(FLAG)}{#if FLAG}<h1>Shown</h1>{/if}{/snippet}{@render body(true)}`
      }),
      ''
    );
    expect(a11y.find((a) => a.route === '/renamed')!.landmarks.main).toBeUndefined();
    expect(headings.find((h) => h.route === '/shadowed')!.headings.map((h) => h.level)).toEqual([1]);
  });

  it('renders no page below a layout arm an imported literal-false flag rules out', async () => {
    const { a11y, headings } = await collectRoutes(
      createMemoryRuntime({
        'src/lib/flags.ts': 'export const NOTES_ENABLED = false;\nexport const LIVE = true;\n',
        'src/lib/Shell.svelte': '<script>let { children } = $props();</script><main>{@render children()}</main>',
        'src/routes/notes/+layout.svelte': `<script>import { NOTES_ENABLED } from '$lib/flags'; import Shell from '$lib/Shell.svelte'; let { children } = $props();</script>{#if !NOTES_ENABLED}<h1>Off</h1>{:else}<Shell>{@render children()}</Shell>{/if}`,
        'src/routes/notes/+page.svelte': '<h1>Notes</h1><h3>Recent</h3><nav id="x">n</nav>',
        'src/routes/live/+layout.svelte': `<script>import { LIVE } from '$lib/flags'; let { children } = $props();</script>{#if !LIVE}<h1>Off</h1>{:else}<main>{@render children()}</main>{/if}`,
        'src/routes/live/+page.svelte': '<h1>Live</h1>'
      }),
      ''
    );
    const notes = a11y.find((a) => a.route === '/notes')!;
    expect(notes.landmarks.main).toBeUndefined();
    expect(notes.ids).toEqual({});
    expect(headings.find((h) => h.route === '/notes')!.headings.map((h) => h.level)).toEqual([1]);
    expect(a11y.find((a) => a.route === '/live')!.landmarks.main).toHaveLength(1);
  });

  it('decides `FLAG && …` and `!FLAG || …` by a literal-false flag, but not `!FLAG && …` or `FLAG || …`', async () => {
    const { a11y } = await collectRoutes(
      createMemoryRuntime({
        'src/lib/flags.ts': 'export const ATTRS = false;\n',
        'src/routes/+page.svelte': `<script>import { ATTRS } from '$lib/flags'; let { data } = $props();</script>
          <i id="a"></i>{#if ATTRS && data.ok}<i id="a"></i>{/if}
          <i id="b"></i>{#if !ATTRS || data.ok}{:else}<i id="b"></i>{/if}
          <i id="c"></i>{#if !ATTRS && data.ok}<i id="c"></i>{/if}
          <i id="d"></i>{#if ATTRS || data.ok}<i id="d"></i>{/if}`
      }),
      ''
    );
    const ids = a11y.find((a) => a.route === '/')!.ids;
    expect(Object.keys(ids).filter((id) => ids[id]!.length > 1)).toEqual(['c', 'd']);
  });

  it('does not read a <svelte:element> inside <svg> as a possible heading', async () => {
    const routes = await collectRoutes(
      createMemoryRuntime({
        'src/routes/+page.svelte': `<script>import Icon from '$lib/Icon.svelte';</script><Icon /><p>no heading</p>`,
        'src/lib/Icon.svelte': `<script>let { node = [] } = $props();</script><svg>{#each node as [tag, attrs]}<svelte:element this={tag} {...attrs} />{/each}</svg>`
      }),
      ''
    );
    const route = routes.headings.find((h) => h.route === '/')!;
    expect(route.dynamicHeading ?? false).toBe(false);
  });

  it('reads role="heading" as a heading of its aria-level for the outline, not as an <h1>', async () => {
    const routes = await collectRoutes(
      createMemoryRuntime({
        'src/routes/+page.svelte': `<h1>Title</h1><div role="heading" aria-level="2">Section</div><h3>Sub</h3><div role="heading" aria-level={level}>x</div><div role="heading" aria-level="7">y</div>`
      }),
      ''
    );
    const headings = routes.headings.find((h) => h.route === '/')!.headings;
    expect(headings.map((h) => [h.level, h.aria ?? false])).toEqual([
      [1, false],
      [2, true],
      [3, false],
      [0, true],
      [7, true]
    ]);
  });

  it('places the page at each arm of one block its layout renders it in, apart from the arm that does not', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `{#if home}{@render children()}{:else if bare}<div>{@render children()}</div>{:else}<p id="x">none</p>{/if}`,
      'src/routes/+page.svelte': `<p id="x">page</p>`
    });
    expect(a11y.ids.x).toHaveLength(1);
    const both = await a11yOf({
      'src/routes/+layout.svelte': `{@render children()}<p id="x">layout</p>{#if more}{@render children()}{/if}`,
      'src/routes/+page.svelte': `<p id="y">page</p>`
    });
    // Places in separate blocks may render together, so the page stays where they agree, once.
    expect(both.ids.y).toHaveLength(1);
  });

  it("counts one <h1> when the layout's own <h1> sits in the arm that does not render the page", async () => {
    const routes = await collectRoutes(
      createMemoryRuntime({
        'src/routes/+layout.svelte': `{#if patient}{@render children()}{:else if restricted}<div>{@render children()}</div>{:else}<h1>No access</h1>{/if}`,
        'src/routes/+page.svelte': `<h1>Patient</h1>`
      }),
      ''
    );
    const route = routes.headings.find((h) => h.route === '/')!;
    const h1s = [...route.headings, ...(route.componentHeadings ?? [])]
      .filter((h) => h.level === 1)
      .map((h) => ({ key: 'h1', path: h.path ?? [], repeatable: false }));
    expect(foldOccurrences(h1s).get('h1')).toHaveLength(1);
  });

  it('orders the page in each arm by where that arm renders it', async () => {
    const routes = await collectRoutes(
      createMemoryRuntime({
        'src/routes/+layout.svelte': `{#if bare}{@render children()}{:else}<h1>Layout</h1>{@render children()}{/if}`,
        'src/routes/+page.svelte': `<h2>Page</h2>`
      }),
      ''
    );
    const { headings } = routes.headings.find((h) => h.route === '/')!;
    const layoutH1 = headings.find((h) => h.level === 1)!;
    const inElse = headings.find((h) => h.level === 2 && h.path?.[0]?.branch === 1)!;
    const inIf = headings.find((h) => h.level === 2 && h.path?.[0]?.branch === 0)!;
    expect(inElse.order![0]).toBeGreaterThan(layoutH1.order![0]!);
    expect(inIf.order![0]).toBeLessThan(layoutH1.order![0]!);
  });

  it('reports a page landmark nested in the layout slot landmark', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<main><slot /></main>`,
      'src/routes/+page.svelte': `<main>page</main>`
    });
    expect(a11y.nestedLandmarks).toEqual([{ kind: 'main', within: 'main', file: 'src/routes/+page.svelte', line: 1 }]);
  });

  it('does not count a page <header>/<footer> rendered inside a layout <main> or <aside> as a landmark', async () => {
    for (const wrapper of ['main', 'aside']) {
      const a11y = await a11yOf({
        'src/routes/+layout.svelte': `<header>site</header><${wrapper}><slot /></${wrapper}>`,
        'src/routes/+page.svelte': `<header>page</header><p>body</p><footer>page</footer>`
      });
      expect(a11y.nestedLandmarks).toEqual([]);
      expect(a11y.landmarks.banner).toEqual([{ file: 'src/routes/+layout.svelte', line: 1 }]);
      expect(a11y.landmarks.contentinfo ?? []).toEqual([]);
    }
  });

  it('still reports a page <header> rendered inside a layout <footer>', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<footer><slot /></footer>`,
      'src/routes/+page.svelte': `<header>page</header>`
    });
    expect(a11y.nestedLandmarks).toEqual([
      { kind: 'banner', within: 'contentinfo', file: 'src/routes/+page.svelte', line: 1 }
    ]);
  });

  it('does not report a <header> scoped by its <main> ancestor as a nested landmark', async () => {
    // Below the top level a <header> may be scoped by main/article/…, which strips the banner
    // mapping — the same reason it is not counted in `landmarks`.
    const a11y = await a11yOf({ 'src/routes/+page.svelte': `<main><header>h</header></main>` });
    expect(a11y.nestedLandmarks).toEqual([]);
  });

  it('places a page in the unnamed slot of its layout, not in a named one', async () => {
    const read = async (layout: string) => {
      const page = '<main>p</main>';
      const a11y = await a11yOf({
        'src/routes/+layout.svelte': layout,
        'src/routes/+page.svelte': page,
        'src/routes/flags.js': 'export const ON = false;'
      });
      return { nested: a11y.nestedLandmarks.length, mains: a11y.landmarks.main?.length };
    };
    const alone = { nested: 0, mains: 1 };
    expect(await read('<aside><slot name="side" /></aside><slot />')).toEqual(alone);
    expect(await read('{#if a}<aside><slot name="side" /></aside>{:else}<slot />{/if}')).toEqual(alone);
    expect(await read('{#if a}<main>l</main><slot name="side" />{:else}<slot />{/if}')).toEqual(alone);
    const closed = '<main>l</main><slot name="side" />';
    const app = "<script>import { page } from '$app/state'; import { ON } from './flags.js';</script>";
    expect(await read(`${app}{#if page.url.pathname.startsWith('/x')}<slot />{:else}${closed}{/if}`)).toEqual(alone);
    expect(await read(`${app}{#if ON}<slot />{:else}${closed}{/if}`)).toEqual(alone);
  });

  it('places a landmark inside a non-landmark <header>/<footer> in the landmark around it', async () => {
    const nested = async (layout: string, page: string) =>
      (await a11yOf({ 'src/routes/+layout.svelte': layout, 'src/routes/+page.svelte': page })).nestedLandmarks.map(
        (n) => `${n.kind} in ${n.within}`
      );
    const aside = '<aside aria-label="Sources">s</aside>';
    // Below the top level, and at the top level of a page the layout renders inside <main>.
    expect(await nested('<main><slot /></main>', `<section><header>${aside}</header></section>`)).toEqual([
      'complementary in main'
    ]);
    expect(await nested('<main><slot /></main>', `<header>${aside}</header>`)).toEqual(['complementary in main']);
    expect(await nested('<slot />', `<section><footer>${aside}</footer></section>`)).toEqual([]);
    // A banner reached through the layout's slot is demoted the same way.
    const viaSlot = await collectRoutes(
      createMemoryRuntime({
        'src/routes/+layout.svelte': '<main><slot /></main>',
        'src/routes/a/+layout.svelte': '<header><slot /></header>',
        'src/routes/a/+page.svelte': aside
      }),
      ''
    );
    expect(viaSlot.a11y.find((a) => a.route === '/a')!.nestedLandmarks.map((n) => n.within)).toEqual(['main']);
    // Past the header, the nearest in-file landmark still wraps the content.
    expect(await nested('<main><slot /></main>', `<div role="complementary"><header>${aside}</header></div>`)).toEqual([
      'complementary in main',
      'complementary in complementary'
    ]);
    // A header or footer outside any sectioning content is a landmark and contains what it wraps.
    expect(await nested('<slot />', `<header>${aside}</header>`)).toEqual(['complementary in banner']);
    expect(await nested('<slot />', '<div><footer><aside>a</aside></footer></div>')).toEqual([
      'complementary in contentinfo'
    ]);
    expect(await nested('<main><slot /></main>', `<div role="banner">${aside}</div>`)).toEqual([
      'banner in main',
      'complementary in banner'
    ]);
  });

  it('does not report a landmark inside {#each} as nested — it may render zero times', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<main><slot /></main>`,
      'src/routes/+page.svelte': `{#each items as item}<header>{item}</header>{/each}`
    });
    expect(a11y.nestedLandmarks).toEqual([]);
  });

  it('orders representatives chain-first, not fold-first', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `{#if x}<main>layout</main>{/if}<slot />`,
      'src/routes/+page.svelte': `<p>page</p>\n<main>page</main>`
    });
    expect(a11y.landmarks.main).toEqual([
      { file: 'src/routes/+layout.svelte', line: 1 },
      { file: 'src/routes/+page.svelte', line: 2 }
    ]);
  });

  it('places the page inside the layout arm that renders children', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<script>import F from '$lib/F.svelte';</script>{#if a}<F />{:else if b}<main>l</main>{:else}{@render children()}{/if}`,
      'src/routes/+page.svelte': `<main><F /></main>`,
      'src/lib/F.svelte': `<div id="x"></div>`
    });
    expect(a11y.ids.x).toHaveLength(1);
    expect(a11y.landmarks.main).toHaveLength(1);
  });

  it('places the page through nested layouts, each at its own slot arm', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `{#if a}<div id="x"></div>{:else}<slot />{/if}`,
      'src/routes/(g)/+layout.svelte': `{#if b}<slot />{:else}<div id="y"></div>{/if}`,
      'src/routes/(g)/+page.svelte': `<div id="x"></div><div id="y"></div>`
    });
    expect(a11y.ids.x).toHaveLength(1);
    expect(a11y.ids.y).toHaveLength(1);
  });

  it('still sums the page with layout content in the arm that renders children', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `{#if a}<p></p>{:else}<div id="x"></div>{@render children()}{/if}`,
      'src/routes/+page.svelte': `<div id="x"></div>`
    });
    expect(a11y.ids.x).toHaveLength(2);
  });

  it('places the page above the arms when every arm renders children', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `{#if a}{@render children()}{:else}<div id="x"></div>{@render children()}{/if}`,
      'src/routes/+page.svelte': `<div id="x"></div>`
    });
    expect(a11y.ids.x).toHaveLength(2);
  });

  it('keeps an element-free slot block from sharing its group id with a layout component', async () => {
    const a11y = await a11yOf({
      'src/routes/+layout.svelte': `<script>import C from '$lib/C.svelte';</script>{#if a}<slot />{/if}<C />`,
      'src/routes/+page.svelte': `<div id="x"></div>`,
      'src/lib/C.svelte': `{#if c}<p></p>{:else}<div id="x"></div>{/if}`
    });
    expect(a11y.ids.x).toHaveLength(2);
  });

  it('satisfies a layout id reference with a page id, and with an app.html id', async () => {
    const a11y = await a11yOf(
      {
        'src/routes/+layout.svelte': `<label for="x">Name</label><a href="#top">up</a><slot />`,
        'src/routes/+page.svelte': `<div id="x"></div>`
      },
      [{ id: 'app', line: 1 }]
    );
    expect(a11y.idCandidates).toEqual(['x', 'app']);
    // `href="#top"` needs no element of that id.
    expect(a11y.idRefs).toEqual([{ id: 'x', attr: 'for', file: 'src/routes/+layout.svelte', line: 1 }]);
    expect(a11y.ids.x).toHaveLength(1);
    expect(a11y.fullyResolved).toBe(true);
    expect(a11y.unresolvedCauses).toBeUndefined();
  });

  it('prepends the shell representative for a colliding id, first and with its line', async () => {
    const a11y = await a11yOf({ 'src/routes/+page.svelte': `<div id="shell-root"></div>` }, [
      { id: 'shell-root', line: 8 }
    ]);
    expect(a11y.ids['shell-root']).toEqual([
      { file: 'src/app.html', line: 8 },
      { file: 'src/routes/+page.svelte', line: 1 }
    ]);
  });

  it('a shell id with no route collision never enters the ids map', async () => {
    const a11y = await a11yOf({ 'src/routes/+page.svelte': `<div id="own"></div>` }, [{ id: 'lonely', line: 3 }]);
    expect(a11y.ids['lonely']).toBeUndefined();
    expect(a11y.idCandidates).toContain('lonely');
  });

  it('an each-body-only route id does not collide with the shell', async () => {
    const a11y = await a11yOf({ 'src/routes/+page.svelte': `{#each items as x}<li id="shell-root"></li>{/each}` }, [
      { id: 'shell-root', line: 8 }
    ]);
    expect(a11y.ids['shell-root']).toBeUndefined();
  });

  it('collects every literal id as a candidate but counts only unconditional ones', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `{#each items as item}<li id="row"></li>{/each}<p id="row"></p>`
    });
    expect(a11y.idCandidates).toEqual(['row']);
    expect(a11y.ids.row).toEqual([{ file: 'src/routes/+page.svelte', line: 1 }]);
  });

  it('collects the ARIA id-reference properties and the HTML targets as references', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<div aria-owns="x y" aria-errormessage="e"></div><input list="opts" /><td headers="h1 h2"></td><button popovertarget="pop"></button>`
    });
    expect(a11y.idRefs.map((r) => `${r.attr}=${r.id}`)).toEqual([
      'aria-owns=x',
      'aria-owns=y',
      'aria-errormessage=e',
      'list=opts',
      'headers=h1',
      'headers=h2',
      'popovertarget=pop'
    ]);
  });

  it('opens the world for an unresolvable component', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import Fancy from 'fancy-ui';</script><Fancy />`
    });
    expect(a11y.fullyResolved).toBe(false);
    expect(a11y.unresolvedCauses).toEqual([
      { kind: 'component', detail: 'Fancy', file: 'src/routes/+page.svelte', line: 1 }
    ]);
  });

  it('opens the world for a dynamic id, which is no candidate', async () => {
    const a11y = await a11yOf({ 'src/routes/+page.svelte': `<div id={x}></div>` });
    expect(a11y.fullyResolved).toBe(false);
    expect(a11y.idCandidates).toEqual([]);
    expect(a11y.ids).toEqual({});
    expect(a11y.unresolvedCauses).toEqual([{ kind: 'dynamic-id', file: 'src/routes/+page.svelte', line: 1 }]);
  });

  it('opens the world for {@html} content', async () => {
    const a11y = await a11yOf({ 'src/routes/+page.svelte': `<div>{@html body}</div>` });
    expect(a11y.fullyResolved).toBe(false);
    expect(a11y.unresolvedCauses).toEqual([{ kind: 'html', file: 'src/routes/+page.svelte', line: 1 }]);
  });

  it('records a spread attribute as a located cause', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<h1>t</h1>\n<div {...rest}>spread</div>`
    });
    expect(a11y.fullyResolved).toBe(false);
    expect(a11y.unresolvedCauses).toEqual([{ kind: 'spread', file: 'src/routes/+page.svelte', line: 2 }]);
  });

  it('dedupes causes by (kind, file, detail), keeping the first line', async () => {
    const a11y = await a11yOf({
      'src/routes/+page.svelte': `<script>import Fancy from 'fancy-ui';</script>\n<Fancy />\n<Fancy />\n<div {...a}>x</div>\n<div {...b}>y</div>`
    });
    expect(a11y.unresolvedCauses).toHaveLength(2);
    expect(a11y.unresolvedCauses).toEqual(
      expect.arrayContaining([
        { kind: 'component', detail: 'Fancy', file: 'src/routes/+page.svelte', line: 2 },
        { kind: 'spread', file: 'src/routes/+page.svelte', line: 4 }
      ])
    );
  });

  describe('elementTags / elementsClosed (a11y/required-element)', () => {
    const tagsOf = async (files: Record<string, string>, appHtmlBodyTags?: string[]) =>
      (
        await collectRoutes(createMemoryRuntime(files), '', undefined, undefined, undefined, undefined, appHtmlBodyTags)
      ).a11y.find((a) => a.route === '/')!;

    it('unions body tags across the layout chain, the page, resolved components and the shell body', async () => {
      const a11y = await tagsOf(
        {
          'src/routes/+layout.svelte': `<nav>n</nav><slot />`,
          'src/routes/+page.svelte': `<script>import Card from '$lib/Card.svelte';</script><h1>t</h1><Card />`,
          'src/lib/Card.svelte': `<article><p>x</p></article>`
        },
        ['main']
      );
      expect([...a11y.elementTags!].sort()).toEqual(['article', 'h1', 'main', 'nav', 'p']);
      expect(a11y.elementsClosed).toBe(true);
      expect(a11y.file).toBe('src/routes/+page.svelte');
    });

    it('is body-scoped: <svelte:head> content and <template> children do not count', async () => {
      const a11y = await tagsOf({
        'src/routes/+page.svelte': `<svelte:head><title>t</title></svelte:head><template><main>x</main></template><svelte:element this="section">s</svelte:element><div>d</div>`
      });
      // A `<svelte:element>` the walk can resolve counts as the element it renders.
      expect([...a11y.elementTags!].sort()).toEqual(['div', 'section', 'template']);
      expect(a11y.elementsClosed).toBe(true);
      const branches = await tagsOf({
        'src/routes/+page.svelte': `<svelte:element this={wide ? 'h1' : 'h2'}>s</svelte:element>`
      });
      expect([...branches.elementTags!].sort()).toEqual(['h1', 'h2']);
      // Both branches naming the same tag is one definite element, not two possibilities.
      const same = await tagsOf({
        'src/routes/+page.svelte': `<svelte:element this={wide ? 'main' : 'main'}>s</svelte:element>`
      });
      expect(Object.keys(same.landmarks)).toEqual(['main']);
      // A tag the expression does not pin down can render anything the walk cannot see.
      const expr = await tagsOf({ 'src/routes/+page.svelte': `<svelte:element this={tag}>s</svelte:element>` });
      expect(expr.elementsClosed).toBe(false);
    });

    it('is closed by neither a spread nor an expression id, and open by {@html} or an unresolved component', async () => {
      const spread = await tagsOf({ 'src/routes/+page.svelte': `<div {...p} id={x}><main>m</main></div>` });
      expect(spread.fullyResolved).toBe(false);
      expect(spread.elementsClosed).toBe(true);
      const html = await tagsOf({ 'src/routes/+page.svelte': `<div>{@html body}</div>` });
      expect(html.elementsClosed).toBe(false);
      const pkg = await tagsOf({
        'src/routes/+page.svelte': `<script>import Fancy from 'fancy-ui';</script><Fancy />`
      });
      expect(pkg.elementsClosed).toBe(false);
    });
  });
});
