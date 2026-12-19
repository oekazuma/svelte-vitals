import { describe, expect, it } from 'vitest';
import { parseComponentFacts } from '../src/component-parse.js';
import { emptyComponentFacts } from '../src/component.js';
import { performanceSequentialAwaits } from '../src/rules/perf/sequential-awaits.js';
import { defaultProject, defineConfig } from '../src/types.js';

const lines = (...script: string[]) =>
  parseComponentFacts(['<script>', ...script, '</script>'].join('\n'), 'src/routes/+page.svelte').sequentialAwaits;

describe('sequentialAwaits: top-level awaits of a component script', () => {
  it('records an await that uses nothing from the awaits before it', () => {
    expect(
      lines(
        "import { getUser, getPosts, getStats } from './data.remote';",
        'const user = await getUser();',
        'const posts = await getPosts(user.id);',
        'let stats = $state(await getStats());',
        "const { default: Chart } = await import('./Chart.svelte');"
      )
    ).toEqual([5, 6]);
  });

  it('leaves out $derived awaits, which Svelte warns about itself, and does not count them as the earlier await', () => {
    expect(
      lines(
        "import { a, b, c } from './data.remote';",
        'const x = $derived(await a());',
        'const y = $derived(await b());',
        'const z = $derived.by(async () => await b());',
        'const w = await c();'
      )
    ).toBeUndefined();
  });

  it('leaves out the read of a query that is already running', () => {
    expect(
      lines(
        "import { untrack } from 'svelte';",
        "import { a, b } from './data.remote';",
        'const q = $derived(b());',
        'const x = await a();',
        'const y = await untrack(() => q);',
        'const z = await q;'
      )
    ).toBeUndefined();
  });

  it('does not read an await inside a function', () => {
    expect(
      lines(
        "import { a, b } from './data.remote';",
        'const x = await a();',
        'async function load() { const y = await b(); }'
      )
    ).toBeUndefined();
  });
});

describe('performance/sequential-awaits in a component', () => {
  it('reports each recorded line of a component at info severity', async () => {
    const results = await performanceSequentialAwaits.check({
      heads: [],
      project: defaultProject,
      config: defineConfig({}),
      components: [
        { ...emptyComponentFacts('src/routes/+page.svelte'), sequentialAwaits: [4] },
        emptyComponentFacts('src/lib/Card.svelte')
      ]
    });
    expect(results.map((r) => ({ file: r.location, line: r.line, severity: r.severity }))).toEqual([
      { file: 'src/routes/+page.svelte', line: 4, severity: 'info' }
    ]);
  });
});
