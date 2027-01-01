import { describe, it, expect } from 'vitest';
import { correctnessMisusedFail } from '../src/internal.js';
import { parseKitModuleFacts } from '../src/kit-module-parse.js';
import { defaultProject, defineConfig } from '../src/types.js';

const KIT = "import { error, fail } from '@sveltejs/kit';";

/** `[line, message]` of each finding in a server module. */
async function findings(source: string, file = 'src/routes/+page.server.ts') {
  const results = await correctnessMisusedFail.check({
    kitModules: [{ file, kind: 'server', ...parseKitModuleFacts(source, file) }],
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
  return results.filter((r) => r.detection.presence === 'none').map((r) => [r.line, r.message ?? ''] as const);
}
const inAction = (body: string) =>
  findings(`${KIT} export const actions = { save: async ({ locals }) => { ${body} } };`);
const inLoad = (body: string) => findings(`${KIT} export const load = async ({ locals }) => { ${body} };`);

describe('correctness/misused-fail', () => {
  it('reports a fail() an action does not return', async () => {
    const found = await findings(`${KIT}
      export const actions = {
        remove: async ({ locals }) => {
          if (!locals.user) fail(403);
          if (!locals.ok) {
            fail(400, { message: 'No' });
          }
          await remove();
        }
      };`);
    expect(found.map(([line]) => line)).toEqual([4, 6]);
    expect(found[0]![1]).toContain('return it from the action');
  });

  it('reads both arms of a conditional and the right side of a logical expression', async () => {
    expect(await inAction('locals.user ? save() : fail(403);')).toHaveLength(1);
    expect(await inAction('locals.user || fail(403);')).toHaveLength(1);
  });

  it('reports a thrown fail()', async () => {
    const [found] = await inAction('throw fail(400);');
    expect(found![1]).toContain('500');
    expect(found![1]).toContain('return it from the action');
  });

  it('leaves a fail() thrown inside a try to its catch', async () => {
    expect(await inAction('try { await tx(() => { throw fail(400); }); } catch (e) { return e; }')).toEqual([]);
    expect(await inAction('try { throw fail(400); } finally { close(); }')).toHaveLength(1);
  });

  it('reports a fail() returned from load', async () => {
    for (const body of ['if (!locals.user) return fail(404);', 'return locals.user ? { ok: true } : fail(404);']) {
      const [found] = await inLoad(body);
      expect(found![1]).toContain('use error()');
    }
    expect(await findings(`${KIT} export const load = () => fail(404);`)).toHaveLength(1);
  });

  it('does not promise a 500 error for a fail() returned from load, since a universal one only loses the status', async () => {
    for (const file of ['src/routes/+page.ts', 'src/routes/+page.server.ts']) {
      const [found] = await findings(`${KIT} export const load = () => fail(404);`, file);
      expect(found![1]).toContain('it does not answer with this status');
    }
  });

  it('points to error() outside a form action', async () => {
    const del = `${KIT} export async function DELETE({ locals }) { if (!locals.user) fail(403); return new Response(); }`;
    const messages = [
      ...(await findings(del, 'src/routes/api/+server.ts')),
      ...(await inLoad('if (!locals.user) fail(404);')),
      ...(await inLoad('if (!locals.user) throw fail(404);'))
    ].map(([, message]) => message);
    expect(messages).toHaveLength(3);
    for (const message of messages) expect(message).toContain('use error()');
  });

  it('accepts a fail() an action or a helper returns', async () => {
    expect(await inAction('if (!locals.user) return fail(403); return locals.ok ? { ok: true } : fail(400);')).toEqual(
      []
    );
    expect(await findings(`${KIT} const no = () => fail(403); function bad() { return fail(400); }`)).toEqual([]);
    expect(await inLoad('const check = () => { return fail(400); }; return { ok: !check() };')).toEqual([]);
  });

  it('leaves out a fail() of another module and a name declared nearer', async () => {
    expect(await findings("import { fail } from './test'; fail('no');")).toEqual([]);
    expect(await inAction("const fail = (m) => console.error(m); fail('no');")).toEqual([]);
  });

  it('offers error() too where a load it cannot resolve may be running', async () => {
    const wrapped = `${KIT} export const load = guard(async () => { if (!ok()) fail(404); return {}; });`;
    const helper = `${KIT} async function item(id) { if (!id) throw fail(404); } export const load = ({ params }) => item(params.id);`;
    for (const source of [wrapped, helper]) {
      const [found] = await findings(source);
      expect(found![1]).toContain('or use error()');
    }
  });

  it('reads the fail() that Superforms wraps', async () => {
    expect(
      await findings(`import { fail } from 'sveltekit-superforms'; export const load = () => { return fail(404); };`)
    ).toHaveLength(1);
  });

  it('follows an import under another name', async () => {
    expect(
      await findings(`import { fail as no } from '@sveltejs/kit'; export const actions = { a: () => { no(400); } };`)
    ).toHaveLength(1);
  });
});
