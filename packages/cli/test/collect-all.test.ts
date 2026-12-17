import { describe, it, expect } from 'vitest';
import { defaultConfig } from '@svelte-vitals/core/internal';
import { collectAll } from '../src/collect-all.js';
import { createMemoryRuntime } from './helpers/memory-runtime.js';

const PROJECT = {
  'src/app.html': `<!doctype html><html lang="en"><body></body></html>`,
  'src/routes/+layout.svelte': `<script>let { children } = $props();</script>{@render children()}`,
  'src/routes/a/+page.svelte': `<svelte:head><title>A</title></svelte:head><h1>A</h1>`,
  'src/routes/b/+page.svelte': `<svelte:head><title>B</title></svelte:head><h1>B</h1>`,
  'src/lib/Card.svelte': `<script>let { title = '' } = $props();</script><h3>{title}</h3>`,
  'src/hooks.server.ts': `export async function handle({ event, resolve }) {\n  return resolve(event);\n}\n`,
  'src/routes/a/+page.server.ts': `export async function load() {\n  return {};\n}\n`
};

describe('collectAll', () => {
  it('returns facts for every route plus project-wide and component facts', async () => {
    const rt = createMemoryRuntime(PROJECT);

    const facts = await collectAll(rt, '', defaultConfig);

    expect(facts.heads.map((h) => h.route).sort()).toEqual(['/a', '/b']);
    expect(facts.images.map((i) => i.route).sort()).toEqual(['/a', '/b']);
    expect(facts.headings.map((h) => h.route).sort()).toEqual(['/a', '/b']);
    expect(facts.project.htmlLang).toEqual({ presence: 'own', value: 'static' });
    // Every .svelte under src/ is scanned, routes and $lib alike.
    expect(facts.components.map((c) => c.file).sort()).toEqual([
      'src/lib/Card.svelte',
      'src/routes/+layout.svelte',
      'src/routes/a/+page.svelte',
      'src/routes/b/+page.svelte'
    ]);
    // Non-empty on purpose: an empty-fixture assertion here would pass identically
    // if the collectKitModuleFacts call were deleted from collectAll outright.
    expect(facts.kitModules.map((m) => m.file).sort()).toEqual(['src/hooks.server.ts', 'src/routes/a/+page.server.ts']);
    expect(facts.sourceFiles).toEqual([
      'src/app.html',
      'src/hooks.server.ts',
      'src/lib/Card.svelte',
      'src/routes/+layout.svelte',
      'src/routes/a/+page.server.ts',
      'src/routes/a/+page.svelte',
      'src/routes/b/+page.svelte'
    ]);
  });

  it('filters route-scoped facts and hands the rules no component/kit-module facts when route is set', async () => {
    const rt = createMemoryRuntime(PROJECT);

    const facts = await collectAll(rt, '', defaultConfig, { route: 'a' });

    expect(facts.heads.map((h) => h.route)).toEqual(['/a']);
    expect(facts.images.map((i) => i.route)).toEqual(['/a']);
    expect(facts.headings.map((h) => h.route)).toEqual(['/a']);
    // File-scoped facts have no route attribution, so a route-filtered run skips them.
    expect(facts.components).toEqual([]);
    expect(facts.kitModules).toEqual([]);
    // `undefined`, NOT `[]` — the distinction is load-bearing. An empty inventory tells
    // architecture/unit-entry-file that the declared unit directories really are absent,
    // so it reports every declaration as inert; `undefined` means the fact was never
    // collected and the rule stays silent. Pinned here as well as in
    // analyze-project.test.ts so a break points at collectAll rather than at the CLI.
    expect(facts.sourceFiles).toBeUndefined();
  });

  it('drops the route facts of a page whose load always redirects, keeping its file-scoped facts', async () => {
    const rt = createMemoryRuntime({
      ...PROJECT,
      'src/routes/(app)/old/+page.svelte': '',
      'src/routes/(app)/old/+page.ts': `import { redirect } from '@sveltejs/kit';\nexport function load() {\n  redirect(301, '/a');\n}\n`,
      'src/routes/+layout.ts': `import { redirect } from '@sveltejs/kit';\nexport function load() {\n  redirect(301, '/a');\n}\n`
    });

    const facts = await collectAll(rt, '', defaultConfig);

    for (const list of [facts.heads, facts.images, facts.headings, facts.a11y])
      expect(list.map((f) => f.route).sort()).toEqual(['/a', '/b']);
    expect(facts.components.map((c) => c.file)).toContain('src/routes/(app)/old/+page.svelte');
    expect(facts.emptySelections).toEqual([]);

    const scoped = await collectAll(rt, '', defaultConfig, { route: '/old' });
    expect(scoped.heads).toEqual([]);
    expect(scoped.kitModules).toEqual([]);
    expect(scoped.emptySelections).toEqual([]);
  });
});

describe('collectAll — a page whose load returns only while building', () => {
  const load = `import { redirect } from '@sveltejs/kit';\nimport { building } from '$app/environment';\nexport function load() {\n  if (building) return;\n  redirect(307, '/a');\n}\n`;
  const routes = async (extra: Record<string, string>) => {
    const rt = createMemoryRuntime({ ...PROJECT, 'src/routes/go/+page.svelte': '<h1>Go</h1>', ...extra });
    return (await collectAll(rt, '', defaultConfig)).heads.map((h) => h.route).sort();
  };

  it('drops the route when nothing on its chain exports prerender', async () => {
    expect(await routes({ 'src/routes/go/+page.server.ts': load })).toEqual(['/a', '/b']);
  });

  it('keeps it when the page or a layout above may prerender it', async () => {
    const prerendered = 'export const prerender = true;\n';
    expect(await routes({ 'src/routes/go/+page.server.ts': load + prerendered })).toContain('/go');
    expect(await routes({ 'src/routes/go/+page.server.ts': load, 'src/routes/+layout.ts': prerendered })).toContain(
      '/go'
    );
  });
});

describe('collectAll — head tags a transformPageChunk writes', () => {
  it('fills the meta family on every route when the hook replaces a whole comment in the shell head', async () => {
    const files = (comment: string) => ({
      ...PROJECT,
      'src/app.html': `<!doctype html><html lang="en"><head>${comment}%sveltekit.head%</head><body></body></html>`,
      'src/hooks.server.ts': `export const handle = ({ event, resolve }) =>\n  resolve(event, { transformPageChunk: ({ html }) => html.replace('<!--seo-head-->', seo(event.url.pathname)) });\n`
    });
    const canonical = async (comment: string) =>
      (await collectAll(createMemoryRuntime(files(comment)), '', defaultConfig)).heads.map((h) =>
        h.tags.some((t) => t.kind === 'link' && t.rel === 'canonical')
      );
    expect(await canonical('<!--seo-head-->')).toEqual([true, true]);
    // A comment that only mentions the token is not the block the hook replaces.
    expect(await canonical('<!-- the hook replaces <!--seo-head--> below -->')).toEqual([false, false]);
  });
});

describe('collectAll — routes that never render', () => {
  it('drops the routes the hooks handle answers before resolve, but not with a reroute or a paths.base', async () => {
    const hooks = `export const handle = async ({ event, resolve }) => {
  const path = event.url.pathname;
  if (path === '/' && !event.locals.user) return new Response(null, { status: 302 });
  if (path === '/') return new Response(null, { status: 302, headers: { location: '/a' } });
  if (event.url.pathname.startsWith('/old')) throw new Error('gone');
  if (path === '/b') console.log('b');
  return resolve(event);
};
`;
    const files = {
      ...PROJECT,
      'src/hooks.server.ts': hooks,
      'src/routes/+page.svelte': '<h1>home</h1>',
      'src/routes/old/x/+page.svelte': '<h1>old</h1>'
    };
    const routes = async (extra: Record<string, string>, opts = {}) =>
      (await collectAll(createMemoryRuntime({ ...files, ...extra }), '', defaultConfig, opts)).heads
        .map((h) => h.route)
        .sort();

    expect(await routes({})).toEqual(['/a', '/b']);
    expect(await routes({}, { route: '/' })).toEqual([]);
    expect(await routes({ 'src/hooks.ts': 'export const reroute = () => {};' })).toEqual(['/', '/a', '/b', '/old/x']);
    expect(await routes({ 'svelte.config.js': "export default { kit: { paths: { base: '/app' } } };" })).toEqual([
      '/',
      '/a',
      '/b',
      '/old/x'
    ]);
  });

  it('drops the route facts of a page whose script throws on every render, but not on a guarded one', async () => {
    const rt = createMemoryRuntime({
      ...PROJECT,
      'src/routes/old/+page.svelte': `<script>\n  import { redirect } from '@sveltejs/kit';\n  throw redirect(308, '/a');\n</script>\n`,
      'src/routes/gone/+page.svelte': `<script>\n  import { error } from '@sveltejs/kit';\n  error(404);\n</script>\n<h1>never</h1>`,
      'src/routes/maybe/+page.svelte': `<script>\n  import { redirect } from '@sveltejs/kit';\n  let { data } = $props();\n  if (!data.user) redirect(303, '/a');\n</script>\n<h1>maybe</h1>`
    });

    const facts = await collectAll(rt, '', defaultConfig);

    for (const list of [facts.heads, facts.images, facts.headings, facts.a11y])
      expect(list.map((f) => f.route).sort()).toEqual(['/a', '/b', '/maybe']);
  });

  it('drops the route facts of pages under a layout whose load always errors, but not under the root layout', async () => {
    const rt = createMemoryRuntime({
      ...PROJECT,
      'src/routes/c/settings/+layout.ts': `import { error } from '@sveltejs/kit';\nexport function load(): { a: string } {\n  error(404, 'not yet');\n}\n`,
      'src/routes/c/settings/+page.svelte': '<h1>Settings</h1>',
      'src/routes/c/settings/team/+page.svelte': '<h1>Team</h1>',
      'src/routes/c/+page.svelte': '<h1>C</h1>'
    });

    const facts = await collectAll(rt, '', defaultConfig);

    for (const list of [facts.heads, facts.images, facts.headings, facts.a11y])
      expect(list.map((f) => f.route).sort()).toEqual(['/a', '/b', '/c']);
  });

  it("reads kit.router.type: 'hash' from svelte.config", async () => {
    const rt = createMemoryRuntime({
      ...PROJECT,
      'svelte.config.js': `export default { kit: { router: { type: 'hash' } } };`
    });
    expect((await collectAll(rt, '', defaultConfig)).project.kitHashRouter).toBe(true);
    expect((await collectAll(createMemoryRuntime(PROJECT), '', defaultConfig)).project.kitHashRouter).toBeUndefined();
  });

  it("reads router.type: 'hash' from the sveltekit() options in the Vite config", async () => {
    const rt = createMemoryRuntime({
      ...PROJECT,
      'vite.config.ts': `import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit({ router: { type: 'hash' } })] };`
    });
    expect((await collectAll(rt, '', defaultConfig)).project.kitHashRouter).toBe(true);
  });
});

describe('collectAll — kit aliases', () => {
  const TREE = {
    'src/app.html': `<!doctype html><html lang="en"><body></body></html>`,
    'svelte.config.js': `export default { kit: { alias: { '$data': 'src/data' } } };`,
    'src/routes/+page.svelte': `<h1>a</h1>`,
    'src/routes/+page.server.ts': `import { s } from '$data/store.svelte';\nexport function load() {\n  return {};\n}\n`
  };

  it('collects the alias list and resolves a kit-module import through it', async () => {
    const facts = await collectAll(createMemoryRuntime(TREE), '', defaultConfig);

    expect(facts.project.kitAliases).toEqual([
      { find: '$lib', replacement: 'src/lib', match: 'prefix' },
      { find: '$data', replacement: 'src/data', match: 'prefix' }
    ]);
    // The point of collecting it: the kit-module collector must have USED the list.
    expect(facts.kitModules[0]!.runesModuleImports.map((i) => i.resolved)).toEqual(['src/data/store.svelte.ts']);
  });

  it('leaves the fact absent when there is no svelte config', async () => {
    const { 'svelte.config.js': _omitted, ...rest } = TREE;
    const facts = await collectAll(createMemoryRuntime(rest), '', defaultConfig);

    expect(facts.project.kitAliases).toBeUndefined();
    expect(facts.kitModules[0]!.runesModuleImports).toEqual([]);
  });
});

describe('collectAll — image order', () => {
  it("places the page's images at the layout's {@render children()}", async () => {
    const facts = await collectAll(
      createMemoryRuntime({
        'src/app.html': `<!doctype html><html lang="en"><body></body></html>`,
        'src/routes/+layout.svelte': `<script>let { children } = $props();</script>
<img src="/logo.png" alt="" />
{@render children()}
<img src="/grid.png" alt="" loading="lazy" />`,
        'src/routes/+page.svelte': `<img src="/hero.png" alt="" />`
      }),
      '',
      defaultConfig
    );

    const files = facts.images.find((r) => r.route === '/')!.images.map((i) => `${i.file}:${i.line}`);
    expect(files).toEqual(['src/routes/+layout.svelte:2', 'src/routes/+page.svelte:1', 'src/routes/+layout.svelte:4']);
  });

  it('keeps the layout first when it renders its children in more than one arm', async () => {
    const facts = await collectAll(
      createMemoryRuntime({
        'src/app.html': `<!doctype html><html lang="en"><body></body></html>`,
        'src/routes/+layout.svelte': `<script>let { children, bare } = $props();</script>
{#if bare}{@render children()}{:else}<img src="/logo.png" alt="" />{@render children()}{/if}`,
        'src/routes/+page.svelte': `<img src="/hero.png" alt="" loading="lazy" />`
      }),
      '',
      defaultConfig
    );

    const files = facts.images.find((r) => r.route === '/')!.images.map((i) => i.file);
    expect(files).toEqual(['src/routes/+layout.svelte', 'src/routes/+page.svelte']);
  });

  it('counts each render of a snippet that renders the children', async () => {
    const facts = await collectAll(
      createMemoryRuntime({
        'src/app.html': `<!doctype html><html lang="en"><body></body></html>`,
        'src/routes/+layout.svelte': `<script>let { children, bare } = $props();</script>
{#snippet body()}{@render children()}{/snippet}
{#if bare}{@render body()}{:else}<img src="/logo.png" alt="" />{@render body()}{/if}`,
        'src/routes/+page.svelte': `<img src="/hero.png" alt="" loading="lazy" />`
      }),
      '',
      defaultConfig
    );

    const files = facts.images.find((r) => r.route === '/')!.images.map((i) => i.file);
    expect(files).toEqual(['src/routes/+layout.svelte', 'src/routes/+page.svelte']);
  });
});

describe('collectAll — document.title', () => {
  const TREE = {
    'src/app.html': `<!doctype html><html lang="en"><body></body></html>`,
    'src/routes/+layout.svelte': `<script lang="ts">
  let { children } = $props();
  $effect(() => {
    document.title = location.pathname === '/' ? 'Home' : 'App';
  });
</script>
{@render children()}`,
    'src/routes/spa/+page.svelte': `<p>spa</p>`,
    'src/routes/spa/+page.ts': `export const ssr = false;\n`,
    'src/routes/ssr/+page.svelte': `<p>ssr</p>`
  };
  const titles = (facts: Awaited<ReturnType<typeof collectAll>>, route: string) =>
    facts.heads.find((h) => h.route === route)!.tags.filter((t) => t.kind === 'title');

  it('counts as a dynamic title only on routes that are never server-rendered', async () => {
    const facts = await collectAll(createMemoryRuntime(TREE), '', defaultConfig);

    expect(titles(facts, '/spa').map(({ value, text }) => ({ value, text }))).toEqual([
      { value: 'dynamic', text: undefined }
    ]);
    expect(titles(facts, '/ssr')).toEqual([]);
  });

  it('does not count a script that rewrites the title it reads', async () => {
    const facts = await collectAll(
      createMemoryRuntime({
        ...TREE,
        'src/routes/+layout.svelte': `<script>
  let { children } = $props();
  $effect(() => {
    if (document.title) document.title = document.title.replace('App', 'Brand');
  });
</script>
{@render children()}`
      }),
      '',
      defaultConfig
    );

    expect(titles(facts, '/spa')).toEqual([]);
  });

  it('counts a title set by an imported function the script calls', async () => {
    const tree = (lib: string) => ({
      ...TREE,
      'src/routes/+layout.svelte': `<script lang="ts">
  import { syncTitle } from '$lib/attention.svelte';
  let { children } = $props();
  $effect(() => syncTitle());
</script>
{@render children()}`,
      'src/lib/attention.svelte.ts': lib
    });
    const sets = `import { browser } from '$app/environment';
export function syncTitle() {
  if (!browser) return;
  document.title = 'Chat | App';
}`;
    const facts = await collectAll(createMemoryRuntime(tree(sets)), '', defaultConfig);
    expect(titles(facts, '/spa').map(({ value }) => value)).toEqual(['dynamic']);
    expect(titles(facts, '/ssr')).toEqual([]);

    const arrow = `export const syncTitle = () => { document.title = 'Chat | App'; };`;
    expect(titles(await collectAll(createMemoryRuntime(tree(arrow)), '', defaultConfig), '/spa')).toHaveLength(1);

    const rewrites = `export function syncTitle() { document.title = document.title.replace('App', 'Brand'); }`;
    expect(titles(await collectAll(createMemoryRuntime(tree(rewrites)), '', defaultConfig), '/spa')).toEqual([]);
  });

  it('reads a title setter however the module exports it, and prefers the page over its layout', async () => {
    const layout = (call: string) => `<script lang="ts">
  ${call}
  let { children } = $props();
</script>
{@render children()}`;
    const named = `function sync() { document.title = 'App'; }\nexport { sync as syncTitle };`;
    const viaSpecifier = {
      ...TREE,
      'src/routes/+layout.svelte': layout(`import { syncTitle } from '$lib/title';\n  $effect(() => syncTitle());`),
      'src/lib/title.ts': named
    };
    expect(titles(await collectAll(createMemoryRuntime(viaSpecifier), '', defaultConfig), '/spa')).toHaveLength(1);

    const viaDefault = {
      ...TREE,
      'src/routes/+layout.svelte': layout(`import syncTitle from '$lib/title';\n  $effect(() => syncTitle());`),
      'src/lib/title.ts': `export default function () { document.title = 'App'; }`
    };
    expect(titles(await collectAll(createMemoryRuntime(viaDefault), '', defaultConfig), '/spa')).toHaveLength(1);

    const both = {
      ...viaSpecifier,
      'src/routes/spa/+page.svelte': `<script>import { syncTitle } from '$lib/title';\n$effect(() => syncTitle());</script><p>spa</p>`
    };
    const [tag] = titles(await collectAll(createMemoryRuntime(both), '', defaultConfig), '/spa');
    expect(tag?.presence).toBe('own');
  });
});

describe('collectAll — a component loaded with import()', () => {
  const TREE = {
    'src/app.html': `<!doctype html><html lang="en"><body></body></html>`,
    'src/routes/+layout.svelte': `<script>
  import { onMount } from 'svelte';
  let { children } = $props();
  let Meta = $state(null);
  onMount(async () => {
    Meta = (await import('$lib/Meta.svelte')).default;
  });
</script>
{#if Meta}<Meta />{/if}
{@render children()}`,
    'src/lib/Meta.svelte': `<svelte:head><title>Site</title><link rel="canonical" href="https://x.test/" /></svelte:head><h1>Site</h1>`,
    'src/routes/spa/+page.svelte': `<p>spa</p>`,
    'src/routes/spa/+page.ts': `export const ssr = false;\n`,
    'src/routes/ssr/+page.svelte': `<p>ssr</p>`,
    'src/routes/own/+page.svelte': `<svelte:head><title>Own</title></svelte:head>`
  };
  const head = (facts: Awaited<ReturnType<typeof collectAll>>, route: string) =>
    facts.heads.find((h) => h.route === route)!.tags.map(({ kind, value, text }) => ({ kind, value, text }));

  it('credits its tags, as may-render, only on routes that are never server-rendered', async () => {
    const facts = await collectAll(createMemoryRuntime(TREE), '', defaultConfig);

    expect(head(facts, '/spa')).toEqual([
      { kind: 'title', value: 'dynamic', text: undefined },
      { kind: 'link', value: 'dynamic', text: undefined }
    ]);
    expect(head(facts, '/ssr')).toEqual([]);
    expect(head(facts, '/own')).toEqual([{ kind: 'title', value: 'static', text: 'Own' }]);
    const dynamicHeading = (route: string) => facts.headings.find((h) => h.route === route)!.dynamicHeading;
    expect(dynamicHeading('/spa')).toBe(true);
    expect(dynamicHeading('/ssr')).toBeUndefined();
  });

  it('keeps the server-rendered route free of them under --route too', async () => {
    const rt = createMemoryRuntime(TREE);
    const spa = await collectAll(rt, '', defaultConfig, { route: '/spa' });
    const ssr = await collectAll(rt, '', defaultConfig, { route: '/ssr' });

    expect(head(spa, '/spa').map((t) => t.kind)).toEqual(['title', 'link']);
    expect(head(ssr, '/ssr')).toEqual([]);
  });

  it('never lets a client-only tag hide a server-rendered one an outer layout sets', async () => {
    const facts = await collectAll(
      createMemoryRuntime({
        ...TREE,
        'src/routes/ssr/+layout.svelte': `<svelte:head><title>Server</title></svelte:head>{@render children()}`,
        'src/routes/ssr/+page.svelte': `<script>
  import { onMount } from 'svelte';
  let Meta = $state(null);
  onMount(async () => {
    const [meta] = await Promise.all([import('$lib/Meta.svelte')]);
    Meta = meta.default;
  });
</script>
<Meta />`
      }),
      '',
      defaultConfig
    );

    expect(head(facts, '/ssr')).toEqual([{ kind: 'title', value: 'static', text: 'Server' }]);
  });

  const og = (facts: Awaited<ReturnType<typeof collectAll>>, route: string) =>
    facts.heads.find((h) => h.route === route)!.tags.find((t) => t.property === 'og:title');

  it('drops the dynamic-key metas of such a component on a server-rendered route', async () => {
    const facts = await collectAll(
      createMemoryRuntime({
        ...TREE,
        'src/lib/Meta.svelte': `<script>let { tags } = $props();</script><svelte:head>{#each tags as [property, content] (property)}<meta {property} {content} />{/each}</svelte:head>`
      }),
      '',
      defaultConfig
    );

    expect(og(facts, '/ssr')).toBeUndefined();
    expect(og(facts, '/spa')).toMatchObject({ value: 'dynamic' });
  });

  it('lets server-rendered dynamic-key metas stand in where a client-only literal would be dropped', async () => {
    const facts = await collectAll(
      createMemoryRuntime({
        ...TREE,
        'src/lib/Meta.svelte': `<svelte:head><meta property="og:title" content="Client" /></svelte:head>`,
        'src/routes/ssr/+page.svelte': `<script>let tags = [['og:title', 'Server']];</script><svelte:head>{#each tags as [property, content] (property)}<meta {property} {content} />{/each}</svelte:head>`
      }),
      '',
      defaultConfig
    );

    expect(og(facts, '/ssr')).toMatchObject({ value: 'dynamic' });
  });
});

describe('collectAll — a component behind a flag only onMount sets', () => {
  const tree = (layout: string) => ({
    'src/app.html': `<!doctype html><html lang="en"><body></body></html>`,
    'src/routes/+layout.svelte': layout,
    'src/lib/Meta.svelte': `<svelte:head><title>Site</title></svelte:head>`,
    'src/routes/spa/+page.svelte': `<p>spa</p>`,
    'src/routes/spa/+page.ts': `export const ssr = false;\n`,
    'src/routes/ssr/+page.svelte': `<p>ssr</p>`
  });
  const script = (extra = '') => `<script>
  import { onMount } from 'svelte';
  import Meta from '$lib/Meta.svelte';
  let { children } = $props();
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });${extra}
</script>`;
  const titles = (facts: Awaited<ReturnType<typeof collectAll>>, route: string) =>
    facts.heads
      .find((h) => h.route === route)!
      .tags.filter((t) => t.kind === 'title')
      .map((t) => t.value);

  it('credits its tags only on routes that are never server-rendered', async () => {
    for (const markup of [
      '{#if ready}<Meta />{/if}{@render children()}',
      '{#if ready && children}<Meta />{/if}{@render children()}',
      '{#if !ready}<p>Loading</p>{:else}<Meta />{/if}{@render children()}',
      '{#if !ready || !children}<p>Loading</p>{:else}<Meta />{/if}{@render children()}'
    ]) {
      const facts = await collectAll(createMemoryRuntime(tree(script() + markup)), '', defaultConfig);
      expect(titles(facts, '/spa')).toEqual(['dynamic']);
      expect(titles(facts, '/ssr')).toEqual([]);
    }
    for (const source of [
      script()
        .replace("import { onMount } from 'svelte';", "import { onMount as mounted } from 'svelte';")
        .replace('onMount(', 'mounted('),
      script().replace('onMount(', '$effect.pre(')
    ]) {
      const facts = await collectAll(
        createMemoryRuntime(tree(source + '{#if ready}<Meta />{/if}{@render children()}')),
        '',
        defaultConfig
      );
      expect(titles(facts, '/spa')).toEqual(['dynamic']);
      expect(titles(facts, '/ssr')).toEqual([]);
    }
  });

  it('treats a known meta component in such an arm the same way', async () => {
    const facts = await collectAll(
      createMemoryRuntime({
        ...tree(
          script().replace("import Meta from '$lib/Meta.svelte';", "import { MetaTags } from 'svelte-meta-tags';") +
            '{#if ready}<MetaTags title="Site" />{/if}{@render children()}'
        ),
        'package.json': JSON.stringify({ dependencies: { 'svelte-meta-tags': '^4.0.0' } })
      }),
      '',
      defaultConfig
    );
    expect(titles(facts, '/spa')).toEqual(['dynamic']);
    expect(titles(facts, '/ssr')).toEqual([]);
  });

  it('keeps them on server-rendered routes when anything else sets the flag', async () => {
    for (const source of [
      script('\n  const show = () => (ready = true);'),
      script('\n  let other = $state(false);\n  $effect(() => { ready = other; });'),
      script('\n  for (ready of [true]) {}'),
      script('\n  [ready] = [true];'),
      script('\n  onMount((() => { ready = true; return () => {}; })());'),
      script().replace("import { onMount } from 'svelte';", 'const onMount = (fn) => fn();')
    ]) {
      const facts = await collectAll(
        createMemoryRuntime(tree(source + '{#if ready}<Meta />{/if}{@render children()}')),
        '',
        defaultConfig
      );
      expect(titles(facts, '/ssr')).toEqual(['dynamic']);
    }
  });
});

describe('collectAll — a kit.alias above the project root', () => {
  const TREE = {
    // The memory runtime globs from its root, so the project sits there and the plugins above it.
    'src/app.html': `<!doctype html><html lang="en"><body></body></html>`,
    'svelte.config.js': `export default { kit: { alias: { $plugins: '../plugins' } } };`,
    'src/routes/shop/+page.svelte': `<script>import Landing from '$plugins/shop/Landing.svelte';</script><Landing />`,
    '../plugins/shop/Landing.svelte': `<script>import Hero from './Hero.svelte';</script><svelte:head><title>Shop</title></svelte:head><Hero />`,
    '../plugins/shop/Hero.svelte': `<h1>Shop</h1>`
  };

  it('follows components inside the directory the alias names', async () => {
    const facts = await collectAll(createMemoryRuntime(TREE), '', defaultConfig);

    expect(facts.heads[0]!.tags.map((t) => [t.kind, t.text, t.file])).toEqual([
      ['title', 'Shop', 'src/routes/shop/+page.svelte']
    ]);
    expect(facts.headings[0]!.componentHeadings?.map((h) => [h.level, h.file])).toEqual([
      [1, '../plugins/shop/Hero.svelte']
    ]);
  });
});

describe('collectAll: app.html head tags', () => {
  const APP_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width" />
    <title>Shell title</title>
    <meta name="Twitter:card" content="summary" />
    <meta property="og:image" content="%sveltekit.assets%/og.png" />
    <link rel="icon" href="/favicon.png" />
    <link rel="canonical" href="https://example.test/" />
    %sveltekit.head%
  </head>
  <body>%sveltekit.body%</body>
</html>`;

  it("seeds every route with the shell's title, meta and canonical below any route tag", async () => {
    const rt = createMemoryRuntime({
      'src/app.html': APP_HTML,
      'src/routes/a/+page.svelte': `<h1>A</h1>`,
      'src/routes/b/+page.svelte': `<svelte:head><title>Own title</title></svelte:head><h1>B</h1>`,
      'src/routes/c/+page.svelte': `<script>import Seo from 'seo-pkg';</script><Seo /><h1>C</h1>`
    });

    const { heads } = await collectAll(rt, '', { ...defaultConfig, metaComponents: ['Seo'] });
    const tagsOf = (route: string) => heads.find((h) => h.route === route)!.tags;

    expect(tagsOf('/a')).toEqual([
      { kind: 'title', value: 'static', text: 'Shell title', presence: 'inherited', file: 'src/app.html' },
      { kind: 'meta', name: 'twitter:card', value: 'static', presence: 'inherited', file: 'src/app.html' },
      { kind: 'meta', property: 'og:image', value: 'dynamic', presence: 'inherited', file: 'src/app.html' },
      {
        kind: 'link',
        rel: 'canonical',
        value: 'static',
        href: 'https://example.test/',
        presence: 'inherited',
        file: 'src/app.html'
      }
    ]);
    expect(tagsOf('/b').find((t) => t.kind === 'title')).toMatchObject({ presence: 'own', text: 'Own title' });
    // An opaque meta component may set the title, so the shell's literal must not stand in for it.
    expect(tagsOf('/c').find((t) => t.kind === 'title')).toEqual({ kind: 'title', value: 'dynamic', presence: 'own' });
  });
  it("seeds the shell's JSON-LD and connection hints, and reads a hook-replaced placeholder as dynamic", async () => {
    const rt = createMemoryRuntime({
      'src/app.html': `<!doctype html><html><head>
    <title>%title%</title>
    <meta name="description" content="%desc%" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="dns-prefetch" href="https://cdn.example.test" />
    <script>window.x = '%title%';</script>
    <script type="application/ld+json">{"@type":"Organization","url":"https://example.test/caf%C3%A9%20menu"}</script>
    %sveltekit.head%
  </head><body>%sveltekit.body%</body></html>`,
      'src/routes/+page.svelte': `<h1>Home</h1>`
    });

    const { heads } = await collectAll(rt, '', defaultConfig);
    expect(heads.find((h) => h.route === '/')!.tags.map(({ presence: _p, file: _f, ...t }) => t)).toEqual([
      { kind: 'title', value: 'dynamic' },
      { kind: 'meta', name: 'description', value: 'dynamic' },
      { kind: 'link', rel: 'preconnect', value: 'static', hasCrossorigin: true, href: 'https://fonts.gstatic.com' },
      { kind: 'link', rel: 'dns-prefetch', value: 'static', href: 'https://cdn.example.test' },
      {
        kind: 'jsonld',
        value: 'static',
        jsonld: '{"@type":"Organization","url":"https://example.test/caf%C3%A9%20menu"}'
      }
    ]);
  });

  it('reads a shell JSON-LD block holding a hook-replaced placeholder as dynamic', async () => {
    const rt = createMemoryRuntime({
      'src/app.html': `<!doctype html><html><head>
    <script type="application/ld+json">{"@type":"WebSite","inLanguage":%lang%}</script>
    %sveltekit.head%
  </head><body>%sveltekit.body%</body></html>`,
      'src/routes/+page.svelte': `<h1>Home</h1>`
    });

    const { heads } = await collectAll(rt, '', defaultConfig);
    expect(heads.find((h) => h.route === '/')!.tags.map(({ presence: _p, file: _f, ...t }) => t)).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
  });

  it('keeps every robots meta — the shell, layout and page ones all render', async () => {
    const rt = createMemoryRuntime({
      'src/app.html': APP_HTML.replace(
        '%sveltekit.head%',
        '<meta name="robots" content="noindex" />\n    %sveltekit.head%'
      ),
      'src/routes/+layout.svelte': `<svelte:head><meta name="robots" content="noindex" /></svelte:head><slot />`,
      'src/routes/a/+page.svelte': `<svelte:head><meta name="robots" content="index, follow" /></svelte:head><h1>A</h1>`
    });

    const { heads } = await collectAll(rt, '', defaultConfig);
    const robots = heads.find((h) => h.route === '/a')!.tags.filter((t) => t.kind === 'meta' && t.name === 'robots');
    expect(robots.map((t) => [t.file, t.noindex === true])).toEqual([
      ['src/routes/+layout.svelte', true],
      ['src/routes/a/+page.svelte', false],
      ['src/app.html', true]
    ]);
  });
});

describe('collectAll — {#each} over an imported constant list', () => {
  const each = (script: string, list = 'xs') =>
    `<script lang="ts">${script}</script>{#each ${list} as x}<b>{x}</b>{/each}`;
  const MODULES = {
    'src/lib/data.ts': `export const xs = ['a', 'b'];\nexport const typed = [{ id: 1 }] as const satisfies readonly { id: number }[];\nexport const pushed = [1];\npushed.push(2);\nexport const computed = [1, 2].map((n) => n * 2);\nconst local = ['c'];\nexport { local as renamed };\n`,
    'src/lib/index.ts': `export * from './data';\nexport { xs as viaBarrel } from './data.js';\n`,
    'src/lib/data.json': `["a", "b"]`,
    'src/lib/state.svelte.ts': `export const runes = ['a'];\n`,
    'src/lib/looped.ts': `export const looped = ['a'];\nfor (const x of looped) console.log(x);\n`,
    'src/lib/copied.ts': `export const copied = ['a'];\nexport const all = [...copied, 'b'];\n`,
    'src/lib/schema.ts': `import { z } from 'zod';\nexport const kinds = ['a', 'b'] as const;\nexport const Kind = z.enum(kinds);\n`,
    'src/lib/flipped.ts': `export const flipped = ['a', 'b'];\nfunction flip(xs) {\n  xs.reverse();\n}\nflip(flipped);\n`,
    'src/lib/Widget.svelte': `<script module>export const xs = ['a'];</script>`,
    'src/lib/dua.model.ts': `export const xs = ['a'];\n`,
    'src/lib/items.mjs': `export const xs = ['a'];\n`,
    'src/lib/aliased.ts': `export const days = ['Su', 'Mo'];\nexport function first(custom) {\n  const names = custom?.length === 2 ? custom : days;\n  return names[0];\n}\n`,
    'src/lib/aliasSorted.ts': `export const order = ['b', 'a'];\nconst sorted = order;\nsorted.sort();\n`,
    'src/lib/levels.ts': `export const levels = ['a', 'b'] as const;\nexport const known = new Set<string>(levels);\n`,
    'src/lib/shuffled.ts': `export const shuffled = ['a', 'b'];\nclass Shuffler {\n  constructor(xs) {\n    xs.reverse();\n  }\n}\nnew Shuffler(shuffled);\n`
  };
  const COMPONENTS = {
    'src/lib/Alias.svelte': each("import { xs } from '$lib/data';"),
    'src/lib/Relative.svelte': each("import { xs } from './data.js';"),
    'src/lib/Barrel.svelte': each("import { viaBarrel as xs } from '$lib';"),
    'src/lib/Star.svelte': each("import { xs } from '$lib/index';"),
    'src/lib/AsConst.svelte': each("import { typed as xs } from '$lib/data';"),
    'src/lib/Renamed.svelte': each("import { renamed as xs } from '$lib/data';"),
    'src/lib/Namespace.svelte': each("import * as data from '$lib/data';", 'data.xs'),
    'src/lib/Pushed.svelte': each("import { pushed as xs } from '$lib/data';"),
    'src/lib/Computed.svelte': each("import { computed as xs } from '$lib/data';"),
    'src/lib/Package.svelte': each("import { xs } from 'some-package';"),
    'src/lib/Json.svelte': each("import xs from '$lib/data.json';"),
    'src/lib/JsonNamed.svelte': each("import { xs } from '$lib/data.json';"),
    'src/lib/Missing.svelte': each("import { xs } from '$lib/missing';"),
    'src/lib/RunesModule.svelte': each("import { runes as xs } from './state.svelte';"),
    'src/lib/RunesModuleJs.svelte': each("import { runes as xs } from '$lib/state.svelte.js';"),
    'src/lib/ForOf.svelte': each("import { looped as xs } from '$lib/looped';"),
    'src/lib/Copied.svelte': each("import { copied as xs } from '$lib/copied';"),
    'src/lib/Schema.svelte': each("import { kinds as xs } from '$lib/schema';"),
    'src/lib/Flipped.svelte': each("import { flipped as xs } from '$lib/flipped';"),
    'src/lib/ComponentExport.svelte': each("import { xs } from './Widget.svelte';"),
    'src/lib/Dotted.svelte': each("import { xs } from '$lib/dua.model';"),
    'src/lib/Mjs.svelte': each("import { xs } from '$lib/items.mjs';"),
    'src/lib/Dot.svelte': each("import { viaBarrel as xs } from '.';"),
    'src/lib/Aliased.svelte': each("import { days as xs } from '$lib/aliased';"),
    'src/lib/AliasSorted.svelte': each("import { order as xs } from '$lib/aliasSorted';"),
    'src/lib/Levels.svelte': each("import { levels as xs } from '$lib/levels';"),
    'src/lib/Shuffled.svelte': each("import { shuffled as xs } from '$lib/shuffled';")
  };

  it('drops the block only when the export is a repo-local constant list', async () => {
    const rt = createMemoryRuntime({ ...PROJECT, ...MODULES, ...COMPONENTS });

    const { components } = await collectAll(rt, '', defaultConfig);

    const scanned = components.filter((c) => c.file in COMPONENTS && !c.parseFailed);
    expect(scanned).toHaveLength(Object.keys(COMPONENTS).length);
    const reported = components
      .filter((c) => c.file in COMPONENTS && c.eachBlocks.length > 0)
      .map((c) => c.file)
      .sort();
    expect(reported).toEqual([
      'src/lib/AliasSorted.svelte',
      'src/lib/ComponentExport.svelte',
      'src/lib/Computed.svelte',
      'src/lib/Flipped.svelte',
      'src/lib/Json.svelte',
      'src/lib/JsonNamed.svelte',
      'src/lib/Missing.svelte',
      'src/lib/Package.svelte',
      'src/lib/Pushed.svelte',
      'src/lib/Shuffled.svelte'
    ]);
  });
});

describe('collectAll — selections that match nothing', () => {
  const withOverrides = (overrides: NonNullable<typeof defaultConfig.overrides>) => ({ ...defaultConfig, overrides });
  const off = { 'seo/title-presence': 'off' } as const;
  const empties = async (config = defaultConfig, opts = {}, files: Record<string, string> = PROJECT) =>
    (await collectAll(createMemoryRuntime(files), '', config, opts)).emptySelections;

  it('reports a --route glob that matches none of the routes found', async () => {
    expect(await empties(defaultConfig, { route: '/nope/**' })).toEqual([
      "--route '/nope/**' matched none of the 2 route(s) found — routes are URL paths, e.g. --route '/blog/**'; list them with --reporter json → routes."
    ]);
  });

  it('stays quiet for a --route glob that selects a route, or when the project has no routes', async () => {
    expect(await empties(defaultConfig, { route: '/a' })).toEqual([]);
    expect(await empties(defaultConfig, { route: '/nope' }, { 'src/app.html': PROJECT['src/app.html'] })).toEqual([]);
  });

  it('counts a --route glob that selects only a route that never renders as a match', async () => {
    const files = {
      ...PROJECT,
      'src/routes/old/+page.svelte': '<h1>old</h1>',
      'src/routes/old/+page.ts': `import { redirect } from '@sveltejs/kit';\nexport function load() {\n  redirect(301, '/a');\n}\n`
    };
    expect(await empties(defaultConfig, { route: '/old' }, files)).toEqual([]);
  });

  it('reports an overrides route glob, given as a string or in a list, that matches no route', async () => {
    const config = withOverrides([
      { route: '/zz', rules: off },
      { route: ['/a', '/yy/**'], rules: off }
    ]);
    expect(await empties(config)).toEqual([
      "overrides entry for route '/zz' matched no route — route globs are URL paths, e.g. '/blog/**'; see `svelte-vitals docs show config`.",
      "overrides entry for route '/yy/**' matched no route — route globs are URL paths, e.g. '/blog/**'; see `svelte-vitals docs show config`."
    ]);
    expect(await empties(withOverrides([{ route: ['/a', '/b'], rules: off }]))).toEqual([]);
  });

  it('reports an overrides files glob, given as a string or in a list, that matches no file', async () => {
    const config = withOverrides([
      { files: 'src/nowhere/**', rules: off },
      { files: ['src/lib/**', 'docs/**'], rules: off }
    ]);
    expect(await empties(config)).toEqual([
      "overrides entry for files 'src/nowhere/**' matched no file — file globs are project-relative, e.g. 'src/lib/**'; see `svelte-vitals docs show config`.",
      "overrides entry for files 'docs/**' matched no file — file globs are project-relative, e.g. 'src/lib/**'; see `svelte-vitals docs show config`."
    ]);
  });

  it('counts the project-scoped targets, such as the Vite config, as files an override can match', async () => {
    expect(await empties(withOverrides([{ files: 'vite.config.ts', rules: off }]))).toEqual([]);
    expect(await empties(withOverrides([{ files: 'static/robots.txt', rules: off }]))).toEqual([]);
  });

  it('does not judge overrides on a --route run or in a project without routes', async () => {
    const config = withOverrides([{ route: '/zz', rules: off }]);
    expect(await empties(config, { route: '/a' })).toEqual([]);
    expect(await empties(config, {}, { 'src/app.html': PROJECT['src/app.html'] })).toEqual([]);
  });
});

describe('collectAll — suppression directives', () => {
  const directive = '<!-- svelte-vitals-disable-next-line seo/title-presence -->';

  it('indexes every scanned file, with the directives it holds', async () => {
    const rt = createMemoryRuntime({
      ...PROJECT,
      'src/routes/a/+page.svelte': `${directive}\n<h1>A</h1>`
    });
    const { directives } = await collectAll(rt, '', defaultConfig);
    expect(directives.get('src/routes/a/+page.svelte')).toEqual([{ line: 2, ruleIds: ['seo/title-presence'] }]);
    expect(directives.get('src/routes/b/+page.svelte')).toEqual([]);
  });

  it('indexes the files of a run scoped with --route as well', async () => {
    const rt = createMemoryRuntime({ ...PROJECT, 'src/routes/a/+page.svelte': `${directive}\n<h1>A</h1>` });
    const { directives } = await collectAll(rt, '', defaultConfig, { route: '/a' });
    expect(directives.get('src/routes/a/+page.svelte')?.length).toBe(1);
  });

  it('skips a cache entry that was rejected, and a barrel that holds only re-exports', async () => {
    const rt = createMemoryRuntime({
      ...PROJECT,
      'src/lib/index.ts': `export { x } from './x';\n`,
      'src/lib/x.ts': 'export const x = 1;\n',
      'src/routes/a/+page.svelte': `<script>import { x } from '$lib';</script>\n<h1>{x}</h1>`
    });
    const parseCache = new Map<string, Promise<never>>();
    const rejected = Promise.reject(new Error('stale'));
    rejected.catch(() => {});
    parseCache.set('src/gone.svelte', rejected);
    const { directives } = await collectAll(rt, '', defaultConfig, { parseCache });
    expect(directives.has('src/gone.svelte')).toBe(false);
    expect(directives.has('src/lib/index.ts')).toBe(false);
    expect(directives.has('src/routes/a/+page.svelte')).toBe(true);
  });
});

describe('collectAll — hooks that answer before resolve', () => {
  const hooks = `export const handle = async ({ event, resolve }) => {
  if (event.url.pathname === '/') return new Response(null, { status: 302 });
  return resolve(event);
};
`;
  const files = { ...PROJECT, 'src/hooks.server.ts': hooks, 'src/routes/+page.svelte': '<h1>home</h1>' };
  const run = async (extra: Record<string, string>, opts = {}) => {
    const facts = await collectAll(createMemoryRuntime({ ...files, ...extra }), '', defaultConfig, opts);
    return { routes: facts.heads.map((h) => h.route).sort() };
  };

  it('keeps the route of a --route run when a universal hooks file sits in src/', async () => {
    expect((await run({}, { route: '/' })).routes).toEqual([]);
    expect((await run({ 'src/hooks.ts': 'export const reroute = () => {};' }, { route: '/' })).routes).toEqual(['/']);
  });

  it('does not take a nested hooks file for the universal one', async () => {
    expect((await run({ 'src/lib/src/hooks.ts': '', 'src/hooks.tsx': '' })).routes).not.toContain('/');
  });

  it('keeps a route a hook answers when the hook answers no path or paths.base is set', async () => {
    const quiet = { 'src/hooks.server.ts': 'export const handle = ({ event, resolve }) => resolve(event);' };
    const base = { 'svelte.config.js': "export default { kit: { paths: { base: '/app' } } };" };
    expect((await run({}, { route: '/' })).routes).toEqual([]);
    expect((await run(quiet, { route: '/' })).routes).toEqual(['/']);
    expect((await run(base, { route: '/' })).routes).toEqual(['/']);
  });
});

describe('collectAll — a hook-filled head', () => {
  it('adds the fill once to a route and not again for tags the route already carries', async () => {
    const files = {
      ...PROJECT,
      'src/app.html': `<!doctype html><html lang="en"><head><!--seo-head-->%sveltekit.head%</head><body></body></html>`,
      'src/hooks.server.ts': `export const handle = ({ event, resolve }) =>\n  resolve(event, { transformPageChunk: ({ html }) => html.replace('<!--seo-head-->', seo()) });\n`,
      'src/routes/a/+page.svelte': `<svelte:head><title>A</title><link rel="canonical" href="https://x.dev/a" /></svelte:head><h1>A</h1>`
    };
    const { heads } = await collectAll(createMemoryRuntime(files), '', defaultConfig);
    const a = heads.find((h) => h.route === '/a')!;
    const b = heads.find((h) => h.route === '/b')!;
    expect(a.tags.filter((t) => t.kind === 'link' && t.rel === 'canonical')).toHaveLength(1);
    expect(a.tags.filter((t) => t.kind === 'title')).toHaveLength(1);
    expect(b.tags.filter((t) => t.kind === 'link' && t.rel === 'canonical')).toHaveLength(1);
    expect(b.tags.find((t) => t.kind === 'link' && t.rel === 'canonical')).toMatchObject({
      presence: 'inherited',
      file: 'src/app.html'
    });
  });
});
