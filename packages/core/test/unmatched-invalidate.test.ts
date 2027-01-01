import { describe, it, expect } from 'vitest';
import { correctnessUnmatchedInvalidate, dropMentionedInvalidations } from '../src/internal.js';
import { parseComponentFacts } from '../src/component-parse.js';
import { emptyKitModuleFacts } from '../src/kit-module-collect.js';
import { parseKitModuleFacts } from '../src/kit-module-parse.js';
import type { Runtime } from '../src/runtime.js';
import { defaultProject, defineConfig } from '../src/types.js';

const PAGE = 'src/routes/roles/+page.svelte';
const LOAD = 'src/routes/roles/+page.server.ts';
/** The source of a file that fails to read. */
const UNREADABLE = '\0';

/** `[line, message]` of each finding in `page`, in an app whose other files are `others`. */
async function findings(page: string, others: Record<string, string> = {}, file = PAGE) {
  const files = new Map([...Object.entries(others), [file, page]]);
  const reads: string[] = [];
  const rt: Runtime = {
    join: (...p) => p.filter(Boolean).join('/'),
    exists: async (p) => files.has(p),
    glob: async () => [],
    readFile: async (p) => {
      reads.push(p);
      const source = files.get(p);
      if (source === undefined || source === UNREADABLE) throw new Error('unreadable');
      return source;
    }
  };
  const kitModules = [...files]
    .filter(([f]) => /\/\+.*\.ts$/.test(f))
    .map(([f, source]) => {
      try {
        return { file: f, kind: 'server' as const, ...parseKitModuleFacts(source, f) };
      } catch {
        return { ...emptyKitModuleFacts(f, 'server'), parseFailed: true as const };
      }
    });
  const components = await dropMentionedInvalidations(
    rt,
    '',
    [{ file, ...parseComponentFacts(page, file) }],
    kitModules,
    [...files.keys()]
  );
  const results = await correctnessUnmatchedInvalidate.check({
    components,
    kitModules,
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
  return { bad: results.filter((r) => r.detection.presence === 'none').map((r) => [r.line, r.message]), reads };
}
const call = (arg: string) =>
  `<script>\n  import { invalidate } from '$app/navigation';\n  const save = () => invalidate(${arg});\n</script>`;
const load = (body: string) => `export const load = async (event) => {\n  const { depends } = event;\n  ${body}\n};`;
const count = async (...a: Parameters<typeof findings>) => (await findings(...a)).bad.length;

describe('correctness/unmatched-invalidate', () => {
  it('reports a key no load depends on', async () => {
    expect((await findings(call("'roles:data'"), { [LOAD]: load("depends('roles:view');") })).bad).toEqual([
      [3, "invalidate('roles:data') reruns nothing: no load function calls depends('roles:data')"]
    ]);
  });

  it('reports it in an app without a single depends call', async () => {
    expect(await count(call("'app:data'"))).toBe(1);
  });

  it('accepts a key any load of the app depends on, in every way of calling depends', async () => {
    for (const body of [
      "depends('app:data');",
      "event.depends('app:data');",
      "depends?.('app:data');",
      "depends('app:user', 'app:data');",
      "depends('App:data');"
    ])
      expect(await count(call("'app:data'"), { [LOAD]: load(body) }), body).toBe(0);
  });

  it('tells keys that differ only in case after the scheme apart', async () => {
    expect(await count(call("'app:Data'"), { [LOAD]: load("depends('app:data');") })).toBe(1);
  });

  it('compares a key with a changing part by what stays the same', async () => {
    const files = { [LOAD]: load('depends(`app:item-${event.params.id}-view`);') };
    expect(await count(call('`app:item-${id}-view`'), files)).toBe(0);
    expect(await count(call("'app:item-3-view'"), files)).toBe(0);
    expect((await findings(call('`app:item-${id}-edit`'), files)).bad).toEqual([
      [3, 'invalidate(`app:item-${…}-edit`) reruns nothing: no load function calls depends(`app:item-${…}-edit`)']
    ]);
  });

  it('stays silent when a depends call takes a key that is not in the source', async () => {
    for (const body of ['depends(KEY);', 'depends(...KEYS);', 'depends(keyOf(event.params.id));'])
      expect(await count(call("'app:data'"), { [LOAD]: load(body) }), body).toBe(0);
    const renamed = "export const load = ({ depends: track }) => { track('app:data'); };";
    expect(await count(call("'app:data'"), { [LOAD]: renamed })).toBe(0);
  });

  it('stays silent when another module of the app names the key', async () => {
    const lib = 'src/lib/server/load.ts';
    expect(await count(call("'app:data'"), { [lib]: "export const load = (e) => e.depends('app:data');" })).toBe(0);
    expect(
      await count(call("'app:item-3'"), { [lib]: 'export const load = (e) => e.depends(`app:item-${e.id}`);' })
    ).toBe(0);
    expect(await count(call("'app:data'"), { [LOAD]: load("return view(event, { key: 'app:data' });") })).toBe(0);
    expect(await count(call("'app:data'"), { [lib]: "export const data = 'app:datum';" })).toBe(1);
    expect(await count(call("'app:data'"), { [lib]: UNREADABLE })).toBe(0);
  });

  it('stays silent when a load outside the route files depends on a key that is not in the source', async () => {
    const inHelper = (body: string) =>
      count(call("'app:data'"), { [LOAD]: "export { load } from '$lib/load';", 'src/lib/load.ts': load(body) });
    for (const arg of ['event.locals.key', '...keys', "'app:' + name", 'keyOf(name)', "'app:other', event.locals.key"])
      expect(await inHelper(`depends(${arg});`), arg).toBe(0);
    expect(await inHelper('const { depends: track } = event; track(event.locals.key);')).toBe(0);
    for (const body of ["depends('app:other');", "depends('app:it\\'s');", '// what depends(...) takes'])
      expect(await inHelper(body), body).toBe(1);
  });

  it('does not take another invalidate call or a test for a use of the key', async () => {
    const other = "import { invalidate } from '$app/navigation';\nexport const refresh = () => invalidate('app:data');";
    expect(await count(call("'app:data'"), { 'src/lib/refresh.ts': other })).toBe(1);
    expect(await count(call("'app:data'"), { 'src/lib/refresh.test.ts': "depends('app:data')" })).toBe(1);
  });

  it('stays silent when a route file did not parse, and when the run collected none', async () => {
    const files = { [LOAD]: 'export const load = ({ depends }) => { depends(KEY); ' };
    expect(await count(call("'app:data'"), files)).toBe(0);
    const results = await correctnessUnmatchedInvalidate.check({
      components: [{ file: PAGE, ...parseComponentFacts(call("'app:data'"), PAGE) }],
      heads: [],
      project: defaultProject,
      config: defineConfig({})
    });
    expect(results.filter((r) => r.detection.presence === 'none')).toEqual([]);
  });

  it('reads the other modules only for a key no load depends on', async () => {
    const files = { [LOAD]: load("depends('app:data');"), 'src/lib/a.ts': '' };
    expect((await findings(call("'app:data'"), files)).reads).toEqual([]);
    expect((await findings(call("'app:other'"), files)).reads).toEqual([LOAD, 'src/lib/a.ts']);
  });

  it('judges only a custom key given in the source', async () => {
    for (const arg of [
      "'/api/items'",
      "'https://x.test/a'",
      '(url) => true',
      'KEY',
      '`${base}:data`',
      'new URL(u)',
      ''
    ])
      expect(await count(call(arg)), arg).toBe(0);
  });

  it('judges only the invalidate of $app/navigation', async () => {
    expect(await count("<script>\n  const invalidate = (k) => k;\n  invalidate('app:data');\n</script>")).toBe(0);
    expect(await count("<script>\n  import { invalidate } from './cache';\n  invalidate('app:data');\n</script>")).toBe(
      0
    );
    const shadowed = `<script>\n  import { invalidate } from '$app/navigation';\n  const run = (invalidate) => invalidate('app:data');\n</script>`;
    expect(await count(shadowed)).toBe(0);
    const inEach = `<script>\n  import { invalidate } from '$app/navigation';\n</script>\n{#each list as invalidate}<button onclick={() => invalidate('app:data')}>x</button>{/each}`;
    expect(await count(inEach)).toBe(0);
  });

  it('reads the call under another name, in the markup and in a .svelte.ts module', async () => {
    const markup = `<script module>\n  import { invalidate as rerun } from '$app/navigation';\n</script>\n<button onclick={() => rerun('app:data')}>x</button>`;
    expect((await findings(markup)).bad).toEqual([
      [4, "invalidate('app:data') reruns nothing: no load function calls depends('app:data')"]
    ]);
    const module = "import { invalidate } from '$app/navigation';\nexport const f = () => invalidate('app:data');";
    expect((await findings(module, {}, 'src/lib/a.svelte.ts')).bad).toEqual([
      [2, "invalidate('app:data') reruns nothing: no load function calls depends('app:data')"]
    ]);
  });
});
