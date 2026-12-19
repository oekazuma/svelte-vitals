import { describe, it, expect } from 'vitest';
import { runInstall, type InstallIO, type InstallPrompts, type SelectableOption } from '../../src/install/index.js';

function fakeIO(
  over: {
    files?: Record<string, string>;
    isTTY?: boolean;
    throwOn?: (path: string) => boolean;
    failWritePath?: string;
    runCommand?: (command: string, args: string[], cwd: string) => number;
    discoverApps?: (cwd: string) => Promise<string[]>;
  } = {}
) {
  const files = over.files ?? {};
  const writes: Record<string, string> = {};
  const out: string[] = [];
  const err: string[] = [];
  const io: InstallIO = {
    readFile: (p) => {
      if (over.throwOn?.(p)) throw new Error(`EACCES: ${p}`);
      return files[p];
    },
    writeFile: (p, c) => {
      if (p === over.failWritePath) throw new Error(`EACCES: ${p}`);
      writes[p] = c;
    },
    cwd: '/proj',
    isTTY: over.isTTY ?? false,
    log: (l) => out.push(l),
    errorLog: (l) => err.push(l),
    discoverApps: over.discoverApps ?? (async () => []),
    ...(over.runCommand ? { runCommand: over.runCommand } : {})
  };
  return { io, writes, out, err };
}

const noPrompts: InstallPrompts = {
  selectClients: async () => null,
  selectApp: async () => null,
  confirm: async () => true
};

const MDC = '/proj/.cursor/rules/svelte-vitals.mdc';
const WF = '/proj/.github/workflows/svelte-vitals.yml';

function capturePicker() {
  const seen: { groups: Record<string, SelectableOption[]>; defaults: string[] }[] = [];
  const prompts: InstallPrompts = {
    ...noPrompts,
    selectClients: async (groups, defaults) => {
      seen.push({ groups, defaults });
      return null;
    }
  };
  return { seen, prompts };
}

async function detectedDefaults(files: Record<string, string>, throwOn?: (p: string) => boolean) {
  const { io } = fakeIO({ isTTY: true, files, throwOn });
  const { seen, prompts } = capturePicker();
  await runInstall({}, io, prompts);
  return seen[0]!.defaults;
}

describe('install — interactive picker defaults', () => {
  it('offers the targets in four labelled groups', async () => {
    const { io, out } = fakeIO({ isTTY: true });
    const { seen, prompts } = capturePicker();
    expect(await runInstall({}, io, prompts)).toBe(0);
    expect(out).toEqual(['Cancelled.']);
    expect(Object.fromEntries(Object.entries(seen[0]!.groups).map(([g, o]) => [g, o.map((x) => x.id)]))).toEqual({
      'Vite integration': ['vite-plugin', 'vite-hooks'],
      'Agent rules': ['cursor-rules'],
      'CI (GitHub Actions)': ['ci-workflow'],
      'Config file': ['config-file']
    });
  });
  it('preselects nothing in an empty project', async () => {
    expect(await detectedDefaults({})).toEqual([]);
  });
  it.each(['vite.config.ts', 'vite.config.js', 'vite.config.mjs'])(
    'preselects the Vite targets when %s exists',
    async (f) => {
      expect(await detectedDefaults({ [`/proj/${f}`]: 'x' })).toEqual(['vite-plugin', 'vite-hooks']);
    }
  );
  it.each([
    '.cursor/mcp.json',
    '.cursor/environment.json',
    '.cursorrules',
    '.cursorignore',
    '.cursor/rules/svelte-vitals.mdc'
  ])('preselects the Cursor rules when %s exists', async (f) => {
    expect(await detectedDefaults({ [`/proj/${f}`]: 'x' })).toEqual(['cursor-rules']);
  });
  it('preselects the CI workflow when it exists', async () => {
    expect(await detectedDefaults({ [WF]: 'x' })).toEqual(['ci-workflow']);
  });
  it.each(['svelte-vitals.config.js', 'svelte-vitals.config.ts'])(
    'preselects the config file when %s exists',
    async (f) => {
      expect(await detectedDefaults({ [`/proj/${f}`]: 'x' })).toEqual(['config-file']);
    }
  );
  it('preselects everything it can find, in picker order', async () => {
    expect(
      await detectedDefaults({
        '/proj/vite.config.ts': 'x',
        [MDC]: 'x',
        [WF]: 'x',
        '/proj/svelte-vitals.config.js': 'x'
      })
    ).toEqual(['vite-plugin', 'vite-hooks', 'cursor-rules', 'ci-workflow', 'config-file']);
  });
  it('treats a file it cannot read as absent', async () => {
    expect(await detectedDefaults({ '/proj/vite.config.ts': 'x', [WF]: 'x' }, () => true)).toEqual([]);
  });
});

describe('install — output', () => {
  it('prints the plan, one line per file, and the restart hint after writing', async () => {
    const { io, out, writes } = fakeIO();
    expect(await runInstall({ client: ['cursor-rules'], yes: true }, io, noPrompts)).toBe(0);
    expect(out).toEqual([
      'Plan:',
      `  Cursor rules → ${MDC}  [created]`,
      `✓ Cursor rules: created ${MDC}`,
      '',
      'Restart your agent (or start a new session) to pick up the generated rules.',
      'Done.'
    ]);
    expect(Object.keys(writes)).toEqual([MDC]);
  });
  it('stamps the generated file with version 0.0.0 when none is given', async () => {
    const { io, writes } = fakeIO();
    await runInstall({ client: ['cursor-rules'], yes: true }, io, noPrompts);
    expect(writes[MDC]).toContain('(svelte-vitals 0.0.0)');
  });
  it('puts each plan row on its own line', async () => {
    const { io, out } = fakeIO();
    await runInstall({ client: ['cursor-rules', 'config-file'], dryRun: true }, io, noPrompts);
    expect(out[1]!.split('\n')).toEqual([
      `  Cursor rules → ${MDC}  [created]`,
      '  Config file → /proj/svelte-vitals.config.js  [created]'
    ]);
    expect(out).toHaveLength(3);
    expect(out[2]).toBe('Dry run — no files written.');
  });
  it('prints the restart hint for Vite only when a Vite file was written', async () => {
    const files = { '/proj/vite.config.ts': 'export default { plugins: [] };\n' };
    const withVite = fakeIO({ files });
    await runInstall({ client: ['vite-plugin'], yes: true }, withVite.io, noPrompts);
    expect(withVite.out.slice(-3)).toEqual(['', 'Restart `vite dev` (or your build) to pick up the change.', 'Done.']);
    const exists = fakeIO({
      files: {
        '/proj/vite.config.ts':
          "import { svelteVitals } from '@svelte-vitals/vite';\nexport default { plugins: [svelteVitals()] };\n"
      }
    });
    await runInstall({ client: ['vite-plugin'], yes: true }, exists.io, noPrompts);
    expect(exists.out.slice(-2)).toEqual(['', 'Done.']);
  });
  it('does not ask for an agent restart when another file was written but the rules were left in place', async () => {
    const { io, out } = fakeIO({ files: { [MDC]: 'old' } });
    await runInstall({ client: ['cursor-rules', 'config-file'], yes: true }, io, noPrompts);
    expect(out.slice(-2)).toEqual(['', 'Done.']);
  });
  it('reports an unchanged file without a --force hint for Vite targets and with one for the others', async () => {
    const { io, out } = fakeIO({
      files: {
        '/proj/vite.config.ts':
          "import { svelteVitals } from '@svelte-vitals/vite';\nexport default { plugins: [svelteVitals()] };\n"
      }
    });
    await runInstall({ client: ['vite-plugin'], yes: true }, io, noPrompts);
    expect(out).toEqual([
      'Plan:',
      '  Vite plugin (build gate) → /proj/vite.config.ts  [exists]',
      '= Vite plugin (build gate): already configured (/proj/vite.config.ts).',
      '',
      'Done.'
    ]);
    const cursor = fakeIO({ files: { [MDC]: 'old' } });
    await runInstall({ client: ['cursor-rules'], yes: true }, cursor.io, noPrompts);
    expect(cursor.out).toEqual([
      'Plan:',
      `  Cursor rules → ${MDC}  [exists]`,
      `= Cursor rules: already configured (${MDC}) — use --force to overwrite.`,
      '',
      'Done.'
    ]);
  });
  it('shows a hand-edit snippet, indented, for a file it cannot change', async () => {
    const { io, out, writes } = fakeIO({ files: { '/proj/vite.config.ts': 'export default someFactory();\n' } });
    expect(await runInstall({ client: ['vite-plugin'], yes: true }, io, noPrompts)).toBe(0);
    const snippet =
      "      import { svelteVitals } from '@svelte-vitals/vite';\n      // add svelteVitals() to your `plugins` array";
    expect(out[1]).toBe(`  Vite plugin (build gate) → /proj/vite.config.ts  [manual]\n${snippet}`);
    expect(out[2]).toBe(
      `! Vite plugin (build gate): couldn't safely modify /proj/vite.config.ts — add this by hand:\n${snippet}`
    );
    expect(writes).toEqual({});
  });
  it('plans a missing vite config as manual, shown on the first candidate path', async () => {
    const { io, out } = fakeIO();
    await runInstall({ client: ['vite-plugin'], dryRun: true }, io, noPrompts);
    expect(out[1]!.startsWith('  Vite plugin (build gate) → /proj/vite.config.ts  [manual]\n')).toBe(true);
  });
});

describe('install — candidate files', () => {
  const plugin = 'export default { plugins: [] };\n';
  it.each(['vite.config.js', 'vite.config.mjs'])('modifies %s when it is the only vite config', async (f) => {
    const { io, writes } = fakeIO({ files: { [`/proj/${f}`]: plugin } });
    await runInstall({ client: ['vite-plugin'], yes: true }, io, noPrompts);
    expect(Object.keys(writes)).toEqual([`/proj/${f}`]);
  });
  it('prefers vite.config.ts over the other spellings', async () => {
    const { io, writes } = fakeIO({ files: { '/proj/vite.config.ts': plugin, '/proj/vite.config.js': plugin } });
    await runInstall({ client: ['vite-plugin'], yes: true }, io, noPrompts);
    expect(Object.keys(writes)).toEqual(['/proj/vite.config.ts']);
  });
  it('modifies src/hooks.server.js when there is no .ts hooks file', async () => {
    const { io, out } = fakeIO({
      files: { '/proj/src/hooks.server.js': 'export const handle = ({ event, resolve }) => resolve(event);\n' }
    });
    await runInstall({ client: ['vite-hooks'], dryRun: true }, io, noPrompts);
    expect(out[1]).toContain('/proj/src/hooks.server.js');
  });
});

describe('install — config file', () => {
  it('leaves an existing config alone without --force', async () => {
    const { io, out, writes } = fakeIO({ files: { '/proj/svelte-vitals.config.ts': 'old' } });
    await runInstall({ client: ['config-file'], yes: true }, io, noPrompts);
    expect(out[1]).toBe('  Config file → /proj/svelte-vitals.config.ts  [exists]');
    expect(writes).toEqual({});
  });
  it('does not read package.json for an existing .ts config it leaves alone', async () => {
    const { io, out, err } = fakeIO({
      files: { '/proj/svelte-vitals.config.ts': 'old', '/proj/svelte.config.js': 'x' },
      throwOn: (p) => p === '/proj/package.json'
    });
    expect(await runInstall({ client: ['config-file'], yes: true }, io, noPrompts)).toBe(0);
    expect(out[1]).toBe('  Config file → /proj/svelte-vitals.config.ts  [exists]');
    expect(err).toEqual([]);
  });
  it('regenerates an existing config with --force', async () => {
    const { io, out, writes } = fakeIO({ files: { '/proj/svelte-vitals.config.js': 'old' } });
    await runInstall({ client: ['config-file'], yes: true, force: true }, io, noPrompts);
    expect(out[1]).toBe('  Config file → /proj/svelte-vitals.config.js  [updated]');
    expect(writes['/proj/svelte-vitals.config.js']).toContain('export default {');
  });
  it('uses defineConfig for a forced .ts config only when svelte-vitals is a dependency', async () => {
    const dep = JSON.stringify({ devDependencies: { 'svelte-vitals': '^1.0.0' } });
    const withDep = fakeIO({ files: { '/proj/svelte-vitals.config.ts': 'old', '/proj/package.json': dep } });
    await runInstall({ client: ['config-file'], yes: true, force: true }, withDep.io, noPrompts);
    expect(withDep.writes['/proj/svelte-vitals.config.ts']).toContain("import { defineConfig } from 'svelte-vitals';");
    const asJs = fakeIO({ files: { '/proj/svelte-vitals.config.js': 'old', '/proj/package.json': dep } });
    await runInstall({ client: ['config-file'], yes: true, force: true }, asJs.io, noPrompts);
    expect(asJs.writes['/proj/svelte-vitals.config.js']).not.toContain('defineConfig');
    const noDep = fakeIO({ files: { '/proj/svelte-vitals.config.ts': 'old' } });
    await runInstall({ client: ['config-file'], yes: true, force: true }, noDep.io, noPrompts);
    expect(noDep.writes['/proj/svelte-vitals.config.ts']).not.toContain('defineConfig');
  });
  it('points at the rename for a leftover .mjs config instead of writing a new file', async () => {
    const { io, out, writes } = fakeIO({ files: { '/proj/svelte-vitals.config.mjs': 'export default {};' } });
    await runInstall({ client: ['config-file'], yes: true }, io, noPrompts);
    expect(
      out[1]!.startsWith(
        '  Config file → /proj/svelte-vitals.config.mjs  [manual]\n      svelte-vitals.config.mjs is no longer read'
      )
    ).toBe(true);
    expect(writes).toEqual({});
  });
  it('reports the real config as existing when a leftover .mjs sits beside it', async () => {
    const { io, out } = fakeIO({
      files: { '/proj/svelte-vitals.config.mjs': 'x', '/proj/svelte-vitals.config.js': 'x' }
    });
    await runInstall({ client: ['config-file'], dryRun: true }, io, noPrompts);
    expect(out[1]).toBe('  Config file → /proj/svelte-vitals.config.js  [exists]');
  });
});

describe('install — prompts and flags', () => {
  it('asks to confirm only on a TTY without --yes', async () => {
    const asked: string[] = [];
    const prompts: InstallPrompts = { ...noPrompts, confirm: async (t) => (asked.push(t), false) };
    const plain = fakeIO();
    expect(await runInstall({ client: ['cursor-rules'] }, plain.io, prompts)).toBe(0);
    expect(Object.keys(plain.writes)).toEqual([MDC]);
    const yes = fakeIO({ isTTY: true });
    expect(await runInstall({ client: ['cursor-rules'], yes: true }, yes.io, prompts)).toBe(0);
    expect(Object.keys(yes.writes)).toEqual([MDC]);
    expect(asked).toEqual([]);
    const tty = fakeIO({ isTTY: true });
    expect(await runInstall({ client: ['cursor-rules'] }, tty.io, prompts)).toBe(0);
    expect(tty.writes).toEqual({});
    expect(tty.out.at(-1)).toBe('Cancelled.');
    expect(asked).toEqual([`  Cursor rules → ${MDC}  [created]`]);
  });
  it('falls back to the picker when --client is an empty list', async () => {
    const { io, writes } = fakeIO({ isTTY: true });
    const prompts: InstallPrompts = { ...noPrompts, selectClients: async () => ['cursor-rules'] };
    expect(await runInstall({ client: [], yes: true }, io, prompts)).toBe(0);
    expect(Object.keys(writes)).toEqual([MDC]);
  });
  it('lists the plan before a dry run and writes nothing', async () => {
    const { io, out } = fakeIO();
    await runInstall({ client: ['cursor-rules'], dryRun: true }, io, noPrompts);
    expect(out).toEqual(['Plan:', `  Cursor rules → ${MDC}  [created]`, 'Dry run — no files written.']);
  });
  it('says Cancelled. when the app picker is cancelled', async () => {
    const { io, out } = fakeIO({ isTTY: true, discoverApps: async () => ['apps/a', 'apps/b'] });
    expect(await runInstall({ client: ['config-file'] }, io, noPrompts)).toBe(0);
    expect(out).toEqual(['Cancelled.']);
  });
});

describe('install — app resolution', () => {
  it('treats an unreadable --app directory as not an app', async () => {
    const { io, err } = fakeIO({ throwOn: (p) => p.startsWith('/proj/apps/web') });
    expect(await runInstall({ client: ['config-file'], app: 'apps/web', yes: true }, io, noPrompts)).toBe(2);
    expect(err[0]).toContain("--app 'apps/web' is not a SvelteKit app");
  });
  it('does not need an app for agent-only targets', async () => {
    const { io, writes } = fakeIO();
    expect(await runInstall({ client: ['cursor-rules'], app: 'apps/missing', yes: true }, io, noPrompts)).toBe(0);
    expect(Object.keys(writes)).toEqual([MDC]);
  });
  it('does not ask for an app in a CI-only run in a monorepo', async () => {
    const { io, err } = fakeIO({ discoverApps: async () => ['apps/a', 'apps/b'] });
    expect(await runInstall({ client: ['ci-workflow'], dryRun: true }, io, noPrompts)).toBe(0);
    expect(err).toEqual([]);
  });
  it('lists the apps and the --app hint when several are found without a TTY', async () => {
    const { io, err } = fakeIO({ discoverApps: async () => ['apps/a', 'apps/b'] });
    expect(await runInstall({ client: ['config-file'], yes: true }, io, noPrompts)).toBe(2);
    expect(err).toEqual([
      'svelte-vitals: multiple SvelteKit apps found: apps/a, apps/b.',
      'svelte-vitals: pass one with --app, e.g. `svelte-vitals install --app apps/a`.'
    ]);
  });
  it('uses the only discovered app and says so', async () => {
    const { io, err, writes } = fakeIO({ discoverApps: async () => ['apps/a'] });
    expect(await runInstall({ client: ['config-file'], yes: true }, io, noPrompts)).toBe(0);
    expect(err).toEqual(['svelte-vitals: detected SvelteKit app at apps/a; targeting it for the Vite/config targets.']);
    expect(Object.keys(writes)).toEqual(['/proj/apps/a/svelte-vitals.config.js']);
  });
});

describe('install — CI workflow notes', () => {
  const pkg = JSON.stringify({ devDependencies: { 'svelte-vitals': '^1.0.0' } });
  it('prints no extra lines when the workflow needs no notes', async () => {
    const { io, out } = fakeIO({ files: { '/proj/package-lock.json': '{}', '/proj/package.json': pkg } });
    await runInstall({ client: ['ci-workflow'], dryRun: true }, io, noPrompts);
    expect(out).toEqual(['Plan:', `  GitHub Actions CI → ${WF}  [created]`, 'Dry run — no files written.']);
  });
  it('prints the notes after a dry run row and after the written file', async () => {
    const { io, out } = fakeIO({ files: { '/proj/package.json': pkg } });
    await runInstall({ client: ['ci-workflow'], dryRun: true }, io, noPrompts);
    expect(out[2]!.startsWith('! Add an install step to .github/workflows/svelte-vitals.yml')).toBe(true);
    const written = fakeIO({ files: { '/proj/package.json': pkg } });
    await runInstall({ client: ['ci-workflow'], yes: true }, written.io, noPrompts);
    expect(written.out[2]).toBe(`✓ GitHub Actions CI: created ${WF}`);
    expect(written.out[3]!.startsWith('! Add an install step')).toBe(true);
  });
  it('shows the retired-action note for an existing workflow, and does not add the app-choice note', async () => {
    const { io, out } = fakeIO({
      files: { [WF]: 'uses: oekazuma/svelte-vitals/packages/action@v1' },
      discoverApps: async () => ['apps/a', 'apps/b']
    });
    await runInstall({ client: ['ci-workflow'], yes: true }, io, noPrompts);
    expect(out.filter((l) => l.startsWith('!'))).toEqual([expect.stringContaining('still calls')]);
    expect(out.join('\n')).not.toContain('Several SvelteKit apps');
  });
  it('adds the app-choice note for a new workflow in a monorepo root', async () => {
    const { io, out } = fakeIO({
      files: { '/proj/package-lock.json': '{}', '/proj/package.json': pkg },
      discoverApps: async () => ['apps/a', 'apps/b']
    });
    await runInstall({ client: ['ci-workflow'], dryRun: true }, io, noPrompts);
    expect(out.filter((l) => l.startsWith('!'))).toEqual([
      expect.stringContaining('Several SvelteKit apps were found (apps/a, apps/b)')
    ]);
  });
});

describe('install — vite dependency install', () => {
  const files = {
    '/proj/vite.config.ts': 'export default { plugins: [] };\n',
    '/proj/package-lock.json': '{}'
  };
  it('announces the install and the installed version', async () => {
    const calls: unknown[] = [];
    const { io, out } = fakeIO({
      files: { ...files, '/proj/node_modules/@svelte-vitals/vite/package.json': '{"version":"1.2.3"}' },
      runCommand: (...a) => (calls.push(a), 0)
    });
    expect(await runInstall({ client: ['vite-plugin'], yes: true }, io, noPrompts)).toBe(0);
    expect(calls).toEqual([['npm', ['install', '-D', '@svelte-vitals/vite'], '/proj']]);
    expect(out).toContain('Installing @svelte-vitals/vite via npm...');
    expect(out).toContain(
      "svelte-vitals: installed @svelte-vitals/vite@1.2.3 — compare against `svelte-vitals --version`'s core number if findings ever seem out of sync."
    );
  });
  it('says when the installed version cannot be read', async () => {
    const { io, out } = fakeIO({ files, runCommand: () => 0 });
    await runInstall({ client: ['vite-plugin'], yes: true }, io, noPrompts);
    expect(out).toContain(
      'svelte-vitals: installed @svelte-vitals/vite (could not read the installed version from node_modules).'
    );
  });
  it('reports the exact command and exit code when the install fails', async () => {
    const { io, err } = fakeIO({ files, runCommand: () => 7 });
    await runInstall({ client: ['vite-plugin'], yes: true }, io, noPrompts);
    expect(err).toEqual([
      'svelte-vitals: failed to install @svelte-vitals/vite (npm install -D @svelte-vitals/vite exited 7). Install it manually.'
    ]);
  });
  it('reads the installed version from the repo root when the app has none of its own', async () => {
    const { io, out } = fakeIO({
      files: {
        '/proj/apps/web/svelte.config.js': 'x',
        '/proj/apps/web/vite.config.ts': 'export default { plugins: [] };\n',
        '/proj/pnpm-lock.yaml': '',
        '/proj/node_modules/@svelte-vitals/vite/package.json': '{"version":"4.5.6"}'
      },
      runCommand: () => 0
    });
    await runInstall({ client: ['vite-plugin'], app: 'apps/web', yes: true }, io, noPrompts);
    expect(out).toContain('Installing @svelte-vitals/vite via pnpm...');
    expect(out.some((l) => l.includes('@svelte-vitals/vite@4.5.6'))).toBe(true);
  });
  it("prefers the app's own installed version over the repo root one", async () => {
    const { io, out } = fakeIO({
      files: {
        '/proj/apps/web/svelte.config.js': 'x',
        '/proj/apps/web/vite.config.ts': 'export default { plugins: [] };\n',
        '/proj/apps/web/node_modules/@svelte-vitals/vite/package.json': '{"version":"1.0.0"}',
        '/proj/node_modules/@svelte-vitals/vite/package.json': '{"version":"4.5.6"}'
      },
      runCommand: () => 0
    });
    await runInstall({ client: ['vite-plugin'], app: 'apps/web', yes: true }, io, noPrompts);
    expect(out.some((l) => l.includes('@svelte-vitals/vite@1.0.0'))).toBe(true);
  });
});

describe('install --refresh output', () => {
  it('lists the plan, each rewritten file, and the count', async () => {
    const { io, out, writes } = fakeIO({ files: { [MDC]: 'old' } });
    expect(await runInstall({ refresh: true }, io, noPrompts)).toBe(0);
    expect(out).toEqual([
      'Plan:',
      `  Cursor rules → ${MDC}  [updated]`,
      `✓ Cursor rules: updated ${MDC}`,
      '',
      '✓ refreshed 1 file(s).'
    ]);
    expect(writes[MDC]).toContain('(svelte-vitals 0.0.0)');
    expect(writes[MDC]).not.toBe('');
  });
  it('lists the plan and stops on a dry run', async () => {
    const { io, out, writes } = fakeIO({ files: { [MDC]: 'old' } });
    expect(await runInstall({ refresh: true, dryRun: true }, io, noPrompts)).toBe(0);
    expect(out).toEqual(['Plan:', `  Cursor rules → ${MDC}  [updated]`, 'Dry run — no files written.']);
    expect(writes).toEqual({});
  });
  it('exits 2 when a file to refresh could not be read', async () => {
    const { io, err } = fakeIO({ files: { [MDC]: 'old' }, throwOn: (p) => p === MDC });
    expect(await runInstall({ refresh: true, dryRun: true }, io, noPrompts)).toBe(2);
    expect(err[0]).toBe(`svelte-vitals: failed to read ${MDC}: EACCES: ${MDC}`);
  });
  it('exits 2 without the refreshed count when a write fails', async () => {
    const { io, err, out } = fakeIO({ files: { [MDC]: 'old' }, failWritePath: MDC });
    expect(await runInstall({ refresh: true }, io, noPrompts)).toBe(2);
    expect(err).toEqual([`svelte-vitals: failed to write ${MDC}: EACCES: ${MDC}`]);
    expect(out).not.toContain('✓ refreshed 1 file(s).');
  });
});
