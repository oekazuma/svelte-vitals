import { describe, it, expect, vi } from 'vitest';

const { readFileSync } = vi.hoisted(() => ({ readFileSync: vi.fn() }));
vi.mock('node:fs', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:fs')>()), readFileSync }));

import { readPackageVersion, readCoreVersion } from '../src/version.js';

describe('version fallback', () => {
  it('reports 0.0.0 when package.json has no version field', () => {
    readFileSync.mockReturnValue('{}');
    expect(readPackageVersion()).toBe('0.0.0');
    expect(readCoreVersion()).toBe('0.0.0');
  });

  it('reports 0.0.0 when package.json cannot be read', () => {
    readFileSync.mockImplementation(() => {
      throw new Error('ENOENT');
    });
    expect(readPackageVersion()).toBe('0.0.0');
    expect(readCoreVersion()).toBe('0.0.0');
  });
});
