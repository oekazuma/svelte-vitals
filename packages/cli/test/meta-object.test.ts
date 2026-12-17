import { describe, it, expect } from 'vitest';
import { parse } from 'svelte/compiler';
import type { AST } from 'svelte/compiler';
import { resolveMetaObject, OPEN_GRAPH_KEYS, TWITTER_KEYS } from '../src/providers/source/adapters/meta-object.js';

function attrOf(tag: string, name: string): AST.Attribute | undefined {
  const ast = parse(`<script></script>${tag}`, { modern: true, filename: 'x.svelte' });
  const component = ast.fragment.nodes.find((n): n is AST.Component => n.type === 'Component');
  return component?.attributes.find((a): a is AST.Attribute => a.type === 'Attribute' && a.name === name);
}

describe('resolveMetaObject', () => {
  it('emits og:url / og:description tags from an inline openGraph literal', () => {
    const attr = attrOf('<MetaTags openGraph={{ type: "website", url: SITE, description: "d" }} />', 'openGraph');
    const r = resolveMetaObject(attr, OPEN_GRAPH_KEYS);
    expect(r.opaque).toBe(false);
    expect(r.tags).toContainEqual({ kind: 'meta', property: 'og:url', value: 'dynamic' });
    expect(r.tags).toContainEqual({ kind: 'meta', property: 'og:description', value: 'static' });
    expect(r.tags).toContainEqual({ kind: 'meta', property: 'og:type', value: 'static' });
  });

  it('does NOT emit a tag for a key the literal omits (precise)', () => {
    const attr = attrOf('<MetaTags openGraph={{ url: SITE }} />', 'openGraph');
    const r = resolveMetaObject(attr, OPEN_GRAPH_KEYS);
    expect(r.tags.some((t) => t.kind === 'meta' && t.property === 'og:image')).toBe(false);
  });

  it('marks opaque when openGraph is a variable (not an inline literal)', () => {
    const attr = attrOf('<MetaTags openGraph={cfg} />', 'openGraph');
    const r = resolveMetaObject(attr, OPEN_GRAPH_KEYS);
    expect(r.opaque).toBe(true);
    expect(r.tags).toHaveLength(0);
  });

  it('marks opaque when the object literal contains a spread', () => {
    const attr = attrOf('<MetaTags openGraph={{ ...defaults, url: SITE }} />', 'openGraph');
    const r = resolveMetaObject(attr, OPEN_GRAPH_KEYS);
    expect(r.opaque).toBe(true);
    expect(r.tags).toContainEqual({ kind: 'meta', property: 'og:url', value: 'dynamic' });
  });

  it('marks opaque when a key is computed (not statically resolvable)', () => {
    const attr = attrOf('<MetaTags openGraph={{ [k]: SITE }} />', 'openGraph');
    const r = resolveMetaObject(attr, OPEN_GRAPH_KEYS);
    expect(r.opaque).toBe(true);
    expect(r.tags).toHaveLength(0);
  });

  it('returns nothing (not opaque) when the prop is absent', () => {
    const r = resolveMetaObject(undefined, OPEN_GRAPH_KEYS);
    expect(r).toEqual({ tags: [], opaque: false });
  });

  it('maps twitter cardType and card to twitter:card', () => {
    const smt = resolveMetaObject(attrOf('<MetaTags twitter={{ cardType: "summary" }} />', 'twitter'), TWITTER_KEYS);
    expect(smt.tags).toContainEqual({ kind: 'meta', name: 'twitter:card', value: 'static' });
    const seo = resolveMetaObject(attrOf('<Seo twitter={{ card: "summary" }} />', 'twitter'), TWITTER_KEYS);
    expect(seo.tags).toContainEqual({ kind: 'meta', name: 'twitter:card', value: 'static' });
  });

  it('reads an empty or whitespace-only string literal as absent and any other literal as static', () => {
    const value = (lit: string) =>
      resolveMetaObject(attrOf(`<MetaTags openGraph={{ title: ${lit} }} />`, 'openGraph'), OPEN_GRAPH_KEYS).tags[0];
    expect(value('""')).toEqual({ kind: 'meta', property: 'og:title', value: 'absent' });
    expect(value('"   "')).toEqual({ kind: 'meta', property: 'og:title', value: 'absent' });
    expect(value('" a "')).toEqual({ kind: 'meta', property: 'og:title', value: 'static' });
    expect(value('0')).toEqual({ kind: 'meta', property: 'og:title', value: 'static' });
  });
});
