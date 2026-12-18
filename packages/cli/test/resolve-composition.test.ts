import { describe, it, expect } from 'vitest';
import { defineConfig } from '@svelte-vitals/core';
import { defaultConfig } from '@svelte-vitals/core/internal';
import type { HeadingInfo } from '@svelte-vitals/core/internal';
import { parseFile, type ParsedTag } from '../src/providers/source/parse.js';
import { nestHeading, offsetPath, resolveFileTags, tagKey } from '../src/providers/source/resolve.js';
import { createMemoryRuntime } from './helpers/memory-runtime.js';

const PAGE = 'src/routes/+page.svelte';

async function resolve(
  files: Record<string, string>,
  { depth = 5, config = defaultConfig }: { depth?: number; config?: typeof defaultConfig } = {}
) {
  const rt = createMemoryRuntime(files);
  return resolveFileTags(rt, '', PAGE, parseFile(files[PAGE]!, PAGE), config, depth, new Set([PAGE]));
}

describe('tagKey', () => {
  it('keys a meta tag by its name, else its property, else a placeholder', () => {
    expect(tagKey({ kind: 'meta', name: 'description', value: 'static' })).toBe('meta:name=description');
    expect(tagKey({ kind: 'meta', property: 'og:title', value: 'static' })).toBe('meta:prop=og:title');
    expect(tagKey({ kind: 'meta', value: 'static' })).toBe('meta:?');
  });

  it('keys a link by its canonical relation, else its relation, else a placeholder', () => {
    expect(tagKey({ kind: 'link', rel: 'canonical', value: 'static' })).toBe('link:canonical');
    expect(tagKey({ kind: 'link', rel: 'author canonical', value: 'static' })).toBe('link:canonical');
    expect(tagKey({ kind: 'link', rel: 'icon', value: 'static' })).toBe('link:icon');
    expect(tagKey({ kind: 'link', value: 'static' })).toBe('link:?');
  });

  it('keys JSON-LD and a script', () => {
    expect(tagKey({ kind: 'jsonld', value: 'static' })).toBe('jsonld');
    expect(tagKey({ kind: 'script', href: '/a.js', value: 'static' } as ParsedTag)).toBe('script:/a.js');
    expect(tagKey({ kind: 'script', value: 'static' } as ParsedTag)).toBe('script:?');
  });
});

describe('offsetPath and nestHeading', () => {
  it('returns a path unchanged for a zero base and shifts every group otherwise', () => {
    const path = [
      { group: 0, branch: 0 },
      { group: 2, branch: 1 }
    ];

    expect(offsetPath(path, 0)).toBe(path);
    expect(offsetPath(path, 3)).toEqual([
      { group: 3, branch: 0 },
      { group: 5, branch: 1 }
    ]);
  });

  it('places a heading below a prefix, shifting its own groups, and keeps no path when there is none', () => {
    const own: HeadingInfo = { level: 2, line: 4, path: [{ group: 1, branch: 0 }] } as HeadingInfo;
    const prefix = [{ group: 0, branch: 1 }];

    expect(nestHeading(own, prefix, 5)).toEqual({
      level: 2,
      line: 4,
      path: [
        { group: 0, branch: 1 },
        { group: 6, branch: 0 }
      ]
    });
    expect(nestHeading({ level: 2, line: 4 } as HeadingInfo, [], 5)).toEqual({ level: 2, line: 4 });
  });
});

describe('resolveFileTags — headings of a component a heading-prop names', () => {
  const dynamic = async (attrs: string) =>
    (
      await resolve({
        [PAGE]: `<script>import Heading from '@ui/Heading.svelte';</script><Heading ${attrs}>x</Heading>`
      })
    ).dynamicHeading;

  it('reads tag, as, element and is as the element a component renders, ignoring case and whitespace', async () => {
    for (const prop of ['tag', 'as', 'element', 'is']) {
      expect(await dynamic(`${prop}="h1"`)).toBe(true);
      expect(await dynamic(`${prop}=" H1 "`)).toBe(true);
    }
  });

  it('ignores another element, another prop, or a value that is not literal', async () => {
    expect(await dynamic('tag="h2"')).toBe(false);
    expect(await dynamic('value="h1"')).toBe(false);
    expect(await dynamic('tag={level}')).toBe(false);
  });
});

describe('resolveFileTags — an adapter component rendered only in the browser', () => {
  const ADAPTER = `<script>import { MetaTags } from 'svelte-meta-tags'; import { onMount } from 'svelte'; let mounted = $state(false); onMount(() => { mounted = true; }); let { data } = $props();</script>`;

  it('credits a broad source in the browser only as may-render tags, not route-wide', async () => {
    const r = await resolve({ [PAGE]: `${ADAPTER}{#if mounted}<MetaTags {...data} />{/if}` });

    expect(r.broad).toBe(false);
    expect(r.tags).toContainEqual({ kind: 'title', value: 'dynamic', clientOnly: true });
    expect(r.tags.every((t) => t.clientOnly === true)).toBe(true);
  });

  it('marks the literal tags of such a component client-only, and leaves the broad flag alone', async () => {
    const r = await resolve({ [PAGE]: `${ADAPTER}{#if mounted}<MetaTags title="T" />{/if}` });

    expect(r.broad).toBe(false);
    expect(r.tags).toEqual([expect.objectContaining({ kind: 'title', clientOnly: true })]);
  });

  it('keeps a broad adapter outside the browser arm route-wide', async () => {
    const r = await resolve({ [PAGE]: `${ADAPTER}<MetaTags {...data} />` });

    expect(r.broad).toBe(true);
    expect(r.tags).toEqual([]);
  });
});

describe('resolveFileTags — following components', () => {
  const chain = {
    [PAGE]: `<script>import A from '$lib/A.svelte';</script><A />`,
    'src/lib/A.svelte': `<script>import B from '$lib/B.svelte';</script><svelte:head><title>A</title></svelte:head><B />`,
    'src/lib/B.svelte': `<script>import C from '$lib/C.svelte';</script><svelte:head><meta name="description" content="B" /></svelte:head><C />`,
    'src/lib/C.svelte': `<svelte:head><link rel="canonical" href="https://x.test/" /></svelte:head>`
  };

  it('follows as many levels as the depth allows', async () => {
    const kinds = async (depth: number) => (await resolve(chain, { depth })).tags.map((t) => t.kind);

    expect(await kinds(0)).toEqual([]);
    expect(await kinds(1)).toEqual(['title']);
    expect(await kinds(2)).toEqual(['title', 'meta']);
    expect(await kinds(3)).toEqual(['title', 'meta', 'link']);
  });

  it('passes a broad source of a child up as a broad source, unless the child only exists in the browser', async () => {
    const files = {
      [PAGE]: `<script>import Child from '$lib/Child.svelte';</script><Child />`,
      'src/lib/Child.svelte': `<script>import { MetaTags } from 'svelte-meta-tags'; let { data } = $props();</script><MetaTags {...data} />`
    };
    const mounted = {
      [PAGE]: `<script>import Child from '$lib/Child.svelte'; import { onMount } from 'svelte'; let mounted = $state(false); onMount(() => { mounted = true; });</script>{#if mounted}<Child />{/if}`,
      'src/lib/Child.svelte': files['src/lib/Child.svelte']
    };

    expect((await resolve(files)).broad).toBe(true);
    const inBrowser = await resolve(mounted);
    expect(inBrowser.broad).toBe(false);
    expect(inBrowser.tags).toContainEqual({ kind: 'title', value: 'dynamic', clientOnly: true });
  });
});

describe('resolveFileTags — components that cannot all be followed', () => {
  const PICK = `<script>import Good from '$lib/Good.svelte'; import Broken from '$lib/Broken.svelte'; let { flag } = $props(); const Pick = $derived(flag ? Broken : Good);</script><Pick />`;
  const files = {
    [PAGE]: PICK,
    'src/lib/Good.svelte': `<svelte:head><title>Good</title></svelte:head><h1>Good</h1>`,
    'src/lib/Broken.svelte': `<div>{#if}</div>`
  };

  it('follows the candidates that parse, as alternatives, after one that does not', async () => {
    const r = await resolve(files);

    expect(r.tags).toEqual([{ kind: 'title', value: 'dynamic' }]);
    expect(r.dynamicHeading).toBe(true);
  });

  it('credits a declared meta component broad when one of its candidates cannot be read', async () => {
    const r = await resolve(
      { ...files, [PAGE]: PICK.replaceAll('Pick', 'SiteMeta') },
      { config: defineConfig({ metaComponents: ['SiteMeta'] }) }
    );

    expect(r.broad).toBe(true);
  });

  it('does not credit a declared meta component broad when every candidate parses', async () => {
    const r = await resolve(
      {
        ...files,
        [PAGE]: PICK.replace(
          `import Broken from '$lib/Broken.svelte';`,
          `import Broken from '$lib/Good.svelte';`
        ).replaceAll('Pick', 'SiteMeta')
      },
      { config: defineConfig({ metaComponents: ['SiteMeta'] }) }
    );

    expect(r.broad).toBe(false);
  });
});

describe('resolveFileTags — headings of followed components', () => {
  const levels = async (files: Record<string, string>) => (await resolve(files)).headings.map((h) => h.level);

  it('numbers the arm groups of two instances of one component apart', async () => {
    const r = await resolve({
      [PAGE]: `<script>import Card from '$lib/Card.svelte';</script><Card /><Card />`,
      'src/lib/Card.svelte': `<script>let { open } = $props();</script>{#if open}<h2>a</h2>{:else}<h3>b</h3>{/if}`
    });

    const groups = r.headings.map((h) => h.path?.map((s) => s.group));
    expect(groups).toEqual([[0], [1]]);
  });

  it('drops a heading below any step of its path that a prop decides never renders', async () => {
    const child = `<script>let { a = false } = $props();</script>{#if a}{#if b}<h1>deep</h1>{/if}{:else}<h2>shallow</h2>{/if}`;
    const files = (use: string) => ({
      [PAGE]: `<script>import Child from '$lib/Child.svelte';</script>${use}`,
      'src/lib/Child.svelte': child
    });

    expect(await levels(files('<Child />'))).toEqual([2]);
    expect(await levels(files('<Child a />'))).toEqual([1]);
  });

  it('marks the steps a prop decides as always taken, and leaves the others', async () => {
    const r = await resolve({
      [PAGE]: `<script>import Child from '$lib/Child.svelte'; let { x } = $props();</script><Child a />`,
      'src/lib/Child.svelte': `<script>let { a = false } = $props();</script>{#if a}{#if b}<h1>deep</h1>{/if}{/if}`
    });

    expect(r.headings.map((h) => h.path)).toEqual([
      [
        { group: 0, branch: 0, always: true },
        { group: 1, branch: 0 }
      ]
    ]);
  });

  it('marks the arms of a component that renders passed content as always taken once a prop decides them', async () => {
    const r = await resolve({
      [PAGE]: `<script>import Box from '$lib/Box.svelte'; let { data } = $props();</script><Box open other={data.other}><h1>Hi</h1></Box>`,
      'src/lib/Box.svelte': `<script>let { open = false, other, children } = $props();</script>{#if open}{#if other}{@render children()}{/if}{/if}`
    });

    expect(r.ownHeadings.map((h) => h.path)).toEqual([
      [
        { group: 1, branch: 0, always: true },
        { group: 2, branch: 0 }
      ]
    ]);
  });

  it('gives content passed to each component that cannot be followed a group of its own', async () => {
    const r = await resolve({
      [PAGE]: `<script>import Dialog from 'some-ui';</script><Dialog><h1>a</h1></Dialog><Dialog><h2>b</h2></Dialog>`
    });

    expect(r.ownHeadings.map((h) => h.path)).toEqual([[{ group: 2, branch: 0 }], [{ group: 3, branch: 0 }]]);
  });

  it('reads content passed to a component as the snippet prop it supplies when a gate tests it', async () => {
    const files = (use: string) => ({
      [PAGE]: `<script>import Box from '$lib/Box.svelte';</script>${use}`,
      'src/lib/Box.svelte': `<script>let { children } = $props();</script>{#if children}<h2>has</h2>{/if}{@render children?.()}`
    });

    expect(await levels(files('<Box><p>x</p></Box>'))).toEqual([2]);
    expect(await levels(files('<Box />'))).toEqual([]);
  });

  it('counts a candidate heading level 1 as a possible heading of undetermined level, and others as none', async () => {
    const pick = (a: string, b: string) => ({
      [PAGE]: `<script>import A from '$lib/A.svelte'; import B from '$lib/B.svelte'; let { f } = $props(); const P = $derived(f ? A : B);</script><P />`,
      'src/lib/A.svelte': a,
      'src/lib/B.svelte': b
    });

    expect((await resolve(pick('<h1>a</h1>', '<h2>b</h2>'))).dynamicHeading).toBe(true);
    expect((await resolve(pick('<h2>a</h2>', '<h3>b</h3>'))).dynamicHeading).toBe(false);
    expect((await resolve(pick('<p>a</p>', '<p>b</p>'))).dynamicHeading).toBe(false);
    expect((await resolve(pick('<h2>a</h2>', '<svelte:element this={tag}>x</svelte:element>'))).dynamicHeading).toBe(
      true
    );
  });

  it('places a heading of undetermined level where several candidates all render one, but not for an incomplete set', async () => {
    const pick = (b: string) => ({
      [PAGE]: `<script>import A from '$lib/A.svelte'; import B from '${b}'; let { f } = $props(); const P = $derived(f ? A : B);</script><P />`,
      'src/lib/A.svelte': `<h2>a</h2>`,
      'src/lib/B.svelte': `<h2>b</h2>`
    });

    expect((await resolve(pick('$lib/B.svelte'))).headings.map((h) => h.level)).toEqual([0]);
    expect((await resolve(pick('$lib/Missing.svelte'))).headings).toEqual([]);
  });

  it('carries a client-only heading flag up through the components that render it', async () => {
    const files = (page: string) => ({
      [PAGE]: page,
      'src/lib/Mid.svelte': `<script>import { onMount } from 'svelte'; let A = $state(null); let B = $state(null); onMount(async () => { A = (await import('$lib/A.svelte')).default; B = (await import('$lib/B.svelte')).default; });</script>{#if A}<A />{/if}{#if B}<B />{/if}`,
      'src/lib/A.svelte': `<h1>a</h1>`,
      'src/lib/B.svelte': `<h2>b</h2>`,
      'src/lib/Plain.svelte': `<p>plain</p>`
    });
    const mid = await resolve(files(`<script>import Mid from '$lib/Mid.svelte';</script><Mid />`));
    const plain = await resolve(files(`<script>import Plain from '$lib/Plain.svelte';</script><Plain />`));

    expect(mid.clientOnlyHeading).toBe(true);
    expect(mid.dynamicHeading).toBe(false);
    expect(plain.clientOnlyHeading).toBe(false);
    expect(plain.dynamicHeading).toBe(false);
  });
});

describe('resolveFileTags — props a component passes on', () => {
  const levels = async (use: string, middle: string, mediaUse = '<Media {view} />') =>
    (
      await resolve({
        [PAGE]: `<script>import Post from '$lib/Post.svelte'; let { data, v } = $props();</script>${use}`,
        'src/lib/Post.svelte': `<script>import Media from './Media.svelte'; ${middle}</script>${mediaUse}`,
        'src/lib/Media.svelte': `<script>let { view } = $props();</script>{#if view === 'cozy'}<h1>Embed</h1>{/if}`
      })
    ).headings.map((h) => h.level);
  const passes = 'let { view } = $props();';

  it('passes a value on unchanged when the use also passes other attributes', async () => {
    expect(await levels('<Post other="x" view="compact" />', passes)).toEqual([]);
    expect(await levels('<Post view="compact" other="x" />', passes)).toEqual([]);
  });

  it('does not pass a value on when the use passes a spread, which may override it', async () => {
    expect(await levels('<Post view="compact" {...data} />', passes)).toEqual([1]);
  });

  it('does not pass on a value the use binds', async () => {
    expect(await levels('<Post bind:view={v} />', passes)).toEqual([1]);
  });

  it('passes on a quoted single expression, not a quoted mix of text and an expression', async () => {
    expect(await levels('<Post view="compact" />', passes, '<Media view="{view}" />')).toEqual([]);
    expect(await levels('<Post view="compact" />', passes, '<Media view="{view}x" />')).toEqual([1]);
  });

  it('reads an expression that is no held prop as the value it is, beside a prop that is held', async () => {
    expect(await levels('<Post view="cozy" />', 'let { other } = $props();', "<Media view={'compact'} />")).toEqual([]);
  });

  it('reads an attribute that is not a held prop as it is written, even beside one that is', async () => {
    expect(await levels('<Post view="compact" />', "let { other } = $props(); let view = 'cozy';")).toEqual([1]);
  });
});
