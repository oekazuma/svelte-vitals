import { describe, it, expect } from 'vitest';
import { resolveRepoLocalPath } from '../src/kit-module-parse.js';
import { resolveKitAliases } from '../src/svelte-config-parse.js';
import {
  declaredInstalledPackages,
  declaredLocalPackages,
  packageJsonWorkspaceGlobs,
  pnpmWorkspaceGlobs,
  withInstalledPackages,
  withWorkspacePackages
} from '../src/workspace-packages.js';

type Manifest = Record<string, unknown>;
const ui = (manifest: Manifest) => ({ name: '@repo/ui', dir: '../../packages/ui', manifest: JSON.stringify(manifest) });
const resolve = (spec: string, manifest: Manifest, importer = 'src/routes/+page.svelte') =>
  resolveRepoLocalPath(spec, importer, withWorkspacePackages(undefined, [ui(manifest)]));

describe('declaredLocalPackages', () => {
  it('keeps workspace:, link: and file: dependencies from every dependency field', () => {
    const pkg = JSON.stringify({
      dependencies: { '@repo/ui': 'workspace:*', svelte: '^5.0.0', '@repo/renamed': 'workspace:@repo/other@*' },
      devDependencies: { '@repo/cfg': 'workspace:^1.0.0', '@repo/linked': 'link:../../packages/linked' },
      peerDependencies: { '@repo/file': 'file:../file' }
    });
    expect([...declaredLocalPackages(pkg).keys()]).toEqual(['@repo/ui', '@repo/cfg', '@repo/linked', '@repo/file']);
  });

  it('is empty for an unparseable or absent package.json', () => {
    expect(declaredLocalPackages('{')).toEqual(new Map());
    expect(declaredLocalPackages(undefined)).toEqual(new Map());
  });
});

describe('workspace globs', () => {
  it('reads pnpm-workspace.yaml packages in block form, with quotes, comments and negations', () => {
    const yaml = [
      '# root',
      'packages:',
      "  - 'apps/*'",
      '  # shared code',
      '  - "packages/*" # comment',
      '  - !apps/db-agent',
      'onlyBuiltDependencies:',
      '  - esbuild'
    ].join('\n');
    expect(pnpmWorkspaceGlobs(yaml)).toEqual(['apps/*', 'packages/*', '!apps/db-agent']);
  });

  it("reads pnpm-workspace.yaml block items at the key's own indentation", () => {
    expect(pnpmWorkspaceGlobs(`packages:\n- 'apps/*'\n- packages/*\ncatalog:\n  svelte: ^5\n`)).toEqual([
      'apps/*',
      'packages/*'
    ]);
  });

  it('reads pnpm-workspace.yaml packages in flow form', () => {
    expect(pnpmWorkspaceGlobs(`packages: ['apps/*', "packages/*"]\n`)).toEqual(['apps/*', 'packages/*']);
  });

  it.each([
    [
      'over several lines',
      `packages: [\n  'apps/*', # sites [all]\n  # shared\n  "packages/*",\n]\ncatalog:\n  a: 1\n`
    ],
    ['on the line below the key', `packages:\n  ['apps/*', packages/*]\n`],
    ['under a quoted key', `'packages': ['apps/*', packages/*]\n`]
  ])('reads a pnpm-workspace.yaml flow list written %s', (_, yaml) => {
    expect(pnpmWorkspaceGlobs(yaml)).toEqual(['apps/*', 'packages/*']);
  });

  it('reads pnpm-workspace.yaml block items under a quoted key', () => {
    expect(pnpmWorkspaceGlobs(`"packages":\n  - 'apps/*'\nlinkWorkspacePackages: true\n`)).toEqual(['apps/*']);
  });

  it('reads package.json workspaces as an array or as { packages }', () => {
    expect(packageJsonWorkspaceGlobs(JSON.stringify({ workspaces: ['packages/*'] }))).toEqual(['packages/*']);
    expect(packageJsonWorkspaceGlobs(JSON.stringify({ workspaces: { packages: ['libs/*'] } }))).toEqual(['libs/*']);
    expect(packageJsonWorkspaceGlobs(JSON.stringify({ name: 'app' }))).toBeUndefined();
  });
});

describe('withWorkspacePackages', () => {
  it('leaves the list untouched when the app declares no workspace package', () => {
    const kit = resolveKitAliases(undefined, { source: `export default { kit: {} };` });
    expect(withWorkspacePackages(kit, [])).toBe(kit);
    expect(withWorkspacePackages(undefined, [])).toBeUndefined();
  });

  it('resolves an exports wildcard, and an exact subpath ahead of it', () => {
    const manifest = {
      exports: {
        '.': { types: './index.ts', svelte: './index.ts' },
        './components/*': './src/components/*',
        './components/settings': './src/components/settings/index.ts'
      }
    };
    expect(resolve('@repo/ui/components/MetaTags.svelte', manifest)).toBe(
      '../../packages/ui/src/components/MetaTags.svelte'
    );
    expect(resolve('@repo/ui/components/settings', manifest)).toBe(
      '../../packages/ui/src/components/settings/index.ts'
    );
    expect(resolve('@repo/ui', manifest)).toBe('../../packages/ui/index.ts');
    // Not exported: Node refuses it, so it stays unresolved.
    expect(resolve('@repo/ui/src/components/MetaTags.svelte', manifest)).toBeUndefined();
    // A name that only shares a prefix with the package is another package.
    expect(resolve('@repo/ui-kit/x', manifest)).toBeUndefined();
  });

  it('walks conditions in declaration order and leaves environment-dependent ones unresolved', () => {
    expect(
      resolve('@repo/ui', { exports: { types: './a.d.ts', svelte: './src/index.ts', default: './dist/index.js' } })
    ).toBe('../../packages/ui/src/index.ts');
    expect(resolve('@repo/ui', { exports: { import: './dist/index.js', svelte: './src/index.ts' } })).toBe(
      '../../packages/ui/dist/index.js'
    );
    expect(resolve('@repo/ui', { exports: './src/index.ts' })).toBe('../../packages/ui/src/index.ts');
    expect(
      resolve('@repo/ui/x', { exports: { './x': { browser: './src/x.ts', default: './src/y.ts' } } })
    ).toBeUndefined();
  });

  it('keeps an unfollowable pattern as a blocking entry rather than letting a shorter one answer', () => {
    const manifest = { exports: { './*': './src/*', './icons/*': './src/icons/x-*.svelte', './internal/*': null } };
    expect(resolve('@repo/ui/button.svelte', manifest)).toBe('../../packages/ui/src/button.svelte');
    expect(resolve('@repo/ui/icons/x', manifest)).toBeUndefined();
    expect(resolve('@repo/ui/internal/x', manifest)).toBeUndefined();
  });

  it("appends the text after a pattern target's `*` to the matched subpath", () => {
    const manifest = { exports: { './*': { types: './src/lib/*.d.ts', default: './src/lib/*.js' } } };
    expect(resolve('@repo/ui/client/ui', manifest)).toBe('../../packages/ui/src/lib/client/ui.js');
  });

  it('refuses an exports target that leaves the package directory', () => {
    expect(resolve('@repo/ui/x', { exports: { './x': '../../../../etc/x.ts' } })).toBeUndefined();
    expect(resolve('@repo/ui/x', { exports: { './x': './../other/x.ts' } })).toBeUndefined();
  });

  it('reads the file layout when the package has no exports', () => {
    expect(resolve('@repo/ui/src/Button.svelte', { name: '@repo/ui' })).toBe('../../packages/ui/src/Button.svelte');
  });

  it("resolves relative imports between the package's files, and nothing else above the project root", () => {
    const manifest = { exports: { '.': './index.ts' } };
    expect(resolve('./src/Title.svelte', manifest, '../../packages/ui/index.ts')).toBe(
      '../../packages/ui/src/Title.svelte'
    );
    expect(resolve('../other/x.svelte', manifest, '../../packages/ui/index.ts')).toBeUndefined();
    expect(resolve('../../../x.svelte', manifest)).toBeUndefined();
  });

  it('points a kit.alias into node_modules/<package> at the package directory', () => {
    const kit = resolveKitAliases(undefined, {
      source: `import path from 'path';
export default { kit: { alias: {
  '@cio/ui': path.resolve('./node_modules/@cio/ui/src'),
  '@cio/ui/*': path.resolve('./node_modules/@cio/ui/src/*'),
  '$other': path.resolve('./node_modules/other/src')
} } };`
    });
    const aliases = withWorkspacePackages(kit, [
      { name: '@cio/ui', dir: '../../packages/ui', manifest: JSON.stringify({ name: '@cio/ui' }) }
    ]);
    expect(resolveRepoLocalPath('@cio/ui/base/page', 'src/routes/+page.svelte', aliases)).toBe(
      '../../packages/ui/src/base/page'
    );
    expect(resolveRepoLocalPath('./page-title.svelte', '../../packages/ui/src/base/page/index.ts', aliases)).toBe(
      '../../packages/ui/src/base/page/page-title.svelte'
    );
    // An npm package in node_modules is not a workspace package.
    expect(resolveRepoLocalPath('$other/x', 'src/routes/+page.svelte', aliases)).toBe('node_modules/other/src/x');
  });

  it('points a kit.alias joined from node_modules/ and the package path at the package directory', () => {
    const kit = resolveKitAliases(undefined, {
      source: `import path from 'path';
export default { kit: { alias: { '$ui': path.resolve('node_modules/', '@cio/ui/src') } } };`
    });
    const aliases = withWorkspacePackages(kit, [
      { name: '@cio/ui', dir: '../../packages/ui', manifest: JSON.stringify({ name: '@cio/ui' }) }
    ]);
    expect(aliases!.find((a) => a.find === '$ui')).toMatchObject({
      replacement: '../../packages/ui/src',
      root: '../../packages/ui'
    });
  });
  it('points a kit.alias with . and .. segments into node_modules at the package directory', () => {
    const kit = resolveKitAliases(undefined, {
      source: `import path from 'path';
export default { kit: { alias: { '$ui': path.resolve('src/../node_modules/@cio/ui/./src') } } };`
    });
    const aliases = withWorkspacePackages(kit, [
      { name: '@cio/ui', dir: '../../packages/ui', manifest: JSON.stringify({ name: '@cio/ui' }) }
    ]);
    expect(aliases!.find((a) => a.find === '$ui')).toMatchObject({
      replacement: '../../packages/ui/src',
      root: '../../packages/ui'
    });
  });
});

describe('installed packages', () => {
  it('declares every dependency whose range is not a local protocol', () => {
    const pkg = JSON.stringify({
      dependencies: { svead: '^0.0.16', '@repo/ui': 'workspace:*', kit: 'catalog:' },
      devDependencies: { alias: 'npm:other@1', linked: 'link:../x', filed: 'file:../y', portal: 'portal:../z' }
    });
    expect(declaredInstalledPackages(pkg)).toEqual(['svead', 'kit', 'alias']);
    expect(declaredInstalledPackages('{')).toEqual([]);
  });

  it('compiles only packages that publish a Svelte marker', () => {
    const pkg = (name: string, manifest: Record<string, unknown>) => ({
      name,
      dir: `node_modules/${name}`,
      manifest: JSON.stringify(manifest)
    });
    const aliases = withInstalledPackages(undefined, [
      pkg('ui', { exports: { '.': { types: './index.d.ts', svelte: './dist/index.js' } } }),
      pkg('old', { svelte: 'src/index.js' }),
      pkg('lodash', { main: 'index.js' })
    ]);
    const at = (spec: string) => resolveRepoLocalPath(spec, 'src/routes/+page.svelte', aliases);
    expect([at('ui'), at('old'), at('old/src/Hero.svelte'), at('lodash')]).toEqual([
      'node_modules/ui/dist/index.js',
      'node_modules/old/src/index.js',
      'node_modules/old/src/Hero.svelte',
      undefined
    ]);
    expect(withInstalledPackages(undefined, [pkg('lodash', { main: 'index.js' })])).toBeUndefined();
  });

  it('refuses a svelte field that leaves the package', () => {
    const aliases = withInstalledPackages(undefined, [
      { name: 'x', dir: 'node_modules/x', manifest: JSON.stringify({ svelte: '../evil.js' }) }
    ]);
    expect(resolveRepoLocalPath('x', 'src/routes/+page.svelte', aliases)).toBe('node_modules/x');
  });
});

describe('workspace package edges', () => {
  it('reads a local protocol only at the start of a range', () => {
    const pkg = JSON.stringify({ dependencies: { tarball: 'https://example.com/file:x.tgz', linked: 'link:../x' } });
    expect([...declaredLocalPackages(pkg).keys()]).toEqual(['linked']);
    expect(declaredInstalledPackages(pkg)).toEqual(['tarball']);
  });

  it('reads pnpm-workspace.yaml items through comments, quoting and spacing, and stops at the next key', () => {
    const yaml = [
      '# top comment',
      'onlyBuiltDependencies:',
      '  - esbuild',
      '',
      'packages :   # the apps',
      "  - 'apps/*'  # quoted",
      '  - "libs/*"',
      '# a column-0 comment inside the list',
      '  - tools/*',
      "  - ''",
      '  - "it\'s/*"',
      'nopackages: [z]'
    ].join('\n');
    expect(pnpmWorkspaceGlobs(yaml)).toEqual(['apps/*', 'libs/*', 'tools/*', "it's/*"]);
    expect(pnpmWorkspaceGlobs('packages: [\'a\', "b"] # see [docs]')).toEqual(['a', 'b']);
  });

  it('keeps only string globs from package.json workspaces, and none from an unreadable file', () => {
    expect(packageJsonWorkspaceGlobs(JSON.stringify({ workspaces: ['a', 1, null] }))).toEqual(['a']);
    expect(packageJsonWorkspaceGlobs(undefined)).toBeUndefined();
    expect(packageJsonWorkspaceGlobs('{')).toBeUndefined();
  });

  it('resolves a svelte field relative to the package and refuses an absolute one', () => {
    expect(resolve('@repo/ui', { svelte: './dist/index.js' })).toBe('../../packages/ui/dist/index.js');
    expect(resolve('@repo/ui', { svelte: '/abs/index.js' })).toBe('../../packages/ui');
    expect(resolve('@repo/ui', { svelte: 'C:/abs/index.js' })).toBe('../../packages/ui');
  });

  it('gives an unreadable manifest no entries', () => {
    const aliases = withWorkspacePackages(undefined, [{ name: '@repo/ui', dir: '../../packages/ui', manifest: '{' }]);
    expect(resolveRepoLocalPath('@repo/ui', 'src/routes/+page.svelte', aliases)).toBeUndefined();
  });

  it('blocks a package whose exports mix subpaths and conditions, or name targets it cannot follow', () => {
    expect(resolve('@repo/ui', { exports: { '.': './a.js', import: './b.js' } })).toBeUndefined();
    expect(resolve('@repo/ui', { exports: { '.': 'index.js' } })).toBeUndefined();
    expect(resolve('@repo/ui', { exports: { '.': './../outside.js' } })).toBeUndefined();
    expect(resolve('@repo/ui/xa', { exports: { './x*': './src/*' } })).toBeUndefined();
    expect(resolve('@repo/ui/a.js', { exports: { './*.js': './src/*.js' } })).toBeUndefined();
    const exactNull = { exports: { './*': './src/*', './x': null } };
    expect(resolve('@repo/ui/x', exactNull)).toBeUndefined();
    expect(resolve('@repo/ui/y', exactNull)).toBe('../../packages/ui/src/y');
  });

  it('points a kit.alias at exactly node_modules/<package> to the package directory', () => {
    const aliases = withWorkspacePackages(
      [{ find: '$ui', replacement: 'node_modules/@repo/ui', match: 'prefix' }],
      [ui({ name: '@repo/ui' })]
    );
    expect(resolveRepoLocalPath('$ui/Button.svelte', 'src/routes/+page.svelte', aliases)).toBe(
      '../../packages/ui/Button.svelte'
    );
  });

  it('does not take an exports map without a svelte condition for a Svelte package', () => {
    const aliases = withInstalledPackages(undefined, [
      {
        name: 'plain',
        dir: 'node_modules/plain',
        manifest: JSON.stringify({ exports: { '.': { import: './x.js' } } })
      },
      { name: 'broken', dir: 'node_modules/broken', manifest: '{' }
    ]);
    expect(aliases).toBeUndefined();
  });
});
