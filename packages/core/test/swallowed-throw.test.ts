import { describe, it, expect } from 'vitest';
import { correctnessSwallowedThrow } from '../src/internal.js';
import { parseKitModuleFacts } from '../src/kit-module-parse.js';
import { defaultProject, defineConfig } from '../src/types.js';

const KIT = "import { error, fail, isHttpError, isRedirect, redirect } from '@sveltejs/kit';";

/** `[line, function]` of each finding in a server module. */
async function findings(source: string) {
  const file = 'src/routes/+page.server.ts';
  const kitModules = [{ file, kind: 'server' as const, ...parseKitModuleFacts(source, file) }];
  const results = await correctnessSwallowedThrow.check({
    kitModules,
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
  return results
    .filter((r) => r.detection.presence === 'none')
    .map((r) => [r.line, /^(\w+)\(\)/.exec(r.message ?? '')?.[1]] as const);
}
/** Findings of a load whose `try` holds `body` and whose `catch (e)` holds `handler`. */
const inTry = async (body: string, handler: string, param = '(e)') =>
  (await findings(`${KIT} export const load = async () => { try { ${body} } catch ${param} { ${handler} } };`)).length;

describe('correctness/swallowed-throw', () => {
  it('reports a redirect or an error the catch around it takes', async () => {
    const source = `${KIT}
      export const load = async ({ locals }) => {
        try {
          if (!locals.user) redirect(303, '/login');
          if (!locals.ok) throw error(403, 'No');
          if (locals.old) return redirect(301, '/new');
        } catch (e) {
          console.error(e);
        }
      };`;
    expect(await findings(source)).toEqual([
      [4, 'redirect'],
      [5, 'error'],
      [6, 'redirect']
    ]);
  });

  it('reads actions, endpoints and an import under another name', async () => {
    expect(
      await findings(`import { redirect as go } from '@sveltejs/kit';
        export const actions = { default: async () => { try { go(303, '/a'); } catch { return { ok: false }; } } };
        export async function GET() { try { throw go(303, '/b'); } catch { return new Response(); } }`)
    ).toEqual([
      [2, 'redirect'],
      [3, 'redirect']
    ]);
  });

  it('leaves out a redirect of another module and a name declared nearer', async () => {
    expect(await findings("import { redirect } from './nav'; try { redirect(303, '/a'); } catch {}")).toEqual([]);
    expect(await inTry("const redirect = (s, p) => p; redirect(303, '/a');", '')).toBe(0);
    expect(await inTry('const { error } = await get(); error(400);', '')).toBe(0);
  });

  it('leaves out a call outside the try block', async () => {
    expect(await inTry('await save();', "redirect(303, '/a');")).toBe(0);
    expect(
      await findings(`${KIT} export const load = () => { try { a(); } finally { redirect(303, '/'); } };`)
    ).toEqual([]);
    expect(
      await findings(`${KIT} export const load = () => { try { redirect(303, '/'); } finally { a(); } };`)
    ).toEqual([]);
  });

  it('leaves out a call in a function declared in the try', async () => {
    expect(await inTry("const go = () => redirect(303, '/a'); return { go };", '')).toBe(0);
  });

  it('reports a catch that only reads what went wrong', async () => {
    const go = "redirect(303, '/a');";
    expect(await inTry(go, '', '')).toBe(1);
    expect(await inTry(go, 'return fail(500, { message: e.message });')).toBe(1);
    expect(await inTry(go, 'return fail(500, { message: (e as Error)?.message });')).toBe(1);
    expect(await inTry(go, "return fail(500, { message: e instanceof Error ? e.message : 'x' });")).toBe(1);
    expect(await inTry(go, "logger.error({ err: e }, 'failed'); return { ok: false };")).toBe(1);
    expect(await inTry(go, 'Sentry.captureException(e); return fail(500);')).toBe(1);
    expect(await inTry(go, 'const text = `${e}` + String(e) + JSON.stringify(e); return { text };')).toBe(1);
    expect(await inTry(go, 'return { message };', '({ message })')).toBe(1);
  });

  it('reports a catch that throws something else', async () => {
    expect(await inTry("redirect(303, '/a');", "throw error(500, 'Failed');")).toBe(1);
    expect(await inTry("redirect(303, '/a');", "throw new Error('Failed');")).toBe(1);
    expect(await inTry("error(401, 'Sign in');", "return error(500, 'Failed');")).toBe(1);
  });

  it('leaves out a catch that passes the throw on or may do so', async () => {
    const go = "redirect(303, '/a');";
    expect(await inTry(go, 'throw e;')).toBe(0);
    expect(await inTry(go, 'if (isRedirect(e)) throw e; return fail(500);')).toBe(0);
    expect(await inTry(go, 'if (e instanceof Redirect) return e; return fail(500);')).toBe(0);
    expect(await inTry(go, "if (e.status === 303) return; return fail(500, { message: 'x' });")).toBe(0);
    expect(await inTry(go, "if ('location' in e) return; return fail(500);")).toBe(0);
    expect(await inTry(go, 'return fail(status);', '({ status })')).toBe(0);
    expect(await inTry(go, 'return fail(code);', "({ 'status': code })")).toBe(0);
    expect(await inTry(go, 'return fail(code);', "({ ['status']: code })")).toBe(0);
    expect(await inTry(go, 'failure = e;')).toBe(0);
    expect(await inTry(go, 'return actionError(e);')).toBe(0);
    expect(await inTry(go, 'rethrow(e);')).toBe(0);
    expect(await inTry(go, 'errors.rethrow(e); return fail(500);')).toBe(0);
    expect(await inTry(go, 'return handlers.toFailure(e);')).toBe(0);
  });

  it('leaves out a catch with the same outcome', async () => {
    expect(await inTry("redirect(302, '/');", "redirect(303, '/');")).toBe(0);
    expect(await inTry("error(404, 'No such post');", "console.error(e); throw error(404, 'Not found');")).toBe(0);
    expect(await inTry("redirect(302, '/');", 'redirect(302, "/");')).toBe(0);
    expect(await inTry("redirect(302, '/');", 'redirect(302, `/`);')).toBe(0);
    expect(await inTry('error(404);', 'if (e.code) error(404); else { console.error(e); throw error(404); }')).toBe(0);
    expect(await inTry('error(404);', 'if (e.code) error(404); else return { post: null };')).toBe(1);
    expect(await inTry('error(404);', 'if (e.code) error(404);')).toBe(1);
    expect(await inTry("redirect(302, '/');", "redirect(302, '/?failed');")).toBe(1);
    expect(await inTry("error(404, 'Not found');", "if (e.code === 'P2025') error(404); error(500);")).toBe(1);
  });

  it('compares outcomes held in a variable', async () => {
    const load = async (body: string) => (await findings(`${KIT} export const load = async () => { ${body} };`)).length;
    expect(await load("const to = '/a'; try { redirect(303, to); } catch { redirect(303, to); }")).toBe(0);
    expect(
      await load("const to = '/a'; try { redirect(303, to); } catch { const to = '/b'; redirect(303, to); }")
    ).toBe(1);
    expect(
      await load("const to = '/a'; try { const to = '/b'; redirect(303, to); } catch { redirect(303, to); }")
    ).toBe(1);
    expect(await load("let to = '/a'; try { redirect(303, to); } catch { to = '/b'; redirect(303, to); }")).toBe(1);
    expect(
      await load(
        "const to = '/a'; try { const to = '/b'; try { go(); } catch { redirect(303, to); } } catch { redirect(303, to); }"
      )
    ).toBe(1);
  });

  it('compares outcomes read from an object', async () => {
    const load = async (body: string) =>
      (await findings(`${KIT} export const load = async ({ url }) => { const to = { at: '/a' }; ${body} };`)).length;
    expect(await load('try { redirect(303, to.at); } catch { redirect(303, to.at); }')).toBe(0);
    expect(await load("try { redirect(303, to.at); } catch { to.at = '/b'; redirect(303, to.at); }")).toBe(1);
    expect(
      await load("try { redirect(303, url); } catch { url.searchParams.set('e', '1'); redirect(303, url); }")
    ).toBe(1);
    expect(await load('try { redirect(303, to.at); } catch ({ message: to }) { redirect(303, to.at); }')).toBe(1);
  });

  it('reports a catch that replaces the throw on one path', async () => {
    expect(await inTry('error(404);', "if (abort) throw new Error('Failed'); error(404);")).toBe(1);
    expect(
      await inTry('error(404);', "if (abort) throw new Error('Failed'); if (flag) error(404); else error(404);")
    ).toBe(1);
    expect(await inTry('error(404);', 'if (abort) throw error(404); error(404);')).toBe(0);
  });

  it('leaves out a server error, which the catch handles like any other failure', async () => {
    expect(await inTry("error(500, 'Could not load');", 'return { items: [] };')).toBe(0);
    expect(await inTry("throw error(503, 'Busy');", "error(500, 'Failed');")).toBe(0);
    expect(await inTry("error(res.status, 'No');", "error(500, 'Failed');")).toBe(1);
    expect(await inTry("error(499, 'No');", 'return { items: [] };')).toBe(1);
  });

  it('reads the nearest catch of nested tries', async () => {
    const outer = (inner: string) => inTry(inner, 'return fail(500);');
    expect(await outer("try { redirect(303, '/a'); } catch (inner) { throw inner; }")).toBe(0);
    expect(await outer("try { redirect(303, '/a'); } finally { close(); }")).toBe(1);
    expect(await outer("try { await save(); } catch { redirect(303, '/a'); }")).toBe(1);
    expect(await outer("try { redirect(303, '/a'); } catch { return; }")).toBe(1);
  });
});
