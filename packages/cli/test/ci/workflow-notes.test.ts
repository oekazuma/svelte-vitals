import { describe, it, expect } from 'vitest';
import { appChoiceNote, workflowNotes } from '../../src/ci/notes.js';

function io(files: Record<string, string>) {
  return { cwd: '/proj', readFile: (p: string) => files[p] };
}

const declared = JSON.stringify({ devDependencies: { 'svelte-vitals': '^1.0.0' } });

describe('workflowNotes', () => {
  it('has nothing to say about a workflow that is left in place and does not call the retired action', () => {
    expect(workflowNotes(io({}), 'name: svelte-vitals\n')).toEqual([]);
  });
  it('has nothing to say about a new workflow in a project that declares svelte-vitals', () => {
    expect(workflowNotes(io({ '/proj/package.json': declared }), undefined)).toEqual([]);
  });
  it.each([
    ['0.57.0', 0],
    ['0.57.1', 0],
    ['0.58.0-beta.1', 0],
    ['1.0.0', 0],
    ['0.57.0.next', 0],
    ['0.56.9', 1],
    ['0.9.0', 1]
  ])('svelte-vitals %s in node_modules → %i version note(s)', (version, notes) => {
    const files = {
      '/proj/package.json': declared,
      '/proj/node_modules/svelte-vitals/package.json': JSON.stringify({ version })
    };
    const got = workflowNotes(io(files), undefined);
    expect(got).toHaveLength(notes);
    if (notes) expect(got[0]).toContain(`node_modules has svelte-vitals ${version}`);
  });
  it.each([
    ['settings only', 'catalog:\n  svelte: ^5.63.0\n', 'Add it: pnpm add -D svelte-vitals'],
    ['an empty packages list', 'packages: []\n', 'Add it: pnpm add -D svelte-vitals'],
    ['packages', 'packages:\n  - apps/*\n', 'This is a workspace root.'],
    ['packages over several lines', "packages: [\n  'apps/*'\n]\n", 'This is a workspace root.']
  ])('a pnpm-workspace.yaml with %s', (_, yaml, expected) => {
    const files = { '/proj/pnpm-lock.yaml': '', '/proj/package.json': '{}', '/proj/pnpm-workspace.yaml': yaml };
    const got = workflowNotes(io(files), undefined);
    expect(got).toHaveLength(1);
    expect(got[0]).toContain(expected);
  });
});

describe('appChoiceNote', () => {
  it('yields nothing when the app lookup fails', async () => {
    const note = await appChoiceNote({ ...io({}), discoverApps: () => Promise.reject(new Error('boom')) }, undefined);
    expect(note).toBeUndefined();
  });
  it('yields nothing for a single app', async () => {
    expect(await appChoiceNote({ ...io({}), discoverApps: async () => ['apps/a'] }, undefined)).toBeUndefined();
  });
  it('yields nothing when an app path is given or the root is itself an app', async () => {
    const two = async () => ['apps/a', 'apps/b'];
    expect(await appChoiceNote({ ...io({}), discoverApps: two }, 'apps/a')).toBeUndefined();
    expect(
      await appChoiceNote({ ...io({ '/proj/svelte.config.js': 'x' }), discoverApps: two }, undefined)
    ).toBeUndefined();
  });
});
