import { afterEach, describe, expect, it, vi } from 'vitest';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli.js';
import { SUPPRESSIONS_FILE } from '../src/suppressions.js';
import { captureIO } from './helpers/capture-io.js';

// The animation's sleeps are real timers; skipping them keeps a played animation to milliseconds.
vi.mock('node:timers/promises', () => ({ setTimeout: () => Promise.resolve() }));

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(here, 'fixtures', 'basic-project');

const dirs: string[] = [];
const prevCwd = process.cwd();
afterEach(() => {
  process.chdir(prevCwd);
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function tmpProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-cli-flags-'));
  dirs.push(dir);
  cpSync(fixtureDir, dir, { recursive: true });
  return dir;
}

async function cli(args: string[], env: NodeJS.ProcessEnv = {}) {
  const io = captureIO();
  const { code } = await runCli(args, io, env);
  return { code, out: io.out, err: io.err };
}

describe('subcommand dispatch', () => {
  it('routes `docs` to the docs listing', async () => {
    const { code, out } = await cli(['docs', 'list']);
    expect(code).toBe(0);
    expect(out).toContain('svelte-vitals explain --list');
  });

  it('routes `docs -- list` to the docs listing', async () => {
    const { code, out } = await cli(['docs', '--', 'list']);
    expect(code).toBe(0);
    expect(out).toContain('svelte-vitals explain --list');
  });

  it('reports an unknown docs subcommand by name', async () => {
    const { code, err } = await cli(['docs', 'bogus']);
    expect(code).toBe(2);
    expect(err.split('\n')[0]).toBe("svelte-vitals: unknown docs subcommand 'bogus'; expected list|show.");
  });

  it('routes `explain` to a rule explanation', async () => {
    const { code, out } = await cli(['explain', 'seo/title-presence']);
    expect(code).toBe(0);
    expect(out).toContain('seo/title-presence');
  });
});

describe('draining stdout before the analyzer path returns', () => {
  it('waits for the stream to flush an empty write and prints nothing else to it', async () => {
    const calls: unknown[] = [];
    let flushed: (() => void) | undefined;
    let wrote!: () => void;
    const firstWrite = new Promise<void>((resolve) => (wrote = resolve));
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, cb?: () => void) => {
      calls.push(chunk);
      flushed = cb;
      wrote();
      return true;
    }) as never);
    try {
      let settled = false;
      const pending = cli([tmpProject(), '--reporter', 'json']).then((r) => ((settled = true), r));
      await Promise.race([firstWrite, pending]);
      await new Promise((r) => setImmediate(r));
      expect(flushed).toBeDefined();
      expect(settled).toBe(false);
      flushed!();
      expect((await pending).code).toBe(1);
      expect(calls).toEqual(['']);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('did-you-mean for every analyzer-adjacent subcommand', () => {
  it.each([
    ['dosc', 'docs'],
    ['explian', 'explain'],
    ['cl', 'ci'],
    ['compelte', 'complete'],
    ['isntall', 'install']
  ])('suggests `%s` -> %s', async (typed, expected) => {
    process.chdir(tmpProject());
    const { code, err } = await cli([typed]);
    expect(code).toBe(2);
    expect(err).toContain(`svelte-vitals: did you mean \`svelte-vitals ${expected}\`?`);
  });
});

describe('boolean flags given =false behave as if absent', () => {
  // The paths in messages are the temp project's; masking them keeps runs comparable.
  async function runOn(extra: string[], env: NodeJS.ProcessEnv = {}, setup?: (dir: string) => void) {
    const dir = tmpProject();
    setup?.(dir);
    const { code, out, err } = await cli([dir, ...extra], env);
    const mask = (s: string) => s.split(dir).join('<project>');
    return { code, out: mask(out), err: mask(err) };
  }
  const suppressEverything = (dir: string) =>
    writeFileSync(
      join(dir, SUPPRESSIONS_FILE),
      JSON.stringify({
        version: 1,
        suppressions: [
          { id: 'seo/title-presence', route: '/none', location: 'src/routes/none/+page.svelte' },
          { id: 'seo/title-presence', route: '/widget', location: 'src/routes/widget/+page.svelte' }
        ]
      })
    );

  it.each(['by-route', 'verbose', 'staged', 'update-suppressions', 'help', 'version'])(
    '--%s=false changes nothing, while the bare flag does',
    async (flag) => {
      const plain = await runOn([]);
      expect(await runOn([`--${flag}=false`])).toEqual(plain);
      expect(await runOn([`--${flag}`])).not.toEqual(plain);
    }
  );

  it('--no-suppressions=false still applies the suppressions file, while --no-suppressions ignores it', async () => {
    const plain = await runOn([], {}, suppressEverything);
    expect(plain.err).toContain('suppressed by');
    expect(await runOn(['--no-suppressions=false'], {}, suppressEverything)).toEqual(plain);
    expect(await runOn(['--no-suppressions'], {}, suppressEverything)).not.toEqual(plain);
  });

  it('--no-animation=false still plays the score animation on a TTY, while --no-animation skips it', async () => {
    const prior = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true, writable: true });
    const writes: string[] = [];
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, cb?: () => void) => {
      writes.push(String(chunk));
      cb?.();
      return true;
    }) as never);
    try {
      const frames = async (flag: string) => {
        writes.length = 0;
        await cli([tmpProject(), flag]);
        return writes.filter(Boolean).length;
      };
      expect(await frames('--no-animation=false')).toBeGreaterThan(0);
      expect(await frames('--no-animation')).toBe(0);
    } finally {
      spy.mockRestore();
      if (prior) Object.defineProperty(process.stdout, 'isTTY', prior);
      else delete (process.stdout as { isTTY?: boolean }).isTTY;
    }
  });

  it('--no-color=false keeps forced color on, while --no-color turns it off', async () => {
    const env = { FORCE_COLOR: '1' };
    const plain = await runOn([], env);
    expect(plain.out).toContain('\u001b[');
    expect(await runOn(['--no-color=false'], env)).toEqual(plain);
    expect((await runOn(['--no-color'], env)).out).not.toContain('\u001b[');
  });
});

describe('--diff and --baseline do not swallow the next token as a path', () => {
  it.each([['--diff'], ['--baseline']])('%s <ref> analyzes the current directory, not <ref>', async (flag) => {
    process.chdir(tmpProject());
    const { code, err } = await cli([flag, 'main']);
    expect(code).toBe(1);
    expect(err).not.toContain('No SvelteKit project found');
  });

  it('a trailing bare --diff still analyzes the current directory', async () => {
    process.chdir(tmpProject());
    const { code, err } = await cli(['--diff']);
    expect(code).toBe(1);
    expect(err).not.toContain('No SvelteKit project found');
  });

  it('--diff followed by an unknown flag leaves the following path as the analyzed project', async () => {
    const dir = tmpProject();
    const { code, err } = await cli(['--diff', '--typo', dir]);
    expect(code).toBe(1);
    expect(err).not.toContain('No SvelteKit project found');
  });

  it('a bare --baseline is still reported as missing its ref', async () => {
    const { code, err } = await cli([tmpProject(), '--baseline']);
    expect(code).toBe(2);
    expect(err).toContain('svelte-vitals: --baseline requires a git ref (e.g. --baseline origin/main).');
  });
});

describe('unknown-flag warnings', () => {
  it('suggests the closest declared flag', async () => {
    const { err } = await cli([tmpProject(), '--rulez', 'x']);
    expect(err).toContain('svelte-vitals: unknown flag --rulez ignored — did you mean --rules?');
  });

  it('says nothing more when no declared flag is close', async () => {
    const { err } = await cli([tmpProject(), '--qqqqqqqq']);
    expect(err.split('\n')).toContain('svelte-vitals: unknown flag --qqqqqqqq ignored');
  });

  it.each(['--noColor', '--noAnimation', '--noSuppressions'])(
    'treats the camelCase spelling %s as unknown',
    async (flag) => {
      const { err } = await cli([tmpProject(), flag]);
      expect(err).toContain(`svelte-vitals: unknown flag ${flag} ignored`);
    }
  );

  it.each(['--no-color', '--no-animation', '--no-suppressions', '--by-route', '--update-suppressions=false'])(
    'does not flag the declared %s',
    async (flag) => {
      const { err } = await cli([tmpProject(), flag]);
      expect(err).not.toContain('unknown flag');
    }
  );

  it('prints a flag warning for each unknown flag in order', async () => {
    const { err } = await cli([tmpProject(), '--aaaaaaaa', '--bbbbbbbb']);
    const lines = err.split('\n').filter((l) => l.includes('unknown flag'));
    expect(lines).toEqual([
      'svelte-vitals: unknown flag --aaaaaaaa ignored',
      'svelte-vitals: unknown flag --bbbbbbbb ignored'
    ]);
  });
});

describe('-v and diagnostics', () => {
  it('-v prints the version like --version', async () => {
    const short = await cli(['-v']);
    const long = await cli(['--version']);
    expect(short).toEqual(long);
    expect(short.out).toMatch(/^\d+\.\d+\.\d+ \(core \d+\.\d+\.\d+/);
  });

  it('prints a config warning on a normal run', async () => {
    const { err } = await cli([tmpProject(), '--fail-on=bogus']);
    expect(err).toContain(
      "svelte-vitals: unknown --fail-on 'bogus'; expected critical|warning|info. No threshold applied."
    );
  });

  it('prints warnings and errors together when a flag is missing its value', async () => {
    const { code, err } = await cli([tmpProject(), '--fail-on=bogus', '--config']);
    expect(code).toBe(2);
    expect(err.split('\n')).toEqual([
      "svelte-vitals: unknown --fail-on 'bogus'; expected critical|warning|info. No threshold applied.",
      'svelte-vitals: --config requires a value.'
    ]);
  });
});
