import { afterEach, describe, expect, it, vi } from 'vitest';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const prompt = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock('../src/install/cli.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/install/cli.js')>()),
  selectAppPrompt: prompt.select
}));

import { runCli } from '../src/cli.js';
import { captureIO } from './helpers/capture-io.js';

const here = dirname(fileURLToPath(import.meta.url));
const monorepoFixture = join(here, 'fixtures', 'monorepo-project');

const restorers: (() => void)[] = [];
function setTTY(stream: NodeJS.ReadStream | NodeJS.WriteStream, value: boolean) {
  const prior = Object.getOwnPropertyDescriptor(stream, 'isTTY');
  Object.defineProperty(stream, 'isTTY', { value, configurable: true, writable: true });
  restorers.push(() => {
    if (prior) Object.defineProperty(stream, 'isTTY', prior);
    else delete (stream as { isTTY?: boolean }).isTTY;
  });
}

const prevCwd = process.cwd();
afterEach(() => {
  process.chdir(prevCwd);
  while (restorers.length > 0) restorers.pop()!();
  prompt.select.mockReset();
  vi.restoreAllMocks();
});

describe('the monorepo app picker behind the analyzer CLI', () => {
  async function pickInMonorepo() {
    setTTY(process.stdin, true);
    setTTY(process.stdout, true);
    const io = captureIO();
    const { code } = await runCli(['--no-animation'], io, {});
    return { code, out: io.out, err: io.err };
  }

  it('asks which app to analyze, listing every app, and analyzes the one chosen', async () => {
    prompt.select.mockResolvedValue('apps/web');
    process.chdir(monorepoFixture);
    const { code, out } = await pickInMonorepo();
    expect(prompt.select).toHaveBeenCalledWith(
      ['apps/admin', 'apps/mobile', 'apps/web'],
      'Multiple SvelteKit apps found — which one should svelte-vitals analyze?'
    );
    expect(code).toBe(1);
    expect(out).toContain('seo/title-presence');
  });

  it('exits 0 with "Cancelled." when the prompt is dismissed', async () => {
    prompt.select.mockResolvedValue(null);
    process.chdir(monorepoFixture);
    const { code, out } = await pickInMonorepo();
    expect(code).toBe(0);
    expect(out).toBe('Cancelled.');
  });

  it('reports the project error as is when the chosen directory is not an app', async () => {
    prompt.select.mockResolvedValue('apps/nope');
    process.chdir(monorepoFixture);
    const { code, out, err } = await pickInMonorepo();
    expect(code).toBe(2);
    expect(out).toBe('');
    expect(err).toMatch(/^No SvelteKit project found/);
  });
});
