import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deriveRouteFromHtmlPath, collectRenderedHeads } from '../src/providers/rendered/collect.js';

describe('deriveRouteFromHtmlPath', () => {
  it('maps prerendered file paths to routes', () => {
    expect(deriveRouteFromHtmlPath('index.html')).toBe('/');
    expect(deriveRouteFromHtmlPath('about.html')).toBe('/about');
    expect(deriveRouteFromHtmlPath('blog/index.html')).toBe('/blog');
    expect(deriveRouteFromHtmlPath('blog/hello.html')).toBe('/blog/hello');
  });

  it('normalizes every Windows separator and strips only the trailing .html', () => {
    expect(deriveRouteFromHtmlPath('a\\b\\c.html')).toBe('/a/b/c');
    expect(deriveRouteFromHtmlPath('blog\\index.html')).toBe('/blog');
    expect(deriveRouteFromHtmlPath('docs.html/page.html')).toBe('/docs.html/page');
  });
});

describe('collectRenderedHeads', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sv-collect-'));
    await mkdir(join(dir, 'blog'), { recursive: true });
    const doc = (t: string) => `<html lang="en"><head><title>${t}</title></head><body></body></html>`;
    await writeFile(join(dir, 'index.html'), doc('Home'));
    await writeFile(join(dir, 'blog', 'index.html'), doc('Blog'));
    // SvelteKit's prerender output for a route that redirected.
    await writeFile(
      join(dir, 'old.html'),
      '<script>location.href="/blog?a=1&b=2";</script><meta http-equiv="refresh" content="0;url=/blog?a=1&amp;b=2">'
    );
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  it('reads every .html but a redirect stub into a ResolvedHead with source rendered', async () => {
    const { heads, htmlLang } = await collectRenderedHeads(dir);
    const byRoute = new Map(heads.map((h) => [h.route, h]));
    expect([...byRoute.keys()].sort()).toEqual(['/', '/blog']);
    expect(byRoute.get('/')!.source).toBe('rendered');
    expect(byRoute.get('/')!.tags).toContainEqual({ kind: 'title', presence: 'own', text: 'Home', value: 'static' });
    expect(htmlLang).toEqual({ presence: 'own', value: 'static' });
  });
});

describe('collectRenderedHeads — a11y prototype-key ids', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sv-collect-proto-'));
    await writeFile(
      join(dir, 'index.html'),
      '<html lang="en"><head><title>t</title></head><body>' +
        '<div id="__proto__"></div><div id="__proto__"></div><span id="constructor"></span>' +
        '</body></html>'
    );
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  it('survives ids named after Object.prototype members and counts them like any other', async () => {
    const { a11y } = await collectRenderedHeads(dir);
    expect(a11y[0]!.ids['__proto__']).toHaveLength(2);
    expect(a11y[0]!.ids['constructor']).toHaveLength(1);
  });
});

describe('collectRenderedHeads — a11y', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sv-collect-a11y-'));
    await writeFile(
      join(dir, 'index.html'),
      '<html lang="en"><head><title>t</title></head><body>' +
        '<main></main><main></main><p id="dup"></p><span id="dup"></span>' +
        '<label for="ghost">Name</label>' +
        '</body></html>'
    );
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  it('builds one ResolvedA11y per route, fully resolved, with the prerendered path as file', async () => {
    const { a11y } = await collectRenderedHeads(dir);
    expect(a11y).toHaveLength(1);
    const route = a11y[0]!;
    expect(route.route).toBe('/');
    expect(route.fullyResolved).toBe(true);
    expect(route.landmarks.main).toHaveLength(2);
    expect(route.landmarks.main![0]).toEqual({ file: 'index.html', line: 0 });
    expect(route.ids.dup).toHaveLength(2);
    expect(route.idRefs).toContainEqual({ id: 'ghost', attr: 'for', file: 'index.html', line: 0 });
    // "ghost" has no id="ghost" anywhere, so it must not be a candidate.
    expect(route.idCandidates).not.toContain('ghost');
    expect(route.idCandidates).toEqual(expect.arrayContaining(['dup']));
  });
});

describe('collectRenderedHeads — redirect stubs and file order', () => {
  const STUB = '<script>location.href="/blog";</script><meta http-equiv="refresh" content="0;url=/blog">';
  const doc = (lang: string | undefined, t: string) =>
    `<html${lang ? ` lang="${lang}"` : ''}><head><title>${t}</title></head><body><h1>${t}</h1></body></html>`;
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sv-collect-order-'));
    await writeFile(join(dir, 'c.html'), doc('fr', 'C'));
    await writeFile(join(dir, 'b.html'), doc('en', 'B'));
    await writeFile(join(dir, 'a.html'), doc(undefined, 'A'));
    await writeFile(join(dir, 'stub-newline.html'), `${STUB}\n`);
    await writeFile(join(dir, 'stub-prefixed.html'), `<p>x</p>${STUB}`);
    await writeFile(join(dir, 'stub-suffixed.html'), `${STUB}<p>x</p>`);
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  it('skips a stub with trailing whitespace but keeps a document that merely contains or ends with one', async () => {
    const { heads } = await collectRenderedHeads(dir);
    expect(heads.map((h) => h.route)).toEqual(['/a', '/b', '/c', '/stub-prefixed', '/stub-suffixed']);
  });

  it('takes <html lang> from the first page in route order that has its own', async () => {
    const { htmlLang } = await collectRenderedHeads(dir);
    expect(htmlLang).toEqual({ presence: 'own', value: 'static' });
    const { headings } = await collectRenderedHeads(dir);
    expect(headings.slice(0, 3).map((h) => h.route)).toEqual(['/a', '/b', '/c']);
  });
});

describe('collectRenderedHeads — nested and top-level pages', () => {
  it('orders pages by path, so a nested page precedes a later top-level one and its <html lang> wins', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sv-collect-nested-'));
    try {
      await mkdir(join(dir, 'a'));
      await writeFile(join(dir, 'b.html'), '<html lang="fr"><head></head><body></body></html>');
      await writeFile(join(dir, 'a', 'x.html'), '<html lang=""><head></head><body></body></html>');
      const { heads, htmlLang } = await collectRenderedHeads(dir);
      expect(heads.map((h) => h.route)).toEqual(['/a/x', '/b']);
      expect(htmlLang).toEqual({ presence: 'own', value: 'absent' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('collectRenderedHeads — per-route output', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sv-collect-shape-'));
    await writeFile(join(dir, 'a.html'), '<html><head><title>A</title></head><body></body></html>');
    await writeFile(join(dir, 'b.html'), '<html lang="fr"><head><title>B</title></head><body></body></html>');
    await writeFile(
      join(dir, 'page.html'),
      '<html><head><title>P</title></head><body><h2>Sub</h2><img src="/x.png" alt=""><nav id="n"></nav></body></html>'
    );
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  it('reports the first page that declares a language, whichever later pages declare', async () => {
    expect((await collectRenderedHeads(dir)).htmlLang).toEqual({ presence: 'own', value: 'static' });
    const lang = await mkdtemp(join(tmpdir(), 'sv-collect-lang-'));
    try {
      await writeFile(join(lang, 'a.html'), '<html lang=""><head></head><body></body></html>');
      await writeFile(join(lang, 'b.html'), '<html lang="fr"><head></head><body></body></html>');
      await writeFile(join(lang, 'c.html'), '<html lang="en"><head></head><body></body></html>');
      // a declares an empty lang: its own (empty) declaration wins over the later valid ones.
      expect((await collectRenderedHeads(lang)).htmlLang).toEqual({ presence: 'own', value: 'absent' });
    } finally {
      await rm(lang, { recursive: true, force: true });
    }
  });

  it('attaches the html file and line 0 to headings, images and a11y, and closes the element set', async () => {
    const { headings, images, a11y, heads } = await collectRenderedHeads(dir);
    expect(heads.find((h) => h.route === '/page')!.file).toBe('page.html');
    expect(headings.find((h) => h.route === '/page')).toEqual({
      route: '/page',
      headings: [{ level: 2, line: 0, file: 'page.html' }]
    });
    expect(images.find((i) => i.route === '/page')).toEqual({
      route: '/page',
      images: [
        {
          hasWidth: false,
          hasHeight: false,
          hasLoading: false,
          hasAlt: true,
          lazy: false,
          hasSrcset: false,
          line: 0,
          file: 'page.html'
        }
      ]
    });
    const page = a11y.find((a) => a.route === '/page')!;
    expect(page.elementsClosed).toBe(true);
    expect(page.elementTags).toEqual(['h2', 'img', 'nav']);
    expect(page.file).toBe('page.html');
  });
});
