import { describe, it, expect } from 'vitest';
import { svelteMetaTagsAdapter } from '../src/providers/source/adapters/svelte-meta-tags.js';
import { parseFile } from '../src/providers/source/parse.js';

function useOf(src: string) {
  return parseFile(`<script>import { MetaTags } from 'svelte-meta-tags';</script>${src}`, 'x.svelte').components[0]!;
}

describe('svelteMetaTagsAdapter', () => {
  it('matches the MetaTags named import', () => {
    expect(svelteMetaTagsAdapter.match({ source: 'svelte-meta-tags', imported: 'MetaTags' })).toBe(true);
    expect(svelteMetaTagsAdapter.match({ source: 'svelte-meta-tags', imported: 'JsonLd' })).toBe(false);
    expect(svelteMetaTagsAdapter.match({ source: 'other', imported: 'MetaTags' })).toBe(false);
    expect(svelteMetaTagsAdapter.match({ source: 'svelte-meta-tags', imported: 'default' })).toBe(false);
  });

  it('matches the MetaTags.svelte subpath only as a default import', () => {
    expect(svelteMetaTagsAdapter.match({ source: 'svelte-meta-tags/MetaTags.svelte', imported: 'default' })).toBe(true);
    expect(svelteMetaTagsAdapter.match({ source: 'svelte-meta-tags/MetaTags.svelte', imported: 'MetaTags' })).toBe(
      false
    );
    expect(svelteMetaTagsAdapter.match({ source: 'svelte-meta-tags/Other.svelte', imported: 'default' })).toBe(false);
  });

  it('emits exactly the title, description, canonical and robots tags a dynamic prop yields', () => {
    const r = svelteMetaTagsAdapter.resolve(useOf('<MetaTags title={a} description={b} canonical={c} robots={d} />'));
    expect(r.tags).toStrictEqual([
      { kind: 'title', value: 'dynamic' },
      { kind: 'meta', name: 'description', value: 'dynamic' },
      { kind: 'link', rel: 'canonical', value: 'dynamic' },
      { kind: 'meta', name: 'robots', value: 'dynamic' }
    ]);
  });

  it('carries no text for an empty title or description', () => {
    expect(svelteMetaTagsAdapter.resolve(useOf('<MetaTags title="" description="" />')).tags).toStrictEqual([
      { kind: 'title', value: 'absent' },
      { kind: 'meta', name: 'description', value: 'absent' }
    ]);
  });

  it('emits exactly the tags a static canonical, robots and description yield', () => {
    const r = svelteMetaTagsAdapter.resolve(
      useOf('<MetaTags canonical="https://x.dev/" robots="noindex" description="d" />')
    );
    expect(r.tags).toStrictEqual([
      { kind: 'meta', name: 'description', value: 'static', text: 'd' },
      { kind: 'link', rel: 'canonical', value: 'static' },
      { kind: 'meta', name: 'robots', value: 'static' }
    ]);
  });

  it('maps a literal title prop to a static title tag with captured text', () => {
    for (const title of ['"About"', "{'About'}"]) {
      const r = svelteMetaTagsAdapter.resolve(useOf(`<MetaTags title=${title} />`));
      expect(r.broad).toBe(false);
      expect(r.tags).toContainEqual({ kind: 'title', value: 'static', text: 'About' });
    }
  });

  it('maps an expression title prop to a dynamic title tag (no captured text)', () => {
    const r = svelteMetaTagsAdapter.resolve(useOf('<MetaTags title={data.title} />'));
    expect(r.tags).toContainEqual({ kind: 'title', value: 'dynamic' });
  });

  it('captures a literal description prop as text (so seo/description-length can measure it)', () => {
    const r = svelteMetaTagsAdapter.resolve(useOf('<MetaTags description="A concise summary." />'));
    expect(r.tags).toContainEqual({ kind: 'meta', name: 'description', value: 'static', text: 'A concise summary.' });
  });

  it('does not capture title text when a titleTemplate wraps it (rendered title would be longer)', () => {
    const r = svelteMetaTagsAdapter.resolve(useOf('<MetaTags title="About" titleTemplate="%s | Acme" />'));
    expect(r.tags).toContainEqual({ kind: 'title', value: 'static' });
    expect(r.tags.find((t) => t.kind === 'title')!.text).toBeUndefined();
  });

  it('does not capture text from a bare titleTemplate (it is a %s pattern, not a title)', () => {
    const r = svelteMetaTagsAdapter.resolve(useOf('<MetaTags titleTemplate="%s | Acme" />'));
    expect(r.tags.find((t) => t.kind === 'title')!.text).toBeUndefined();
  });

  it('marks the result broad when props are spread', () => {
    const r = svelteMetaTagsAdapter.resolve(useOf('<MetaTags {...meta} />'));
    expect(r.broad).toBe(true);
  });

  it('emits no title tag when title prop is absent (so a missing title is still detectable)', () => {
    const r = svelteMetaTagsAdapter.resolve(useOf('<MetaTags description="d" />'));
    expect(r.broad).toBe(false);
    expect(r.tags.some((t) => t.kind === 'title')).toBe(false);
    expect(r.tags).toContainEqual({ kind: 'meta', name: 'description', value: 'static', text: 'd' });
  });

  it('emits og:url / og:description / og:image tags from an inline openGraph literal', () => {
    const r = svelteMetaTagsAdapter.resolve(
      useOf('<MetaTags openGraph={{ type: "website", url: u, description: "d", images: [{ url: i }], title: t }} />')
    );
    expect(r.tags).toContainEqual({ kind: 'meta', property: 'og:url', value: 'dynamic' });
    expect(r.tags).toContainEqual({ kind: 'meta', property: 'og:description', value: 'static' });
    expect(r.tags).toContainEqual({ kind: 'meta', property: 'og:image', value: 'dynamic' });
    expect(r.tags).toContainEqual({ kind: 'meta', property: 'og:title', value: 'dynamic' });
    expect(r.broad).toBe(false);
  });

  it('emits twitter:card from an inline twitter literal', () => {
    const r = svelteMetaTagsAdapter.resolve(useOf('<MetaTags twitter={{ cardType: "summary_large_image" }} />'));
    expect(r.tags).toContainEqual({ kind: 'meta', name: 'twitter:card', value: 'static' });
    expect(r.broad).toBe(false);
  });

  it('emits one meta per additionalMetaTags entry, and an any-key meta for one it cannot read', () => {
    const r = svelteMetaTagsAdapter.resolve(
      useOf(
        '<MetaTags additionalMetaTags={[{ property: "og:image", content: image || "/og.png" }, { name: "Twitter:Image", content: "/t.png" }, entry]} />'
      )
    );
    expect(r.tags).toEqual([
      { kind: 'meta', property: 'og:image', value: 'dynamic' },
      { kind: 'meta', name: 'twitter:image', value: 'static' },
      { kind: 'meta', value: 'dynamic', dynamicKey: { name: true, property: true } }
    ]);
    expect(r.broad).toBe(false);
    expect(svelteMetaTagsAdapter.resolve(useOf('<MetaTags additionalMetaTags={extra} />')).tags).toEqual([
      { kind: 'meta', value: 'dynamic', dynamicKey: { name: true, property: true } }
    ]);
  });

  it('reads additionalMetaTags keys as the runtime does: the last duplicate, and quoted keys', () => {
    const r = svelteMetaTagsAdapter.resolve(
      useOf(
        `<MetaTags additionalMetaTags={[{ property: 'og:image', property: 'og:title', content: t }, { 'property': 'og:image', 'content': '/o.png' }]} />`
      )
    );
    expect(r.tags).toStrictEqual([
      { kind: 'meta', property: 'og:title', value: 'dynamic' },
      { kind: 'meta', property: 'og:image', value: 'static' }
    ]);
  });

  it('treats an additionalMetaTags entry with a spread, a computed key, or a key that is not a literal as any-key', () => {
    const anyMeta = { kind: 'meta', value: 'dynamic', dynamicKey: { name: true, property: true } };
    const tags = (entry: string) =>
      svelteMetaTagsAdapter.resolve(useOf(`<MetaTags additionalMetaTags={[${entry}]} />`)).tags;
    expect(tags('{ ...x, property: "og:image", content: "a" }')).toStrictEqual([anyMeta]);
    expect(tags('{ [k]: 1, property: "og:image", content: "a" }')).toStrictEqual([anyMeta]);
    expect(tags('{ name: n, content: "a" }')).toStrictEqual([anyMeta]);
    expect(tags('{ name: "", property: p, content: "a" }')).toStrictEqual([anyMeta]);
  });

  it('keeps a name-only or property-only additionalMetaTags entry free of the other key', () => {
    const tags = (entry: string) =>
      svelteMetaTagsAdapter.resolve(useOf(`<MetaTags additionalMetaTags={[${entry}]} />`)).tags;
    expect(tags('{ name: "A", content: x }')).toStrictEqual([{ kind: 'meta', name: 'a', value: 'dynamic' }]);
    expect(tags('{ property: "og:x", content: x }')).toStrictEqual([
      { kind: 'meta', property: 'og:x', value: 'dynamic' }
    ]);
  });

  it('falls back to broad when openGraph is a variable (not an inline literal)', () => {
    const r = svelteMetaTagsAdapter.resolve(useOf('<MetaTags openGraph={cfg} />'));
    expect(r.broad).toBe(true);
    expect(r.tags.some((t) => t.kind === 'meta' && t.property === 'og:url')).toBe(false);
  });
});
