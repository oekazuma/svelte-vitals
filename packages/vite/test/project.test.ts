import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BuildKitOptions } from '../src/kit-options.js';
import { collectRenderedProject } from '../src/providers/rendered/project.js';

describe('collectRenderedProject', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sv-proj-'));
    await mkdir(join(dir, 'static'), { recursive: true });
    await writeFile(join(dir, 'static', 'robots.txt'), 'x');
    await mkdir(join(dir, 'src', 'routes', 'sitemap.xml'), { recursive: true });
    await writeFile(join(dir, 'src', 'routes', 'sitemap.xml', '+server.ts'), 'export function GET(){}');
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  it('detects robots (static) and sitemap (endpoint) from source; passes htmlLang through', async () => {
    const p = await collectRenderedProject(dir, { presence: 'own', value: 'static' });
    expect(p.hasRobotsTxt).toBe(true);
    expect(p.hasSitemap).toBe(true);
    expect(p.htmlLang).toEqual({ presence: 'own', value: 'static' });
  });

  it('detects endpoints inside route groups, but not under a URL segment', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'sv-proj-group-'));
    for (const rel of ['(marketing)/sitemap.xml', 'blog/robots.txt']) {
      await mkdir(join(cwd, 'src', 'routes', rel), { recursive: true });
      await writeFile(join(cwd, 'src', 'routes', rel, '+server.ts'), 'export function GET(){}');
    }
    const p = await collectRenderedProject(cwd, { presence: 'none', value: 'absent' });
    expect(p.hasSitemap).toBe(true);
    expect(p.hasRobotsTxt).toBe(false);
    await rm(cwd, { recursive: true, force: true });
  });

  it('reports missing robots/sitemap', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'sv-proj-empty-'));
    const p = await collectRenderedProject(empty, { presence: 'none', value: 'absent' });
    expect(p.hasRobotsTxt).toBe(false);
    expect(p.hasSitemap).toBe(false);
    expect(p).toEqual({
      hasRobotsTxt: false,
      hasSitemap: false,
      htmlLang: { presence: 'none', value: 'absent' }
    });
    await rm(empty, { recursive: true, force: true });
  });
});

describe('collectRenderedProject: robotsReferencesSitemap', () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'sv-robots-vite-'));
    await mkdir(join(cwd, 'static'), { recursive: true });
  });
  afterEach(async () => rm(cwd, { recursive: true, force: true }));

  it('true when static/robots.txt has a Sitemap: line', async () => {
    await writeFile(join(cwd, 'static/robots.txt'), 'User-agent: *\nAllow: /\nSitemap: https://e.com/sitemap.xml\n');
    expect((await collectRenderedProject(cwd, { presence: 'none', value: 'absent' })).robotsReferencesSitemap).toBe(
      true
    );
  });
  it('false when static/robots.txt lacks a Sitemap: line', async () => {
    await writeFile(join(cwd, 'static/robots.txt'), 'User-agent: *\nAllow: /\n');
    expect((await collectRenderedProject(cwd, { presence: 'none', value: 'absent' })).robotsReferencesSitemap).toBe(
      false
    );
  });
  it('undefined when there is no static robots.txt', async () => {
    const p = await collectRenderedProject(cwd, { presence: 'none', value: 'absent' });
    expect(p.robotsReferencesSitemap).toBeUndefined();
  });
  it('true for an indented Sitemap: line', async () => {
    await writeFile(join(cwd, 'static/robots.txt'), 'User-agent: *\n  \tSitemap: https://e.com/sitemap.xml\n');
    expect((await collectRenderedProject(cwd, { presence: 'none', value: 'absent' })).robotsReferencesSitemap).toBe(
      true
    );
  });
  it('false when sitemap: appears only mid-line or in a comment', async () => {
    await writeFile(join(cwd, 'static/robots.txt'), 'User-agent: *\n# my-sitemap: none\nDisallow: /x-sitemap:\n');
    expect((await collectRenderedProject(cwd, { presence: 'none', value: 'absent' })).robotsReferencesSitemap).toBe(
      false
    );
  });
});

describe('collectRenderedProject: kitPathsBase', () => {
  let cwd: string;
  const htmlLang = { presence: 'none', value: 'absent' } as const;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'sv-base-vite-'));
  });
  afterEach(async () => rm(cwd, { recursive: true, force: true }));

  it('reads a literal base from svelte.config.js', async () => {
    await writeFile(join(cwd, 'svelte.config.js'), `export default { kit: { paths: { base: '/docs' } } };`);
    expect((await collectRenderedProject(cwd, htmlLang)).kitPathsBase).toEqual({
      value: '/docs',
      file: 'svelte.config.js'
    });
  });
});

describe('collectRenderedProject: kitAliases', () => {
  let cwd: string;
  const htmlLang = { presence: 'none', value: 'absent' } as const;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'sv-alias-vite-'));
  });
  afterEach(async () => rm(cwd, { recursive: true, force: true }));

  it('reads kit.alias and kit.files.lib from svelte.config.js, $lib first', async () => {
    await writeFile(
      join(cwd, 'svelte.config.js'),
      `export default { kit: { files: { lib: 'src/library' }, alias: { '$data': 'src/data' } } };`
    );
    expect((await collectRenderedProject(cwd, htmlLang)).kitAliases).toEqual([
      { find: '$lib', replacement: 'src/library', match: 'prefix' },
      { find: '$data', replacement: 'src/data', match: 'prefix' }
    ]);
  });
});

describe('collectRenderedProject: endpoints and unreadable config', () => {
  let cwd: string;
  const htmlLang = { presence: 'none', value: 'absent' } as const;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'sv-proj-misc-'));
  });
  afterEach(async () => rm(cwd, { recursive: true, force: true }));

  it('detects a robots.txt endpoint without a sitemap one', async () => {
    await mkdir(join(cwd, 'src/routes/robots.txt'), { recursive: true });
    await writeFile(join(cwd, 'src/routes/robots.txt/+server.ts'), 'export function GET(){}');
    const p = await collectRenderedProject(cwd, htmlLang);
    expect(p.hasRobotsTxt).toBe(true);
    expect(p.hasSitemap).toBe(false);
  });

  it('detects a robots.txt endpoint inside a route group', async () => {
    await mkdir(join(cwd, 'src/routes/(site)/robots.txt'), { recursive: true });
    await writeFile(join(cwd, 'src/routes/(site)/robots.txt/+server.ts'), 'export function GET(){}');
    expect((await collectRenderedProject(cwd, htmlLang)).hasRobotsTxt).toBe(true);
  });

  it('reads no config when the first candidate exists but cannot be read', async () => {
    // A directory named like the config: it exists, but reading it fails — the later candidate is not a fallback.
    await mkdir(join(cwd, 'svelte.config.js'));
    await writeFile(join(cwd, 'svelte.config.ts'), `export default { kit: { paths: { base: '/docs' } } };`);
    const p = await collectRenderedProject(cwd, htmlLang);
    expect(p.kitPathsBase).toBeUndefined();
  });

  it('reads package.json "imports" as aliases', async () => {
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ imports: { '#lib/*': './src/lib/*' } }));
    const p = await collectRenderedProject(cwd, htmlLang);
    expect(p.kitAliases).toContainEqual({ find: '#lib', replacement: 'src/lib', match: 'contents' });
  });

  it('reads the hash router flag and leaves it out otherwise', async () => {
    expect((await collectRenderedProject(cwd, htmlLang)).kitHashRouter).toBeUndefined();
    await writeFile(join(cwd, 'svelte.config.js'), `export default { kit: { router: { type: 'hash' } } };`);
    expect((await collectRenderedProject(cwd, htmlLang)).kitHashRouter).toBe(true);
  });

  it('reads the Kit options of the Vite config file Vite loaded, not of the first conventional one', async () => {
    const off = `import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit({ csrf: { checkOrigin: false } })] };`;
    const on = `import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit()] };`;
    await writeFile(join(cwd, 'vite.config.ts'), off);
    await writeFile(join(cwd, 'vite.prod.config.ts'), on);
    expect((await collectRenderedProject(cwd, htmlLang)).csrfDisabled?.file).toBe('vite.config.ts');
    expect(
      (await collectRenderedProject(cwd, htmlLang, join(cwd, 'vite.prod.config.ts'))).csrfDisabled
    ).toBeUndefined();
    await writeFile(join(cwd, 'vite.prod.config.ts'), off);
    expect((await collectRenderedProject(cwd, htmlLang, join(cwd, 'vite.prod.config.ts'))).csrfDisabled?.file).toBe(
      'vite.prod.config.ts'
    );
  });

  it('reads no Kit options of svelte.config when the Vite config file Vite loaded cannot be read', async () => {
    await writeFile(
      join(cwd, 'svelte.config.js'),
      `export default { kit: { csrf: { checkOrigin: false }, paths: { base: '/app' }, alias: { $a: 'src/a' } } };`
    );
    const loaded = await collectRenderedProject(cwd, htmlLang, join(cwd, 'vite.gone.config.ts'));
    expect(loaded.csrfDisabled).toBeUndefined();
    expect(loaded.kitPathsBase).toBeUndefined();
    expect(loaded.kitAliases).toBeUndefined();
    expect((await collectRenderedProject(cwd, htmlLang)).csrfDisabled?.file).toBe('svelte.config.js');
  });

  it('reads a disabled cross-site form check and leaves it out otherwise', async () => {
    expect((await collectRenderedProject(cwd, htmlLang)).csrfDisabled).toBeUndefined();
    await writeFile(join(cwd, 'svelte.config.js'), `export default { kit: { csrf: { checkOrigin: false } } };`);
    expect((await collectRenderedProject(cwd, htmlLang)).csrfDisabled).toMatchObject({
      file: 'svelte.config.js',
      line: 1
    });
  });
});

describe('collectRenderedProject: workspace packages', () => {
  let root: string;
  const htmlLang = { presence: 'none', value: 'absent' } as const;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sv-proj-ws-'));
    // `.git` bounds the upward search for the workspace definition.
    await mkdir(join(root, '.git'));
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    await mkdir(join(root, 'packages/ui'), { recursive: true });
    await writeFile(join(root, 'packages/ui/package.json'), JSON.stringify({ name: '@repo/ui' }));
  });
  afterEach(async () => rm(root, { recursive: true, force: true }));

  it('resolves a workspace dependency for components only, leaving the kit aliases as they were', async () => {
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'app', dependencies: { '@repo/ui': 'workspace:*' } })
    );
    const p = await collectRenderedProject(root, htmlLang);
    expect(p.componentAliases).toBeDefined();
    expect(p.componentAliases!.some((a) => a.find === '@repo/ui')).toBe(true);
    expect(p.kitAliases?.some((a) => a.find === '@repo/ui') ?? false).toBe(false);
  });

  it('has no component aliases of its own when no workspace package is declared', async () => {
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'app' }));
    expect((await collectRenderedProject(root, htmlLang)).componentAliases).toBeUndefined();
  });
});

describe('collectRenderedProject: the options of the build', () => {
  let cwd: string;
  const htmlLang = { presence: 'none', value: 'absent' } as const;
  const file = (name: string, source: string) => writeFile(join(cwd, name), source);
  const read = (built?: BuildKitOptions, viteConfig: string | null = join(cwd, 'vite.config.ts')) =>
    collectRenderedProject(cwd, htmlLang, viteConfig, built);
  const plain = `import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit()] };`;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'sv-proj-built-'));
    await file('vite.config.ts', plain);
  });
  afterEach(async () => rm(cwd, { recursive: true, force: true }));

  it('wins over the source', async () => {
    await file(
      'svelte.config.js',
      `export default { kit: { router: { type: 'hash' }, csrf: { checkOrigin: false }, paths: { base: '/a' }, alias: { $a: 'src/a' } } };`
    );
    const aliases = [{ find: '$b', replacement: 'src/b', match: 'prefix' as const }];
    const p = await read({ base: '/b', hashRouter: false, csrfOff: null, aliases });
    expect(p.kitPathsBase).toEqual({ value: '/b', file: 'svelte.config.js' });
    expect(p.kitHashRouter).toBeUndefined();
    expect(p.csrfDisabled).toBeUndefined();
    expect(p.kitAliases).toEqual(aliases);
    expect((await read({ base: '' })).kitPathsBase).toBeUndefined();
  });

  it('leaves what it does not hold to the source', async () => {
    await file(
      'svelte.config.js',
      `export default { kit: { router: { type: 'hash' }, csrf: { checkOrigin: false }, paths: { base: '/a' }, alias: { $a: 'src/a' } } };`
    );
    expect(await read({})).toEqual(await read(undefined));
    expect(await read({})).toMatchObject({ kitHashRouter: true, kitPathsBase: { value: '/a' } });
  });

  it('keeps a base the source computes when this build has none', async () => {
    await file('svelte.config.js', `export default { kit: { paths: { base: process.env.BASE_PATH ?? '' } } };`);
    expect((await read({ base: '' })).kitPathsBase).toEqual({ file: 'svelte.config.js' });
    expect((await read({ base: '/repo' })).kitPathsBase).toEqual({ value: '/repo', file: 'svelte.config.js' });
  });

  it('names no file for a base the source does not have', async () => {
    expect((await read({ base: '/repo' })).kitPathsBase).toEqual({ value: '/repo' });
  });

  it('adds the package.json imports after the aliases, for components too', async () => {
    await file('package.json', JSON.stringify({ imports: { '#lib/*': './src/lib/*' } }));
    const aliases = [{ find: '$b', replacement: 'src/b', match: 'prefix' as const }];
    const p = await read({ aliases });
    expect(p.kitAliases).toEqual([...aliases, { find: '#lib', replacement: 'src/lib', match: 'contents' }]);
    expect(p.componentAliases).toBeUndefined();
  });

  it('points a disabled form check at the line that has it in the source', async () => {
    await file('svelte.config.js', `export default {\n  kit: { csrf: { trustedOrigins: ['*'] } }\n};`);
    expect((await read({ csrfOff: 'trustedOrigins' })).csrfDisabled).toMatchObject({
      file: 'svelte.config.js',
      line: 2,
      option: 'trustedOrigins'
    });
  });

  it('points a computed one at the only file that can hold it, with the directives of that file', async () => {
    const off = { csrfOff: 'checkOrigin' } as const;
    expect((await read(off)).csrfDisabled).toEqual({ option: 'checkOrigin', file: 'vite.config.ts', suppressions: [] });

    const computed = `// svelte-vitals-disable-next-line performance/minify-disabled\nexport default { kit: { csrf: { checkOrigin: process.env.ON === '1' } } };`;
    await file('svelte.config.js', computed);
    const inSvelteConfig = (await read(off)).csrfDisabled;
    expect(inSvelteConfig).toMatchObject({ file: 'svelte.config.js', suppressions: [{ line: 2 }] });
    expect(inSvelteConfig).not.toHaveProperty('line');

    await file('vite.config.ts', plain.replace('sveltekit()', 'sveltekit(options)'));
    expect((await read(off)).csrfDisabled?.file).toBe('vite.config.ts');
  });

  it('does not point a computed option at the line of another one', async () => {
    await file(
      'svelte.config.js',
      `export default {\n  kit: { csrf: { checkOrigin: process.env.ON === '1', trustedOrigins: ['*'] } }\n};`
    );
    expect((await read()).csrfDisabled).toMatchObject({ option: 'trustedOrigins', line: 2 });
    expect((await read({ csrfOff: 'checkOrigin' })).csrfDisabled).toEqual({
      option: 'checkOrigin',
      file: 'svelte.config.js',
      suppressions: []
    });
  });

  it('gives a computed one no file when two could hold it', async () => {
    const off = { csrfOff: 'checkOrigin' } as const;
    await file('svelte.config.js', `export default { kit: {} };`);
    await file('vite.config.ts', `export { default } from './shared.config.js';`);
    expect((await read(off)).csrfDisabled).toEqual({ option: 'checkOrigin' });
    expect((await read(off, null)).csrfDisabled).toEqual({ option: 'checkOrigin' });
  });
});
