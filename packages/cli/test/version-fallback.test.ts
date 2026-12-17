import { describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  readFileSync: vi.fn()
}));

import { readFileSync } from 'node:fs';
import { readCoreVersion, readPackageVersion } from '../src/version.js';

const mockRead = vi.mocked(readFileSync);

describe.each([
  ['readPackageVersion', readPackageVersion],
  ['readCoreVersion', readCoreVersion]
])('%s fallback', (_name, read) => {
  it('reports 0.0.0 when the package.json has no version field', () => {
    mockRead.mockReturnValue('{}');
    expect(read()).toBe('0.0.0');
  });

  it('reports 0.0.0 when the package.json cannot be read', () => {
    mockRead.mockImplementation(() => {
      throw new Error('ENOENT');
    });
    expect(read()).toBe('0.0.0');
  });

  it('reports the version the package.json declares', () => {
    mockRead.mockReturnValue('{"version":"9.8.7"}');
    expect(read()).toBe('9.8.7');
  });
});
