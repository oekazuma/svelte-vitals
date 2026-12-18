import { describe, expect, it } from 'vitest';
import { urlHolds } from '../src/providers/source/url-cond.js';

describe('urlHolds', () => {
  it('decides a regex test only when the path reads the same with and without a trailing slash', () => {
    expect(urlHolds({ re: '^\\/app\\/(login|invite)', flags: '' }, '/app/manage')).toBe(false);
    expect(urlHolds({ re: '^\\/about\\/$', flags: '' }, '/about')).toBeUndefined();
    expect(urlHolds({ re: '^\\/app', flags: 'g' }, '/app/x')).toBe(true);
  });

  it('decides endsWith by the literal after the last parameter', () => {
    expect(urlHolds({ op: 'ends', v: '/print' }, '/inv/[id]/print')).toBe(true);
    expect(urlHolds({ op: 'ends', v: '/print' }, '/inv/[id]/edit')).toBe(false);
    expect(urlHolds({ op: 'ends', v: '/a/print' }, '/inv/[id]/print')).toBeUndefined();
    expect(urlHolds({ op: 'ends', v: '/x/edit' }, '/inv/[id]/print')).toBe(false);
    expect(urlHolds({ op: 'ends', v: '/print' }, '/docs/[...rest]')).toBeUndefined();
  });

  it('reads a route id list and a template against the route', () => {
    expect(urlHolds({ id: ['/(app)/a'] }, '/a', '/(app)/a')).toBe(true);
    expect(urlHolds({ id: ['/(app)/a'] }, '/b', '/(app)/b')).toBe(false);
    expect(urlHolds({ tpl: ['c', null] }, '/c/[slug]')).toBe(true);
    expect(urlHolds({ tpl: ['c', null] }, '/c/[slug]/admin')).toBe(false);
    expect(urlHolds({ tpl: ['c', null] }, '/c/fixed')).toBeUndefined();
  });

  it('holds when there is no condition', () => {
    expect(urlHolds(undefined, '/a')).toBe(true);
  });

  it('negates a decided condition and leaves an undecided one undecided', () => {
    expect(urlHolds({ not: { k: true } }, '/a')).toBe(false);
    expect(urlHolds({ not: { k: false } }, '/a')).toBe(true);
    expect(urlHolds({ not: { u: true } }, '/a')).toBeUndefined();
  });

  it('combines conditions with and', () => {
    expect(urlHolds({ and: [{ k: true }, { k: true }] }, '/a')).toBe(true);
    expect(urlHolds({ and: [] }, '/a')).toBe(true);
    expect(urlHolds({ and: [{ k: true }, { u: true }] }, '/a')).toBeUndefined();
    expect(urlHolds({ and: [{ k: false }, { u: true }] }, '/a')).toBe(false);
  });

  it('combines conditions with or', () => {
    expect(urlHolds({ or: [{ k: false }, { k: false }] }, '/a')).toBe(false);
    expect(urlHolds({ or: [] }, '/a')).toBe(false);
    expect(urlHolds({ or: [{ k: false }, { u: true }] }, '/a')).toBeUndefined();
    expect(urlHolds({ or: [{ k: true }, { u: true }] }, '/a')).toBe(true);
  });

  it('reads route id operators against the route id', () => {
    expect(urlHolds({ idOp: 'starts', v: '/(app)' }, '/a', '/(app)/a')).toBe(true);
    expect(urlHolds({ idOp: 'starts', v: '/a' }, '/a', '/(app)/a')).toBe(false);
    expect(urlHolds({ idOp: 'ends', v: '/a' }, '/a', '/(app)/a')).toBe(true);
    expect(urlHolds({ idOp: 'ends', v: '(app)' }, '/a', '/(app)/a')).toBe(false);
    expect(urlHolds({ idOp: 'includes', v: '(app)' }, '/a', '/(app)/a')).toBe(true);
    expect(urlHolds({ idOp: 'includes', v: '(web)' }, '/a', '/(app)/a')).toBe(false);
  });

  it('leaves a regex test undecided on a route with a parameter', () => {
    expect(urlHolds({ re: '.', flags: '' }, '/a/[id]')).toBeUndefined();
  });

  it('decides a regex test on the root route without trying a trailing slash', () => {
    expect(urlHolds({ re: '^\\/$', flags: '' }, '/')).toBe(true);
  });

  it('leaves a template undecided when it meets an optional or rest parameter', () => {
    expect(urlHolds({ tpl: ['a', null] }, '/a/[[x]]')).toBeUndefined();
    expect(urlHolds({ tpl: ['a', null] }, '/a/[...x]')).toBeUndefined();
    expect(urlHolds({ tpl: [null] }, '/a[...b]')).toBeUndefined();
    expect(urlHolds({ tpl: [null, null] }, '/a[...b]')).toBeUndefined();
    for (const route of ['/a[[b]]', '/a[b]', '/[b].html', '/[a]-[b]'])
      expect(urlHolds({ tpl: [null] }, route), route).toBeUndefined();
    expect(urlHolds({ tpl: [null] }, '/[b=word]')).toBe(true);
    // The literal text in front of the open parameter still decides it.
    for (const route of ['/a[...b]', '/a[...b]/c', '/a/[...b]', '/a/[[b]]']) {
      expect(urlHolds({ tpl: ['x', null] }, route), route).toBe(false);
      expect(urlHolds({ tpl: ['a', null] }, route), route).toBeUndefined();
    }
    expect(urlHolds({ tpl: ['ab', null] }, '/a[...b]')).toBeUndefined();
    expect(urlHolds({ tpl: ['x', null] }, '/[...b]')).toBeUndefined();
    expect(urlHolds({ tpl: ['a', null] }, '/a/b[...c]')).toBeUndefined();
    // What the expression holds can contain a `/`, as the value of a rest parameter does.
    expect(urlHolds({ tpl: [null, 'c', null] }, '/a/b/[...rest]')).toBeUndefined();
    expect(urlHolds({ tpl: ['x', null, 'c'] }, '/a/b/[...rest]')).toBe(false);
  });

  it('decides a template by its literal segments', () => {
    expect(urlHolds({ tpl: ['x'] }, '/y')).toBe(false);
    expect(urlHolds({ tpl: ['x'] }, '/x')).toBe(true);
    expect(urlHolds({ tpl: ['c'] }, '/[id]')).toBeUndefined();
  });

  it('ignores one trailing slash of an eq value, but not for other operators', () => {
    expect(urlHolds({ op: 'eq', v: '/about/' }, '/about')).toBe(true);
    expect(urlHolds({ op: 'eq', v: '/a/b' }, '/a/b')).toBe(true);
    expect(urlHolds({ op: 'starts', v: '/a/' }, '/ab')).toBe(false);
  });

  it('decides starts, ends and includes on a route without parameters', () => {
    expect(urlHolds({ op: 'starts', v: '/blog' }, '/blog/x')).toBe(true);
    expect(urlHolds({ op: 'starts', v: '/blog' }, '/x/blog')).toBe(false);
    expect(urlHolds({ op: 'ends', v: '/print' }, '/x/print')).toBe(true);
    expect(urlHolds({ op: 'ends', v: '/print' }, '/print/x')).toBe(false);
    expect(urlHolds({ op: 'includes', v: 'print' }, '/a/print/b')).toBe(true);
    expect(urlHolds({ op: 'includes', v: 'zzz' }, '/a/print/b')).toBe(false);
  });

  it('decides starts by the literal before the first parameter', () => {
    expect(urlHolds({ op: 'starts', v: '/blog' }, '/blog/[slug]')).toBe(true);
    expect(urlHolds({ op: 'starts', v: '/blog/' }, '/blog/[slug]')).toBe(true);
    expect(urlHolds({ op: 'starts', v: '/blog/x' }, '/blog/[slug]')).toBeUndefined();
    expect(urlHolds({ op: 'starts', v: '/docs/x' }, '/blog/[slug]')).toBe(false);
    expect(urlHolds({ op: 'starts', v: '/b' }, '/blog/[slug]')).toBe(true);
  });

  it('decides eq against a route with a parameter', () => {
    expect(urlHolds({ op: 'eq', v: '/docs' }, '/blog/[slug]')).toBe(false);
    expect(urlHolds({ op: 'eq', v: '/blog/x' }, '/blog/[slug]')).toBeUndefined();
    expect(urlHolds({ op: 'eq', v: '/docs/x/y' }, '/blog/[slug]')).toBe(false);
    expect(urlHolds({ op: 'eq', v: '/blog' }, '/blog/[slug]')).toBe(false);
    expect(urlHolds({ op: 'eq', v: '/blog-' }, '/blog-[slug]')).toBe(false);
    expect(urlHolds({ op: 'eq', v: '/blog' }, '/blog/[[x]]')).toBeUndefined();
    expect(urlHolds({ op: 'eq', v: '/blog' }, '/blog/[...x]')).toBeUndefined();
  });

  it('decides includes against the literal parts of a route with a parameter', () => {
    expect(urlHolds({ op: 'includes', v: 'blog' }, '/blog/[slug]')).toBe(true);
    expect(urlHolds({ op: 'includes', v: '/b' }, '/a/[x]/b')).toBe(true);
    expect(urlHolds({ op: 'includes', v: 'zzz' }, '/blog/[slug]')).toBeUndefined();
  });

  it('decides ends by the whole literal after the last parameter', () => {
    expect(urlHolds({ op: 'ends', v: '/print' }, '/inv/[id]/a/print')).toBe(true);
    expect(urlHolds({ op: 'ends', v: '/a' }, '/inv/[id]/a/print')).toBe(false);
  });
});
