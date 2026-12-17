// Phase 3 of the gunshi migration (docs/superpowers/specs/2026-08-10-gunshi-cli-migration-design.md):
// `ci` (gunshi/ci.ts) ported directly to gunshi/bone — the CRUD-level behavior (install
// writing the workflow file) is exercised in test/ci/cli.test.ts against a fake `InstallIO`; this
// file pins the argv-shape matrix at the dispatch layer, the same technique gunshi-docs-parity.ts/
// gunshi-explain-parity.ts use, but without a surviving legacy oracle to diff against (there was
// no Phase-2a comparison period for `ci` — it went straight from legacy to gunshi in this phase).
//
// The key discriminator this file exists to pin: the outer `ci`/`install` split is a
// literal `args[0]` string compare, exactly like the legacy dispatcher — NOT run through
// `guardArgs`/`stripUnknownFlags` first. Those don't understand argv *position*, only flag shapes,
// so promoting/stripping ahead of the split would dispatch shapes the legacy runner never did:
// `ci -- install` would actually run install instead of printing help and exiting 2; `ci --bogus
// install` would drop `--bogus` and run install — writing a file where legacy touched nothing.
import { describe, it, expect } from 'vitest';
import { runCiCliGunshi } from '../src/gunshi/ci.js';
import type { InstallIO } from '../src/install/index.js';

async function ci(args: string[], files: Record<string, string> = {}) {
  const writes: Record<string, string> = {};
  const out: string[] = [];
  const err: string[] = [];
  const io: InstallIO = {
    readFile: (p) => files[p],
    writeFile: (p, c) => {
      writes[p] = c;
    },
    cwd: '/proj',
    isTTY: false,
    log: (l) => out.push(l),
    errorLog: (l) => err.push(l),
    discoverApps: async () => []
  };
  const code = await runCiCliGunshi(args, io);
  return { code, out: out.join('\n'), err: err.join('\n'), wrote: Object.keys(writes).length > 0 };
}

describe('gunshi/bone ci — pinned behavior across the argv-shape matrix', () => {
  const cells: { name: string; args: string[] }[] = [
    { name: 'no sub (bare ci)', args: [] },
    { name: 'bogus sub', args: ['bogus'] },
    // did-you-mean addendum (design doc): a close typo of a real sub-subcommand name.
    { name: 'isntall (typo of install, close enough for a did-you-mean hint)', args: ['isntall'] },
    // Discriminators for the dispatch shape described in this file's header comment — every one
    // of these must dispatch exactly like `args[0]` string comparison would, never like a
    // promoted/stripped gunshi parse.
    { name: '-- install (terminator: sub is the literal token "--", not promoted)', args: ['--', 'install'] },
    {
      name: '--bogus install (unknown flag NOT stripped ahead of the sub-command split)',
      args: ['--bogus', 'install']
    },
    { name: '--force --help (sub is the literal token "--force", not a flag)', args: ['--force', '--help'] }
  ];

  for (const { name, args } of cells) {
    it(`${name}`, async () => {
      expect(await ci(args)).toMatchSnapshot();
    });
  }
});

// help-golden.test.ts pins the help text; this only pins that the sub-subcommands resolve to it.
describe('help aliases', () => {
  for (const args of [['install', '--help']]) {
    it(`${args.join(' ')} is byte-identical to --help`, async () => {
      expect(await ci(args)).toEqual(await ci(['--help']));
    });
  }
});

// did-you-mean addendum (design doc): appended ahead of the existing CI_HELP dump, never replacing
// it — CI_HELP has no per-token "unknown sub-subcommand 'x'" line of its own to append after.
describe('did-you-mean: ci <bogus sub-subcommand>', () => {
  it('a close typo of install gets a hint', async () => {
    const { code, err } = await ci(['isntall']);
    expect(code).toBe(2);
    expect(err).toContain('svelte-vitals: did you mean `svelte-vitals ci install`?');
    expect(err).toContain('Usage:'); // CI_HELP still prints in full — additive, not a replacement.
  });

  it('"bogus" is far enough from install that no hint is added', async () => {
    const { err } = await ci(['bogus']);
    expect(err).not.toContain('did you mean');
  });

  it('a bare `ci` has no typed token to suggest against — no hint', async () => {
    const { err } = await ci([]);
    expect(err).not.toContain('did you mean');
  });
});

const WF = '/proj/.github/workflows/svelte-vitals.yml';

async function ciIO(args: string[], files: Record<string, string> = {}, locale: 'en' | 'ja' = 'en') {
  const writes: Record<string, string> = {};
  const out: string[] = [];
  const err: string[] = [];
  const io: InstallIO = {
    readFile: (p) => files[p],
    writeFile: (p, c) => {
      writes[p] = c;
    },
    cwd: '/proj',
    isTTY: false,
    log: (l) => out.push(l),
    errorLog: (l) => err.push(l),
    discoverApps: async () => []
  };
  const code = await runCiCliGunshi(args, io, locale);
  return { code, out, err, writes };
}

describe('ci install — flags', () => {
  it('prints the plan and the done line around the written file', async () => {
    const r = await ciIO(['install'], { '/proj/package-lock.json': '{}' });
    expect(r.code).toBe(0);
    expect(r.out).toEqual([
      'Plan:',
      `  .github/workflows/svelte-vitals.yml  [created]`,
      '✓ created .github/workflows/svelte-vitals.yml',
      'Done. Commit the workflow file and open a PR to see it in action.'
    ]);
    expect(Object.keys(r.writes)).toEqual([WF]);
  });
  it('prints the notes after a dry run and writes nothing', async () => {
    const clean = await ciIO(['install', '--dry-run'], { '/proj/package-lock.json': '{}' });
    expect(clean.out).toEqual([
      'Plan:',
      '  .github/workflows/svelte-vitals.yml  [created]',
      'Dry run — no files written.'
    ]);
    expect(clean.writes).toEqual({});
    const noted = await ciIO(['install', '--dry-run']);
    expect(noted.out).toHaveLength(4);
    expect(noted.out[2]).toContain('Add an install step');
  });
  it.each(['--dry-run=false', '--force=false'])('treats %s as not set', async (flag) => {
    const files = { '/proj/package-lock.json': '{}', [WF]: 'existing' };
    const r = await ciIO(['install', flag], files);
    expect(r.writes).toEqual({});
    expect(r.out[1]).toBe('  .github/workflows/svelte-vitals.yml  [exists]');
    const fresh = await ciIO(['install', flag], { '/proj/package-lock.json': '{}' });
    expect(Object.keys(fresh.writes)).toEqual([WF]);
  });
  it('--force regenerates an existing workflow', async () => {
    const r = await ciIO(['install', '--force'], { '/proj/package-lock.json': '{}', [WF]: 'existing' });
    expect(r.out[1]).toBe('  .github/workflows/svelte-vitals.yml  [updated]');
    expect(r.out[2]).toBe('✓ updated .github/workflows/svelte-vitals.yml');
    expect(r.writes[WF]).not.toBe('existing');
  });
  it('leaves an existing workflow alone and says so', async () => {
    const r = await ciIO(['install'], { [WF]: 'existing' });
    expect(r.out).toEqual([
      'Plan:',
      '  .github/workflows/svelte-vitals.yml  [exists]',
      '= already installed (.github/workflows/svelte-vitals.yml) — use --force to regenerate.',
      'Done. Commit the workflow file and open a PR to see it in action.'
    ]);
  });
  it('--help=false still installs', async () => {
    const r = await ciIO(['install', '--help=false'], { '/proj/package-lock.json': '{}' });
    expect(Object.keys(r.writes)).toEqual([WF]);
  });
  it.each(['install -h', 'install --help', '-h', '--help'])('`%s` prints the help and writes nothing', async (argv) => {
    const r = await ciIO(argv.split(' '));
    expect(r.code).toBe(0);
    expect(r.writes).toEqual({});
    expect(r.out).toHaveLength(1);
    expect(r.out[0]).toMatch(
      /^svelte-vitals ci — scaffold CI integration\n\nUsage:\n {2}svelte-vitals ci install \[options\]\n/
    );
    expect(r.out[0]).toContain('--force                Overwrite an existing workflow file');
  });
  it('localizes the help only for ja', async () => {
    const en = await ciIO(['install', '--help']);
    const ja = await ciIO(['install', '--help'], {}, 'ja');
    expect(en.out[0]).not.toContain('使用方法');
    expect(ja.out[0]).toContain('使用方法');
    expect(ja.out[0]).toContain('既存のワークフローファイルを上書き');
    expect(ja.out[0]).not.toContain('Overwrite an existing workflow file');
  });
  it('reports a failed write and exits 2', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io: InstallIO = {
      readFile: () => undefined,
      writeFile: () => {
        throw new Error('disk full');
      },
      cwd: '/proj',
      isTTY: false,
      log: (l) => out.push(l),
      errorLog: (l) => err.push(l),
      discoverApps: async () => []
    };
    expect(await runCiCliGunshi(['install'], io)).toBe(2);
    expect(err).toEqual(['svelte-vitals: failed to write .github/workflows/svelte-vitals.yml: disk full']);
    expect(out).not.toContain('Done. Commit the workflow file and open a PR to see it in action.');
  });
  it('does not echo gunshi usage or version lines', async () => {
    const r = await ciIO(['install', '--dry-run', '--bogus'], { '/proj/package-lock.json': '{}' });
    expect(r.code).toBe(0);
    expect(r.out).toEqual(['Plan:', '  .github/workflows/svelte-vitals.yml  [created]', 'Dry run — no files written.']);
  });
});
