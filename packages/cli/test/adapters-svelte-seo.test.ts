import { describe, it, expect } from 'vitest';
import { svelteSeoAdapter } from '../src/providers/source/adapters/svelte-seo.js';
import { parseFile } from '../src/providers/source/parse.js';

function resolve(tag: string) {
  const src = `<script>import Seo from 'svelte-seo';</script>${tag}`;
  return svelteSeoAdapter.resolve(parseFile(src, 'x.svelte').components[0]!);
}

describe('svelteSeoAdapter', () => {
  it('matches only the default import of svelte-seo', () => {
    expect(svelteSeoAdapter.match({ source: 'svelte-seo', imported: 'default' })).toBe(true);
    expect(svelteSeoAdapter.match({ source: 'svelte-seo', imported: 'Seo' })).toBe(false);
    expect(svelteSeoAdapter.match({ source: 'other', imported: 'default' })).toBe(false);
  });

  it('emits exactly the tags a dynamic title, description and canonical yield', () => {
    expect(resolve('<Seo title={t} description={d} canonical={c} />').tags).toStrictEqual([
      { kind: 'title', value: 'dynamic' },
      { kind: 'meta', name: 'description', value: 'dynamic' },
      { kind: 'link', rel: 'canonical', value: 'dynamic' }
    ]);
  });

  it('carries no text for an empty title or description', () => {
    expect(resolve('<Seo title="" description="" />').tags).toStrictEqual([
      { kind: 'title', value: 'absent' },
      { kind: 'meta', name: 'description', value: 'absent' }
    ]);
  });

  it('emits a static canonical link without text', () => {
    expect(resolve('<Seo canonical="https://x.dev/" />').tags).toStrictEqual([
      { kind: 'link', rel: 'canonical', value: 'static' }
    ]);
  });
});
