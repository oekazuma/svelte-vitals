import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfigFile } from '../src/config-file.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** Writes `source` as svelte-vitals.config.js in a fresh temp dir and returns the dir. */
function configDir(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-config-validation-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'svelte-vitals.config.js'), source);
  return dir;
}

const load = (value: unknown) => loadConfigFile(configDir(`export default ${JSON.stringify(value)};\n`));

describe('config file validation messages', () => {
  it('accepts treatDynamicAs "fail" and the seo key without a warning', async () => {
    const loaded = await load({ treatDynamicAs: 'fail', seo: { indexable: false } });
    expect(loaded?.warnings).toEqual([]);
    expect(loaded?.config).toEqual({ treatDynamicAs: 'fail', seo: { indexable: false } });
  });

  it('drops an unknown failOn with a warning that names the value and the allowed ones', async () => {
    const loaded = await load({ failOn: 'bogus' });
    expect(loaded?.config).toEqual({});
    expect(loaded?.warnings).toEqual([
      expect.stringMatching(
        /svelte-vitals\.config\.js: unknown failOn 'bogus'; expected critical\|warning\|info\. Ignoring\.$/
      )
    ]);
  });

  it.each([[[1, 2]], [['A', 1]]])('drops metaComponents %j that is not all strings', async (value) => {
    const loaded = await load({ metaComponents: value });
    expect(loaded?.config).toEqual({});
    expect(loaded?.warnings).toHaveLength(1);
    expect(loaded?.warnings[0]).toMatch(/metaComponents must be an array of strings\. Ignoring\.$/);
  });

  it('lists unknown rule ids comma-separated, then the known ids comma-separated', async () => {
    await expect(load({ rules: { 'nope/a': 'off', 'nope/b': 'off' } })).rejects.toThrow(
      /unknown rule id\(s\) in rules: nope\/a, nope\/b\. Known rule ids \([^)]*\): [\w/-]+, [\w/-]+/
    );
  });

  it('labels an invalid rule setting with its rules.<id> path, and joins several problems with a space', async () => {
    await expect(
      load({ rules: { 'architecture/prop-count': { sevrity: 'warning', severity: 'bad' } } })
    ).rejects.toThrow(
      /: rules\.architecture\/prop-count: unknown key\(s\) sevrity; expected severity, options\. rules\.architecture\/prop-count\.severity: invalid setting 'bad'/
    );
  });

  it('rejects an empty route array', async () => {
    await expect(load({ overrides: [{ route: [], rules: { seo: 'off' } }] })).rejects.toThrow(
      /overrides\[0\]\.route must be a non-empty string or a non-empty array of non-empty strings\./
    );
  });

  it('rejects a route array holding one empty glob next to a valid one', async () => {
    await expect(load({ overrides: [{ route: ['/a', ''], rules: { seo: 'off' } }] })).rejects.toThrow(
      /overrides\[0\]\.route must be a non-empty string/
    );
  });

  it('rejects an overrides entry that is not an object, with its index', async () => {
    await expect(load({ overrides: [{ route: '/a', rules: { seo: 'off' } }, 1] })).rejects.toThrow(
      /overrides\[1\] must be an object with 'route' and\/or 'files', and 'rules'\.$/
    );
  });

  it('rejects overrides rules that are not an object', async () => {
    await expect(load({ overrides: [{ route: '/a', rules: 'off' }] })).rejects.toThrow(
      /overrides\[0\]\.rules must be an object of rule-id\/category → setting\.$/
    );
  });

  it('lists unknown override keys, then the known categories and rule ids, comma-separated', async () => {
    await expect(load({ overrides: [{ route: '/a', rules: { 'x/one': 'off', 'x/two': 'off' } }] })).rejects.toThrow(
      /in overrides\[0\]\.rules: x\/one, x\/two\. Known categories: seo, performance, correctness, security, architecture, a11y\. Known rule ids \([^)]*\): [\w/-]+, [\w/-]+/
    );
  });

  it('keeps only the scoping keys an override entry set', async () => {
    const loaded = await load({
      overrides: [
        { route: '/a', rules: { seo: 'off' } },
        { files: 'src/**', rules: { seo: 'off' } }
      ]
    });
    expect(loaded?.config.overrides).toStrictEqual([
      { route: '/a', rules: { seo: 'off' } },
      { files: 'src/**', rules: { seo: 'off' } }
    ]);
  });

  it('rejects a seo value that is not an object', async () => {
    await expect(load({ seo: true })).rejects.toThrow(/seo must be an object, e\.g\. \{ indexable: false \}\.$/);
  });

  it('lists every unknown seo key, comma-separated', async () => {
    await expect(load({ seo: { a: 1, b: 2 } })).rejects.toThrow(
      /unknown key\(s\) in seo: a, b\. Known keys: indexable\.$/
    );
  });

  it('does not set config.seo for an empty seo object', async () => {
    const loaded = await load({ seo: {} });
    expect(loaded?.config).toStrictEqual({});
  });

  it('lists the known categories, comma-separated, for an unknown weights category', async () => {
    await expect(load({ weights: { nope: 1 } })).rejects.toThrow(
      /unknown category 'nope' in weights\. Known categories: seo, performance, correctness, security, architecture, a11y$/
    );
  });

  it('accepts a weight of 0', async () => {
    expect((await load({ weights: { seo: 0 } }))?.config.weights).toEqual({ seo: 0 });
  });

  it('tells the reader how to rename a retired .mjs config', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-config-validation-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'svelte-vitals.config.mjs'), 'export default {};\n');
    await expect(loadConfigFile(dir)).rejects.toThrow(
      'Rename the file to .js (the project must be "type": "module") or .ts.'
    );
  });
});

describe('a config file that throws a SyntaxError while it evaluates', () => {
  const throwing = "export default JSON.parse('{');\n";
  function dirWith(name: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-config-validation-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    writeFileSync(join(dir, name), throwing);
    return dir;
  }

  it('names the .js file and the ESM fix after the original message', async () => {
    const dir = dirWith('svelte-vitals.config.js');
    const err = (await loadConfigFile(dir).catch((e: unknown) => e)) as Error;
    const original = err.cause as SyntaxError;
    expect(original).toBeInstanceOf(SyntaxError);
    expect(err.message).toBe(
      `could not load ${join(dir, 'svelte-vitals.config.js')}: ${original.message} — config files are ESM, so the nearest ` +
        'package.json above the config file needs "type": "module" (SvelteKit\'s default), or use a .ts config.'
    );
  });

  it('rethrows the original error for a .ts config', async () => {
    const err = (await loadConfigFile(dirWith('svelte-vitals.config.ts')).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(SyntaxError);
    expect(err.message).not.toContain('could not load');
  });
});

describe('config file reloading while the file changes', () => {
  const counter = () => globalThis as { __cfgEvals?: number };
  afterEach(() => {
    delete counter().__cfgEvals;
  });

  // The module rewrites its own file while it evaluates, which is the only way to make the
  // content differ between hashing the file and importing it.
  const selfRewriting = (path: string, rewriteWhileEvalsBelow: number) =>
    [
      "import { readFileSync, writeFileSync } from 'node:fs';",
      'const g = globalThis;',
      'g.__cfgEvals = (g.__cfgEvals ?? 0) + 1;',
      `if (g.__cfgEvals < ${rewriteWhileEvalsBelow}) {`,
      `  writeFileSync(${JSON.stringify(path)}, readFileSync(${JSON.stringify(path)}, 'utf8').replaceAll(/rev-\\d+/g, 'rev-' + g.__cfgEvals));`,
      '}',
      "export default { metaComponents: ['rev-0'] };",
      ''
    ].join('\n');

  it('settles on the contents that were written during the first load', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-config-validation-'));
    dirs.push(dir);
    const file = join(dir, 'svelte-vitals.config.js');
    writeFileSync(file, selfRewriting(file, 2));
    const loaded = await loadConfigFile(dir);
    expect(loaded?.config.metaComponents).toEqual(['rev-1']);
    expect(counter().__cfgEvals).toBe(2);
  });

  it('gives up after three loads when the file never stops changing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-config-validation-'));
    dirs.push(dir);
    const file = join(dir, 'svelte-vitals.config.js');
    writeFileSync(file, selfRewriting(file, 1000));
    await loadConfigFile(dir);
    expect(counter().__cfgEvals).toBe(3);
  });
});
