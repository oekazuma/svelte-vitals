import { describe, it, expect } from 'vitest';
import { parseHtmlHead } from '../src/providers/rendered/parse-html.js';

const html = (head: string, lang = 'en') =>
  `<!doctype html><html lang="${lang}"><head>${head}</head><body></body></html>`;

describe('parseHtmlHead', () => {
  it('extracts title, meta(name/property), link, jsonld with static/absent values', () => {
    const { tags } = parseHtmlHead(
      html(
        `<title>About</title>` +
          `<meta name="description" content="A page"/>` +
          `<meta property="og:title" content="OG"/>` +
          `<meta name="empty" content=""/>` +
          `<link rel="canonical" href="https://x"/>` +
          `<script type="application/ld+json">{"@type":"Thing"}</script>`
      )
    );
    expect(tags).toContainEqual({ kind: 'title', presence: 'own', value: 'static', text: 'About' });
    expect(tags).toContainEqual({
      kind: 'meta',
      name: 'description',
      presence: 'own',
      value: 'static',
      text: 'A page'
    });
    expect(tags).toContainEqual({ kind: 'meta', property: 'og:title', presence: 'own', value: 'static' });
    expect(tags).toContainEqual({ kind: 'meta', name: 'empty', presence: 'own', value: 'absent' });
    expect(tags).toContainEqual({
      kind: 'link',
      rel: 'canonical',
      presence: 'own',
      value: 'static',
      href: 'https://x'
    });
    expect(tags).toContainEqual({ kind: 'jsonld', presence: 'own', value: 'static', jsonld: '{"@type":"Thing"}' });
  });

  it('treats an empty title as absent', () => {
    const { tags } = parseHtmlHead(html(`<title></title>`));
    expect(tags).toContainEqual({ kind: 'title', presence: 'own', value: 'absent' });
  });

  it('reads <html lang>', () => {
    expect(parseHtmlHead(html(`<title>x</title>`, 'en')).htmlLang).toEqual({ presence: 'own', value: 'static' });
    expect(parseHtmlHead(html(`<title>x</title>`, '')).htmlLang).toEqual({ presence: 'own', value: 'absent' });
  });

  it('returns presence:none when <html> has no lang attribute', () => {
    const noLangHtml = `<!doctype html><html><head><title>x</title></head><body></body></html>`;
    expect(parseHtmlHead(noLangHtml).htmlLang).toEqual({ presence: 'none', value: 'absent' });
  });
});

describe('parse-html: link as/crossorigin', () => {
  it('captures as + crossorigin presence on a font preload', () => {
    const { tags } = parseHtmlHead(
      '<html><head><link rel="preload" href="/i.woff2" as="font" type="font/woff2" crossorigin></head><body></body></html>'
    );
    const link = tags.find((t) => t.kind === 'link' && t.rel === 'preload')!;
    expect(link.as).toBe('font');
    expect(link.hasAs).toBe(true);
    expect(link.hasCrossorigin).toBe(true);
  });
  it('lowercases mixed-case rel/as keywords', () => {
    const { tags } = parseHtmlHead(
      '<html><head><link rel="Preload" href="/i.woff2" as="Font"></head><body></body></html>'
    );
    const link = tags.find((t) => t.kind === 'link')!;
    expect(link.rel).toBe('preload');
    expect(link.as).toBe('font');
  });
  it('leaves as/crossorigin unset when absent', () => {
    const { tags } = parseHtmlHead('<html><head><link rel="preload" href="/a.js"></head><body></body></html>');
    const link = tags.find((t) => t.kind === 'link' && t.rel === 'preload')!;
    expect(link.as).toBeUndefined();
    expect(link.hasAs).toBeUndefined();
    expect(link.hasCrossorigin).toBeUndefined();
  });
});

describe('parse-html: robots noindex', () => {
  it('matches the meta name case-insensitively', () => {
    const { tags } = parseHtmlHead('<html><head><meta name="Robots" content="noindex"></head><body></body></html>');
    expect(tags.find((t) => t.kind === 'meta' && t.name === 'robots')!.noindex).toBe(true);
  });
  it('flags a rendered noindex robots meta', () => {
    const { tags } = parseHtmlHead('<html><head><meta name="robots" content="noindex"></head><body></body></html>');
    expect(tags.find((t) => t.kind === 'meta' && t.name === 'robots')!.noindex).toBe(true);
  });
  it('does not flag index,follow', () => {
    const { tags } = parseHtmlHead(
      '<html><head><meta name="robots" content="index,follow"></head><body></body></html>'
    );
    expect(tags.find((t) => t.kind === 'meta' && t.name === 'robots')!.noindex).toBeUndefined();
  });
});

describe('parse-html: jsonld raw capture', () => {
  it('captures the rendered JSON-LD text', () => {
    const { tags } = parseHtmlHead(
      '<html><head><script type="application/ld+json">{"@type":"WebPage"}</script></head><body></body></html>'
    );
    expect(tags.find((t) => t.kind === 'jsonld')!.jsonld).toBe('{"@type":"WebPage"}');
  });
  it('preserves HTML entities verbatim (script is raw-text; crawlers do not decode)', () => {
    // `&quot;` must NOT be decoded to `"` — doing so would corrupt the JSON and make seo/json-ld-validity misreport.
    const body = '{"@context":"https://schema.org","@type":"Org","name":"Tom &quot;Cat&quot; Jones"}';
    const { tags } = parseHtmlHead(
      `<html><head><script type="application/ld+json">${body}</script></head><body></body></html>`
    );
    expect(tags.find((t) => t.kind === 'jsonld')!.jsonld).toBe(body);
  });
  it('reads JSON-LD in <body> too, and no other body script', () => {
    const { tags } = parseHtmlHead(
      '<html><head></head><body><main><script type="application/ld+json">{"@type":"Organization"}</script><script src="https://cdn.example.test/a.js"></script></main></body></html>'
    );
    expect(tags.filter((t) => t.kind === 'jsonld' || t.kind === 'script')).toEqual([
      { kind: 'jsonld', presence: 'own', value: 'static', jsonld: '{"@type":"Organization"}' }
    ]);
  });
});

describe('parse-html: title/description text capture', () => {
  it('captures decoded title text (RCDATA entities decoded)', () => {
    const { tags } = parseHtmlHead(html('<title>Caf&eacute; &amp; Bar</title>'));
    expect(tags.find((t) => t.kind === 'title')!.text).toBe('Café & Bar');
  });
  it('captures description content text', () => {
    const { tags } = parseHtmlHead(html('<meta name="description" content="A concise summary."/>'));
    const desc = tags.find((t) => t.kind === 'meta' && t.name === 'description')!;
    expect(desc.text).toBe('A concise summary.');
  });
  it('decodes HTML entities in description content (matches static mode + SERP)', () => {
    const { tags } = parseHtmlHead(html('<meta name="description" content="A &amp; B &mdash; C"/>'));
    const desc = tags.find((t) => t.kind === 'meta' && t.name === 'description')!;
    expect(desc.text).toBe('A & B — C');
  });
});

describe('parse-html: static-gaps capture (seo/charset, seo/hreflang, seo/single-h1)', () => {
  it('captures <meta charset> as a name:charset tag (seo/charset)', () => {
    const { tags } = parseHtmlHead(html('<meta charset="utf-8" />'));
    expect(tags).toContainEqual({ kind: 'meta', name: 'charset', presence: 'own', value: 'static' });
  });

  it('captures hreflang on a rel=alternate link (seo/hreflang)', () => {
    const { tags } = parseHtmlHead(html('<link rel="alternate" hreflang="en-US" href="/en" />'));
    const link = tags.find((t) => t.kind === 'link')!;
    expect(link.rel).toBe('alternate');
    expect(link.hreflang).toBe('en-US');
  });

  it('collects page-body heading levels in document order (seo/single-h1)', () => {
    // h2 before h1 locks document order (not level-grouped) and matches the static provider.
    const doc =
      '<!doctype html><html lang="en"><head><title>t</title></head>' +
      '<body><h2>Intro</h2><section><h1>A</h1><h2>B</h2></section></body></html>';
    expect(parseHtmlHead(doc).headings.map((h) => h.level)).toEqual([2, 1, 2]);
  });

  it('reads role="heading" at its aria-level, 2 by default (seo/heading-level-skip)', () => {
    const doc =
      '<!doctype html><html lang="en"><head><title>t</title></head><body><h1>a</h1><div role="heading" aria-level="3">b</div><p role="heading">c</p><span role="note">d</span><div role="heading" aria-level="7">e</div></body></html>';
    expect(parseHtmlHead(doc).headings).toEqual([
      { level: 1 },
      { level: 3, aria: true },
      { level: 2, aria: true },
      { level: 7, aria: true }
    ]);
  });
  it('reports an empty body as no headings (seo/single-h1)', () => {
    expect(parseHtmlHead(html('<title>t</title>')).headings).toEqual([]);
  });

  it('ignores headings outside <body> (seo/single-h1)', () => {
    const doc = '<!doctype html><html lang="en"><head><h1>nope</h1></head><body><h1>A</h1></body></html>';
    expect(parseHtmlHead(doc).headings.map((h) => h.level)).toEqual([1]);
  });

  it('keeps a literal empty hreflang="" (seo/hreflang)', () => {
    const { tags } = parseHtmlHead(html('<link rel="alternate" hreflang="" href="/en" />'));
    expect(tags.find((t) => t.kind === 'link')!.hreflang).toBe('');
  });
});

describe('parse-html: image capture (rendered image-rule parity)', () => {
  const doc = (body: string) =>
    `<!doctype html><html lang="en"><head><title>t</title></head><body>${body}</body></html>`;

  it('collects <img> attribute flags from the body', () => {
    const { images } = parseHtmlHead(
      doc('<img src="/a.jpg" width="8" height="6" loading="lazy" srcset="/a-2x.jpg 2x" alt="A" />')
    );
    expect(images).toEqual([
      { hasWidth: true, hasHeight: true, hasLoading: true, hasAlt: true, lazy: true, hasSrcset: true, line: 0 }
    ]);
  });

  it('records false flags for a bare <img> and preserves document order', () => {
    const { images } = parseHtmlHead(doc('<img src="/first.jpg" alt="x" /><img src="/second.jpg" />'));
    expect(images).toHaveLength(2);
    expect(images[0]!.hasAlt).toBe(true);
    expect(images[1]!).toMatchObject({ hasWidth: false, hasAlt: false, lazy: false, hasSrcset: false });
  });

  it('records hasSrcset for a <picture> fallback whose <source> carries one', () => {
    const { images } = parseHtmlHead(
      doc(
        '<picture><source srcset="/a-640.avif 640w" sizes="100vw"><img src="/a.jpg"></picture>' +
          '<picture><source media="(min-width: 1px)"><img src="/b.jpg"></picture><img src="/c.jpg">'
      )
    );
    expect(images.map((i) => i.hasSrcset)).toEqual([true, false, false]);
  });

  it('marks an <img> whose src is an SVG', () => {
    const { images } = parseHtmlHead(
      doc(
        '<img src="/_app/immutable/assets/logo.Bx1a.svg" /><img src="data:image/svg+xml,%3Csvg%3E" /><img src="/a.png" />'
      )
    );
    expect(images.map((i) => i.svg)).toEqual([true, true, undefined]);
  });

  it('reports no images for a page without <img>', () => {
    expect(parseHtmlHead(doc('<h1>t</h1>')).images).toEqual([]);
  });

  it('ignores an <img> outside <body> (body-scoped, like headings)', () => {
    const html =
      '<!doctype html><html lang="en"><head><title>t</title><img src="/head.jpg"></head>' +
      '<body><img src="/body.jpg" alt="x" /></body></html>';
    const { images } = parseHtmlHead(html);
    expect(images).toHaveLength(1);
    expect(images[0]!.hasAlt).toBe(true); // the body image, not the head one
  });
});

describe('parse-html: a11y capture (rendered landmark/id parity)', () => {
  const doc = (body: string) =>
    `<!doctype html><html lang="en"><head><title>t</title></head><body>${body}</body></html>`;

  it('counts two <main> elements and a duplicated id as two occurrences each', () => {
    const { landmarks, ids } = parseHtmlHead(doc('<main></main><main></main><p id="dup"></p><span id="dup"></span>'));
    expect(landmarks.filter((k) => k === 'main')).toHaveLength(2);
    expect(ids.filter((id) => id === 'dup')).toHaveLength(2);
  });

  it('carries a <label for="x"> id ref even when no id="x" exists anywhere', () => {
    const { idRefs, ids } = parseHtmlHead(doc('<label for="x">Name</label><input />'));
    expect(idRefs).toContainEqual({ id: 'x', attr: 'for' });
    expect(ids).not.toContain('x');
  });

  it('does not count a <header> nested inside <article> as a banner landmark', () => {
    const { landmarks } = parseHtmlHead(doc('<article><header>Post title</header></article>'));
    expect(landmarks).not.toContain('banner');
  });

  it('counts a <header> at the top level of <body> as a banner landmark', () => {
    const { landmarks } = parseHtmlHead(doc('<header>Site header</header>'));
    expect(landmarks).toContain('banner');
  });

  it('maps a bare <aside> scoped to body or main to complementary', () => {
    expect(parseHtmlHead(doc('<aside>Related</aside>')).landmarks).toContain('complementary');
    const inMain = parseHtmlHead(doc('<main><aside>Related</aside></main>'));
    expect(inMain.landmarks).toContain('complementary');
    expect(inMain.nestedLandmarks).toContainEqual({ kind: 'complementary', within: 'main' });
  });

  it('demotes an <aside> inside sectioning content unless it is named', () => {
    expect(parseHtmlHead(doc('<article><aside>u</aside></article>')).landmarks).not.toContain('complementary');
    expect(parseHtmlHead(doc('<article><aside aria-label="Notes">n</aside></article>')).landmarks).toContain(
      'complementary'
    );
    expect(parseHtmlHead(doc('<article><aside aria-label="">e</aside></article>')).landmarks).not.toContain(
      'complementary'
    );
    expect(parseHtmlHead(doc('<article><aside aria-labelledby="  ">w</aside></article>')).landmarks).not.toContain(
      'complementary'
    );
  });

  it('strips a text-fragment directive and keeps any element fragment before it', () => {
    // `:~:` onward is user-agent instructions; `#section:~:text=…` still targets id="section".
    const { idRefs } = parseHtmlHead(
      doc('<a href="#:~:text=hello%20world">a</a><a href="#section:~:text=hi">b</a><a href="#real">c</a>')
    );
    expect(idRefs.map((r) => r.id)).toEqual(['section', 'real']);
  });

  it('excludes #top by its decoded form and skips whitespace-only ids', () => {
    const { idRefs, ids } = parseHtmlHead(doc('<a href="#%74op">up</a><a href="#TOP">up</a><p id="   ">x</p>'));
    expect(idRefs).toEqual([]);
    expect(ids).toEqual([]);
  });

  it('percent-decodes fragment hrefs the way navigation does', () => {
    const { idRefs } = parseHtmlHead(doc('<a href="#caf%C3%A9">menu</a><a href="#50%off">malformed-escape-kept</a>'));
    expect(idRefs).toEqual([
      { id: 'café', attr: 'href' },
      { id: '50%off', attr: 'href' }
    ]);
  });

  it('skips inert <template> contents but keeps the element’s own id', () => {
    const { ids, landmarks } = parseHtmlHead(
      doc('<template id="tpl"><div id="x"></div><main></main></template><div id="x"></div>')
    );
    expect(ids).toEqual(['tpl', 'x']);
    expect(landmarks).not.toContain('main');
  });

  it('counts every repeated id verbatim (the divergence direction from source-mode folding)', () => {
    // In source, an {#each}-rendered id is repeatable and drops out of the fold; in rendered
    // HTML there is no branch/each context left, so each literal occurrence is a real duplicate.
    const { ids } = parseHtmlHead(doc('<li id="item"></li><li id="item"></li><li id="item"></li>'));
    expect(ids.filter((id) => id === 'item')).toHaveLength(3);
  });

  it('does not produce an id ref for href="#top" (any case) or a bare "#"', () => {
    const { idRefs } = parseHtmlHead(doc('<a href="#top">Top</a><a href="#TOP">Top</a><a href="#">Bare</a>'));
    expect(idRefs).toEqual([]);
  });

  it('produces an id ref for a same-page href="#section"', () => {
    const { idRefs } = parseHtmlHead(doc('<a href="#section">Jump</a>'));
    expect(idRefs).toContainEqual({ id: 'section', attr: 'href' });
  });

  it('tokenizes whitespace-separated aria-labelledby/aria-describedby/aria-controls/aria-activedescendant', () => {
    const { idRefs } = parseHtmlHead(
      doc('<div aria-labelledby="a b" aria-describedby="c" aria-controls="d" aria-activedescendant="e"></div>')
    );
    expect(idRefs).toEqual(
      expect.arrayContaining([
        { id: 'a', attr: 'aria-labelledby' },
        { id: 'b', attr: 'aria-labelledby' },
        { id: 'c', attr: 'aria-describedby' },
        { id: 'd', attr: 'aria-controls' },
        { id: 'e', attr: 'aria-activedescendant' }
      ])
    );
  });

  it('records role="…" landmarks everywhere, including inside sectioning content', () => {
    const { landmarks } = parseHtmlHead(doc('<article><div role="complementary"></div></article>'));
    expect(landmarks).toContain('complementary');
  });

  it('resolves an ARIA fallback role list to the first concrete role, not the first token', () => {
    const { landmarks } = parseHtmlHead(doc('<div role="section main"></div><div role="button main"></div>'));
    expect(landmarks).toEqual(['main']);
  });

  it('reports nesting when a landmark sits inside another landmark', () => {
    const { nestedLandmarks } = parseHtmlHead(doc('<main><div role="complementary"></div></main>'));
    expect(nestedLandmarks).toContainEqual({ kind: 'complementary', within: 'main' });
  });

  it('reports no nesting for two sibling landmarks', () => {
    const { nestedLandmarks } = parseHtmlHead(doc('<main></main><footer>f</footer>'));
    expect(nestedLandmarks).toEqual([]);
  });

  it('finds ids anywhere in the document, including outside <body> (the app.html shell)', () => {
    const html = '<!doctype html><html lang="en"><head><title id="head-id">t</title></head><body></body></html>';
    expect(parseHtmlHead(html).ids).toContain('head-id');
  });
});

describe('parse-html: script capture (performance/render-blocking-script, performance/preconnect)', () => {
  it('marks a sync <script src> in head as blocking', () => {
    const { tags } = parseHtmlHead(html('<script src="/a.js"></script>'));
    const s = tags.find((t) => t.kind === 'script')!;
    expect(s.href).toBe('/a.js');
    expect(s.blocking).toBe(true);
  });
  it('does not mark defer/async/module scripts as blocking', () => {
    for (const attr of ['defer', 'async', 'type="module"']) {
      const { tags } = parseHtmlHead(html(`<script src="/a.js" ${attr}></script>`));
      expect(tags.find((t) => t.kind === 'script')!.blocking).toBeUndefined();
    }
  });
  it('does not mark non-executing script types as blocking (they never run as a classic script)', () => {
    for (const type of ['text/partytown', 'importmap', 'speculationrules']) {
      const { tags } = parseHtmlHead(html(`<script src="/a.js" type="${type}"></script>`));
      expect(tags.find((t) => t.kind === 'script')!.blocking).toBeUndefined();
    }
  });
  it('still captures JSON-LD scripts as kind jsonld (not script)', () => {
    const { tags } = parseHtmlHead(html('<script type="application/ld+json">{"@type":"Thing"}</script>'));
    expect(tags.some((t) => t.kind === 'jsonld')).toBe(true);
    expect(tags.some((t) => t.kind === 'script')).toBe(false);
  });
});

describe('parse-html: idRefs (a11y/no-missing-id-ref)', () => {
  it('reads the ARIA id-reference properties and the HTML targets', () => {
    const doc = `<!doctype html><html><head><title>t</title></head><body><div aria-owns="x y"></div><input list="opts"><button popovertarget="pop"></button></body></html>`;
    expect(parseHtmlHead(doc).idRefs.map((r) => `${r.attr}=${r.id}`)).toEqual([
      'aria-owns=x',
      'aria-owns=y',
      'list=opts',
      'popovertarget=pop'
    ]);
  });
});

describe('parse-html: elementTags (a11y/required-element)', () => {
  it('collects distinct tag names under <body> only, skipping <template> children', () => {
    const doc = `<!doctype html><html><head><title>t</title><meta name="x" content="y"></head><body><div id="app"><main><h1>H</h1><template><nav>n</nav></template></main></div></body></html>`;
    expect([...parseHtmlHead(doc).elementTags].sort()).toEqual(['div', 'h1', 'main', 'template']);
  });
});

describe('parse-html: whitespace-only and absent attribute values', () => {
  it('treats whitespace-only title, description, JSON-LD and href as absent', () => {
    const { tags } = parseHtmlHead(
      '<html><head><title>   </title><meta name="description" content="  ">' +
        '<meta name="keywords" content=" ">' +
        '<link rel="canonical" href="  ">' +
        '<script type="application/ld+json">   </script></head><body></body></html>'
    );
    expect(tags).toMatchObject([
      { kind: 'title', presence: 'own', value: 'absent' },
      { kind: 'meta', name: 'description', presence: 'own', value: 'absent' },
      { kind: 'meta', name: 'keywords', presence: 'own', value: 'absent' },
      { kind: 'link', rel: 'canonical', presence: 'own', value: 'absent' },
      { kind: 'jsonld', presence: 'own', value: 'absent' }
    ]);
    expect(tags.map((t) => ('text' in t ? t.text : undefined))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    ]);
    expect(tags.map((t) => ('jsonld' in t ? t.jsonld : undefined))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    ]);
  });

  it('skips a meta with neither name, property nor charset, and a link without rel', () => {
    const { tags } = parseHtmlHead(
      '<html><head><meta http-equiv="refresh" content="5"><link href="/x.css"></head><body></body></html>'
    );
    expect(tags).toEqual([]);
  });

  it('skips an inline <script> in the head, keeps one with a src', () => {
    const { tags } = parseHtmlHead(
      '<html><head><script>var a = 1;</script><script src="/a.js"></script></head><body></body></html>'
    );
    expect(tags).toEqual([{ kind: 'script', presence: 'own', value: 'static', href: '/a.js', blocking: true }]);
  });

  it('reads an <html> without lang as lang none, and an empty lang as own but absent', () => {
    expect(parseHtmlHead('<html><head></head><body></body></html>').htmlLang).toEqual({
      presence: 'none',
      value: 'absent'
    });
    expect(parseHtmlHead('<html lang=""><head></head><body></body></html>').htmlLang).toEqual({
      presence: 'own',
      value: 'absent'
    });
  });
});

describe('parse-html: robots directive matching', () => {
  const noindexOf = (content: string, name = 'robots') =>
    parseHtmlHead(`<html><head><meta name="${name}" content="${content}"></head><body></body></html>`).tags.find(
      (t) => t.kind === 'meta'
    )!.noindex;

  it('finds noindex or none anywhere in a comma/space separated list, in any case', () => {
    expect(noindexOf('index,noindex')).toBe(true);
    expect(noindexOf('noindex,follow')).toBe(true);
    expect(noindexOf('follow, none')).toBe(true);
    expect(noindexOf('NoIndex')).toBe(true);
  });

  it('does not find a directive that is only part of a longer word', () => {
    expect(noindexOf('xnoindex')).toBeUndefined();
    expect(noindexOf('noindexed')).toBeUndefined();
    expect(noindexOf('nonexistent')).toBeUndefined();
  });

  it('reads noindex only from the robots meta', () => {
    expect(noindexOf('noindex', 'googlebot')).toBeUndefined();
    expect(noindexOf('noindex', 'description')).toBeUndefined();
  });
});

describe('parse-html: JSON-LD placement', () => {
  it('reports a body JSON-LD once when the document has no <head>', () => {
    const { tags } = parseHtmlHead(
      '<html lang="en"><body><script type="application/ld+json">{"@type":"Thing"}</script></body></html>'
    );
    expect(tags).toEqual([{ kind: 'jsonld', presence: 'own', value: 'static', jsonld: '{"@type":"Thing"}' }]);
  });
});

describe('parse-html: headings by element name and aria-level', () => {
  const levels = (body: string) => parseHtmlHead(`<html><head></head><body>${body}</body></html>`).headings;

  it('reads an upper-case heading tag by its level', () => {
    expect(levels('<H2>t</H2>')).toEqual([{ level: 2 }]);
  });

  it('does not take a custom element whose name merely ends or starts like a heading for one', () => {
    expect(levels('<custh1 role="heading" aria-level="3">t</custh1>')).toEqual([{ level: 3, aria: true }]);
    expect(levels('<h1x role="heading" aria-level="4">t</h1x>')).toEqual([{ level: 4, aria: true }]);
  });

  it('keeps aria-level 1 and maps a value that is not a positive integer to 0', () => {
    expect(levels('<div role="heading" aria-level="1">t</div>')).toEqual([{ level: 1, aria: true }]);
    expect(levels('<div role="heading" aria-level="1.5">t</div>')).toEqual([{ level: 0, aria: true }]);
    expect(levels('<div role="heading" aria-level="-2">t</div>')).toEqual([{ level: 0, aria: true }]);
    expect(levels('<div role="heading" aria-level="abc">t</div>')).toEqual([{ level: 0, aria: true }]);
    expect(levels('<div role="heading" aria-level="0">t</div>')).toEqual([{ level: 0, aria: true }]);
  });
});

describe('parse-html: image srcset through <picture>', () => {
  const imgs = (body: string) => parseHtmlHead(`<html><head></head><body>${body}</body></html>`).images;

  it('does not take a sibling that is not a <source> as the srcset provider', () => {
    const [first] = imgs('<picture><img src="/a.png"><img src="/b.png" srcset="/b-2x.png 2x"></picture>');
    expect(first!.hasSrcset).toBe(false);
  });

  it('reads an <img> that sits at the top level of a fragment', () => {
    expect(parseHtmlHead('<img src="/a.png">').images).toEqual([
      { hasWidth: false, hasHeight: false, hasLoading: false, hasAlt: false, lazy: false, hasSrcset: false, line: 0 }
    ]);
  });
});
