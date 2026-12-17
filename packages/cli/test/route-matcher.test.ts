import { describe, it, expect } from 'vitest';
import { routeMatcher } from '../src/index.js';

describe('routeMatcher', () => {
  it('matches everything when no glob', () => {
    const m = routeMatcher(undefined);
    expect(m('/anything/deep')).toBe(true);
  });

  it('trailing /** matches the segment and any depth below it', () => {
    const m = routeMatcher('static/**');
    expect(m('/static')).toBe(true);
    expect(m('/static/a')).toBe(true);
    expect(m('/static/a/b')).toBe(true);
    expect(m('/other')).toBe(false);
  });

  it('leading **/ matches any prefix', () => {
    const m = routeMatcher('**/admin');
    expect(m('/admin')).toBe(true);
    expect(m('/a/admin')).toBe(true);
    expect(m('/a/b/admin')).toBe(true);
    expect(m('/admin/x')).toBe(false);
  });

  it('single * matches one segment only', () => {
    const m = routeMatcher('blog/*');
    expect(m('/blog/post')).toBe(true);
    expect(m('/blog/post/comments')).toBe(false);
  });

  it('exact match', () => {
    const m = routeMatcher('static');
    expect(m('/static')).toBe(true);
    expect(m('/static/a')).toBe(false);
  });

  it('a literal space in the glob matches a literal space, not a wildcard', () => {
    const m = routeMatcher('blog/my post');
    expect(m('/blog/my post')).toBe(true);
    expect(m('/blog/my-post')).toBe(false);
    expect(m('/blog/myXpost')).toBe(false);
  });

  it('accepts a glob written with a leading slash, as every printed route is', () => {
    // The documented example was `--route "/blog/**"`, which matched nothing and exited 0 —
    // a scoped CI run that checked no route at all.
    expect(routeMatcher('/blog/**')('/blog/hello')).toBe(true);
    expect(routeMatcher('/blog/**')('/about')).toBe(false);
    expect(routeMatcher('/')('/')).toBe(true);
    expect(routeMatcher('/**')('/anything/deep')).toBe(true);
  });

  it('treats regex metacharacters in the glob literally, every occurrence', () => {
    const m = routeMatcher('a.b.c+d(e)');
    expect(m('/a.b.c+d(e)')).toBe(true);
    expect(m('/aXbXc+d(e)')).toBe(false);
    expect(m('/a.bXc+d(e)')).toBe(false);
    expect(routeMatcher('a$b')('/a$b')).toBe(true);
    expect(routeMatcher('[id]')('/[id]')).toBe(true);
    expect(routeMatcher('[id]')('/i')).toBe(false);
  });

  it('every ** and * in the glob is expanded', () => {
    expect(routeMatcher('**/x/**')('/a/b/x/c/d')).toBe(true);
    expect(routeMatcher('a/*/*')('/a/b/c')).toBe(true);
    expect(routeMatcher('a/*/*')('/a/b/c/d')).toBe(false);
    expect(routeMatcher('*/*')('/a/b')).toBe(true);
  });

  it('an internal ** spans zero or more whole segments', () => {
    const m = routeMatcher('a/**/b');
    expect(m('/a/b')).toBe(true);
    expect(m('/a/x/y/b')).toBe(true);
    expect(m('/a/xb')).toBe(false);
    expect(m('/ab')).toBe(false);
  });

  it('a leading **/ requires a segment boundary', () => {
    const m = routeMatcher('**/admin');
    expect(m('/xadmin')).toBe(false);
    expect(m('/a/xadmin')).toBe(false);
  });

  it('a trailing /** does not match a sibling that shares the prefix', () => {
    expect(routeMatcher('static/**')('/staticfoo')).toBe(false);
    expect(routeMatcher('a/**/b/**')('/a/x/b/c')).toBe(true);
  });

  it('adjacent ** parts each span zero or more segments', () => {
    expect(routeMatcher('**/**/x')('/x')).toBe(true);
    expect(routeMatcher('x/**/**/y')('/x/y')).toBe(true);
    expect(routeMatcher('a**/b**/c')('/abc')).toBe(true);
  });

  it('a bare ** matches every route', () => {
    expect(routeMatcher('**')('/a/b/c')).toBe(true);
    expect(routeMatcher('x**')('/xabc/d')).toBe(true);
  });

  it('a ** next to other characters spans segments on either side', () => {
    expect(routeMatcher('a/**b/**c')('/abc')).toBe(true);
    expect(routeMatcher('a/**b/**c')('/a/x/b/y/c')).toBe(true);
    expect(routeMatcher('a/**b')('/a/xb')).toBe(true);
    expect(routeMatcher('**a**')('/xay')).toBe(true);
    expect(routeMatcher('**a**')('/xyz')).toBe(false);
  });

  it('matches a route given without a leading slash', () => {
    expect(routeMatcher('blog/post')('blog/post')).toBe(true);
    expect(routeMatcher('blog/post')('blog/other')).toBe(false);
  });
});
