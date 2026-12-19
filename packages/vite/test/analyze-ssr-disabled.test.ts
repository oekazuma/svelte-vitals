import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import type { KitModuleFacts } from '@svelte-vitals/core/internal';
import { analyze, ssrDisabledRouteMatcher } from '../src/analyze.js';
import { svelteVitals } from '../src/index.js';

// What SvelteKit writes for an `ssr = false` route: app.html with the client bootstrap, no page.
const SHELL = `<html lang="en"><head><meta charset="utf-8"/></head><body><div style="display: contents"><script>{}</script></div></body></html>`;
const PAGE = `<html lang="en"><head><title>Home</title><meta name="description" content="d"/></head><body><main><h1>Home</h1></main></body></html>`;

async function fixture(files: Record<string, string>): Promise<{ cwd: string; pages: string }> {
  const cwd = await mkdtemp(join(tmpdir(), 'sv-ssr-off-'));
  const pages = join(cwd, '.svelte-kit/output/prerendered/pages');
  for (const [rel, content] of Object.entries(files)) {
    const path = rel.endsWith('.html') ? join(pages, rel) : join(cwd, rel);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, content);
  }
  return { cwd, pages };
}

describe('ssrDisabledRouteMatcher', () => {
  // The matcher reads only `file`, `kind`, `ssrDisabled`, `ssrEnabled`, `ssrTrue` and `parseFailed`.
  type Option = 'off' | 'on' | 'unknown' | 'unparsed';
  const facts = (file: string, option: Option = 'off') =>
    ({
      file,
      kind: file.includes('.server.') ? 'server' : 'universal',
      ...(option === 'off'
        ? { ssrDisabled: { line: 0 } }
        : option === 'on'
          ? { ssrEnabled: true, ssrTrue: true }
          : option === 'unknown'
            ? { ssrEnabled: true }
            : { parseFailed: true })
    }) as KitModuleFacts;
  const pages = (...dirs: string[]) => dirs.map((d) => `src/routes/${d ? `${d}/` : ''}+page.svelte`);

  it('a root +layout covers every route, (group) directories are not URL segments', () => {
    const is = ssrDisabledRouteMatcher([facts('src/routes/(app)/+layout.ts')], pages('(app)', '(app)/about'));
    expect(is('/')).toBe(true);
    expect(is('/about')).toBe(true);
  });

  it('takes only a whole (group) directory out of the path, whatever its name', () => {
    const slug = [facts('src/routes/[slug]/+page.ts')];
    expect(ssrDisabledRouteMatcher(slug, pages('[slug]', '(g[1])/about'))('/about')).toBe(false);
    const docs = [facts('src/routes/docs/[slug]/+page.ts')];
    for (const literal of ['(draft))', '(a)(b)'])
      expect(ssrDisabledRouteMatcher(docs, pages('docs/[slug]', `docs/intro/${literal}`))('/docs/intro')).toBe(true);
  });

  it('a +page covers only its own route, a +layout its subtree', () => {
    const routes = pages('', 'spa', 'spa/child', 'spam');
    const page = ssrDisabledRouteMatcher([facts('src/routes/spa/+page.server.js')], routes);
    expect(page('/spa')).toBe(true);
    expect(page('/spa/child')).toBe(false);
    const layout = ssrDisabledRouteMatcher([facts('src/routes/spa/+layout.ts')], routes);
    expect(layout('/spa')).toBe(true);
    expect(layout('/spa/child')).toBe(true);
    expect(layout('/spam')).toBe(false);
    expect(layout('/')).toBe(false);
  });

  it('matches concrete rendered paths against [param], [...rest] and [[optional]] segments', () => {
    const param = ssrDisabledRouteMatcher([facts('src/routes/docs/[slug=word]/+page.ts')], pages('docs/[slug=word]'));
    expect(param('/docs/intro')).toBe(true);
    expect(param('/docs/intro/deep')).toBe(false);
    const rest = ssrDisabledRouteMatcher([facts('src/routes/docs/[...path]/+page.ts')], pages('docs/[...path]'));
    expect(rest('/docs')).toBe(true);
    expect(rest('/docs/a/b')).toBe(true);
    const optional = ssrDisabledRouteMatcher([facts('src/routes/[[lang]]/about/+page.ts')], pages('[[lang]]/about'));
    expect(optional('/about')).toBe(true);
    expect(optional('/ja/about')).toBe(true);
    expect(optional('/ja/x/about')).toBe(false);
    // SvelteKit's default `entries: ['*']` prerenders `/` for a `[[lang]]` root page.
    const optionalRoot = ssrDisabledRouteMatcher([facts('src/routes/[[lang]]/+page.ts')], pages('[[lang]]'));
    expect(optionalRoot('/')).toBe(true);
    expect(optionalRoot('/ja')).toBe(true);
    const root = ssrDisabledRouteMatcher([facts('src/routes/+page.ts')], pages('', 'about'));
    expect(root('/')).toBe(true);
    expect(root('/about')).toBe(false);
  });

  it('ignores modules that cannot carry the page option, and modules with SSR on', () => {
    const is = ssrDisabledRouteMatcher(
      [facts('src/routes/+server.ts'), facts('src/hooks.server.ts'), facts('src/routes/+layout.ts', 'on')],
      pages('')
    );
    expect(is('/')).toBe(false);
  });

  it('reads a page or layout that turns SSR back on under a disabled layout', () => {
    const is = ssrDisabledRouteMatcher(
      [
        facts('src/routes/+layout.ts'),
        facts('src/routes/+page.ts', 'on'),
        facts('src/routes/docs/+layout.ts', 'on'),
        facts('src/routes/docs/draft/+page.ts')
      ],
      pages('', 'docs/intro', 'docs/draft', 'dashboard')
    );
    expect(is('/')).toBe(false);
    expect(is('/docs/intro')).toBe(false);
    expect(is('/docs/draft')).toBe(true);
    expect(is('/dashboard')).toBe(true);
  });

  it('turns SSR back on only for a literal true, and reads an export it cannot evaluate as inheriting', () => {
    const is = ssrDisabledRouteMatcher(
      [facts('src/routes/+layout.ts'), facts('src/routes/flagged/+page.ts', 'unknown')],
      pages('flagged', 'plain')
    );
    expect(is('/flagged')).toBe(true);
    const on = ssrDisabledRouteMatcher([facts('src/routes/flagged/+page.ts', 'unknown')], pages('flagged'));
    expect(on('/flagged')).toBe(false);
  });

  it('places a route in its own (group), and reads an unparsed option file as inheriting', () => {
    const is = ssrDisabledRouteMatcher(
      [
        facts('src/routes/(app)/+layout.ts'),
        facts('src/routes/(site)/+layout.ts', 'on'),
        facts('src/routes/(app)/settings/+page.ts', 'unparsed')
      ],
      pages('(app)/dashboard', '(app)/settings', '(site)/about')
    );
    expect(is('/dashboard')).toBe(true);
    expect(is('/settings')).toBe(true);
    expect(is('/about')).toBe(false);
  });

  it('matches literal dots in a directory name literally, every one of them', () => {
    const is = ssrDisabledRouteMatcher([facts('src/routes/v1.2.3/+page.ts')], []);
    expect(is('/v1.2.3')).toBe(true);
    expect(is('/v1x2x3')).toBe(false);
    expect(is('/v1.2x3')).toBe(false);
  });

  it('anchors a partly-dynamic segment to the path it describes', () => {
    const rest = ssrDisabledRouteMatcher([facts('src/routes/a[...b]/+page.ts')], []);
    for (const path of ['/a', '/ax', '/a/b/c', '/ax/y']) expect(rest(path), path).toBe(true);
    expect(rest('/b')).toBe(false);
    expect(rest('/x/a')).toBe(false);
    const restTail = ssrDisabledRouteMatcher([facts('src/routes/[...b]x/+page.ts')], []);
    for (const path of ['/x', '/qx', '/p/qx']) expect(restTail(path), path).toBe(true);
    expect(restTail('/q')).toBe(false);
    const optional = ssrDisabledRouteMatcher([facts('src/routes/a[[b=word]]c/+page.ts')], []);
    for (const path of ['/ac', '/axc']) expect(optional(path), path).toBe(true);
    for (const path of ['/a', '/a/c']) expect(optional(path), path).toBe(false);
    const param = ssrDisabledRouteMatcher([facts('src/routes/a[b]/+page.ts')], []);
    expect(param('/ax')).toBe(true);
    expect(param('/a')).toBe(false);
  });

  it('keeps a directory that only contains parentheses as a URL segment', () => {
    const inner = ssrDisabledRouteMatcher([facts('src/routes/x(g)/+page.ts')], []);
    expect(inner('/x(g)')).toBe(true);
    expect(inner('/')).toBe(false);
    const tail = ssrDisabledRouteMatcher([facts('src/routes/(g)x/+page.ts')], []);
    expect(tail('/(g)x')).toBe(true);
    expect(tail('/')).toBe(false);
  });

  it('reads only page files that sit directly under the app src/routes', () => {
    const modules = [facts('src/routes/about/+page.ts')];
    expect(ssrDisabledRouteMatcher(modules, ['packages/x/src/routes/about/+page.svelte'])('/about')).toBe(true);
    expect(ssrDisabledRouteMatcher(modules, ['src/routes/about/+page.svelte.orig'])('/about')).toBe(true);
  });

  it("reads a page with a layout reset in its name as that route's page", () => {
    const modules = [facts('src/routes/+layout.ts'), facts('src/routes/about/+page.ts', 'on')];
    expect(ssrDisabledRouteMatcher(modules, ['src/routes/about/+page@item.svelte'])('/about')).toBe(false);
    expect(ssrDisabledRouteMatcher(modules, ['src/routes/about/+page.svelte'])('/about')).toBe(false);
  });

  it('reads only +page/+layout option modules that sit directly under the app src/routes', () => {
    const is = (file: string) => ssrDisabledRouteMatcher([facts(file)], [])('/about');
    expect(is('src/routes/about/+page.ts')).toBe(true);
    expect(is('lib/src/routes/about/+page.ts')).toBe(false);
    expect(is('src/routes/about/+page.js.map')).toBe(false);
  });

  it('is not a shell under a layout that leaves SSR on', () => {
    const is = ssrDisabledRouteMatcher([facts('src/routes/+layout.ts', 'on')], []);
    expect(is('/anything')).toBe(false);
  });

  it('reads a path with a page of its own from that page, not from a parameter that matches it too', () => {
    const is = ssrDisabledRouteMatcher(
      [facts('src/routes/docs/[slug]/+page.ts'), facts('src/routes/a[...b]/+page.ts')],
      pages('docs/[slug]', '(site)/docs/intro', 'a[...b]', 'a')
    );
    expect(is('/docs/intro')).toBe(false);
    expect(is('/docs/other')).toBe(true);
    expect(is('/a')).toBe(false);
    expect(is('/a/b')).toBe(true);
    const reverse = ssrDisabledRouteMatcher(
      [facts('src/routes/docs/intro/+page.ts')],
      pages('docs/[slug]', 'docs/intro')
    );
    expect(reverse('/docs/intro')).toBe(true);
    expect(reverse('/docs/other')).toBe(false);
  });

  it('is a shell when a page with an optional parameter, which can win over a page without one, is', () => {
    const is = ssrDisabledRouteMatcher(
      [facts('src/routes/[[lang]]/about/+page.ts')],
      pages('[[lang]]/about', 'en/about', '[[lang]]/team', 'en/team')
    );
    expect(is('/en/about')).toBe(true);
    expect(is('/en/team')).toBe(false);
  });

  it('is a shell when any of several pages with a parameter that match the route is one', () => {
    const is = ssrDisabledRouteMatcher([facts('src/routes/[...rest]/+page.ts')], pages('docs/[slug]', '[...rest]'));
    expect(is('/docs/intro')).toBe(true);
  });
});

describe('analyze: routes with ssr = false', () => {
  let root: { cwd: string; pages: string };
  let scoped: { cwd: string; pages: string };
  beforeAll(async () => {
    root = await fixture({
      'src/routes/+layout.ts': 'export const prerender = true;\nexport const ssr = false;\n',
      'src/routes/+page.svelte': '<svelte:head><title>Home</title></svelte:head><main><h1>Home</h1></main>',
      'src/lib/List.svelte': '{#each items as item}<li>{item}</li>{/each}',
      'index.html': SHELL,
      'about.html': SHELL
    });
    scoped = await fixture({
      'src/routes/app/+layout.ts': 'export const ssr = false;\n',
      'index.html': PAGE,
      'app.html': SHELL,
      'app/settings.html': SHELL
    });
  });
  afterAll(async () => {
    await rm(root.cwd, { recursive: true, force: true });
    await rm(scoped.cwd, { recursive: true, force: true });
  });

  it('drops the shell routes instead of reporting them as missing everything', async () => {
    const r = await analyze(root.pages, root.cwd, { report: false });
    // Component and Kit-module findings carry their file as `route`; rendered routes start with '/'.
    expect(r.results.filter((x) => x.route?.startsWith('/'))).toEqual([]);
    expect(r.failed).toBe(false);
    expect(r.warnings).toContain(
      'skipped 2 prerendered route(s) with ssr = false — their HTML is the app shell, not the page; ' +
        'run `npx svelte-vitals` to check them from source: /, /about'
    );
    expect(r.consoleReport).toContain('Analyzed 0 prerendered route(s) (skipped 2 with ssr = false).');
    // Files found, not routes analyzed: plugin.ts reads 0 as "no build output" and skips the gate.
    expect(r.routeCount).toBe(2);
  });

  it('treats `ssr = dev` as off: a production build prerenders the shells', async () => {
    const dev = await fixture({
      'src/routes/+layout.ts':
        "import { dev } from '$app/environment';\nexport const prerender = 'auto';\nexport const ssr = dev;\n",
      'index.html': SHELL,
      'admin.html': SHELL
    });
    try {
      const r = await analyze(dev.pages, dev.cwd, { report: false });
      expect(r.results.filter((x) => x.route?.startsWith('/'))).toEqual([]);
      expect(r.warnings.some((w) => w.startsWith('skipped 2 prerendered route(s)'))).toBe(true);
    } finally {
      await rm(dev.cwd, { recursive: true, force: true });
    }
  });

  it('drops every route under the hash router, which never server-renders', async () => {
    const hash = await fixture({
      'svelte.config.js': "export default { kit: { router: { type: 'hash' } } };\n",
      'index.html': SHELL
    });
    try {
      const r = await analyze(hash.pages, hash.cwd, { report: false });
      expect(r.results.filter((x) => x.route?.startsWith('/'))).toEqual([]);
      expect(r.consoleReport).toContain('Analyzed 0 prerendered route(s) (skipped 1 with the hash router).');
    } finally {
      await rm(hash.cwd, { recursive: true, force: true });
    }
  });

  it('reads the hash router from the sveltekit() options in the Vite config', async () => {
    const hash = await fixture({
      'vite.config.ts':
        "import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit({ router: { type: 'hash' } })] };\n",
      'index.html': SHELL
    });
    try {
      const r = await analyze(hash.pages, hash.cwd, { report: false });
      expect(r.consoleReport).toContain('Analyzed 0 prerendered route(s) (skipped 1 with the hash router).');
    } finally {
      await rm(hash.cwd, { recursive: true, force: true });
    }
  });

  it('analyzes a page that turns SSR back on under a disabled root layout', async () => {
    const back = await fixture({
      'src/routes/+layout.ts': 'export const ssr = false;\n',
      'src/routes/+page.ts': 'export const ssr = true;\nexport const prerender = true;\n',
      'src/routes/+page.svelte': '<h1>Home</h1>',
      'src/routes/dashboard/+page.svelte': '<h1>Dashboard</h1>',
      'index.html': `<html lang="en"><head><meta charset="utf-8"/></head><body><main><h1>Home</h1></main></body></html>`,
      'dashboard.html': SHELL
    });
    try {
      const r = await analyze(back.pages, back.cwd, { report: false });
      const routes = new Set(r.results.map((x) => x.route).filter((x) => x?.startsWith('/')));
      expect(routes).toEqual(new Set(['/']));
      expect(r.results.some((x) => x.route === '/' && x.id === 'seo/title-presence')).toBe(true);
      expect(r.warnings.some((w) => w.startsWith('skipped 1 prerendered route(s)') && w.endsWith(': /dashboard'))).toBe(
        true
      );
    } finally {
      await rm(back.cwd, { recursive: true, force: true });
    }
  });

  it('keeps routes outside the ssr = false subtree', async () => {
    const r = await analyze(scoped.pages, scoped.cwd, { report: false });
    const routes = new Set(r.results.map((x) => x.route).filter((x) => x?.startsWith('/')));
    expect(routes).toEqual(new Set(['/']));
    expect(r.results.some((x) => x.id === 'seo/title-presence' && x.detection.presence === 'none')).toBe(false);
    expect(r.warnings.some((w) => w.startsWith('skipped 2 prerendered route(s)'))).toBe(true);
  });

  it('an all-shell SPA still writes the report and runs the source rules through the gate', async () => {
    const outFile = join(root.cwd, 'report.json');
    const p = svelteVitals({ cwd: root.cwd, ui: false, report: false, outFile, failOn: 'warning' }) as Plugin;
    const hook = typeof p.closeBundle === 'function' ? p.closeBundle : p.closeBundle?.handler;
    await expect((hook as () => Promise<void>).call({})).rejects.toThrow(/svelte-vitals: build failed/);
    const report = JSON.parse(await readFile(outFile, 'utf8'));
    expect(report.rules['correctness/each-key'].findings).toBe(1);
    expect(report.routes.filter((r: { route: string }) => r.route.startsWith('/'))).toEqual([]);
  });
});
