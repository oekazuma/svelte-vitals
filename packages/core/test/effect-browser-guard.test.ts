import { describe, it, expect } from 'vitest';
import { correctnessEffectBrowserGuard, parseComponentFacts } from '../src/internal.js';
import { defaultProject, defineConfig } from '../src/types.js';

const ENV = "import { browser } from '$app/environment';";

const check = (source: string) => {
  const file = 'src/lib/C.svelte';
  const components = [{ file, ...parseComponentFacts(source, file) }];
  return correctnessEffectBrowserGuard.check({
    components,
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
};
/** `[line, message]` of each finding in a component with these scripts. */
async function findings(script: string, module = '') {
  const results = await check(`${module && `<script module>${module}</script>\n`}<script lang="ts">${script}</script>`);
  return results.filter((r) => r.detection.presence === 'none').map((r) => [r.line, r.message] as const);
}
const count = async (script: string, module?: string) => (await findings(script, module)).length;

describe('correctness/effect-browser-guard', () => {
  it('reports a browser check around or before the work of an effect', async () => {
    expect(await count(`${ENV} $effect(() => { if (browser) save(); });`)).toBe(1);
    expect(await count(`${ENV} $effect(() => { if (!browser) return; save(); });`)).toBe(1);
    expect(await count(`${ENV} $effect.pre(() => { if (browser) save(); });`)).toBe(1);
    expect(await count(`$effect(() => { if (typeof window === 'undefined') return; save(); });`)).toBe(1);
    expect(await count(`$effect(() => { if (typeof document !== 'undefined') save(); });`)).toBe(1);
  });

  it('reads browser from $app/env, under another name and from the module script', async () => {
    expect(await count("import { browser } from '$app/env'; $effect(() => { if (browser) save(); });")).toBe(1);
    expect(
      await count("import { browser as inBrowser } from '$app/environment'; $effect(() => { if (inBrowser) save(); });")
    ).toBe(1);
    expect(await count('$effect(() => { if (browser) save(); });', ENV)).toBe(1);
  });

  it('reports a check combined with another condition', async () => {
    expect(await count(`${ENV} let el; $effect(() => { if (!browser || !el) return; save(); });`)).toBe(1);
    expect(await count(`${ENV} let el; $effect(() => { if (browser && el) save(); });`)).toBe(1);
  });

  it('points at each if, nested ones and those in callbacks included', async () => {
    const lines = await findings(`${ENV}
      $effect(() => {
        if (open) {
          if (browser) save();
        }
        queueMicrotask(() => {
          if (browser) save();
        });
      });`);
    expect(lines.map(([line]) => line)).toEqual([4, 7]);
  });

  it('reports a check in a nested effect once', async () => {
    expect(await count(`${ENV} $effect(() => { $effect(() => { if (browser) save(); }); });`)).toBe(1);
  });

  it('says so when a branch holds work that never runs', async () => {
    const message = async (body: string) => (await findings(`${ENV} $effect(() => { ${body} });`))[0]![1];
    expect(await message('if (browser) save(); else fallback();')).toContain('is dead');
    expect(await message('if (!browser) { fallback(); return; } save();')).toContain('is dead');
    expect(await message('if (!browser && open) fallback();')).toContain('is dead');
    expect(await message('if (browser || open) save(); else fallback();')).toContain('is dead');
    expect(await message("if (typeof document === 'object') save(); else fallback();")).toContain('is dead');
    expect(await message("if (typeof window !== 'object') fallback();")).toContain('is dead');
    expect(await message('if (!browser) return fallback(); save();')).toContain('is dead');
    expect(await message('if (!browser) return void (ready = false); save();')).toContain('is dead');
    expect(await message('if (!browser) return; save();')).not.toContain('is dead');
    expect(await message('if (!browser) { return () => {}; } save();')).not.toContain('is dead');
    expect(await message('if (!browser) return () => stop(); save();')).not.toContain('is dead');
    expect(await message('if (!browser) return undefined; save();')).not.toContain('is dead');
    expect(await message('if (!browser) return void 0; save();')).not.toContain('is dead');
    expect(await message('if (browser) save(); else {}')).not.toContain('is dead');
    // The `else` runs whenever `open` is false.
    expect(await message('if (browser && open) save(); else fallback();')).not.toContain('is dead');
  });

  it('does not report a check outside an effect or in a callback that also runs on the server', async () => {
    expect(await count(`${ENV} if (browser) save(); $effect(() => { save(); });`)).toBe(0);
    expect(await count(`${ENV} import { onDestroy } from 'svelte'; onDestroy(() => { if (browser) stop(); });`)).toBe(
      0
    );
    expect(await count(`${ENV} function save() { if (!browser) return; } $effect(() => { save(); });`)).toBe(0);
  });

  it('does not report a check of something other than the browser', async () => {
    const env = "import { dev } from '$app/environment'; import { browser } from './ua';";
    expect(await count(`${env} $effect(() => { if (dev) log(); if (browser) save(); });`)).toBe(0);
    // Node defines `navigator`, and may define the storages.
    expect(await count(`$effect(() => { if (typeof localStorage === 'undefined') return; save(); });`)).toBe(0);
    expect(await count(`$effect(() => { if (typeof navigator !== 'undefined') save(); });`)).toBe(0);
    expect(await count(`$effect(() => { if (typeof window.IntersectionObserver === 'undefined') return; });`)).toBe(0);
    expect(await count(`${ENV} $effect(() => { if (supports(browser)) save(); });`)).toBe(0);
  });

  it('does not report a local that shares the name', async () => {
    expect(await count(`${ENV} $effect(() => { for (const browser of list) { if (browser) save(browser); } });`)).toBe(
      0
    );
    expect(await count('let { browser } = $props(); $effect(() => { if (browser) save(); });', ENV)).toBe(0);
    expect(
      await count(`let { document } = $props(); $effect(() => { if (typeof document === 'object') save(); });`)
    ).toBe(0);
  });

  it('does not report a runes module, whose effects a test can run in Node', async () => {
    const source = `${ENV} export function f() { $effect(() => { if (browser) save(); }); }`;
    expect(parseComponentFacts(source, 'src/lib/f.svelte.ts').effectBrowserGuards).toEqual([]);
  });

  it('passes a component whose effects check nothing, and stays silent without effects', async () => {
    expect(await check('<script>$effect(() => { save(); });</script>')).toMatchObject([
      { severity: 'info', detection: { presence: 'own' } }
    ]);
    expect(await check('<script>save();</script>')).toEqual([]);
  });
});
