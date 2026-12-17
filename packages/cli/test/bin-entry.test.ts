import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runCli = vi.hoisted(() => vi.fn());
vi.mock('../src/cli.js', () => ({ runCli }));

const prevArgv = process.argv;
let exit: ReturnType<typeof vi.spyOn>;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetModules();
  runCli.mockReset();
  exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  process.argv = ['node', 'bin.js', './app', '--score'];
});
afterEach(() => {
  process.argv = prevArgv;
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

async function start() {
  await import('../src/bin.js');
  await vi.waitFor(() => expect(exit.mock.calls.length + (process.exitCode === undefined ? 0 : 1)).toBeGreaterThan(0));
}

describe('the svelte-vitals executable', () => {
  it('hands runCli the arguments after the script name', async () => {
    runCli.mockResolvedValue({ code: 0, exit: 'natural' });
    await start();
    expect(runCli).toHaveBeenCalledWith(['./app', '--score']);
  });

  it('exits the process right away with the code for an "immediate" result', async () => {
    runCli.mockResolvedValue({ code: 1, exit: 'immediate' });
    await start();
    expect(exit).toHaveBeenCalledWith(1);
    expect(process.exitCode).toBeUndefined();
  });

  it('only sets the exit code, leaving the process to drain, for a "natural" result', async () => {
    runCli.mockResolvedValue({ code: 2, exit: 'natural' });
    await start();
    expect(exit).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(2);
  });

  it('prints a terminal-safe one-line diagnostic and exits 2 when runCli rejects', async () => {
    runCli.mockRejectedValue(new Error('boom\u001b[31m'));
    await start();
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = String(consoleError.mock.calls[0]![0]);
    expect(line).toMatch(/^svelte-vitals: boom/);
    expect(line).not.toContain('\u001b');
    expect(exit).toHaveBeenCalledWith(2);
  });

  it('stringifies a rejection that is not an Error', async () => {
    runCli.mockRejectedValue('plain failure');
    await start();
    expect(consoleError).toHaveBeenCalledWith('svelte-vitals: plain failure');
    expect(exit).toHaveBeenCalledWith(2);
  });
});
