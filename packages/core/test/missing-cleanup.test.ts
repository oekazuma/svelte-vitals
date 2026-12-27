import { describe, expect, it } from 'vitest';
import { parseComponentFacts } from '../src/component-parse.js';
import type { KitModuleFacts } from '../src/kit-module.js';
import { parseKitModuleFacts } from '../src/kit-module-parse.js';
import { defaultProject, defineConfig } from '../src/types.js';
import type { RuleContext } from '../src/rule.js';
import { correctnessMissingCleanup } from '../src/rules/correctness/missing-cleanup.js';

const starts = (script: string, markup = '') =>
  (
    parseComponentFacts(`<script lang="ts">\n${script}\n</script>\n${markup}`, 'src/lib/A.svelte').unstoppedStarts ?? []
  ).map(({ line, ...s }) => ({ ...s, line: line - 1 }));
const mount = (body: string, rest = '') =>
  starts(`import { onMount } from 'svelte'; onMount(() => { ${body} }); ${rest}`);

describe('unstoppedStarts', () => {
  it('reports a timer whose id is dropped', () => {
    expect(mount('setInterval(tick, 1000);')).toEqual([{ kind: 'timer', where: 'mount', line: 1 }]);
    expect(mount('void window.setInterval(tick, 1000);')).toHaveLength(1);
    expect(starts('$effect(() => {\n  setInterval(tick, n);\n});')).toEqual([
      { kind: 'timer', where: 'effect', line: 2 }
    ]);
    expect(starts("import { onMount } from 'svelte'; onMount(() => setInterval(tick, 1000));")).toHaveLength(1);
  });

  it('leaves out a timer whose id goes somewhere', () => {
    expect(mount('const id = setInterval(tick, 1000); return () => clearInterval(id);')).toEqual([]);
    expect(mount('timers.push(setInterval(tick, 1000));')).toEqual([]);
    expect(mount('setTimeout(tick, 1000);')).toEqual([]);
  });

  it('marks a timer that a server render starts too', () => {
    expect(starts('setInterval(tick, 1000);')).toEqual([{ kind: 'timer', where: 'init', server: true, line: 1 }]);
    expect(starts("import { browser } from '$app/environment';\nif (browser) setInterval(tick, 1000);")).toEqual([
      { kind: 'timer', where: 'init', line: 2 }
    ]);
    const module = "<script module>import { browser } from '$app/environment'; const client = browser;</script>";
    for (const guard of ['browser', 'client'])
      expect(starts(`if (${guard}) setInterval(tick, 1000);`, module)[0]?.server).toBeUndefined();
    expect(starts("if (typeof window !== 'undefined') { setInterval(tick, 1000); }")[0]?.server).toBeUndefined();
  });

  it('reports a page-wide listener written in place', () => {
    expect(mount("window.addEventListener('resize', () => fit());")).toEqual([
      { kind: 'listener', event: 'resize', where: 'mount', line: 1 }
    ]);
    for (const target of ['document.', 'document.body.', 'navigator.serviceWorker?.', 'globalThis.', ''])
      expect(
        mount(`${target}addEventListener('x', function () { go(); }, { passive: true, once: false });`)
      ).toHaveLength(1);
  });

  it('reports a listener removed with another function than the one added', () => {
    expect(
      mount(
        "window.addEventListener('resize', () => fit()); return () => window.removeEventListener('resize', () => fit());"
      )
    ).toHaveLength(1);
  });

  it('reports a named listener only when the component removes none', () => {
    const add = "window.addEventListener('resize', fit);";
    expect(mount(add, 'function fit() {}')).toHaveLength(1);
    expect(mount(`${add} return () => window.removeEventListener('resize', fit);`, 'function fit() {}')).toEqual([]);
    expect(mount(`${add} return () => window?.removeEventListener?.('resize', fit);`, 'function fit() {}')).toEqual([]);
    expect(mount(add)).toEqual([]);
    expect(mount(add, "import { fit } from './fit';")).toEqual([]);
    expect(mount(`const fit = () => go(); ${add}`)).toHaveLength(1);
  });

  it('counts a function of the script as added once per mount, also in an effect', () => {
    const add = "window.addEventListener('resize', fit);";
    expect(starts(`function fit() {} $effect(() => { ${add} });`)[0]?.where).toBe('mount');
    expect(starts(`$effect(() => { const fit = () => go(n); ${add} });`)[0]?.where).toBe('effect');
  });

  it('leaves out a listener that ends by itself or by its signal', () => {
    for (const options of [
      '{ once: true }',
      '{ signal }',
      '{ signal: c.signal }',
      '{ ...rest }',
      'options',
      '{ once }'
    ])
      expect(mount(`window.addEventListener('x', () => go(), ${options});`)).toEqual([]);
    for (const event of ['load', 'beforeinstallprompt', 'controllerchange'])
      expect(mount(`window.addEventListener('${event}', () => go());`)).toEqual([]);
  });

  it('leaves out a listener on something that goes with the component', () => {
    expect(mount("el.addEventListener('click', () => go());")).toEqual([]);
    expect(mount("document.querySelector('p').addEventListener('click', () => go());")).toEqual([]);
  });

  it('reports a subscription to an imported store whose unsubscribe is dropped', () => {
    const store = "import { cart } from '$lib/cart';";
    const found = { kind: 'subscription', store: 'cart', line: 1 };
    expect(mount('cart.subscribe((v) => save(v));', store)).toEqual([{ ...found, where: 'mount' }]);
    expect(starts(`${store} $effect(() => { cart.subscribe(save); }); function save() {}`)).toEqual([
      { ...found, where: 'effect' }
    ]);
    expect(starts(`${store} cart.subscribe((v) => save(v));`)).toEqual([{ ...found, where: 'init', server: true }]);
    expect(starts('cart.items.subscribe(() => go());', `<script module>${store}</script>`)).toEqual([
      { ...found, store: 'cart.items', where: 'init', server: true }
    ]);
  });

  it('leaves out a subscription whose unsubscribe goes somewhere', () => {
    const store = "import { cart } from '$lib/cart';";
    for (const body of [
      'const stop = cart.subscribe(() => go()); return stop;',
      'return cart.subscribe(() => go());',
      'stops.push(cart.subscribe(() => go()));',
      'cart.subscribe(() => go())();'
    ])
      expect(mount(body, store)).toEqual([]);
    for (const start of ['onMount(() => cart.subscribe(() => go()));', '$effect(() => cart.subscribe(() => go()));'])
      expect(starts(`import { onMount } from 'svelte'; ${store} ${start}`)).toEqual([]);
  });

  it('reports an unsubscribe that a callback discards or returns inside a promise', () => {
    for (const start of [
      'onMount(() => void cart.subscribe(() => go()));',
      '$effect(() => void cart.subscribe(() => go()));',
      'onMount(async () => cart.subscribe(() => go()));',
      'const begin = async () => cart.subscribe(() => go()); onMount(() => begin());'
    ])
      expect(
        starts(`import { onMount } from 'svelte'; import { cart } from '$lib/cart'; ${start}`),
        start
      ).toHaveLength(1);
  });

  it('reads what a block returns like the value of a one-expression function', () => {
    const script = (start: string) =>
      starts(`import { onMount } from 'svelte'; import { cart } from '$lib/cart'; ${start}`);
    const begin = 'function begin() { return cart.subscribe(() => go()); }';
    for (const lost of [
      'onMount(async () => { await load(); return cart.subscribe(() => go()); });',
      `${begin} onMount(async () => { return begin(); });`,
      `${begin} onMount(() => { begin(); });`,
      `${begin} onMount(() => begin()); onMount(() => { begin(); });`,
      'onMount(() => { if (ready) { return setInterval(tick, 1); } });'
    ])
      expect(script(lost), lost).toHaveLength(1);
    for (const kept of [
      `${begin} onMount(() => { return begin(); });`,
      `${begin} const stop = begin(); onMount(() => stop);`,
      'onMount(async () => { stops.push(cart.subscribe(() => { return go(); })); });'
    ])
      expect(script(kept), kept).toEqual([]);
  });

  it('tells a helper that hands its unsubscribe to onMount from one whose result is dropped', () => {
    const script = (start: string) =>
      starts(
        `import { onMount } from 'svelte'; import { cart } from '$lib/cart'; const begin = () => cart.subscribe(() => go()); ${start}`
      );
    expect(script('onMount(begin);')).toEqual([]);
    expect(script('onMount(() => begin());')).toEqual([]);
    expect(script('onMount(() => { begin(); });')).toHaveLength(1);
  });

  it('leaves out a subscription to something that is not an imported store', () => {
    expect(starts("import { writable } from 'svelte/store'; const n = writable(0); n.subscribe(() => go());")).toEqual(
      []
    );
    expect(starts('let { store } = $props(); store.subscribe(() => go());')).toEqual([]);
    expect(starts("import type { cart } from './cart'; cart.subscribe(() => go());")).toEqual([]);
    const bus = "import { bus } from './bus';";
    for (const body of [
      "bus.subscribe('topic', () => go());",
      'bus.subscribe();',
      'bus.subscribe(handler);',
      'const bus = make(); bus.subscribe(() => go());',
      'bus.subscribe(() => go()); return () => bus.unsubscribe();'
    ])
      expect(mount(body, bus)).toEqual([]);
    expect(starts('const bus = make(); bus.subscribe(() => go());', `<script module>${bus}</script>`)).toEqual([]);
  });

  it('leaves out a subscription only when the component can end it on the same object', () => {
    const bus = "import { onDestroy } from 'svelte'; import { bus } from './bus'; bus.subscribe(() => go());";
    expect(starts(`${bus} onDestroy(bus.unsubscribe);`)).toEqual([]);
    expect(starts(bus, '<button onclick={() => bus.unsubscribe()}>Stop</button>')).toEqual([]);
    expect(starts(`${bus} function stop(bus) { bus.unsubscribe(); }`)).toHaveLength(1);
    expect(
      starts(bus, '{#each buses as bus}<button onclick={() => bus.unsubscribe()}>Stop</button>{/each}')
    ).toHaveLength(1);
  });

  it('does not say that a server keeps a subscription to a store SvelteKit makes for each request', () => {
    expect(starts("import { page } from '$app/stores'; page.subscribe(() => go());")).toEqual([
      { kind: 'subscription', store: 'page', where: 'init', line: 1 }
    ]);
  });

  it('leaves out names the component binds itself', () => {
    expect(
      starts(
        "import { addEventListener } from './on';\nimport { onMount } from 'svelte';\nonMount(() => { addEventListener('x', () => go()); });"
      )
    ).toEqual([]);
    expect(mount("const window = frame.contentWindow; window.addEventListener('x', () => go());")).toEqual([]);
    expect(starts('const { setInterval } = clock;\nsetInterval(tick, 1);')).toEqual([]);
  });

  it('reads a function called or passed by name, one call deep', () => {
    expect(mount('begin();', 'function begin() { setInterval(tick, 1); }')).toHaveLength(1);
    expect(
      starts("import { onMount } from 'svelte';\nconst begin = () => { setInterval(tick, 1); };\nonMount(begin);")
    ).toEqual([{ kind: 'timer', where: 'mount', line: 2 }]);
    expect(mount('a();', 'function a() { b(); } function b() { setInterval(tick, 1); }')).toEqual([]);
  });

  it('reads an onMount that the module script imports', () => {
    const module = (line: string) => `<script module>${line}</script>`;
    const started = [{ kind: 'timer', where: 'mount', line: 1 }];
    expect(starts('onMount(() => { setInterval(tick, 1); });', module("import { onMount } from 'svelte';"))).toEqual(
      started
    );
    expect(starts('s.onMount(() => { setInterval(tick, 1); });', module("import * as s from 'svelte';"))).toEqual(
      started
    );
    expect(
      starts(
        'const onMount = (f) => f; onMount(() => { setInterval(tick, 1); });',
        module("import { onMount } from 'svelte';")
      )
    ).toEqual([]);
  });

  it('does not say that a server starts a timer of a function called behind a browser guard', () => {
    const begin = 'function begin() { setInterval(tick, 1); }';
    expect(starts(`${begin} if (typeof window !== 'undefined') begin();`)).toEqual([
      { kind: 'timer', where: 'mount', line: 1 }
    ]);
    expect(starts(`${begin} begin();`)[0]?.server).toBe(true);
  });

  it('says that a server starts the timer when only some of the calls are behind a browser guard', () => {
    const guarded = "if (typeof window !== 'undefined') begin();";
    const server = [{ kind: 'timer', where: 'init', server: true, line: 1 }];
    for (const begin of ['function begin() { setInterval(tick, 1); }', 'const begin = () => setInterval(tick, 1);']) {
      expect(starts(`${begin} ${guarded} begin();`)).toEqual(server);
      expect(starts(`${begin} begin(); ${guarded}`)).toEqual(server);
    }
  });

  it('counts a named function written in place unless it can remove itself', () => {
    const add = (body: string) => mount(`window.addEventListener('resize', function onResize() { ${body} });`);
    expect(add('fit();')).toEqual([{ kind: 'listener', event: 'resize', where: 'mount', line: 1 }]);
    expect(add("window.removeEventListener('resize', onResize);")).toEqual([]);
    expect(
      mount(
        "window.addEventListener('resize', function onResize() { fit(); }); return () => window.removeEventListener('resize', function onResize() { fit(); });"
      )
    ).toHaveLength(1);
  });

  it('leaves out a function written in place only when its name there means the function itself', () => {
    const add = (fn: string) => mount(`window.addEventListener('resize', function resize${fn});`);
    const itself = [
      "(event, callback = resize) { window.removeEventListener('resize', callback); }",
      '() { stop({ resize }); }',
      '() { stop([resize]); }',
      '(event, callback = resize) { var resize = fit; stop(callback); }'
    ];
    for (const fn of itself) expect(add(fn), fn).toEqual([]);
    const other = [
      '() { chart.resize(); }',
      '() { fit({ resize: true }); }',
      '(resize) { fit(resize); }',
      '({ resize: size }) { fit(size); }',
      '() { const resize = chart.fit; resize(); }',
      '() { sizes.forEach((resize) => fit(resize)); }'
    ];
    for (const fn of other) expect(add(fn), fn).toHaveLength(1);
  });

  it('reads what a callback calls whether or not something else calls it first', () => {
    const inner = 'function begin() { setInterval(tick, 1); } function setup() { begin(); }';
    const calls = ['onMount(() => { setup(); });', 'onMount(setup);'];
    for (const order of [calls, [...calls].reverse()])
      expect(starts(`import { onMount } from 'svelte'; ${inner} ${order.join(' ')}`)).toEqual([
        { kind: 'timer', where: 'mount', line: 1 }
      ]);
  });

  it('knows a var of a top-level block from the page object', () => {
    const listen = "window.addEventListener('resize', () => fit());";
    expect(starts(`if (ready) { var window = new EventTarget(); ${listen} }`)).toEqual([]);
    expect(starts(`if (ready) { var other = new EventTarget(); ${listen} }`)).toHaveLength(1);
  });

  it('counts a local name only when it holds a function written in the component', () => {
    const add = "window.addEventListener('resize', handler);";
    expect(mount(`const handler = shared; ${add}`, "import { shared } from './shared';")).toEqual([]);
    expect(mount(`const handler = () => fit(); ${add}`)).toHaveLength(1);
    expect(starts(`$effect(() => { const handler = () => fit(); $effect(() => { ${add} }); });`)[0]?.where).toBe(
      'mount'
    );
  });

  it('reads the body of a one-expression function whose result the caller drops', () => {
    const begin = "const begin = () => window.addEventListener('resize', () => fit());";
    expect(mount('begin();', begin)).toHaveLength(1);
    expect(starts(`${begin} $effect(() => begin());`)).toHaveLength(1);
    expect(
      mount('const id = begin(); return () => clearInterval(id);', 'const begin = () => setInterval(tick, 1);')
    ).toEqual([]);
  });

  it('knows a local name of the function around a callback from the page object', () => {
    const inner = (body: string) => starts(`$effect(() => { const window = element; $effect(() => ${body}); });`);
    expect(inner("{ window.addEventListener('click', () => fit()); }")).toEqual([]);
    expect(inner("window.addEventListener('click', () => fit())")).toEqual([]);
  });

  it('leaves out a start in an event handler', () => {
    expect(starts('function play() { setInterval(tick, 1); }', '<button onclick={play}>Play</button>')).toEqual([]);
  });
});

describe('correctness/missing-cleanup', () => {
  const check = async (files: Record<string, string>, kitModules: KitModuleFacts[] = []) => {
    const components = Object.entries(files).map(([file, source]) => ({ file, ...parseComponentFacts(source, file) }));
    const ctx = { heads: [], project: defaultProject, config: defineConfig({}), components, kitModules } as RuleContext;
    return (await correctnessMissingCleanup.check(ctx)).map((r) => `${r.route}: ${r.message}`);
  };
  const timer = '<script>\nsetInterval(tick, 1000);\n</script>';
  const uses = (path: string) => `<script>\nimport A from '${path}';\n</script>\n<A />`;

  it('says that a server render starts the timer too', async () => {
    expect(await check({ 'src/routes/a/+page.svelte': timer })).toEqual([
      expect.stringContaining('a server render leaves one running')
    ]);
  });

  it('says what adds another subscription', async () => {
    const page = (body: string) =>
      check({ 'src/routes/a/+page.svelte': `<script>\nimport { cart } from '$lib/cart';\n${body}\n</script>` });
    const start = 'cart.subscribe((v) => save(v));';
    expect(await page(start)).toEqual([
      expect.stringMatching(/subscription to `cart`: .* every new mount or server render of it adds another$/)
    ]);
    expect(await page(`$effect(() => { ${start} });`)).toEqual([expect.stringMatching(/every run of the effect adds/)]);
  });

  it('speaks of a server render only when a page that the server renders uses the component', async () => {
    const cart = "<script>\nimport { cart } from '$lib/cart';\ncart.subscribe((v) => save(v));\n</script>";
    const page = 'src/routes/a/+page.svelte';
    const ssrOff = parseKitModuleFacts('export const ssr = false;', 'src/routes/a/+page.ts');
    for (const component of [timer, cart]) {
      const files = { [page]: uses('$lib/A.svelte'), 'src/lib/A.svelte': component };
      expect(await check(files)).toEqual([expect.stringContaining('server render')]);
      expect(await check(files, [{ file: 'src/routes/a/+page.ts', kind: 'universal', ...ssrOff }])).toEqual([
        expect.stringMatching(/every new mount adds another$/)
      ]);
      expect(await check({ 'src/lib/A.svelte': component })).toEqual([
        expect.stringMatching(/every new mount adds another$/)
      ]);
    }
  });

  it('leaves out the root layout and what only the root layout uses', async () => {
    const root = 'src/routes/+layout.svelte';
    expect(await check({ [root]: timer })).toEqual([]);
    expect(await check({ [root]: uses('$lib/A.svelte'), 'src/lib/A.svelte': timer })).toEqual([]);
    expect(
      await check({
        [root]: uses('$lib/A.svelte'),
        'src/routes/b/+page.svelte': uses('$lib/A.svelte'),
        'src/lib/A.svelte': timer
      })
    ).toHaveLength(1);
  });

  it('does not count an import that takes no component as a use', async () => {
    const files = { 'src/routes/+layout.svelte': uses('$lib/A.svelte'), 'src/lib/A.svelte': timer };
    for (const line of ["import { add } from '$lib/A.svelte';", "import type A from '$lib/A.svelte';"])
      expect(
        await check({ ...files, 'src/routes/b/+page.svelte': `<script lang="ts">\n${line}\n</script>` }),
        line
      ).toEqual([]);
    const renamed = "<script>\nimport { default as A } from '$lib/A.svelte';\n</script>\n<A />";
    expect(await check({ ...files, 'src/routes/b/+page.svelte': renamed })).toHaveLength(1);
  });

  it('follows the imports up to the root layout, by path', async () => {
    const files = {
      'src/routes/+layout.svelte': uses('$lib/Shell.svelte'),
      'src/lib/Shell.svelte': uses('./bar/A.svelte'),
      'src/lib/bar/A.svelte': timer
    };
    expect(await check(files)).toEqual([]);
    expect(await check({ ...files, 'src/lib/A.svelte': timer })).toHaveLength(1);
    const cycle = {
      'src/lib/B.svelte': uses('./A.svelte'),
      'src/lib/A.svelte': timer.replace('>', ">\nimport B from './B.svelte';")
    };
    expect(await check({ ...cycle, 'src/routes/+layout.svelte': uses('$lib/A.svelte') })).toEqual([]);
    const loop = "<script>\nimport B from './B.svelte';\nsetInterval(tick, 1000);\n</script>";
    expect(await check({ 'src/lib/B.svelte': uses('./A.svelte'), 'src/lib/A.svelte': loop })).toHaveLength(1);
  });
});
