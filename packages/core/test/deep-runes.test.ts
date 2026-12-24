import { describe, it, expect } from 'vitest';
import {
  correctnessEffectAsDerived,
  correctnessEffectAsOnMount,
  correctnessNonreactiveBuiltinState,
  correctnessUnmutatedState,
  parseComponentFacts,
  performanceStateRaw
} from '../src/internal.js';
import { defaultProject, defineConfig } from '../src/types.js';

/** What `rule` reports in a component with this source. */
async function findings(rule: typeof correctnessUnmutatedState, source: string) {
  const file = 'src/lib/C.svelte';
  const results = await rule.check({
    components: [{ file, ...parseComponentFacts(source, file) }],
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
  return results.filter((r) => r.detection.presence === 'none');
}
const lines = async (...args: Parameters<typeof findings>) => (await findings(...args)).map((r) => r.line);

describe('$state.deep', () => {
  it('is state that correctness/unmutated-state reports when nothing writes it', async () => {
    const source = (write: string) =>
      `<script>\nlet draft = $state.deep({ name: '' });\n${write}\n</script>\n<p>{draft.name}</p>`;
    expect(await lines(correctnessUnmutatedState, source(''))).toEqual([2]);
    expect(await lines(correctnessUnmutatedState, source("function f() { draft.name = 'a'; }"))).toEqual([]);
  });

  it('is state that correctness/effect-as-derived reports an effect for only assigning', async () => {
    const source =
      '<script>\nlet { items } = $props();\nlet total = $state.deep({ n: 0 });\n$effect(() => { total = { n: items.length }; });\n</script>\n<p>{total.n}</p>';
    const [finding, ...rest] = await findings(correctnessEffectAsDerived, source);
    expect(finding?.line).toBe(4);
    expect(finding?.recommendation).toContain('$derived.deep(expr)');
    expect(rest).toEqual([]);
  });

  it('does not proxy a built-in, so correctness/nonreactive-builtin-state reports its mutation', async () => {
    const source = (init: string) =>
      `<script>\nlet tags = ${init};\nfunction add(t) { tags.add(t); }\n</script>\n<button onclick={() => add('a')}>{tags.size}</button>`;
    expect(await lines(correctnessNonreactiveBuiltinState, source('$state.deep(new Set())'))).toEqual([2]);
    expect(await lines(correctnessNonreactiveBuiltinState, source('$state.raw(new Set())'))).toEqual([]);
  });

  it('asks for the proxy, so performance/state-raw does not suggest dropping it', async () => {
    const source = (rune: string) =>
      `<script>\nlet rows = ${rune}([]);\nfunction load(next) { rows = next; }\n</script>\n{#each rows as row}<p>{row}</p>{/each}`;
    expect(await lines(performanceStateRaw, source('$state'))).toEqual([2]);
    expect(await lines(performanceStateRaw, source('$state.deep'))).toEqual([]);
  });

  it('at module scope of a runes module is shared state', () => {
    const source =
      'export const cart = $state.deep({ items: [] });\nclass Session { user = $state.deep(null); }\nexport const session = new Session();';
    expect(parseComponentFacts(source, 'src/lib/cart.svelte.ts').moduleStateDecls?.map((d) => d.name)).toEqual([
      'cart',
      'session'
    ]);
  });
});

describe('an effect that reads a deep rune', () => {
  it.each(['$state.deep({ name: "" })', '$derived.deep({ name: user.name })'])(
    'reacts to `let draft = %s`, so correctness/effect-as-onmount is quiet',
    async (init) => {
      const source = (value: string) =>
        `<script>\nlet { user } = $props();\nlet draft = ${value};\n$effect(() => { document.title = draft.name; });\n</script>\n<input bind:value={draft.name} />`;
      expect(await lines(correctnessEffectAsOnMount, source("{ name: '' }"))).toEqual([4]);
      expect(await lines(correctnessEffectAsOnMount, source(init))).toEqual([]);
    }
  );
});
