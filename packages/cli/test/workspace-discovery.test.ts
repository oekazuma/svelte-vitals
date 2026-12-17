import { posix } from 'node:path';
import { describe, it, expect } from 'vitest';
import type { Runtime } from '@svelte-vitals/core/internal';
import { findInstalledPackages, findWorkspacePackages } from '../src/providers/source/workspace.js';

const json = (value: Record<string, unknown>) => JSON.stringify(value);
const pkg = (name: string) => json({ name });
const webManifest = (deps: Record<string, string>) => json({ name: 'web', dependencies: deps });

interface Probes {
  exists: string[];
  reads: string[];
}

/** A filesystem keyed by absolute POSIX path; `join` normalizes, so the walk reaches `/` and stops there. */
function fsRuntime(files: Record<string, string>, opts: { unreadable?: string[]; plainJoin?: boolean } = {}) {
  const probes: Probes = { exists: [], reads: [] };
  const norm = (p: string) => posix.normalize(p);
  const rt: Runtime = {
    async readFile(path) {
      probes.reads.push(path);
      if (opts.unreadable?.includes(norm(path))) throw new Error(`EACCES: ${path}`);
      const hit = files[norm(path)];
      if (hit === undefined) throw new Error(`ENOENT: ${path}`);
      return hit;
    },
    async exists(path) {
      probes.exists.push(path);
      return norm(path) in files;
    },
    async glob(pattern, cwd) {
      const keys = Object.keys(files).map((k) => (pattern.startsWith('/') ? k : posix.relative(cwd, k)));
      return keys.filter((k) => posix.matchesGlob(k, pattern)).sort();
    },
    join: opts.plainJoin ? (...parts) => parts.join('/') : (...parts) => posix.join(...parts)
  };
  return { rt, probes };
}

describe('findWorkspacePackages', () => {
  const CWD = '/home/me/work/repo/apps/web';
  const YAML = `packages:\n  - 'apps/*'\n  - 'packages/*'\n`;

  it('addresses a package relative to the app: below the repository, or beside the app', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': YAML,
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui'),
      '/home/me/work/repo/apps/docs/package.json': pkg('@r/docs')
    });
    const found = await findWorkspacePackages(
      rt,
      CWD,
      webManifest({ '@r/ui': 'workspace:*', '@r/docs': 'workspace:^' })
    );

    expect(found.map((p) => [p.name, p.dir]).sort()).toEqual([
      ['@r/docs', '../docs'],
      ['@r/ui', '../../packages/ui']
    ]);
    expect(found.find((p) => p.name === '@r/ui')!.manifest).toBe(pkg('@r/ui'));
  });

  it('addresses a package relative to an app with a trailing slash in its directory', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': YAML,
      '/home/me/work/repo/apps/docs/package.json': pkg('@r/docs')
    });
    const found = await findWorkspacePackages(rt, `${CWD}/`, webManifest({ '@r/docs': 'workspace:*' }));

    expect(found.map((p) => p.dir)).toEqual(['../docs']);
  });

  it('addresses a package of a workspace rooted at the app itself below the app', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/apps/web/.git': '',
      '/home/me/work/repo/apps/web/pnpm-workspace.yaml': `packages:\n  - 'packages/*'\n`,
      '/home/me/work/repo/apps/web/packages/ui/package.json': pkg('@r/ui')
    });
    const found = await findWorkspacePackages(rt, CWD, webManifest({ '@r/ui': 'workspace:*' }));

    expect(found.map((p) => p.dir)).toEqual(['packages/ui']);
  });

  it('addresses an app that declares its own package as the app directory', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': YAML,
      '/home/me/work/repo/apps/web/package.json': pkg('web')
    });
    const found = await findWorkspacePackages(rt, CWD, webManifest({ web: 'workspace:*' }));

    expect(found.map((p) => p.dir)).toEqual(['']);
  });

  it('takes the nearest workspace definition above the app', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': `packages:\n  - 'packages/*'\n`,
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui'),
      '/home/me/work/repo/apps/pnpm-workspace.yaml': `packages:\n  - 'libs/*'\n`,
      '/home/me/work/repo/apps/libs/ui/package.json': pkg('@r/ui')
    });
    const found = await findWorkspacePackages(rt, CWD, webManifest({ '@r/ui': 'workspace:*' }));

    expect(found.map((p) => p.dir)).toEqual(['../libs/ui']);
  });

  it('reads the workspaces of the app package.json it was given, not the file on disk', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/apps/web/.git': '',
      '/home/me/work/repo/apps/web/package.json': json({ name: 'web' }),
      '/home/me/work/repo/apps/web/packages/ui/package.json': pkg('@r/ui')
    });
    const source = json({
      name: 'web',
      workspaces: ['packages/*'],
      dependencies: { '@r/ui': 'workspace:*' }
    });
    const found = await findWorkspacePackages(rt, CWD, source);

    expect(found.map((p) => p.dir)).toEqual(['packages/ui']);
  });

  it('reads the workspaces of a package.json above the app', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/package.json': json({ name: 'root', workspaces: ['packages/*'] }),
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui')
    });
    const found = await findWorkspacePackages(rt, CWD, webManifest({ '@r/ui': 'workspace:*' }));

    expect(found.map((p) => p.dir)).toEqual(['../../packages/ui']);
  });

  it('skips a pattern that is absolute or climbs out of the repository', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': `packages:\n  - '/elsewhere/*'\n  - '../sibling/*'\n  - 'packages/*'\n`,
      '/elsewhere/abs/package.json': pkg('@r/abs'),
      '/home/me/work/repo/elsewhere/abs/package.json': pkg('@r/abs'),
      '/home/me/work/sibling/up/package.json': pkg('@r/up'),
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui')
    });
    const found = await findWorkspacePackages(
      rt,
      CWD,
      webManifest({ '@r/abs': 'workspace:*', '@r/up': 'workspace:*', '@r/ui': 'workspace:*' })
    );

    expect(found.map((p) => p.name)).toEqual(['@r/ui']);
  });

  it('keeps a package out of the result when a negated pattern names its directory', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': `packages:\n  - 'packages/*'\n  - '!packages/legacy'\n`,
      '/home/me/work/repo/packages/legacy/package.json': pkg('@r/legacy'),
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui'),
      '/home/me/work/repo/tools/extra/package.json': pkg('@r/extra')
    });
    const found = await findWorkspacePackages(
      rt,
      CWD,
      webManifest({ '@r/legacy': 'workspace:*', '@r/ui': 'workspace:*', '@r/extra': 'workspace:*' })
    );

    expect(found.map((p) => p.name)).toEqual(['@r/ui']);
  });

  it('reads a pattern that is only a tail as an inclusion, not an exclusion', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': `packages:\n  - '**/ui'\n`,
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui')
    });
    const found = await findWorkspacePackages(rt, CWD, webManifest({ '@r/ui': 'workspace:*' }));

    expect(found.map((p) => p.dir)).toEqual(['../../packages/ui']);
  });

  it('ignores a manifest inside a node_modules directory a pattern reaches', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': `packages:\n  - 'packages/**'\n`,
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui'),
      '/home/me/work/repo/packages/ui/node_modules/@r/dep/package.json': pkg('@r/dep')
    });
    const found = await findWorkspacePackages(
      rt,
      CWD,
      webManifest({ '@r/ui': 'workspace:*', '@r/dep': 'workspace:*' })
    );

    expect(found.map((p) => p.name)).toEqual(['@r/ui']);
  });

  it('finds the packages of a pattern written with a trailing slash', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': `packages:\n  - 'packages/*/'\n`,
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui')
    });
    const found = await findWorkspacePackages(rt, CWD, webManifest({ '@r/ui': 'workspace:*' }));

    expect(found.map((p) => p.dir)).toEqual(['../../packages/ui']);
  });

  it('lists the packages in path order whatever order the patterns come in', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': `packages:\n  - 'zeta/*'\n  - 'alpha/*'\n`,
      '/home/me/work/repo/zeta/z/package.json': pkg('@r/z'),
      '/home/me/work/repo/alpha/a/package.json': pkg('@r/a')
    });
    const found = await findWorkspacePackages(rt, CWD, webManifest({ '@r/z': 'workspace:*', '@r/a': 'workspace:*' }));

    expect(found.map((p) => p.name)).toEqual(['@r/a', '@r/z']);
  });

  it('follows only a workspace: range through the workspace, not a link: range to the same package', async () => {
    const files = {
      '/home/me/work/repo/pnpm-workspace.yaml': YAML,
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui')
    };
    const deps = webManifest({ '@r/ui': 'link:../../packages/ui' });

    expect(await findWorkspacePackages(fsRuntime(files).rt, CWD, deps)).toEqual([]);
    const withGit = await findWorkspacePackages(fsRuntime({ ...files, '/home/me/work/repo/.git': '' }).rt, CWD, deps);
    expect(withGit.map((p) => p.dir)).toEqual(['../../packages/ui']);
  });

  it('follows no package whose name two workspace directories share', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': YAML,
      '/home/me/work/repo/packages/a/package.json': pkg('@r/dup'),
      '/home/me/work/repo/packages/b/package.json': pkg('@r/dup'),
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui')
    });
    const found = await findWorkspacePackages(
      rt,
      CWD,
      webManifest({ '@r/dup': 'workspace:*', '@r/ui': 'workspace:*' })
    );

    expect(found.map((p) => p.name)).toEqual(['@r/ui']);
  });

  it('skips a workspace manifest it cannot read', async () => {
    const { rt } = fsRuntime(
      {
        '/home/me/work/repo/.git': '',
        '/home/me/work/repo/pnpm-workspace.yaml': YAML,
        '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui'),
        '/home/me/work/repo/packages/bad/package.json': pkg('@r/bad')
      },
      { unreadable: ['/home/me/work/repo/packages/bad/package.json'] }
    );
    const found = await findWorkspacePackages(
      rt,
      CWD,
      webManifest({ '@r/ui': 'workspace:*', '@r/bad': 'workspace:*' })
    );

    expect(found.map((p) => p.name)).toEqual(['@r/ui']);
  });

  it('skips a workspace manifest that is not JSON or names no package', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': YAML,
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui'),
      '/home/me/work/repo/packages/broken/package.json': '{ not json',
      '/home/me/work/repo/packages/nameless/package.json': json({ version: '1.0.0' }),
      '/home/me/work/repo/packages/numbered/package.json': json({ name: 7 })
    });
    const found = await findWorkspacePackages(rt, CWD, webManifest({ '@r/ui': 'workspace:*' }));

    expect(found.map((p) => p.name)).toEqual(['@r/ui']);
  });

  it('does not read a workspace file that does not exist', async () => {
    const { rt, probes } = fsRuntime({
      '/home/me/work/repo/.git': '',
      '/home/me/work/repo/pnpm-workspace.yaml': YAML,
      '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui')
    });
    await findWorkspacePackages(rt, CWD, webManifest({ '@r/ui': 'workspace:*' }));

    expect(probes.reads.map((p) => posix.normalize(p)).sort()).toEqual([
      '/home/me/work/repo/packages/ui/package.json',
      '/home/me/work/repo/pnpm-workspace.yaml'
    ]);
  });

  it('survives a workspace definition it cannot read', async () => {
    const { rt } = fsRuntime(
      {
        '/home/me/work/repo/.git': '',
        '/home/me/work/repo/pnpm-workspace.yaml': YAML,
        '/home/me/work/repo/packages/ui/package.json': pkg('@r/ui')
      },
      { unreadable: ['/home/me/work/repo/pnpm-workspace.yaml'] }
    );

    expect(await findWorkspacePackages(rt, CWD, webManifest({ '@r/ui': 'workspace:*' }))).toEqual([]);
  });

  describe('link: and file: paths', () => {
    const manifestAt = (dir: string) => ({ [`${dir}/package.json`]: pkg('@r/linked') });
    const link = (range: string, files: Record<string, string>) =>
      findWorkspacePackages(
        fsRuntime({ '/home/me/work/repo/.git': '', ...files }).rt,
        CWD,
        webManifest({ '@r/linked': range })
      );

    it('reads a path below the repository, spelled with ., empty and .. segments', async () => {
      const found = await link(
        'link:./../../packages//./x/../linked/',
        manifestAt('/home/me/work/repo/packages/linked')
      );

      expect(found.map((p) => p.dir)).toEqual(['../../packages/linked']);
    });

    it('reads a file: path and a path written with backslashes', async () => {
      const files = manifestAt('/home/me/work/repo/packages/linked');

      expect((await link('file:../../packages/linked', files)).map((p) => p.dir)).toEqual(['../../packages/linked']);
      expect((await link('link:..\\..\\packages\\linked', files)).map((p) => p.dir)).toEqual(['../../packages/linked']);
    });

    it('reads a path below the app', async () => {
      const found = await link('link:vendor/linked', manifestAt('/home/me/work/repo/apps/web/vendor/linked'));

      expect(found.map((p) => p.dir)).toEqual(['vendor/linked']);
      expect(found[0]!.manifest).toBe(pkg('@r/linked'));
    });

    it('reads nothing for a path that is absolute, a drive path, or the app itself', async () => {
      const files = {
        ...manifestAt('/home/me/work/repo/apps/web/abs/linked'),
        ...manifestAt('/home/me/work/repo/apps/web/C:/linked'),
        '/home/me/work/repo/apps/web/package.json': pkg('web')
      };

      expect(await link('link:/abs/linked', files)).toEqual([]);
      expect(await link('link:C:/linked', files)).toEqual([]);
      expect(await link('link:C:\\linked', files)).toEqual([]);
      expect(await link('link:.', files)).toEqual([]);
      expect(await link('link:', files)).toEqual([]);
    });

    it('reads a path with a segment that only looks like a drive letter', async () => {
      const found = await link('link:../c:/linked', manifestAt('/home/me/work/repo/apps/c:/linked'));

      expect(found.map((p) => p.dir)).toEqual(['../c:/linked']);
    });

    it('reads nothing for a range that only contains a link: or file: path', async () => {
      const files = manifestAt('/home/me/work/repo/packages/linked');

      expect(await link('npm:other@link:../../packages/linked', files)).toEqual([]);
      expect(await link('link:../../packages/linked\nrest', files)).toEqual([]);
      expect(await link('workspace:*link:../../packages/linked', files)).toEqual([]);
    });

    it('reads nothing when the path has no package.json', async () => {
      expect(await link('link:../../packages/linked', {})).toEqual([]);
    });
  });

  it('does not look beyond the app for a link: path when the app is the repository', async () => {
    const files = {
      '/home/me/work/repo/apps/web/.git': '',
      '/home/me/work/repo/apps/linked/package.json': pkg('@r/linked')
    };
    const found = await findWorkspacePackages(fsRuntime(files).rt, CWD, webManifest({ '@r/linked': 'link:../linked' }));

    expect(found).toEqual([]);
  });

  describe('the search for the repository', () => {
    it('stops at the filesystem root, probing each directory once', async () => {
      const { rt, probes } = fsRuntime({});
      await findWorkspacePackages(rt, '/a/b', webManifest({ '@r/ui': 'workspace:*' }));

      expect(probes.exists.filter((p) => p.endsWith('/.git')).map((p) => posix.normalize(p))).toEqual([
        '/a/b/.git',
        '/a/.git',
        '/.git'
      ]);
    });

    it('gives up after a bounded number of ancestors when the runtime never reaches a fixed point', async () => {
      const { rt, probes } = fsRuntime({}, { plainJoin: true });
      await findWorkspacePackages(rt, '/a/b', webManifest({ '@r/ui': 'workspace:*' }));

      const walked = probes.exists.filter((p) => p.endsWith('/.git')).length;
      expect(walked).toBeGreaterThan(3);
      expect(walked).toBeLessThan(100);
    });

    it('costs an app that declares no local package no lookups', async () => {
      const { rt, probes } = fsRuntime({ '/home/me/work/repo/.git': '' });
      expect(await findWorkspacePackages(rt, CWD, webManifest({ svelte: '^5.0.0' }))).toEqual([]);
      expect(await findWorkspacePackages(rt, CWD, undefined)).toEqual([]);

      expect(probes).toEqual({ exists: [], reads: [] });
    });
  });
});

describe('findInstalledPackages', () => {
  const CWD = '/home/me/work/repo/apps/web';
  const NODE_MODULES = (root: string, name: string) => ({ [`${root}/node_modules/${name}/package.json`]: pkg(name) });

  it('reads the app own node_modules first, then those above it up to the repository', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      ...NODE_MODULES('/home/me/work/repo/apps/web', 'near'),
      ...NODE_MODULES('/home/me/work/repo/apps/web', 'both'),
      ...NODE_MODULES('/home/me/work/repo', 'both'),
      ...NODE_MODULES('/home/me/work/repo', 'far')
    });
    const found = await findInstalledPackages(rt, CWD, webManifest({ near: '^1.0.0', both: '^1.0.0', far: '^1.0.0' }));

    expect(found.map((p) => [p.name, p.dir])).toEqual([
      ['near', 'node_modules/near'],
      ['both', 'node_modules/both'],
      ['far', '../../node_modules/far']
    ]);
    expect(found[2]!.manifest).toBe(pkg('far'));
  });

  it('addresses a package found in the node_modules of the directory beside the app relative to the app', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/apps/.git': '',
      ...NODE_MODULES('/home/me/work/repo/apps', 'shared')
    });
    const found = await findInstalledPackages(rt, CWD, webManifest({ shared: '^1.0.0' }));

    expect(found.map((p) => p.dir)).toEqual(['../node_modules/shared']);
  });

  it('reads only the app own node_modules when no .git marks a repository', async () => {
    const { rt } = fsRuntime({
      ...NODE_MODULES('/home/me/work/repo', 'far'),
      ...NODE_MODULES('/home/me/work/repo/apps/web', 'near')
    });
    const found = await findInstalledPackages(rt, CWD, webManifest({ near: '^1.0.0', far: '^1.0.0' }));

    expect(found.map((p) => p.name)).toEqual(['near']);
  });

  it('does not read above the directory holding .git', async () => {
    const { rt } = fsRuntime({
      '/home/me/work/repo/.git': '',
      ...NODE_MODULES('/home/me/work', 'above')
    });
    const found = await findInstalledPackages(rt, CWD, webManifest({ above: '^1.0.0' }));

    expect(found).toEqual([]);
  });

  it('skips a package whose manifest it cannot read', async () => {
    const { rt } = fsRuntime(
      {
        '/home/me/work/repo/.git': '',
        ...NODE_MODULES('/home/me/work/repo/apps/web', 'locked'),
        ...NODE_MODULES('/home/me/work/repo/apps/web', 'open')
      },
      { unreadable: ['/home/me/work/repo/apps/web/node_modules/locked/package.json'] }
    );
    const found = await findInstalledPackages(rt, CWD, webManifest({ locked: '^1.0.0', open: '^1.0.0' }));

    expect(found.map((p) => p.name)).toEqual(['open']);
  });

  it('stops the search at the filesystem root, probing each directory once', async () => {
    const { rt, probes } = fsRuntime({});
    await findInstalledPackages(rt, '/a/b', webManifest({ dep: '^1.0.0' }));

    expect(probes.exists.filter((p) => p.endsWith('/.git')).map((p) => posix.normalize(p))).toEqual([
      '/a/b/.git',
      '/a/.git',
      '/.git'
    ]);
  });

  it('gives up after a bounded number of ancestors when the runtime never reaches a fixed point', async () => {
    const { rt, probes } = fsRuntime({}, { plainJoin: true });
    await findInstalledPackages(rt, '/a/b', webManifest({ dep: '^1.0.0' }));

    const walked = probes.exists.filter((p) => p.endsWith('/.git')).length;
    expect(walked).toBeGreaterThan(3);
    expect(walked).toBeLessThan(100);
  });

  it('costs an app that declares no registry package no lookups', async () => {
    const { rt, probes } = fsRuntime({ '/home/me/work/repo/.git': '' });
    expect(await findInstalledPackages(rt, CWD, webManifest({ ui: 'workspace:*' }))).toEqual([]);
    expect(await findInstalledPackages(rt, CWD, undefined)).toEqual([]);

    expect(probes).toEqual({ exists: [], reads: [] });
  });
});
