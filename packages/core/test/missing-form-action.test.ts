import { describe, it, expect } from 'vitest';
import { correctnessMissingFormAction } from '../src/internal.js';
import { parseComponentFacts } from '../src/component-parse.js';
import { parseKitModuleFacts } from '../src/kit-module-parse.js';
import { defaultProject, defineConfig } from '../src/types.js';

const DIR = 'src/routes/items';
/** `[line, message]` of each finding in a page, with `server` as its `+page.server.ts` (none when undefined). */
async function findings(page: string, server?: string, over: { file?: string; sourceFiles?: string[] | null } = {}) {
  const file = over.file ?? `${DIR}/+page.svelte`;
  const module = `${DIR}/+page.server.ts`;
  const results = await correctnessMissingFormAction.check({
    components: [{ file, ...parseComponentFacts(page, file) }],
    kitModules:
      server === undefined ? [] : [{ file: module, kind: 'server' as const, ...parseKitModuleFacts(server, module) }],
    ...(over.sourceFiles === null
      ? {}
      : { sourceFiles: over.sourceFiles ?? [file, ...(server === undefined ? [] : [module])] }),
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
  return results.filter((r) => r.detection.presence === 'none').map((r) => [r.line, r.message] as const);
}
const count = async (...a: Parameters<typeof findings>) => (await findings(...a)).length;

const form = '<form method="POST" action="?/create"><button>Add</button></form>';
const only = (names: string) => `export const actions = { ${names} };`;

describe('correctness/missing-form-action', () => {
  it('reports a form whose action the page does not have, with the ones it has', async () => {
    expect(await findings(`<h1>Items</h1>\n${form}`, only('update: async () => {}, remove: async () => {}'))).toEqual([
      [2, 'No action named "create" in +page.server.ts, which has update, remove: submitting answers 404']
    ]);
  });

  it('reports a form on a page whose server file has no actions', async () => {
    expect(await findings(form, 'export const load = async () => ({});')).toEqual([
      [1, 'No action named "create": +page.server.ts exports no actions, so submitting answers 405']
    ]);
  });

  it('says 404 for a page whose actions are empty', async () => {
    expect(await findings(form, only(''))).toEqual([
      [1, 'No action named "create": the actions of +page.server.ts are empty, so submitting answers 404']
    ]);
  });

  it('reports a form on a page without a server file', async () => {
    expect(await findings(form)).toEqual([
      [1, 'No action named "create": this page has no +page.server file, so submitting answers 405']
    ]);
  });

  it('reports ?/default, which SvelteKit refuses even when the page has a default action', async () => {
    const page = '<form method="POST" action="?/default"><button>Delete</button></form>';
    const message =
      '"?/default" is refused: SvelteKit reserves that name, and a form without an action attribute posts to the default action';
    expect(await findings(page, only('default: async () => {}'))).toEqual([[1, message]]);
    expect(await findings(page, undefined, { file: 'src/lib/Delete.svelte' })).toEqual([[1, message]]);
  });

  it('reports the formaction of a button in a POST form', async () => {
    const server = only('save: async () => {}');
    expect(await count('<form method="POST"><button formaction="?/drop">Drop</button></form>', server)).toBe(1);
    expect(await count('<form method="POST"><p><input type="submit" formaction="?/drop" /></p></form>', server)).toBe(
      1
    );
    expect(await count('<form method="POST"><button formaction="?/save">Save</button></form>', server)).toBe(0);
    expect(await count('<form><button formaction="?/drop">Drop</button></form>', server)).toBe(0);
    expect(await count('<button form="f" formaction="?/drop">Drop</button>', server)).toBe(0);
  });

  it.each([
    ['formmethod="post"', 1],
    ['type="submit"', 1],
    ['formmethod="GET"', 0],
    ['formmethod={how}', 0],
    ['type="button"', 0],
    ['type="reset"', 0],
    ['type={kind}', 0],
    ['form="other"', 0],
    ['{...rest}', 0]
  ])('judges a formaction only where the button posts its form: %s', async (attribute, found) => {
    const page = `<form method="POST"><button ${attribute} formaction="?/drop">Drop</button></form>`;
    expect(await count(page, only('save: async () => {}'))).toBe(found);
  });

  it.each([
    ['type="image"', 1],
    ['type="text"', 0],
    ['', 0]
  ])('judges a formaction of an input that submits: %s', async (attribute, found) => {
    const page = `<form method="POST"><input ${attribute} formaction="?/drop" /></form>`;
    expect(await count(page, only('save: async () => {}'))).toBe(found);
  });

  it('does not take a template binding named enhance for the one of SvelteKit', async () => {
    const page = `<script>\nimport { enhance } from '$app/forms';\n</script>\n{#each adapters as enhance}${form.replace('action=', 'use:enhance action=')}{/each}`;
    expect(await count(page, only('update: async () => {}'))).toBe(0);
  });

  it.each([
    ['enhance', "import { enhance } from '$app/forms';", 'use:enhance'],
    ['a renamed enhance', "import { enhance as kit } from '$app/forms';", 'use:kit'],
    ['a callback', "import { enhance } from '$app/forms';", 'use:enhance={() => async ({ update }) => update()}'],
    [
      'a callback that cancels in one case',
      "import { enhance } from '$app/forms';",
      'use:enhance={({ cancel }) => { if (!ok) { cancel(); return; } busy = true; }}'
    ],
    [
      'a callback of the file',
      "import { enhance } from '$app/forms';\nconst submit = () => { busy = true; };",
      'use:enhance={submit}'
    ],
    [
      'a callback declared as a function',
      "import { enhance } from '$app/forms';\nfunction submit() { busy = true; }",
      'use:enhance={submit}'
    ]
  ])('judges a form with %s', async (_, script, directive) => {
    const page = `<script>\n${script}\n</script>\n${form.replace('action=', `${directive} action=`)}`;
    expect(await count(page, only('update: async () => {}'))).toBe(1);
  });

  it.each([
    ['an action of the app', "import { apiEnhance } from '$lib/forms';", 'use:apiEnhance'],
    ['an enhance of the app', "import { enhance } from '$lib/forms';", 'use:enhance'],
    ['an enhance made in the file', 'const { enhance } = superForm(data.form, { SPA: true });', 'use:enhance'],
    ['an attachment', "import { api } from '$lib/forms';", '{@attach api}'],
    [
      'a callback that always cancels',
      "import { enhance } from '$app/forms';",
      'use:enhance={({ cancel }) => { cancel(); save(); }}'
    ],
    [
      'a callback that always cancels through its argument',
      "import { enhance } from '$app/forms';",
      'use:enhance={(input) => { input.cancel(); save(); }}'
    ],
    [
      'a callback that returns the cancellation',
      "import { enhance } from '$app/forms';",
      'use:enhance={({ cancel }) => { save(); return cancel(); }}'
    ],
    [
      'a callback that cancels through another name',
      "import { enhance } from '$app/forms';",
      'use:enhance={({ cancel: stop }) => { stop(); save(); }}'
    ],
    [
      'an imported callback',
      "import { enhance } from '$app/forms';\nimport { submit } from '$lib/forms';",
      'use:enhance={submit}'
    ],
    ['a made callback', "import { enhance } from '$app/forms';", 'use:enhance={submitTo(url)}']
  ])('leaves a form that may be sent somewhere else alone: %s', async (_, script, directive) => {
    const server = only('update: async () => {}');
    const page = `<script>\n${script}\n</script>\n${form.replace('action=', `${directive} action=`)}`;
    expect(await count(page, server)).toBe(0);
    const button = `<form method="POST" ${directive}><button formaction="?/create">Add</button></form>`;
    expect(await count(`<script>\n${script}\n</script>\n${button}`, server)).toBe(0);
  });

  it('reads the name when the address has more parameters', async () => {
    const server = only('save: async () => {}');
    expect(await count('<form method="post" action="?/create&tab=2"></form>', server)).toBe(1);
    expect(await count('<form method="post" action="?/create&id={id}"></form>', server)).toBe(1);
    expect(await count('<form method="post" action="?/save&id={id}"></form>', server)).toBe(0);
  });

  it.each([
    ['an identifier', only('create: async () => {}')],
    ['a string', only("'create': async () => {}")],
    ['a method', only('async create() {}')],
    ['a shorthand', `const create = async () => {};\n${only('create')}`],
    ['satisfies', 'export const actions = { create: async () => {} } satisfies Actions;'],
    ['a type annotation', 'export const actions: Actions = { create: async () => {} };'],
    ['an alias export', 'const mine = { create: async () => {} };\nexport { mine as actions };']
  ])('finds an action written as %s', async (_, server) => {
    expect(await count(form, server)).toBe(0);
    expect(await count(form.replace('create', 'other'), server)).toBe(1);
  });

  it.each([
    ['a spread', only('...shared, update: async () => {}')],
    ['a computed name', only('[NAME]: async () => {}')],
    ['a call', 'export const actions = createActions();'],
    ['an import', "import { actions } from '$lib/server/actions';\nexport { actions };"],
    ['a re-export', "export { actions } from '$lib/server/actions';"],
    ['a re-export of everything', "export * from '$lib/server/page';"],
    ['a member assigned later', 'export const actions = {};\nactions.create = async () => {};'],
    ['a computed member assigned later', "export const actions = {};\nactions['create'] = async () => {};"],
    ['Object.assign', 'export const actions = {};\nObject.assign(actions, shared);'],
    ['Object.assign on an assertion', 'export const actions = {};\nObject.assign(actions as Actions, shared);'],
    ['Object.assign on a non-null assertion', 'export const actions = {};\nObject.assign(actions!, shared);'],
    ['a destructured member', 'export const actions = {};\n({ create: actions.create } = shared);'],
    ['a new value later', 'export let actions = {};\nactions = shared;']
  ])('stays silent when the actions cannot be listed: %s', async (_, server) => {
    expect(await count(form, server)).toBe(0);
  });

  it.each([
    ['another page', '<form method="POST" action="/login?/create"></form>'],
    ['no action', '<form method="POST"></form>'],
    ['an address without a name', '<form method="POST" action="?create=1"></form>'],
    ['a computed name', '<form method="POST" action="?/{mode}"></form>'],
    ['a name with a computed end', '<form method="POST" action="?/create{suffix}"></form>'],
    ['GET', '<form action="?/create"></form>'],
    ['a computed method', '<form {method} action="?/create"></form>'],
    ['a spread', '<form method="POST" action="?/create" {...rest}></form>'],
    ['a submit handler', '<form method="POST" action="?/create" onsubmit={save}></form>'],
    ['a legacy submit handler', '<form method="POST" action="?/create" on:submit|preventDefault={save}></form>'],
    ['a component', '<Form method="POST" action="?/create" />'],
    ['a component that may build its own address', '<Confirm action="?/default" />']
  ])('leaves %s alone', async (_, page) => {
    expect(await count(page, only('update: async () => {}'))).toBe(0);
  });

  it('judges a page with a layout reset, and neither a layout nor a component', async () => {
    const server = only('update: async () => {}');
    expect(await count(form, server, { file: `${DIR}/+page@.svelte` })).toBe(1);
    expect(await count(form, server, { file: `${DIR}/+page@(app).svelte` })).toBe(1);
    expect(await count(form, server, { file: `${DIR}/+layout.svelte` })).toBe(0);
    expect(await count(form, server, { file: 'src/lib/Form.svelte' })).toBe(0);
  });

  it('stays silent when the server file was not read', async () => {
    expect(await count(form, undefined, { sourceFiles: null })).toBe(0);
    expect(await count(form, undefined, { sourceFiles: [`${DIR}/+page.server.ts`] })).toBe(0);
    expect(await count(form, undefined, { sourceFiles: [`${DIR}/+page.server.mts`] })).toBe(0);
  });

  it('honours a directive above the form', async () => {
    const next = '<!-- svelte-vitals-disable-next-line correctness/missing-form-action -->';
    expect(await count(`${next}\n${form}`, only('update: async () => {}'))).toBe(0);
  });
});
