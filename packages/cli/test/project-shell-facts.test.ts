import { describe, it, expect } from 'vitest';
import type { Runtime } from '@svelte-vitals/core/internal';
import {
  ProjectError,
  checkVersionFloor,
  collectProjectFacts,
  detectProject
} from '../src/providers/source/project.js';
import { createMemoryRuntime } from './helpers/memory-runtime.js';

const shell = (html: string) => collectProjectFacts(createMemoryRuntime({ 'src/app.html': html }), '');
const unreadable = (rt: Runtime, ...paths: string[]): Runtime => ({
  ...rt,
  readFile: (path) => (paths.includes(path) ? Promise.reject(new Error(`EACCES: ${path}`)) : rt.readFile(path))
});
const pkg = (value: Record<string, Record<string, string>>) => ({ 'package.json': JSON.stringify(value) });

describe('checkVersionFloor messages and ranges', () => {
  it('words the warning for each package, quoting the declared range', async () => {
    const rt = createMemoryRuntime(pkg({ dependencies: { svelte: '^4.2.0', '@sveltejs/kit': '~1.20.0' } }));

    expect(await checkVersionFloor(rt, '')).toEqual([
      'this project declares svelte "^4.2.0", but rules assume Svelte 5+ (runes) — ' +
        'findings may miss the legacy (export let / $:) equivalent of runes-only checks.',
      'this project declares @sveltejs/kit "~1.20.0", but rules assume SvelteKit 2+ — some checks may not apply.'
    ]);
  });

  it('reads a major with more than one digit, so ^10 is above the floor', async () => {
    const rt = createMemoryRuntime(pkg({ dependencies: { svelte: '^10.1.0', '@sveltejs/kit': '>=12.0.0' } }));

    expect(await checkVersionFloor(rt, '')).toEqual([]);
  });

  it('reads a range with surrounding whitespace', async () => {
    const rt = createMemoryRuntime(pkg({ dependencies: { svelte: '  ^4.0.0 ' } }));

    expect(await checkVersionFloor(rt, '')).toHaveLength(1);
  });

  it('reads nothing from a project without a package.json', async () => {
    expect(await checkVersionFloor(createMemoryRuntime({}), '')).toEqual([]);
  });
});

describe('detectProject', () => {
  const routes = { 'src/routes': '' };

  it('accepts a project that lists @sveltejs/kit as a dependency or a devDependency', async () => {
    await expect(
      detectProject(createMemoryRuntime(pkg({ dependencies: { '@sveltejs/kit': '^2.0.0' } })), '')
    ).resolves.toBeUndefined();
    await expect(
      detectProject(createMemoryRuntime(pkg({ devDependencies: { '@sveltejs/kit': '^2.0.0' } })), '')
    ).resolves.toBeUndefined();
  });

  it('accepts a svelte.config.js or svelte.config.ts beside src/routes', async () => {
    await expect(
      detectProject(createMemoryRuntime({ ...routes, 'svelte.config.js': '' }), '')
    ).resolves.toBeUndefined();
    await expect(
      detectProject(createMemoryRuntime({ ...routes, 'svelte.config.ts': '' }), '')
    ).resolves.toBeUndefined();
  });

  it('accepts a project with a malformed package.json when the config and routes are there', async () => {
    const rt = createMemoryRuntime({ ...routes, 'svelte.config.js': '', 'package.json': '{ nope' });

    await expect(detectProject(rt, '')).resolves.toBeUndefined();
  });

  it('rejects a directory with routes but no config, or a config but no routes, or a package without kit', async () => {
    const empty = [
      createMemoryRuntime(routes),
      createMemoryRuntime({ 'svelte.config.js': '' }),
      createMemoryRuntime({ 'svelte.config.ts': '' }),
      createMemoryRuntime(pkg({ dependencies: { svelte: '^5.0.0' } })),
      createMemoryRuntime({})
    ];
    for (const rt of empty) await expect(detectProject(rt, '')).rejects.toBeInstanceOf(ProjectError);
  });

  it('throws a ProjectError named after itself', async () => {
    const error = await detectProject(createMemoryRuntime({}), '').catch((e: unknown) => e);

    expect((error as Error).name).toBe('ProjectError');
    expect((error as Error).message).toContain('No SvelteKit project found');
  });
});

describe('collectProjectFacts — <html lang>', () => {
  it('reads lang after other attributes and with spaces around the equals sign', async () => {
    expect((await shell('<html class="a" data-x=1 lang="en">')).htmlLang).toEqual({ presence: 'own', value: 'static' });
    expect((await shell('<html lang = "en">')).htmlLang).toEqual({ presence: 'own', value: 'static' });
    expect((await shell('<html lang =en>')).htmlLang).toEqual({ presence: 'own', value: 'static' });
  });

  it('reads an upper-case <HTML LANG> and treats a blank value as absent', async () => {
    expect((await shell('<HTML LANG="en">')).htmlLang).toEqual({ presence: 'own', value: 'static' });
    expect((await shell('<html lang="  ">')).htmlLang).toEqual({ presence: 'own', value: 'absent' });
  });
});

describe('collectProjectFacts — doctype', () => {
  it('accepts any case and any run of spaces, but only at the start of the file', async () => {
    expect((await shell('<!DOCTYPE html>')).appHtmlDoctype).toBe(true);
    expect((await shell('<!doctype   html>')).appHtmlDoctype).toBe(true);
    expect((await shell('<html><!doctype html>')).appHtmlDoctype).toBe(false);
    expect((await shell('<!doctypehtml>')).appHtmlDoctype).toBe(false);
  });
});

describe('collectProjectFacts — shell body tags', () => {
  it('reads an upper-case body and ignores what follows the closing tag, however it is spelled', async () => {
    expect((await shell('<BODY><B></B></BODY><i></i>')).appHtmlBodyTags).toEqual(['b']);
    expect((await shell('<body><b></b></body ><i></i>')).appHtmlBodyTags).toEqual(['b']);
    expect((await shell('<body><b></b></body>\n<i></i>')).appHtmlBodyTags).toEqual(['b']);
  });

  it('reads attributes on the body tag, and a document with no body as no tags', async () => {
    expect((await shell('<body class="x"><b></b></body>')).appHtmlBodyTags).toEqual(['b']);
    expect((await shell('<head><meta charset="utf-8"></head>')).appHtmlBodyTags).toEqual([]);
  });

  it('ignores every comment, script and style in the body, whatever its tag case or closing spelling', async () => {
    const html = [
      '<body>',
      '<!-- <u></u> --><a></a><!-- <s></s> --><b></b>',
      '<script><em></em></script ><c></c><script><kbd></kbd></script><d></d>',
      '<SCRIPT><sub></sub></SCRIPT><e></e>',
      '<style>/* <mark></mark> */</style ><f></f><style>/* <sup></sup> */</style><g></g>',
      '<STYLE>/* <var></var> */</STYLE><p></p></body>'
    ].join('\n');

    expect((await shell(html)).appHtmlBodyTags).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'p']);
  });

  it('reads a template with attributes, in any case, as one empty template', async () => {
    const html = '<body><template shadowrootmode="open"><b></b></template><TEMPLATE><i></i></TEMPLATE></body>';

    expect((await shell(html)).appHtmlBodyTags).toEqual(['template']);
  });
});

describe('collectProjectFacts — shell ids', () => {
  it('reads ids with spaces around the equals sign', async () => {
    expect((await shell('<body><div id = "a"></div><i id= b></i></body>')).appHtmlIds).toEqual([
      { id: 'a', line: 1 },
      { id: 'b', line: 1 }
    ]);
  });

  it('skips an empty id and keeps the first line of a repeated one', async () => {
    const html = `<body>\n<div id=""></div>\n<p id="x"></p>\n<p id='x'></p>\n</body>`;

    expect((await shell(html)).appHtmlIds).toEqual([{ id: 'x', line: 3 }]);
  });

  it('ignores ids in every comment, script and style, whatever their tag case or closing spelling', async () => {
    const html = [
      '<body>',
      '<!-- id="c1" --><i id="r1"></i><!-- id="c2" -->',
      '<script>a = \'id="s1"\'</script ><i id="r2"></i><script>a = \'id="s2"\'</script>',
      '<SCRIPT>a = \'id="s3"\'</SCRIPT><i id="r3"></i>',
      '<style>[id="t1"] {}</style ><i id="r4"></i><style>[id="t2"] {}</style>',
      '<STYLE>[id="t3"] {}</STYLE><i id="r5"></i></body>'
    ].join('\n');

    expect((await shell(html)).appHtmlIds).toEqual([
      { id: 'r1', line: 2 },
      { id: 'r2', line: 3 },
      { id: 'r3', line: 4 },
      { id: 'r4', line: 5 },
      { id: 'r5', line: 6 }
    ]);
  });
});

describe('collectProjectFacts — shell head', () => {
  const head = async (inner: string) =>
    (await shell(`<html><head>${inner}</head><body></body></html>`)).appHtmlHeadTags ?? [];

  it('reads the title, description, canonical and connection hints, not charset or viewport', async () => {
    expect(
      await head(
        [
          '<meta charset="utf-8"><meta name="viewport" content="width=device-width">',
          '<title>Site</title><meta name="description" content="d">',
          '<link rel="canonical" href="https://a.test/"><link rel="preconnect" href="https://b.test">',
          '<link rel="dns-prefetch" href="https://c.test"><link rel="stylesheet" href="/a.css">'
        ].join('')
      )
    ).toEqual([
      { kind: 'title', text: 'Site', value: 'static' },
      { kind: 'meta', name: 'description', value: 'static', text: 'd' },
      expect.objectContaining({ kind: 'link', rel: 'canonical' }),
      expect.objectContaining({ kind: 'link', rel: 'preconnect' }),
      expect.objectContaining({ kind: 'link', rel: 'dns-prefetch' })
    ]);
  });

  it('turns a %…% placeholder into a dynamic value, every one of them', async () => {
    const tags = await head('<title>%one% - %two%</title><meta name="description" content="%desc%">');

    expect(tags).toEqual([
      { kind: 'title', value: 'dynamic' },
      expect.objectContaining({ kind: 'meta', name: 'description', value: 'dynamic' })
    ]);
  });

  it('ignores a tag inside a comment, every comment, and any script or style, whatever its closing spelling', async () => {
    const tags = await head(
      [
        '<!-- <title>one</title> --><meta name="author" content="a"><!-- <meta name="description" content="two"> -->',
        '<script>document.title = "</head><title>x</title>"</script ><meta name="keywords" content="k">',
        '<script>"</head><meta name=robots>"</script><link rel="canonical" href="/c">',
        '<SCRIPT>"</head><title>y</title>"</SCRIPT><link rel="preconnect" href="/p">',
        '<style>/* </head><title>z</title> */</style ><link rel="dns-prefetch" href="/d">',
        '<style>/* </head><title>w</title> */</style><meta name="theme-color" content="t">',
        '<STYLE>/* </head><title>v</title> */</STYLE>',
        '<title>Real</title>'
      ].join('\n')
    );

    expect(tags.map((t) => (t.kind === 'meta' ? t.name : t.kind === 'link' ? t.rel : t.kind))).toEqual([
      'author',
      'keywords',
      'canonical',
      'preconnect',
      'dns-prefetch',
      'theme-color',
      'title'
    ]);
  });

  it('is not cut short by a closing head tag inside a comment', async () => {
    const tags = await head('<!-- </head> --><meta name="author" content="a"><!-- </head> --><title>Real</title>');

    expect(tags.map((t) => t.kind)).toEqual(['meta', 'title']);
  });

  it('reads a JSON-LD script however its type attribute and closing tag are written', async () => {
    const ld = '{"@type":"Thing"}';
    const variants = [
      `<script type="application/ld+json">${ld}</script>`,
      `<script data-x="1" id="y" type="application/ld+json">${ld}</script>`,
      `<script type = "application/ld+json">${ld}</script>`,
      `<script type=application/ld+json>${ld}</script>`,
      `<script type='application/ld+json'>${ld}</script>`,
      `<script type="application/ld+json">${ld}</script >`,
      `<script type="application/ld+json">${ld}</script\n>`,
      `<script type="application/ld+json">${ld}</SCRIPT>`,
      `<SCRIPT type="application/ld+json">${ld}</SCRIPT>`,
      `<script type="application/ld+json">${ld}</script/>`,
      `<script type="application/ld+json">${ld}</script x>`
    ];
    for (const script of variants) {
      expect([script, (await head(`${script}<title>T</title>`)).map((t) => t.kind)]).toEqual([
        script,
        ['jsonld', 'title']
      ]);
    }
  });

  it('keeps the case of what looks like a tag in a value', async () => {
    const tags = await head(
      `<META name="description" content="Use <MyWidget>"><SCRIPT type="application/ld+json">{"name":"<Brand></B>"}</SCRIPT>`
    );

    expect(JSON.stringify(tags)).toContain('Use <MyWidget>');
    expect(JSON.stringify(tags)).toContain('<Brand></B>');
  });

  it('reads tag names in any case', async () => {
    const tags = await head('<SCRIPT>if (a < b) {}</SCRIPT><TITLE>T</TITLE><Meta name="description" content="d">');

    expect(tags.map((t) => t.kind)).toEqual(['title', 'meta']);
  });

  it('reads two JSON-LD scripts and drops the scripts around them', async () => {
    const tags = await head(
      [
        '<script>var a = 1</script>',
        '<script type="application/ld+json">{"@type":"A"}</script>',
        '<script>var b = 2</script>',
        '<script type="application/ld+json">{"@type":"B"}</script>'
      ].join('')
    );

    expect(tags.map((t) => t.kind)).toEqual(['jsonld', 'jsonld']);
  });

  it('marks a JSON-LD body holding a placeholder dynamic, and leaves percent-encoding alone', async () => {
    const jsonld = async (body: string) =>
      (await head(`<script type="application/ld+json">${body}</script>`)).map((t) => t.value);

    expect(await jsonld('{"name":"%sveltekit.head%"}')).toEqual(['dynamic']);
    expect(await jsonld('{"name":"%SITE_NAME%"}')).toEqual(['dynamic']);
    expect(await jsonld('{"name":"it%E2%80%99s", "x": "%e2%80%99"}')).toEqual(['static']);
  });

  it('reads a head that has no closing tag, up to the body, and the head tag with attributes', async () => {
    const noClose = await shell('<html><head lang="x"><title>A</title><body><title>B</title></body></html>');
    const bare = await shell('<head><title>C</title>');

    expect(noClose.appHtmlHeadTags).toEqual([{ kind: 'title', text: 'A', value: 'static' }]);
    expect(bare.appHtmlHeadTags).toEqual([{ kind: 'title', text: 'C', value: 'static' }]);
  });

  it('reads an upper-case head, and a closing tag with a space before the bracket', async () => {
    const upper = await shell('<HEAD><title>U</title></HEAD><body><title>V</title></body>');
    const spaced = await shell('<head><title>S</title></head ><title>after</title><body></body>');

    expect(upper.appHtmlHeadTags).toEqual([{ kind: 'title', text: 'U', value: 'static' }]);
    expect(spaced.appHtmlHeadTags).toEqual([{ kind: 'title', text: 'S', value: 'static' }]);
  });

  it('reads no head tags from a shell without a head or one the Svelte parser rejects', async () => {
    expect((await shell('<body><title>x</title></body>')).appHtmlHeadTags).toEqual([]);
    expect((await shell('<head><title>unclosed</head>')).appHtmlHeadTags).toEqual([]);
  });
});

describe('collectProjectFacts — shell head comments', () => {
  it('lists every comment in the head, only the head', async () => {
    const html =
      '<head attr="1"><!-- one --><title>t</title><!-- two --></head>\n<!-- three --><body><!-- four --></body>';

    expect((await shell(html)).appHtmlHeadComments).toEqual(['<!-- one -->', '<!-- two -->']);
  });

  it('stops at a closing head tag written with a space, and at an upper-case one', async () => {
    expect((await shell('<head><!-- a --></head ><!-- b --><body></body>')).appHtmlHeadComments).toEqual([
      '<!-- a -->'
    ]);
    expect((await shell('<HEAD><!-- a --></HEAD><!-- b --><body></body>')).appHtmlHeadComments).toEqual(['<!-- a -->']);
  });

  it('is empty for a shell without a head, and for a head without comments', async () => {
    expect((await shell('<body><!-- a --></body>')).appHtmlHeadComments).toEqual([]);
    expect((await shell('<head><title>t</title></head>')).appHtmlHeadComments).toEqual([]);
  });
});

describe('collectProjectFacts — robots.txt', () => {
  const robots = async (content: string) =>
    (await collectProjectFacts(createMemoryRuntime({ 'static/robots.txt': content }), '')).robotsReferencesSitemap;

  it('finds a Sitemap line at the start of a line, indented or not, in any case', async () => {
    expect(await robots('User-agent: *\nSitemap: https://a.test/sitemap.xml')).toBe(true);
    expect(await robots('User-agent: *\n  sitemap: https://a.test/sitemap.xml')).toBe(true);
  });

  it('does not take a sitemap: that sits inside another line', async () => {
    expect(await robots('User-agent: *\nDisallow: /sitemap:private')).toBe(false);
    expect(await robots('# sitemap: later')).toBe(false);
  });

  it('leaves the fact unset for a robots.txt it cannot read, and when there is none', async () => {
    const rt = unreadable(createMemoryRuntime({ 'static/robots.txt': 'Sitemap: x' }), 'static/robots.txt');

    expect((await collectProjectFacts(rt, '')).robotsReferencesSitemap).toBeUndefined();
    expect((await collectProjectFacts(createMemoryRuntime({}), '')).robotsReferencesSitemap).toBeUndefined();
  });
});

describe('collectProjectFacts — config facts', () => {
  it('sets no optional fact for a project without configs, a robots file or a shell', async () => {
    expect(await collectProjectFacts(createMemoryRuntime({}), '')).toStrictEqual({
      hasRobotsTxt: false,
      hasSitemap: false,
      htmlLang: { presence: 'none', value: 'absent' }
    });
  });

  it('sets only the facts a config answers: the aliases of a bare kit.alias, with no component or head layer', async () => {
    const rt = createMemoryRuntime({
      'svelte.config.js': `export default { kit: { alias: { '@': 'src/lib' } } };`
    });
    const facts = await collectProjectFacts(rt, '');

    expect(Object.keys(facts).sort()).toEqual(['hasRobotsTxt', 'hasSitemap', 'htmlLang', 'kitAliases']);
  });

  it('reads only the first svelte config, and nothing from one it cannot read', async () => {
    const files = {
      'svelte.config.js': `export default { kit: { paths: { base: '/js' } } };`,
      'svelte.config.ts': `export default { kit: { paths: { base: '/ts' } } };`
    };

    const both = await collectProjectFacts(createMemoryRuntime(files), '');
    expect(both.kitPathsBase).toEqual({ file: 'svelte.config.js', value: '/js' });
    const locked = await collectProjectFacts(unreadable(createMemoryRuntime(files), 'svelte.config.js'), '');
    expect(locked.kitPathsBase).toBeUndefined();
  });

  it('reads no Kit option from svelte.config when the Vite config, whose plugin options would outrank it, cannot be read', async () => {
    const files = {
      'vite.config.ts': `export default { plugins: [sveltekit({ csrf: { checkOrigin: true } })] };`,
      'svelte.config.js': `export default { kit: { csrf: { checkOrigin: false }, paths: { base: '/x' } } };`
    };

    const locked = await collectProjectFacts(unreadable(createMemoryRuntime(files), 'vite.config.ts'), '');
    expect(locked.csrfDisabled).toBeUndefined();
    expect(locked.kitPathsBase).toBeUndefined();
    const absent = await collectProjectFacts(
      createMemoryRuntime({ 'svelte.config.js': files['svelte.config.js'] }),
      ''
    );
    expect(absent.csrfDisabled).toMatchObject({ file: 'svelte.config.js', option: 'checkOrigin' });
    expect(absent.kitPathsBase).toEqual({ file: 'svelte.config.js', value: '/x' });
  });

  it('leaves the minify fact unset for a Vite config it cannot read', async () => {
    const rt = createMemoryRuntime({ 'vite.config.ts': `export default { build: { minify: false } };\n` });

    expect((await collectProjectFacts(unreadable(rt, 'vite.config.ts'), '')).viteMinifyDisabled).toBeUndefined();
  });
});
