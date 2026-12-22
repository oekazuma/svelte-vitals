import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectProjectFacts } from '../src/providers/source/project.js';
import { createNodeRuntime } from '../src/runtime/node.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sv-csrf-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const read = async () => (await collectProjectFacts(createNodeRuntime(), dir)).csrfDisabled;

describe('collectProjectFacts: csrfDisabled', () => {
  it('reads a disabled cross-site form check from svelte.config', async () => {
    await writeFile(join(dir, 'svelte.config.js'), `export default {\n  kit: { csrf: { trustedOrigins: ['*'] } }\n};`);
    expect(await read()).toMatchObject({ file: 'svelte.config.js', line: 2, option: 'trustedOrigins' });
  });

  it('is left out when the check is on', async () => {
    await writeFile(join(dir, 'svelte.config.js'), `export default { kit: {} };`);
    expect(await read()).toBeUndefined();
  });
});
