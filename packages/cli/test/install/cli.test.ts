import { describe, it, expect, vi, afterEach } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { realIO } from '../../src/install/cli.js';

describe('realIO().readFile', () => {
  it('returns undefined for a nonexistent path (ENOENT)', () => {
    const path = join(tmpdir(), `svelte-vitals-install-cli-test-${Date.now()}-nonexistent.json`);
    expect(realIO().readFile(path)).toBeUndefined();
  });

  it('rethrows non-ENOENT errors instead of swallowing them (e.g. a directory path)', () => {
    expect(() => realIO().readFile(tmpdir())).toThrow();
  });
});

describe('realIO().log / errorLog', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const oscTitleRewrite = 'a\x1b]0;evil\x07b';

  it('strips terminal escape sequences from log() before they reach console.log', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    realIO().log(oscTitleRewrite);
    expect(spy).toHaveBeenCalledWith('ab');
  });

  it('strips terminal escape sequences from errorLog() before they reach console.error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    realIO().errorLog(oscTitleRewrite);
    expect(spy).toHaveBeenCalledWith('ab');
  });

  it('preserves newlines and tabs', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    realIO().log('a\nb\tc');
    realIO().errorLog('a\nb\tc');
    expect(logSpy).toHaveBeenCalledWith('a\nb\tc');
    expect(errorSpy).toHaveBeenCalledWith('a\nb\tc');
  });
});

describe('realIO().isTTY', () => {
  it('is false when stdin is not a TTY even if stdout is (piped stdin would hang a prompt)', () => {
    const stdin = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    const stdout = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
    try {
      expect(realIO().isTTY).toBe(false);
    } finally {
      if (stdin) Object.defineProperty(process.stdin, 'isTTY', stdin);
      else delete (process.stdin as { isTTY?: boolean }).isTTY;
      if (stdout) Object.defineProperty(process.stdout, 'isTTY', stdout);
      else delete (process.stdout as { isTTY?: boolean }).isTTY;
    }
  });
});

describe('realIO().writeFile', () => {
  it('creates missing parent directories and writes the content', () => {
    const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-write-'));
    try {
      const file = join(dir, 'a', 'b', 'c.txt');
      realIO().writeFile(file, 'hello');
      expect(readFileSync(file, 'utf8')).toBe('hello');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('realIO().runCommand', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the exit status of the command', () => {
    expect(realIO().runCommand!(process.execPath, ['-e', 'process.exit(3)'], tmpdir())).toBe(3);
    expect(realIO().runCommand!(process.execPath, ['-e', ''], tmpdir())).toBe(0);
  });

  it('runs the command in the given directory', () => {
    // realpathSync: macOS reports /private/var for a /var temp directory.
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'svelte-vitals-run-')));
    try {
      const probe = 'process.exit(process.cwd() === process.argv[1] ? 0 : 7)';
      expect(realIO().runCommand!(process.execPath, ['-e', probe, dir], dir)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes arguments without a shell on non-Windows platforms', () => {
    expect(realIO().runCommand!(process.execPath, ['-e', 'process.exit((1 + 2))'], tmpdir())).toBe(3);
  });

  it('reports a command that cannot start and returns 1', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(realIO().runCommand!('svelte-vitals-no-such-command', [], tmpdir())).toBe(1);
    expect(spy).toHaveBeenCalledOnce();
    expect(String(spy.mock.calls[0]![0])).toMatch(/^svelte-vitals: svelte-vitals-no-such-command failed to start: /);
  });

  it('reports a command ended by a signal and returns 1', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(realIO().runCommand!(process.execPath, ['-e', "process.kill(process.pid, 'SIGTERM')"], tmpdir())).toBe(1);
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0]![0]).toBe(
      `svelte-vitals: ${process.execPath} was terminated (SIGTERM) — it may have timed out.`
    );
  });
});

describe('realIO().isTTY when both streams are interactive', () => {
  it('is true only when stdin and stdout are both TTYs', () => {
    const stdin = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    const stdout = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    const set = (a: boolean, b: boolean) => {
      Object.defineProperty(process.stdin, 'isTTY', { value: a, configurable: true });
      Object.defineProperty(process.stdout, 'isTTY', { value: b, configurable: true });
      return realIO().isTTY;
    };
    try {
      expect(set(true, true)).toBe(true);
      expect(set(true, false)).toBe(false);
    } finally {
      if (stdin) Object.defineProperty(process.stdin, 'isTTY', stdin);
      else delete (process.stdin as { isTTY?: boolean }).isTTY;
      if (stdout) Object.defineProperty(process.stdout, 'isTTY', stdout);
      else delete (process.stdout as { isTTY?: boolean }).isTTY;
    }
  });
});

describe('realIO().runCommand on Windows', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  // Node starts a shell-mode child through cmd.exe on win32, which only exists there.
  it.skipIf(process.platform === 'win32')('runs the command through a shell, which a POSIX host cannot start', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnings = vi.spyOn(process, 'emitWarning').mockImplementation(() => {});
    // A host that has /bin/sh would run the command; pointing comspec at nothing keeps the test
    // off any real shell on every host.
    vi.stubEnv('comspec', join(tmpdir(), 'svelte-vitals-no-such-shell'));
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    let code: number;
    try {
      code = realIO().runCommand!(process.execPath, ['-e', 'process.exit(3)'], tmpdir());
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
    expect(code).toBe(1);
    expect(String(spy.mock.calls[0]![0])).toContain('failed to start');
    expect(warnings).not.toHaveBeenCalled();
  });
});
