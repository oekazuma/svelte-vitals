import { describe, it, expect } from 'vitest';
import { codemodViteConfig } from '../../src/install/codemod-vite-config.js';

describe('codemodViteConfig', () => {
  it('file does not exist → manual, with a snippet', () => {
    const result = codemodViteConfig(undefined);
    expect(result.status).toBe('manual');
    expect(result.content).toBeUndefined();
    expect(result.snippet).toContain("import { svelteVitals } from '@svelte-vitals/vite';");
  });

  it('defineConfig({ plugins: [...] }) → added, plugin unshifted, import added', () => {
    const src = `
import { defineConfig } from 'astro/config';
import { sveltekit } from '@sveltejs/kit/vite';

export default defineConfig({
  plugins: [sveltekit()]
});
`;
    const result = codemodViteConfig(src);
    expect(result.status).toBe('added');
    expect(result.content).toContain("import { svelteVitals } from '@svelte-vitals/vite';");
    expect(result.content).toMatch(/plugins:\s*\[svelteVitals\(\), sveltekit\(\)\]/);
  });

  it('plain object export default with plugins array → added', () => {
    const src = `export default { plugins: [] };`;
    const result = codemodViteConfig(src);
    expect(result.status).toBe('added');
    expect(result.content).toContain('svelteVitals()');
  });

  it('svelteVitals already registered → exists, no content', () => {
    const src = `
import { svelteVitals } from '@svelte-vitals/vite';
export default { plugins: [svelteVitals({ failOn: 'critical' }), sveltekit()] };
`;
    const result = codemodViteConfig(src);
    expect(result.status).toBe('exists');
    expect(result.content).toBeUndefined();
  });

  it('import present but the call is missing from plugins → added, not falsely reported as exists', () => {
    const src = `
import { svelteVitals } from '@svelte-vitals/vite';
export default { plugins: [sveltekit()] };
`;
    const result = codemodViteConfig(src);
    expect(result.status).toBe('added');
    expect(result.content).toMatch(/plugins:\s*\[svelteVitals\(\), sveltekit\(\)\]/);
    // The pre-existing import must not be duplicated.
    expect(result.content?.match(/import \{ svelteVitals \}/g)?.length).toBe(1);
  });

  it('no plugins array → manual, original file untouched', () => {
    const src = `export default { server: {} };`;
    const result = codemodViteConfig(src);
    expect(result.status).toBe('manual');
    expect(result.content).toBeUndefined();
  });

  it('a shape magicast cannot parse into a recognizable default export → manual, no throw', () => {
    const src = `export default (() => ({ plugins: [] }))();`;
    expect(() => codemodViteConfig(src)).not.toThrow();
    expect(codemodViteConfig(src).status).toBe('manual');
  });

  const MANUAL = {
    status: 'manual',
    snippet: "import { svelteVitals } from '@svelte-vitals/vite';\n// add svelteVitals() to your `plugins` array"
  };

  it.each([
    ['no default export', 'export const a = 1;'],
    ['defineConfig() with no argument', 'export default defineConfig();'],
    ['defineConfig(identifier)', 'export default defineConfig(cfg);'],
    ['defineConfig(() => ({ ... }))', 'export default defineConfig(() => ({ plugins: [] }));'],
    ['an object without plugins', 'export default { a: 1 };'],
    ['plugins that is not an array', 'export default { plugins: somePlugins };']
  ])('%s → manual', (_name, src) => {
    expect(codemodViteConfig(src)).toEqual(MANUAL);
  });

  it('adds the import with spaced braces and unshifts the plugin call', () => {
    expect(codemodViteConfig('export default { plugins: [] };').content).toMatch(
      /^import \{ svelteVitals \} from ["']@svelte-vitals\/vite["'];\nexport default \{ plugins: \[svelteVitals\(\)\] \};$/
    );
  });

  it('puts the plugin first and does not repeat an import the file already has', () => {
    const src = "import { svelteVitals } from '@svelte-vitals/vite';\nexport default { plugins: [other()] };\n";
    expect(codemodViteConfig(src)).toEqual({
      status: 'added',
      content:
        "import { svelteVitals } from '@svelte-vitals/vite';\nexport default { plugins: [svelteVitals(), other()] };"
    });
  });

  it('treats a plugin that only mentions svelteVitals without calling it as unregistered', () => {
    expect(codemodViteConfig('export default { plugins: [svelteVitals, other()] };').status).toBe('added');
    expect(codemodViteConfig('export default { plugins: [other()] };').status).toBe('added');
  });

  it('lets a syntax error in the file propagate instead of calling it a manual edit', () => {
    expect(() => codemodViteConfig('export default {')).toThrow(SyntaxError);
  });

  it.each([
    ['another module', "import { svelteVitals } from 'my-fork';\nexport default { plugins: [other()] };\n"],
    [
      'another module, called',
      "import { svelteVitals } from 'my-fork';\nexport default { plugins: [svelteVitals()] };\n"
    ],
    ['a default import', "import svelteVitals from '@svelte-vitals/vite';\nexport default { plugins: [other()] };\n"],
    [
      'a type-only import',
      "import type { svelteVitals } from '@svelte-vitals/vite';\nexport default { plugins: [other()] };\n"
    ]
  ])('asks for a hand edit under another name when the name is taken: %s', (_name, src) => {
    expect(codemodViteConfig(src)).toEqual({
      status: 'manual',
      snippet: `import { svelteVitals as vitals } from '@svelte-vitals/vite';
// this file already uses the name \`svelteVitals\`, hence the other name
// add vitals() to your \`plugins\` array`
    });
  });

  it('does not call a type-only import', () => {
    const content = codemodViteConfig(
      "import { type svelteVitals as Vitals } from '@svelte-vitals/vite';\nexport default { plugins: [other()] };\n"
    ).content!;
    expect(content).toContain("import { type svelteVitals as Vitals, svelteVitals } from '@svelte-vitals/vite';");
    expect(content).toContain('plugins: [svelteVitals(), other()]');
  });

  it.each(['Options', 'svelteVitals as Vitals'])('adds its import beside an `import type { %s }`', (spec) => {
    const type = `import type { ${spec} } from '@svelte-vitals/vite';`;
    expect(codemodViteConfig(`${type}\nexport default { plugins: [other()] };\n`).content).toBe(
      `${type}\nimport { svelteVitals } from '@svelte-vitals/vite';\nexport default { plugins: [svelteVitals(), other()] };`
    );
  });

  it('finds the plugin under any of the names the file gives it', () => {
    const src =
      "import { svelteVitals as vitals, svelteVitals } from '@svelte-vitals/vite';\nexport default { plugins: [svelteVitals()] };\n";
    expect(codemodViteConfig(src)).toEqual({ status: 'exists' });
  });

  it('uses the name an import gives the plugin', () => {
    const src = (plugins: string) =>
      `import { svelteVitals } from 'my-fork';\nimport { svelteVitals as vitals } from '@svelte-vitals/vite';\nexport default { plugins: [${plugins}] };\n`;
    expect(codemodViteConfig(src('vitals(), other()'))).toEqual({ status: 'exists' });
    expect(codemodViteConfig(src('other()')).content).toContain('plugins: [vitals(), other()]');
  });
});
