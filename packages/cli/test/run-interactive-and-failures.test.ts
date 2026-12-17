import { afterEach, describe, expect, it, vi } from 'vitest';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/index.js';
import { GREETING_MESSAGES } from '../src/speech-bubble.js';
import { fakeStream } from './helpers/fake-stream.js';

vi.mock('node:timers/promises', () => ({ setTimeout: () => Promise.resolve() }));

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(here, 'fixtures', 'basic-project');
const monorepoFixture = join(here, 'fixtures', 'monorepo-project');
const CLEAN_ENV: NodeJS.ProcessEnv = {};

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, log: (l: string) => out.push(l), errorLog: (l: string) => err.push(l) };
}

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});
function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-run-failures-'));
  dirs.push(dir);
  return dir;
}

// With the sleeps mocked away, one macrotask is enough for an animation that was not awaited to show.
const nextMacrotask = () => new Promise((resolve) => setImmediate(resolve));

describe('run() --min-health', () => {
  it.each([-1, 101])('rejects a programmatic minHealth of %s with exit 2 and a message', async (minHealth) => {
    const cap = capture();
    const code = await run({ cwd: fixtureDir, minHealth, log: cap.log, errorLog: cap.errorLog, env: CLEAN_ENV });
    expect(code).toBe(2);
    expect(cap.err).toEqual([`svelte-vitals: invalid minHealth '${minHealth}'; expected a number 0-100.`]);
    expect(cap.out).toEqual([]);
  });

  describe('against the computed health', () => {
    // basic-project's only critical findings come from this rule, so with it ignored the exit
    // code is decided by the health threshold alone.
    const base = { cwd: fixtureDir, ignoreRules: ['seo/title-presence'], env: CLEAN_ENV };

    async function health(): Promise<number> {
      const cap = capture();
      await run({ ...base, score: true, log: cap.log, errorLog: cap.errorLog });
      return Number(cap.out[0]);
    }
    async function exitFor(minHealth: number): Promise<number> {
      const cap = capture();
      return run({ ...base, score: true, minHealth, log: cap.log, errorLog: cap.errorLog });
    }

    it('fails only when the health is strictly below the threshold', async () => {
      const h = await health();
      expect(h).toBeGreaterThan(0);
      expect(h).toBeLessThan(100);
      expect(await exitFor(h)).toBe(0);
      expect(await exitFor(h - 1)).toBe(0);
      expect(await exitFor(h + 1)).toBe(1);
    });
  });
});

describe('run() progress indicator', () => {
  it('labels the plain spinner "Analyzing…"', async () => {
    const cap = capture();
    const { writes, stream } = fakeStream({ columns: 80 });
    await run({
      cwd: fixtureDir,
      log: cap.log,
      errorLog: cap.errorLog,
      env: CLEAN_ENV,
      stderrIsTTY: true,
      stderrStream: stream,
      stdoutIsTTY: false,
      noAnimation: true
    });
    expect(writes.join('')).toContain('Analyzing…');
  });

  it.each([
    ['analysis succeeds', fixtureDir, false],
    ['the directory is not a SvelteKit project', join(here, 'fixtures'), true]
  ])('stops redrawing once %s', async (_name, cwd, explicitPath) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const cap = capture();
    const { writes, stream } = fakeStream({ columns: 80 });
    await run({
      cwd,
      explicitPath,
      log: cap.log,
      errorLog: cap.errorLog,
      env: CLEAN_ENV,
      stderrIsTTY: true,
      stderrStream: stream,
      stdoutIsTTY: false,
      noAnimation: true
    });
    const settled = writes.length;
    vi.advanceTimersByTime(1000);
    expect(writes.length).toBe(settled);
  });
});

describe('run() ordering of animation and report', () => {
  it('finishes the score animation before printing the report', async () => {
    const events: string[] = [];
    const { stream: stdoutStream } = fakeStream();
    stdoutStream.write = (() => (events.push('frame'), true)) as NodeJS.WriteStream['write'];
    await run({
      cwd: fixtureDir,
      log: () => events.push('report'),
      errorLog: () => {},
      env: CLEAN_ENV,
      stdoutIsTTY: true,
      stdoutStream,
      animationFrameDelayMs: 5
    });
    await nextMacrotask(); // an animation that was not awaited would still be writing frames here
    expect(events).toContain('frame');
    expect(events.indexOf('report')).toBeGreaterThan(events.lastIndexOf('frame'));
  });

  it('plays the greeting before the first spinner frame', async () => {
    const { writes, stream } = fakeStream({ columns: 100 });
    await run({
      cwd: fixtureDir,
      log: () => {},
      errorLog: () => {},
      env: CLEAN_ENV,
      stderrIsTTY: true,
      stderrStream: stream,
      stdoutIsTTY: false,
      animationFrameDelayMs: 5
    });
    await nextMacrotask(); // a greeting that was not awaited would still be writing frames here
    const firstSpinner = writes.findIndex((w) => w.includes('Analyzing…'));
    const lastGreeting = writes.map((w) => GREETING_MESSAGES.some((m) => w.includes(m))).lastIndexOf(true);
    expect(lastGreeting).toBeGreaterThanOrEqual(0);
    // the greeting is cleared before the spinner takes over the same lines
    expect(firstSpinner).toBeGreaterThan(lastGreeting + 1);
  });
});

describe('run() interactivity taken from the process streams', () => {
  const setTTY = (stream: NodeJS.ReadStream | NodeJS.WriteStream, value: boolean | undefined) => {
    const prior = Object.getOwnPropertyDescriptor(stream, 'isTTY');
    Object.defineProperty(stream, 'isTTY', { value, configurable: true, writable: true });
    return () => {
      if (prior) Object.defineProperty(stream, 'isTTY', prior);
      else delete (stream as { isTTY?: boolean }).isTTY;
    };
  };

  async function pick(stdin: boolean, stdout: boolean) {
    const restore = [setTTY(process.stdin, stdin), setTTY(process.stdout, stdout)];
    try {
      const cap = capture();
      const selectApp = vi.fn(async () => null);
      const code = await run({
        cwd: monorepoFixture,
        log: cap.log,
        errorLog: cap.errorLog,
        env: CLEAN_ENV,
        noAnimation: true,
        selectApp
      });
      return { code, selected: selectApp.mock.calls.length };
    } finally {
      for (const undo of restore) undo();
    }
  }

  it('offers the app picker when both stdin and stdout are terminals', async () => {
    expect(await pick(true, true)).toEqual({ code: 0, selected: 1 });
  });

  it('skips the picker when stdin is not a terminal', async () => {
    expect(await pick(false, true)).toEqual({ code: 2, selected: 0 });
  });

  it('skips the picker when stdout is not a terminal', async () => {
    expect(await pick(true, false)).toEqual({ code: 2, selected: 0 });
  });
});

describe('run() when the auto-detected app fails to analyze', () => {
  function monorepoWith(app: (dir: string) => void): string {
    const root = tmpDir();
    app(join(root, 'apps', 'only'));
    return root;
  }

  it('reports any other failure of the detected app with the svelte-vitals prefix and exits 2', async () => {
    const root = monorepoWith((dir) => {
      cpSync(fixtureDir, dir, { recursive: true });
      writeFileSync(join(dir, 'svelte-vitals.config.js'), 'export default [];\n');
    });
    const cap = capture();
    const code = await run({ cwd: root, log: cap.log, errorLog: cap.errorLog, env: CLEAN_ENV });
    expect(code).toBe(2);
    expect(cap.err[0]).toBe('svelte-vitals: detected SvelteKit app at apps/only; analyzing it.');
    expect(cap.err).toHaveLength(2);
    expect(cap.err[1]).toMatch(
      /^svelte-vitals: .*svelte-vitals\.config\.js must have a default export that is a plain object/
    );
  });
});

describe('run() reporter auto-selection notices', () => {
  it('tells an auto-selected agent reporter how to override it and where the guides are', async () => {
    const cap = capture();
    await run({ cwd: fixtureDir, log: cap.log, errorLog: cap.errorLog, env: { SVELTE_VITALS_AGENT: '1' } });
    expect(cap.err).toContain(
      'svelte-vitals: agent reporter auto-selected (AI-agent env detected); override with --reporter console|json. Run `svelte-vitals docs list` for the bundled guides.'
    );
  });

  it('stays silent about auto-selection when the github reporter was asked for explicitly', async () => {
    const cap = capture();
    await run({
      cwd: fixtureDir,
      reporter: 'github',
      log: cap.log,
      errorLog: cap.errorLog,
      env: { GITHUB_ACTIONS: 'true' }
    });
    expect(cap.err.join('\n')).not.toContain('auto-selected');
  });
});
