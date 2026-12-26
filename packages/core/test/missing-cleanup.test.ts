import { describe, expect, it } from 'vitest';
import { parseComponentFacts } from '../src/component-parse.js';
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

  it('leaves out a start in an event handler', () => {
    expect(starts('function play() { setInterval(tick, 1); }', '<button onclick={play}>Play</button>')).toEqual([]);
  });
});

describe('correctness/missing-cleanup', () => {
  const check = async (files: Record<string, string>) => {
    const components = Object.entries(files).map(([file, source]) => ({ file, ...parseComponentFacts(source, file) }));
    const ctx = { heads: [], project: defaultProject, config: defineConfig({}), components } as RuleContext;
    return (await correctnessMissingCleanup.check(ctx)).map((r) => `${r.route}: ${r.message}`);
  };
  const timer = '<script>\nsetInterval(tick, 1000);\n</script>';
  const uses = (path: string) => `<script>\nimport A from '${path}';\n</script>\n<A />`;

  it('says that a server render starts the timer too', async () => {
    expect(await check({ 'src/routes/a/+page.svelte': timer })).toEqual([
      expect.stringContaining('a server render leaves one running')
    ]);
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

  it('follows the imports up to the root layout, by path', async () => {
    const files = {
      'src/routes/+layout.svelte': uses('$lib/Shell.svelte'),
      'src/lib/Shell.svelte': uses('./bar/A.svelte'),
      'src/lib/bar/A.svelte': timer
    };
    expect(await check(files)).toEqual([]);
    expect(await check({ ...files, 'src/lib/A.svelte': timer })).toHaveLength(1);
    const loop = "<script>\nimport B from './B.svelte';\nsetInterval(tick, 1000);\n</script>";
    expect(await check({ 'src/lib/B.svelte': uses('./A.svelte'), 'src/lib/A.svelte': loop })).toHaveLength(1);
  });
});
