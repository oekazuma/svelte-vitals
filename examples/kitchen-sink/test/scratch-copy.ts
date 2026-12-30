import { cpSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Scratch copy of the example (node_modules symlinked) so a suite can edit files freely. */
export function scratchCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kitchen-sink-'));
  cpSync(appDir, dir, {
    recursive: true,
    filter: (src) => !/[\\/](node_modules|\.svelte-kit|build)([\\/]|$)/.test(src)
  });
  symlinkSync(join(appDir, 'node_modules'), join(dir, 'node_modules'), 'dir');
  return dir;
}
