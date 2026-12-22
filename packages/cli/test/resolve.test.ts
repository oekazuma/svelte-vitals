import { describe, it, expect } from 'vitest';
import { defineConfig } from '@svelte-vitals/core';
import { defaultConfig } from '@svelte-vitals/core/internal';
import { parseFile } from '../src/providers/source/parse.js';
import { resolveFileTags, BROAD_KINDS, tagKey } from '../src/providers/source/resolve.js';
import { createMemoryRuntime } from './helpers/memory-runtime.js';

const rt = createMemoryRuntime({});

async function resolve(src: string, config = defaultConfig) {
  const parsed = parseFile(src, 'src/routes/+page.svelte');
  return resolveFileTags(rt, '', 'src/routes/+page.svelte', parsed, config, 5, new Set());
}

describe('resolveFileTags (layers 2 & 4)', () => {
  it('keeps layer-1 svelte:head tags', async () => {
    const r = await resolve('<svelte:head><title>About</title></svelte:head>');
    expect(r.tags).toContainEqual({ kind: 'title', text: 'About', value: 'static' });
    expect(r.broad).toBe(false);
  });

  it('resolves an adapter component title prop', async () => {
    const r = await resolve(
      `<script>import { MetaTags } from 'svelte-meta-tags';</script><MetaTags title={data.title} />`
    );
    expect(r.tags).toContainEqual({ kind: 'title', value: 'dynamic' });
  });

  it('marks broad for an adapter component with spread props', async () => {
    const r = await resolve(`<script>import { MetaTags } from 'svelte-meta-tags';</script><MetaTags {...meta} />`);
    expect(r.broad).toBe(true);
  });

  it('takes no adapter for a use whose name a template tag gives another component there', async () => {
    const meta = `<script>import { MetaTags } from 'svelte-meta-tags';</script>`;
    const shadowed = await resolve(`${meta}{const MetaTags = Other}<MetaTags title={data.title} />`);
    expect(shadowed.tags).not.toContainEqual(expect.objectContaining({ kind: 'title' }));
    const outside = await resolve(
      `${meta}{#each items as item}{const MetaTags = Other}{/each}<MetaTags title={data.title} />`
    );
    expect(outside.tags).toContainEqual({ kind: 'title', value: 'dynamic' });
  });

  it('takes the adapter of the import a template tag gives the name at a use', async () => {
    const meta = `<script>import { MetaTags, MetaTags as Alias, JsonLd } from 'svelte-meta-tags';</script>`;
    const same = await resolve(`${meta}{const MetaTags = Alias}<MetaTags title={data.title} />`);
    expect(same.tags).toContainEqual({ kind: 'title', value: 'dynamic' });
    const other = await resolve(`${meta}{const MetaTags = JsonLd}<MetaTags schema={data.schema} />`);
    expect(other.tags).toContainEqual({ kind: 'jsonld', value: 'dynamic' });
    expect(other.tags).not.toContainEqual(expect.objectContaining({ kind: 'title' }));
  });

  it('credits a declared meta component used only in the browser with client-only tags, not the route', async () => {
    const r = await resolveFileTags(
      createMemoryRuntime({ 'src/lib/Plain.svelte': '<p>plain</p>' }),
      '',
      'src/routes/+page.svelte',
      parseFile(
        `<script>import { onMount } from 'svelte'; import Plain from '$lib/Plain.svelte'; let { other } = $props(); const Meta = $derived(other ?? Plain); let ready = $state(false); onMount(() => { ready = true; });</script>{#if ready}<Meta />{/if}`,
        'src/routes/+page.svelte'
      ),
      defineConfig({ metaComponents: ['Meta'] }),
      5,
      new Set()
    );
    expect(r.broad).toBe(false);
    expect(r.tags).toContainEqual({ kind: 'title', value: 'dynamic', clientOnly: true });
  });

  it('credits a declared meta component for a value of its list that cannot be read, though another one is read', async () => {
    const files = { 'src/lib/Plain.svelte': '<p>plain</p>' };
    const credited = async (src: string, metaComponents: string[]) =>
      (
        await resolveFileTags(
          createMemoryRuntime(files),
          '',
          'src/routes/+page.svelte',
          parseFile(src, 'src/routes/+page.svelte'),
          defineConfig({ metaComponents }),
          5,
          new Set()
        )
      ).broad;
    const tag = `<script>import Plain from '$lib/Plain.svelte'; import Seo from '@acme/seo';</script>{const Meta = x ? Plain : Seo}<Meta />`;
    const script = `<script>import Plain from '$lib/Plain.svelte'; let { other } = $props(); const Meta = $derived(x ? Plain : other);</script><Meta />`;
    expect(await credited(tag, ['Meta'])).toBe(true);
    expect(await credited(script, ['Meta'])).toBe(true);
    expect(await credited(tag, [])).toBe(false);
    expect(
      await credited(`<script>import Plain from '$lib/Plain.svelte';</script>{const Meta = Plain}<Meta />`, ['Meta'])
    ).toBe(false);
  });

  it('credits a declared meta component by where what is not read of it can render', async () => {
    const credited = async (script: string) => {
      const r = await resolveFileTags(
        createMemoryRuntime({ 'src/lib/Plain.svelte': '<p>plain</p>', 'src/lib/Other.svelte': '<p>other</p>' }),
        '',
        'src/routes/+page.svelte',
        parseFile(
          `<script>import { onMount } from 'svelte'; import Plain from '$lib/Plain.svelte'; ${script}</script><Meta />`,
          'src/routes/+page.svelte'
        ),
        defineConfig({ metaComponents: ['Meta'] }),
        5,
        new Set()
      );
      return r.broad ? 'route' : r.tags.some((t) => t.kind === 'title' && t.clientOnly) ? 'browser' : 'none';
    };
    const load = (...sources: string[]) =>
      `onMount(async () => { ${sources.map((s) => `Meta = (await import('${s}')).default;`).join(' ')} });`;
    expect(await credited(`let Meta = $state(null); ${load('$lib/Plain.svelte', '@acme/seo')}`)).toBe('browser');
    expect(await credited(`let Meta = $state(null); ${load('@acme/seo')}`)).toBe('browser');
    expect(await credited(`let Meta = $state(other); ${load('$lib/Plain.svelte')}`)).toBe('route');
    expect(await credited(`let Meta = $state(null); ${load('$lib/Plain.svelte', '$lib/Other.svelte')}`)).toBe('none');
    expect(await credited('const Meta = $derived(shown && Plain);')).toBe('none');
    // What the server renders first is `Plain`, which is read.
    expect(await credited(`let Meta = $state(Plain); ${load('$lib/Other.svelte')}`)).toBe('none');
    expect(await credited(`let Meta = $state(Plain); ${load('@acme/seo')}`)).toBe('browser');
  });

  it('marks broad for a metaComponents-declared component', async () => {
    const r = await resolve(`<Widget />`, defineConfig({ metaComponents: ['Widget'] }));
    expect(r.broad).toBe(true);
  });

  it('declaring a resolvable local wrapper is a no-op: its resolved tags (jsonld) survive, no broad', async () => {
    const rtLocal = createMemoryRuntime({
      'src/lib/SiteMeta.svelte': `<script>import { JsonLd } from 'svelte-meta-tags';</script><JsonLd schema={data} />`
    });
    const parsed = parseFile(
      `<script>import SiteMeta from '$lib/SiteMeta.svelte';</script><SiteMeta />`,
      'src/routes/+page.svelte'
    );
    const r = await resolveFileTags(
      rtLocal,
      '',
      'src/routes/+page.svelte',
      parsed,
      defineConfig({ metaComponents: ['SiteMeta'] }),
      5,
      new Set()
    );
    expect(r.tags).toContainEqual({ kind: 'jsonld', value: 'dynamic' });
    expect(r.broad).toBe(false);
  });

  it('falls back to broad for a declared component behind a bare specifier', async () => {
    const r = await resolve(
      `<script>import SeoHead from '@acme/design-system';</script><SeoHead />`,
      defineConfig({ metaComponents: ['SeoHead'] })
    );
    expect(r.broad).toBe(true);
  });

  it('falls back to broad for a declared component whose file does not exist', async () => {
    const r = await resolve(
      `<script>import SeoHead from '$lib/SeoHead.svelte';</script><SeoHead />`,
      defineConfig({ metaComponents: ['SeoHead'] })
    );
    expect(r.broad).toBe(true);
  });

  it('does NOT suppress for an unknown, undeclared component', async () => {
    const r = await resolve(`<Button />`);
    expect(r.broad).toBe(false);
    expect(r.tags).toHaveLength(0);
  });

  it('tagKey distinguishes kinds', () => {
    expect(tagKey({ kind: 'title', value: 'static' })).toBe('title');
    expect(tagKey({ kind: 'meta', name: 'description', value: 'static' })).toBe('meta:name=description');
  });

  it('BROAD_KINDS does NOT cover jsonld (structured data is a separate concern)', () => {
    expect(BROAD_KINDS.some((t) => t.kind === 'jsonld')).toBe(false);
  });
});
