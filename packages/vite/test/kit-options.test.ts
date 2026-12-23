import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import { readKitOptions } from '../src/kit-options.js';

const root = resolve('/app');
/** What SvelteKit fills in for an app that sets nothing. */
const defaults = {
  paths: { base: '' },
  router: { type: 'pathname' },
  alias: {},
  csrf: { trustedOrigins: [] as string[] },
  files: { routes: resolve(root, 'src/routes'), hooks: { server: resolve(root, 'src/hooks.server') } }
};
const setup = (options: unknown) => [
  { name: 'vite-plugin-svelte' },
  { name: 'vite-plugin-sveltekit-setup', api: { options } }
];
const kit2 = (over: Record<string, unknown> = {}) =>
  readKitOptions(
    setup({ kit: { ...defaults, files: { ...defaults.files, lib: resolve(root, 'src/lib') }, ...over } }),
    root,
    root
  );
const kit3 = (over: Record<string, unknown> = {}) =>
  readKitOptions(setup({ kit: undefined, ...defaults, ...over }), root, root);
const LIB = { find: '$lib', replacement: 'src/lib', match: 'prefix' };

describe('readKitOptions', () => {
  it('reads the defaults of SvelteKit 2 and 3', () => {
    const expected = { base: '', hashRouter: false, aliases: [LIB], csrfOff: null };
    expect(kit2()).toEqual(expected);
    expect(kit3()).toEqual(expected);
  });

  it('reads the base and the hash router', () => {
    for (const read of [kit2, kit3])
      expect(read({ paths: { base: '/docs' }, router: { type: 'hash' } })).toMatchObject({
        base: '/docs',
        hashRouter: true
      });
  });

  it('reads aliases in order, absolute or relative to the Vite root, as paths from the analyzed root', () => {
    const alias = { $a: 'src/a', $b: resolve(root, 'src/b'), $c: 'src/c/x.ts', '$c/*': 'src/c/*', $up: '../shared' };
    expect(kit2({ alias })!.aliases).toEqual([
      LIB,
      { find: '$a', replacement: 'src/a', match: 'prefix' },
      { find: '$b', replacement: 'src/b', match: 'prefix' },
      { find: '$c', replacement: 'src/c/x.ts', match: 'exact' },
      { find: '$c', replacement: 'src/c', match: 'contents' },
      { find: '$up', replacement: '../shared', match: 'prefix' }
    ]);
    expect(
      readKitOptions(setup({ ...defaults, alias: { $a: 'src/a' } }), root, resolve(root, 'src'))!.aliases
    ).toContainEqual({ find: '$a', replacement: 'a', match: 'prefix' });
  });

  it('reads a wildcard over the root itself as the root', () => {
    for (const read of [kit2, kit3])
      for (const value of ['./*', resolve(root, '*')])
        expect(read({ alias: { '$root/*': value } })!.aliases).toContainEqual({
          find: '$root',
          replacement: '',
          match: 'contents'
        });
  });

  it('reads a moved $lib of SvelteKit 2 and a declared one of SvelteKit 3', () => {
    expect(kit2({ files: { ...defaults.files, lib: resolve(root, 'src/shared') } })!.aliases).toEqual([
      { ...LIB, replacement: 'src/shared' }
    ]);
    expect(kit3({ alias: { $lib: 'src/shared' } })!.aliases).toEqual([{ ...LIB, replacement: 'src/shared' }]);
  });

  it('reads which option turns the cross-site form check off', () => {
    expect(kit2({ csrf: { checkOrigin: false, trustedOrigins: [] } })!.csrfOff).toBe('checkOrigin');
    expect(kit2({ csrf: { checkOrigin: true, trustedOrigins: ['https://a.example', '*'] } })!.csrfOff).toBe(
      'trustedOrigins'
    );
    expect(kit3({ csrf: { checkOrigin: undefined, trustedOrigins: ['*'] } })!.csrfOff).toBe('trustedOrigins');
    expect(kit3({ csrf: { trustedOrigins: ['https://a.example'] } })!.csrfOff).toBeNull();
  });

  it('takes the check as on when the routes or the server hooks are moved', () => {
    const csrf = { trustedOrigins: ['*'] };
    const { routes, hooks } = defaults.files;
    expect(kit3({ csrf, files: { routes: resolve(root, 'app/routes'), hooks } })!.csrfOff).toBeNull();
    expect(kit3({ csrf, files: { routes, hooks: { server: resolve(root, 'src/hooks/server') } } })!.csrfOff).toBeNull();
    expect(kit3({ csrf, files: { routes: 'src/routes', hooks: { server: 'src/hooks.server' } } })!.csrfOff).toBe(
      'trustedOrigins'
    );
  });

  it('leaves out each option that has another shape', () => {
    const odd = { paths: null, router: 'hash', alias: { $a: ['src/a'] }, csrf: true };
    expect(kit2(odd)).toEqual({});
    expect(kit3({ ...odd, paths: { base: '/docs' } })).toEqual({ base: '/docs' });
    expect(kit3({ files: undefined })).toEqual({ base: '', hashRouter: false, aliases: [LIB] });
  });

  it('reads nothing without the options of a SvelteKit setup plugin', () => {
    expect(readKitOptions([], root, root)).toBeUndefined();
    for (const options of [undefined, null, 'x', { kit: 'x' }])
      expect(readKitOptions(setup(options), root, root)).toBeUndefined();
    expect(readKitOptions([{ name: 'vite-plugin-sveltekit-setup' }], root, root)).toBeUndefined();
  });
});
