import { describe, it, expect } from 'vitest';
import { correctnessAsyncOnmountCleanup, parseComponentFacts } from '../src/internal.js';
import { defaultProject, defineConfig } from '../src/types.js';

const ON_MOUNT = "import { onMount } from 'svelte';";

/** The line of each finding in a component with this script. */
async function lines(script: string, before = '') {
  const file = 'src/lib/C.svelte';
  const components = [{ file, ...parseComponentFacts(`${before}<script>${script}</script>`, file) }];
  const results = await correctnessAsyncOnmountCleanup.check({
    components,
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
  return results.filter((r) => r.detection.presence === 'none').map((r) => r.line);
}
const count = async (script: string) => (await lines(`${ON_MOUNT} ${script}`)).length;

describe('correctness/async-onmount-cleanup', () => {
  it('reports each function an async callback returns', async () => {
    expect(
      await lines(`${ON_MOUNT}
        onMount(async () => {
          const chart = await draw();
          if (!chart) return () => stop();
          return () => chart.destroy();
        });`)
    ).toEqual([4, 5]);
  });

  it('reads a function expression, a concise body, an alias and a namespace', async () => {
    expect(await count('onMount(async function () { return function () { stop(); }; });')).toBe(1);
    expect(await count('onMount(async () => () => stop());')).toBe(1);
    expect(await lines("import { onMount as m } from 'svelte'; m(async () => () => stop());")).toHaveLength(1);
    expect(await lines("import * as s from 'svelte'; s.onMount(async () => () => stop());")).toHaveLength(1);
  });

  it('reads a returned name bound to a function', async () => {
    expect(await count('onMount(async () => { const off = () => stop(); return off; });')).toBe(1);
    expect(await count('onMount(async () => { function off() { stop(); } return off; });')).toBe(1);
    expect(await count('function off() { stop(); } onMount(async () => { await go(); return off; });')).toBe(1);
    expect(await count('onMount(async () => { const off = store.subscribe(go); return off; });')).toBe(0);
  });

  it('leaves out a returned name that is not that function where it is returned', async () => {
    expect(await count('onMount(async () => { const off = () => stop(); { const off = 0; return off; } });')).toBe(0);
    expect(await count('onMount(async () => { function off() { stop(); } off = undefined; return off; });')).toBe(0);
    expect(
      await count('function off() { stop(); } function setup(off) { onMount(async () => { return off; }); }')
    ).toBe(0);
    expect(await count('function off() { stop(); } onMount(async (off) => off);')).toBe(0);
    expect(await count('function off() { stop(); } onMount(async () => { var off = 0; return off; });')).toBe(0);
    expect(
      await count('function off() { stop(); } onMount(async () => { if (a) { var off = 0; } return off; });')
    ).toBe(0);
    expect(await count('onMount(async () => { const off = () => stop(); { return off; } });')).toBe(1);
  });

  it('reads an onMount and a function of the module script', async () => {
    const script = `<script module>${ON_MOUNT} function off() { stop(); }</script>`;
    expect(await lines('onMount(async () => () => stop());', script)).toHaveLength(1);
    expect(await lines('onMount(async () => { await go(); return off; });', script)).toHaveLength(1);
  });

  it('reads a name of the instance script before one of the module script', async () => {
    const back = 'onMount(async () => { return off; });';
    const fn = `<script module>${ON_MOUNT} export function off() { stop(); }</script>`;
    const value = `<script module>${ON_MOUNT} const off = 0;</script>`;
    expect(await lines(`const off = 0; ${back}`, fn)).toEqual([]);
    expect(await lines(`function off() { stop(); } ${back}`, value)).toHaveLength(1);
    expect(await lines(`off = undefined; ${back}`, fn)).toEqual([]);
    expect(await lines(`function onMount(f) { f(); } onMount(async () => () => stop());`, fn)).toEqual([]);
  });

  it('tells an assignment to another binding of the name from one to the function', async () => {
    const back = 'onMount(async () => { return off; });';
    expect(await count(`function off() { stop(); } function reset(off) { off = 0; } ${back}`)).toBe(1);
    expect(await count(`function off() { stop(); } function reset() { off = 0; } ${back}`)).toBe(0);
    expect(await count('onMount(async () => { function off() { stop(); } { let off; off = 0; } return off; });')).toBe(
      1
    );
  });

  it('reads an exported function and one bound in a nested block', async () => {
    expect(await count('export const off = () => stop(); onMount(async () => { return off; });')).toBe(1);
    expect(await count('export function off() { stop(); } onMount(async () => { return off; });')).toBe(1);
    expect(await count('onMount(async () => { if (a) { const off = () => stop(); return off; } });')).toBe(1);
    expect(await count('onMount(async () => { switch (a) { case 1: const off = () => stop(); return off; } });')).toBe(
      1
    );
    expect(await count('onMount(async () => { for (const off of offs) return off; });')).toBe(0);
  });

  it('leaves out a synchronous callback and a callback that returns no function', async () => {
    expect(await count('onMount(() => { go(); return () => stop(); });')).toBe(0);
    expect(await count('onMount(async () => { await go(); return; });')).toBe(0);
    expect(await count('onMount(async () => { items = await go(); return items; });')).toBe(0);
  });

  it('leaves out an empty function and a return of a nested function', async () => {
    expect(await count('onMount(async () => { await go(); return () => {}; });')).toBe(0);
    expect(await count('onMount(async () => { const make = () => { return () => stop(); }; use(make); });')).toBe(0);
    expect(await count('onMount(async () => { await go(); onMount(() => { return () => stop(); }); });')).toBe(0);
  });

  it('leaves out an onMount that is not the one of svelte', async () => {
    expect(await lines("import { onMount } from './mine'; onMount(async () => () => stop());")).toEqual([]);
    expect(await count('function setup(onMount) { onMount(async () => () => stop()); }')).toBe(0);
  });
});
