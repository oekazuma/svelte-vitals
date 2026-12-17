import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { hasDep, parsePkg, readPkg } from '../src/pkg-json.js';

describe('parsePkg', () => {
  it('returns undefined for missing or malformed text', () => {
    expect(parsePkg(undefined)).toBeUndefined();
    expect(parsePkg('{ not json')).toBeUndefined();
  });

  it('parses the dependency fields', () => {
    expect(parsePkg('{"dependencies":{"a":"1"}}')).toEqual({ dependencies: { a: '1' } });
  });
});

describe('readPkg', () => {
  it('reads package.json inside the given directory', () => {
    const seen: string[] = [];
    const pkg = readPkg((p) => (seen.push(p), '{"devDependencies":{"b":"2"}}'), 'apps/web');
    expect(seen).toEqual([join('apps/web', 'package.json')]);
    expect(pkg).toEqual({ devDependencies: { b: '2' } });
  });
});

describe('hasDep', () => {
  it('finds a name in dependencies or devDependencies', () => {
    const pkg = { dependencies: { a: '1' }, devDependencies: { b: '2' } };
    expect(hasDep(pkg, 'a')).toBe(true);
    expect(hasDep(pkg, 'b')).toBe(true);
    expect(hasDep(pkg, 'c')).toBe(false);
    expect(hasDep(undefined, 'a')).toBe(false);
  });
});
