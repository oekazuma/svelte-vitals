import { describe, it, expect } from 'vitest';
import {
  parseKitModuleFacts,
  parseClientExports,
  parseFalseExports,
  parseInMemoryExports,
  resolveRunesModuleSpecifier,
  resolveRepoLocalPath
} from '../src/kit-module-parse.js';
import type { KitAlias } from '../src/types.js';

const facts = (src: string, file = 'src/routes/+page.server.ts') => parseKitModuleFacts(src, file);

describe('parseKitModuleFacts — module-scope reassignments (security/server-module-state)', () => {
  it('flags the docs NEVER example: module let assigned from an action', () => {
    const src = [
      'let user;',
      'export function load() {',
      '  return { user };',
      '}',
      'export const actions = {',
      '  default: async ({ request }) => {',
      '    const data = await request.formData();',
      '    user = { name: data.get("name") };',
      '  }',
      '};'
    ].join('\n');
    expect(facts(src).moduleStateReassignments).toEqual([{ name: 'user', line: 8, inHandler: true }]);
  });
  it('flags compound and ??= reassignment and ++ from a load handler', () => {
    const src =
      'let hits = 0;\nlet cached;\nexport const load = async () => {\n  hits++;\n  cached ??= await fetch("/x");\n};';
    expect(facts(src).moduleStateReassignments).toEqual([
      { name: 'hits', line: 4, inHandler: true },
      { name: 'cached', line: 5, inHandler: true }
    ]);
  });
  it('does not flag a reassignment only the browser reaches', () => {
    const src = [
      "import { browser } from '$app/environment';",
      'let pathname = "";',
      'export const load = async ({ url }) => {',
      '  if (browser) {',
      '    pathname = url.pathname;',
      '  } else pathname = "/";',
      '};'
    ].join('\n');
    expect(facts(src, 'src/routes/+layout.ts').moduleStateReassignments).toEqual([
      { name: 'pathname', line: 6, inHandler: true }
    ]);
  });
  it('flags a reassignment in the value a switch tests, whose cases declare the same name', () => {
    const facts = parseKitModuleFacts(
      'let last;\nexport function load() {\n  switch ((last = 1)) { default: const last = 0; }\n}',
      'src/routes/+page.server.ts'
    );
    expect(facts.moduleStateReassignments).toEqual([{ name: 'last', line: 3, inHandler: true }]);
  });

  it('flags a helper-function reassignment as inHandler: false', () => {
    const src = 'let last;\nfunction remember(v) {\n  last = v;\n}\nexport function load() {\n  remember(1);\n}';
    expect(facts(src).moduleStateReassignments).toEqual([{ name: 'last', line: 3, inHandler: false }]);
  });
  it('does not flag top-level initialisation, const mutation, or shadowed locals', () => {
    const src = [
      'let config = null;',
      'config = { ready: true };',
      'const cache = new Map();',
      'export function load() {',
      '  cache.set("k", 1);',
      '  let config = 2;',
      '  config = 3;',
      '}'
    ].join('\n');
    expect(facts(src).moduleStateReassignments).toEqual([]);
  });
  it('identifies actions members and HTTP-method handlers (satisfies unwrapped)', () => {
    const src = 'let n = 0;\nexport const GET = (() => {\n  n = 1;\n}) satisfies RequestHandler;';
    expect(facts(src, 'src/routes/api/+server.ts').moduleStateReassignments).toEqual([
      { name: 'n', line: 3, inHandler: true }
    ]);
  });
  it('identifies a hooks.server handle handler', () => {
    const src =
      'let lastPath;\nexport const handle = async ({ event, resolve }) => {\n  lastPath = event.url.pathname;\n  return resolve(event);\n};';
    expect(facts(src, 'src/hooks.server.ts').moduleStateReassignments).toEqual([
      { name: 'lastPath', line: 3, inHandler: true }
    ]);
  });
  it('collects suppressions against unwrapped line numbers', () => {
    const src =
      'let user;\nexport function load() {\n  // svelte-vitals-disable-next-line security/server-module-state\n  user = 1;\n}';
    const f = facts(src);
    expect(f.moduleStateReassignments).toEqual([{ name: 'user', line: 4, inHandler: true }]);
    expect(f.suppressions).toEqual([{ line: 4, ruleIds: ['security/server-module-state'] }]);
  });
  it("does not flag assignments inside SvelteKit's init startup hook", () => {
    const src =
      'let db;\nexport async function init() {\n  db = await connect();\n}\nexport const handle = async ({ event, resolve }) => resolve(event);';
    expect(facts(src, 'src/hooks.server.ts').moduleStateReassignments).toEqual([]);
  });
  it('flags a module let a for…of or for…in reassigns, but not a loop variable declared in the loop', () => {
    const src = [
      'let last;',
      'let key;',
      'export function load({ rows }) {',
      '  for (last of rows) {}',
      '  for ({ key } of rows) {}',
      '  for (key in rows) {}',
      '  for (let last of rows) {}',
      '}'
    ].join('\n');
    expect(facts(src).moduleStateReassignments).toEqual([
      { name: 'last', line: 4, inHandler: true },
      { name: 'key', line: 5, inHandler: true },
      { name: 'key', line: 6, inHandler: true }
    ]);
  });
  it('reads a static block and a static field of a top-level class as module evaluation, and an instance field, a method and a class a function builds as a function body', () => {
    const src = [
      'let instances = 0;',
      'let seeded = 0;',
      'let built = 0;',
      'let calls = 0;',
      'class Counter {',
      '  static first = seeded++;',
      '  static {',
      '    instances++;',
      '  }',
      '  id = built++;',
      '  bump() {',
      '    calls++;',
      '  }',
      '}',
      'function make() {',
      '  return class {',
      '    static {',
      '      instances++;',
      '    }',
      '  };',
      '}'
    ].join('\n');
    expect(facts(src).moduleStateReassignments).toEqual([
      { name: 'built', line: 10, inHandler: false },
      { name: 'calls', line: 12, inHandler: false },
      { name: 'instances', line: 18, inHandler: false }
    ]);
  });
  it('does not flag a let a static block declares under the name of a module let', () => {
    const src = [
      'let n = 0;',
      'function make() {',
      '  return class {',
      '    static {',
      '      let n = 1;',
      '      n = 2;',
      '    }',
      '  };',
      '}'
    ].join('\n');
    expect(facts(src).moduleStateReassignments).toEqual([]);
  });
  it('resolves separate-statement alias exports to handlers', () => {
    const src = 'let user;\nconst load = async () => {\n  user = 1;\n};\nexport { load };';
    expect(facts(src).moduleStateReassignments).toEqual([{ name: 'user', line: 3, inHandler: true }]);
  });
  it('resolves an alias-exported actions object', () => {
    const src = 'let user;\nconst actions = {\n  default: async () => {\n    user = 1;\n  }\n};\nexport { actions };';
    expect(facts(src).moduleStateReassignments).toEqual([{ name: 'user', line: 4, inHandler: true }]);
  });
  it('applies the init exemption to an alias-exported init hook', () => {
    const src = 'let db;\nasync function init() {\n  db = 1;\n}\nexport { init };';
    expect(facts(src, 'src/hooks.server.ts').moduleStateReassignments).toEqual([]);
  });
  it('leaves cross-file re-exports unresolved (conservative)', () => {
    const src = "let n;\nexport { load } from './shared.js';\nfunction helper() {\n  n = 1;\n}";
    expect(facts(src).moduleStateReassignments).toEqual([{ name: 'n', line: 4, inHandler: false }]);
  });
  it('ignores type-only alias exports', () => {
    const src =
      'let user;\ntype load = () => void;\nconst load = async () => {\n  user = 1;\n};\nexport type { load };';
    expect(facts(src).moduleStateReassignments).toEqual([{ name: 'user', line: 4, inHandler: false }]);
  });
});

describe('parseKitModuleFacts — a handle composed with sequence', () => {
  const SEQUENCE = "import { sequence } from '@sveltejs/kit/hooks';\n";
  const hookRefs = (src: string) => facts(src, 'src/hooks.server.ts').browserGlobalRefs;

  it('reads a function literal passed to sequence as a handler', () => {
    expect(
      hookRefs(
        `${SEQUENCE}export const handle: Handle = sequence(\n  async ({ event, resolve }) => {\n    document.title;\n    return resolve(event);\n  },\n  function (input) {\n    return window.x;\n  }\n);`
      )
    ).toEqual([
      { name: 'document', line: 4, inHandler: true },
      { name: 'window', line: 8, inHandler: true }
    ]);
  });
  it('reads the same-file functions passed to sequence by name as handlers', () => {
    expect(
      hookRefs(
        `${SEQUENCE}const a: Handle = (async () => {\n  document.title;\n}) satisfies Handle;\nfunction b() {\n  window.x;\n}\nconst c = function () {\n  history.back();\n};\nexport const handle = sequence(a, b as Handle, c) satisfies Handle;`
      )
    ).toEqual([
      { name: 'document', line: 3, inHandler: true },
      { name: 'window', line: 6, inHandler: true },
      { name: 'history', line: 9, inHandler: true }
    ]);
  });
  it('reads them through an alias export and a renamed sequence import', () => {
    expect(
      hookRefs(
        "import { sequence as chain } from '@sveltejs/kit/hooks';\nconst a = () => {\n  document.title;\n};\nconst hooks = chain(a);\nexport { hooks as handle };"
      )
    ).toEqual([{ name: 'document', line: 3, inHandler: true }]);
  });
  it('reads the functions of a nested sequence, inline or by name, and stops at a cycle', () => {
    expect(
      hookRefs(
        `${SEQUENCE}const a = () => {\n  document.title;\n};\nconst b = () => {\n  window.x;\n};\nconst inner = sequence(b, outer);\nconst outer = sequence(sequence(a), inner);\nexport { outer as handle };`
      )
    ).toEqual([
      { name: 'document', line: 3, inHandler: true },
      { name: 'window', line: 6, inHandler: true }
    ]);
  });
  it('reports a write in a sequence function as a handler write', () => {
    const f = facts(
      `${SEQUENCE}import { user } from '$lib/user';\nlet last;\nconst a = ({ event }) => {\n  last = event;\n  user.name = event;\n};\nexport const handle = sequence(a);`,
      'src/hooks.server.ts'
    );
    expect(f.moduleStateReassignments).toEqual([{ name: 'last', line: 5, inHandler: true }]);
    expect(f.importedStateWrites).toEqual([{ name: 'user', line: 6, via: 'assignment' }]);
    expect(f.importedStateWritesOutsideHandlers).toEqual([]);
  });
  it('scans a function passed to sequence that is also the init hook once, as a handler', () => {
    expect(
      hookRefs(`${SEQUENCE}export function init() {\n  document.title;\n}\nexport const handle = sequence(init, init);`)
    ).toEqual([{ name: 'document', line: 3, inHandler: true }]);
  });
  it('does not read the functions of a sequence that is not from @sveltejs/kit/hooks', () => {
    const body = 'const a = () => {\n  document.title;\n};\nexport const handle = sequence(a);';
    expect(hookRefs(`import { sequence } from './sequence';\n${body}`)).toEqual([]);
    expect(hookRefs(`import type { sequence } from '@sveltejs/kit/hooks';\n${body}`)).toEqual([]);
    expect(hookRefs(`import { other as sequence } from '@sveltejs/kit/hooks';\n${body}`)).toEqual([]);
    expect(hookRefs(body)).toEqual([]);
  });
  it('does not read an argument that is imported or the result of another call, or a sequence under another name', () => {
    expect(
      hookRefs(
        `${SEQUENCE}import { auth } from './auth';\nexport const handle = sequence(auth, missing, wrap(() => {\n  document.title;\n}), ...[], a.b);`
      )
    ).toEqual([]);
    expect(
      hookRefs(
        `${SEQUENCE}const a = () => {\n  document.title;\n};\nconst unused = sequence(a);\nexport const other = sequence(a);\nexport const handleError = sequence(a);`
      )
    ).toEqual([]);
  });
});

describe('parseKitModuleFacts — a handler exported as a name of the same file', () => {
  const SEQUENCE = "import { sequence } from '@sveltejs/kit/hooks';\n";
  const refs = (src: string, file = 'src/routes/api/+server.ts') => facts(src, file).browserGlobalRefs;

  it('reads the function a handler name is bound to, once for several handlers', () => {
    expect(refs('function h() {\n  document.title;\n}\nexport const GET = h;\nexport const POST = h;')).toEqual([
      { name: 'document', line: 2, inHandler: true }
    ]);
    expect(
      refs(
        'const authHandle: Handle = async ({ event, resolve }) => {\n  window.x;\n  return resolve(event);\n};\nexport const handle = authHandle satisfies Handle;',
        'src/hooks.server.ts'
      )
    ).toEqual([{ name: 'window', line: 2, inHandler: true }]);
  });
  it('follows a name bound to another name, through an alias export too, and stops at a cycle', () => {
    expect(refs('const a = () => {\n  document.title;\n};\nconst b = a as Load;\nexport { b as load };')).toEqual([
      { name: 'document', line: 2, inHandler: true }
    ]);
    expect(refs('const c = d;\nconst d = c;\nexport const GET = c;')).toEqual([]);
  });
  it('reads a handle bound to a sequence call and a sequence argument bound to another name', () => {
    expect(
      refs(
        `${SEQUENCE}const a = () => {\n  document.title;\n};\nconst b = a;\nconst hooks = sequence(b);\nexport const handle = hooks;`,
        'src/hooks.server.ts'
      )
    ).toEqual([{ name: 'document', line: 3, inHandler: true }]);
  });
  it('reads the actions object and the init hook a name is bound to', () => {
    const actions =
      'let n;\nconst acts = {\n  default: async () => {\n    n = 1;\n  }\n};\nexport const actions = acts;';
    expect(facts(actions).moduleStateReassignments).toEqual([{ name: 'n', line: 4, inHandler: true }]);
    const init = 'let db;\nconst start = async () => {\n  db = 1;\n};\nexport const init = start;';
    expect(facts(init, 'src/hooks.server.ts').moduleStateReassignments).toEqual([]);
    expect(
      refs('const start = () => {\n  document.title;\n};\nexport const init = start;', 'src/hooks.server.ts')
    ).toEqual([{ name: 'document', line: 2, inHandler: false, inInit: true }]);
  });
  it('reads an action given by a name of the same file, shorthand included', () => {
    const src =
      'let n;\nconst save = async () => {\n  n = 1;\n};\nconst load = save;\nexport const actions = { default: save, load };';
    expect(facts(src).moduleStateReassignments).toEqual([{ name: 'n', line: 3, inHandler: true }]);
  });
  it('reports a lifecycle call in the function a handler name is bound to as a handler call', () => {
    expect(
      facts("import { getContext } from 'svelte';\nconst h = () => {\n  getContext('x');\n};\nexport const GET = h;")
        .lifecycleCalls
    ).toEqual([{ name: 'getContext', line: 3, inHandler: true }]);
  });
  it('reports a write in the function a handler name is bound to as a handler write', () => {
    const f = facts(
      "import { user } from '$lib/user';\nlet last;\nconst h = ({ event }) => {\n  last = event;\n  user.name = event;\n};\nexport const GET = h;",
      'src/routes/api/+server.ts'
    );
    expect(f.moduleStateReassignments).toEqual([{ name: 'last', line: 4, inHandler: true }]);
    expect(f.importedStateWrites).toEqual([{ name: 'user', line: 5, via: 'assignment' }]);
    expect(f.importedStateWritesOutsideHandlers).toEqual([]);
  });
  it('reads a function exported both as a handler and as init as a handler', () => {
    const src = (exports: string) =>
      `let n = 0;\nconst shared = async (ctx) => {\n  n++;\n  return ctx.resolve(ctx.event);\n};\n${exports}`;
    for (const exports of [
      'export const handle = shared;\nexport const init = shared;',
      'export { shared as handle, shared as init };'
    ]) {
      expect(facts(src(exports), 'src/hooks.server.ts').moduleStateReassignments).toEqual([
        { name: 'n', line: 3, inHandler: true }
      ]);
    }
  });
  it('does not follow a name the file assigns again', () => {
    const h = 'let h = () => {\n  document.title;\n};\n';
    expect(refs(`${h}h = () => {};\nexport const GET = h;`)).toEqual([]);
    expect(refs(`${h}h = () => {};\nexport { h as GET };`)).toEqual([]);
    expect(refs(`${h}let g = h;\ng = () => {};\nexport const GET = g;`)).toEqual([]);
    expect(refs(`${h}function reset() {\n  h = () => {};\n}\nexport const GET = h;`)).toEqual([]);
    expect(refs(`${h}h = () => {};\nexport const init = h;`, 'src/hooks.server.ts')).toEqual([]);
    expect(refs(`${h}h = () => {};\nexport { h as init };`, 'src/hooks.server.ts')).toEqual([]);
  });
  it('does not read an exported let or function the file assigns again', () => {
    const body = ' () => {\n  document.title;\n};\n';
    expect(refs(`export let GET =${body}GET = () => {};`)).toEqual([]);
    expect(refs(`export let GET =${body}function reset() {\n  GET = () => {};\n}`)).toEqual([]);
    expect(refs('export function GET() {\n  document.title;\n}\nGET = () => {};')).toEqual([]);
    expect(refs(`export let init =${body}init = () => {};`, 'src/hooks.server.ts')).toEqual([]);
    expect(refs(`export let GET =${body}function f(GET) {\n  GET = 1;\n}`)).toEqual([
      { name: 'document', line: 2, inHandler: true }
    ]);
  });
  it('follows a name the file writes only a member of, or only a local of the same name', () => {
    const h = 'let h = () => {\n  document.title;\n};\n';
    const handler = [{ name: 'document', line: 2, inHandler: true }];
    expect(refs(`${h}h.x = 1;\nexport const GET = h;`)).toEqual(handler);
    expect(refs(`${h}function f() {\n  let h;\n  h = 1;\n}\nexport const GET = h;`)).toEqual(handler);
  });
  it('does not read a name bound to a call result, an imported name, or a name exported as a non-handler', () => {
    expect(refs('const h = withAuth(() => {\n  document.title;\n});\nexport const GET = h;')).toEqual([]);
    expect(refs("import { h } from './h';\nexport const GET = h;")).toEqual([]);
    expect(refs('function h() {\n  document.title;\n}\nexport const helper = h;')).toEqual([]);
  });
});

describe('parseKitModuleFacts — imported-state writes (security/handler-state-write/security/shared-state-import)', () => {
  it('flags the docs NEVER example: store.set inside load', () => {
    const src =
      "import { user } from '$lib/user';\nexport async function load({ fetch }) {\n  user.set(await (await fetch('/api/user')).json());\n}";
    expect(facts(src).importedStateWrites).toEqual([{ name: 'user', line: 3, via: 'set-call' }]);
  });
  it("records a store's update(updater), not a database client's update(table or options)", () => {
    const writes = (imp: string, body: string) =>
      facts(
        `${imp}\nexport const actions = {\n  default: async () => {\n${body}\n  }\n};`,
        'src/routes/+page.server.ts'
      ).importedStateWrites;
    const prisma = "import { prisma } from '$lib/prisma';";
    expect(writes(prisma, '    await prisma.project.update({ where: { id: 1 }, data: {} });')).toEqual([]);
    const db = "import { db } from '$lib/infrastructure/db';\nimport { items } from '$lib/schema';";
    expect(writes(db, '    await db.update(items).set({ expired: true });')).toEqual([]);
    const store = "import { count } from '$lib/stores';";
    expect(writes(store, '    count.update((n) => n + 1);')).toEqual([{ name: 'count', line: 4, via: 'set-call' }]);
    expect(writes(`${store}\nconst bump = (n) => n + 1;`, '    count.update(bump);')).toEqual([
      { name: 'count', line: 5, via: 'set-call' }
    ]);
    expect(writes(store, '    count.set(0);')).toEqual([{ name: 'count', line: 4, via: 'set-call' }]);
    expect(writes(store, '    const bump = (n) => n + 1;\n    count.update(bump);')).toEqual([
      { name: 'count', line: 5, via: 'set-call' }
    ]);
  });
  it('does not record a write only the browser reaches', () => {
    const env = "import { browser } from '$app/environment';\nimport { user } from '$lib/user';\n";
    const writes = (body: string) =>
      facts(env + `export async function load({ url }) {\n${body}\n}`, 'src/routes/+layout.ts').importedStateWrites;
    expect(writes('  if (!browser) return;\n  if (url.search) user.set({});')).toEqual([]);
    expect(writes('  if (browser) user.set({});')).toEqual([]);
    expect(writes('  browser && user.set({});')).toEqual([]);
    expect(writes('  user.set({});\n  if (!browser) return;')).toEqual([{ name: 'user', line: 4, via: 'set-call' }]);
    expect(writes('  if (url.search) user.set({});')).toEqual([{ name: 'user', line: 4, via: 'set-call' }]);
    expect(writes('  if (!browser) { user.set({}); }')).toEqual([{ name: 'user', line: 4, via: 'set-call' }]);
    expect(writes('  if (!browser) {} else { user.set({}); }')).toEqual([]);
    expect(writes('  !browser ? user.set({}) : 0;')).toEqual([{ name: 'user', line: 4, via: 'set-call' }]);
    expect(writes('  browser ? 0 : user.set({});')).toEqual([{ name: 'user', line: 4, via: 'set-call' }]);
    expect(writes('  !browser || user.set({});')).toEqual([]);
    expect(writes('  browser || user.set({});')).toEqual([{ name: 'user', line: 4, via: 'set-call' }]);
    expect(writes('  if (browser) return;\n  user.set({});')).toEqual([{ name: 'user', line: 5, via: 'set-call' }]);
    expect(writes("  if (typeof window === 'undefined') return;\n  user.set({});")).toEqual([]);
    expect(writes("  if (typeof window === 'undefined') user.set({});")).toEqual([
      { name: 'user', line: 4, via: 'set-call' }
    ]);
    expect(writes('  if (!browser && url.search) return;\n  user.set({});')).toEqual([
      { name: 'user', line: 5, via: 'set-call' }
    ]);
    expect(writes('  if (!browser || url.search) return;\n  user.set({});')).toEqual([]);
    expect(writes('  const browser = true;\n  if (browser) user.set({});')).toEqual([
      { name: 'user', line: 5, via: 'set-call' }
    ]);
    expect(writes("  const window = {};\n  if (typeof window === 'object') user.set({});")).toEqual([
      { name: 'user', line: 5, via: 'set-call' }
    ]);
    expect(writes("  if (typeof window === 'object') user.set({});")).toEqual([]);
    expect(writes("  if (typeof navigator === 'object') user.set({});")).toEqual([
      { name: 'user', line: 4, via: 'set-call' }
    ]);
  });
  it('does not take a module-level binding named like a browser global as a guard', () => {
    const src =
      "import { user } from '$lib/user';\nconst window = {};\n" +
      "export async function load() {\n  if (typeof window === 'object') user.set({});\n}";
    expect(facts(src, 'src/routes/+layout.ts').importedStateWrites).toEqual([
      { name: 'user', line: 4, via: 'set-call' }
    ]);
  });
  it('keeps the polarity of a guard derived from browser', () => {
    const src = (decl: string) =>
      "import { browser } from '$app/environment';\nimport { user } from '$lib/user';\n" +
      `${decl}\nexport async function load() {\n  if (flag) user.set({});\n}`;
    const writes = (decl: string) => facts(src(decl), 'src/routes/+layout.ts').importedStateWrites;
    expect(writes('const flag = browser;')).toEqual([]);
    expect(writes('const flag = !browser;')).toEqual([{ name: 'user', line: 5, via: 'set-call' }]);
    expect(writes("const flag = typeof window === 'undefined';")).toEqual([{ name: 'user', line: 5, via: 'set-call' }]);
  });
  it("does not treat a namespace import's exported update/set function as a store write", () => {
    const src =
      "import * as gist from '$lib/db/gist.js';\nimport * as stores from '$lib/stores';\nexport async function PUT({ params }) {\n  await gist.update(params.id, {});\n  stores.user.set(null);\n}";
    expect(facts(src).importedStateWrites).toEqual([{ name: 'stores', line: 5, via: 'set-call' }]);
  });
  it('flags property assignment, update, delete, and namespace-import writes in handlers', () => {
    const src = [
      "import { state } from './shared.js';",
      "import * as s from './other.js';",
      'export const actions = {',
      '  default: async () => {',
      '    state.user = 1;',
      '    state.count++;',
      '    delete state.tmp;',
      '    s.flag = true;',
      '  }',
      '};'
    ].join('\n');
    expect(facts(src).importedStateWrites).toEqual([
      { name: 'state', line: 5, via: 'assignment' },
      { name: 'state', line: 6, via: 'assignment' },
      { name: 'state', line: 7, via: 'assignment' },
      { name: 's', line: 8, via: 'assignment' }
    ]);
  });
  it('records writes outside handlers separately (top level and helper functions)', () => {
    const src =
      "import { theme } from './theme.svelte.js';\ntheme.mode = 'dark';\nfunction reset() {\n  theme.update((t) => t);\n}";
    const f = facts(src);
    expect(f.importedStateWrites).toEqual([]);
    expect(f.importedStateWritesOutsideHandlers).toEqual([
      { name: 'theme', line: 2 },
      { name: 'theme', line: 4 }
    ]);
  });
  it('flags a destructuring-assignment target with an imported root', () => {
    const src = "import { state } from './shared.js';\nexport function load() {\n  [state.x] = [1];\n}";
    expect(facts(src).importedStateWrites).toEqual([{ name: 'state', line: 3, via: 'assignment' }]);
  });
  it('flags a for…of or for…in target with an imported root, plain or destructured, but not a declared one', () => {
    const src = [
      "import { state } from './shared.js';",
      'export function load({ rows }) {',
      '  for (state.x of rows) {}',
      '  for ([state.a] of rows) {}',
      '  for (state.k in rows) {}',
      '  for (const r of state.rows) {}',
      '}'
    ].join('\n');
    expect(facts(src).importedStateWrites).toEqual([
      { name: 'state', line: 3, via: 'assignment' },
      { name: 'state', line: 4, via: 'assignment' },
      { name: 'state', line: 5, via: 'assignment' }
    ]);
  });
  it('does not flag read positions inside a destructuring pattern (computed key, default value)', () => {
    const src = [
      "import { state } from './shared.js';",
      'export function load() {',
      '  let local, a;',
      '  ({ [state.key]: local } = { x: 1 });',
      '  [a = state.fallback] = [];',
      '}'
    ].join('\n');
    expect(facts(src).importedStateWrites).toEqual([]);
  });
  it('does not flag reads, non-set method calls, local shadows, or writes to non-imports', () => {
    const src = [
      "import { logger, data } from './svc.js';",
      'export function load() {',
      '  logger.info(data.value);',
      '  const data2 = { x: 1 };',
      '  data2.x = 2;',
      '  const data3 = (d) => { d.set(1); };',
      '  data3(new Map());',
      '}'
    ].join('\n');
    const f = facts(src);
    expect(f.importedStateWrites).toEqual([]);
    expect(f.importedStateWritesOutsideHandlers).toEqual([]);
  });
  it('does not flag a write to a var in a nested block of the handler, which shadows the import for the whole function', () => {
    const src = [
      "import { state } from './shared.js';",
      'export function load({ fresh }) {',
      '  if (fresh) { var state = {}; }',
      '  state.x = 1;',
      '}',
      'export function GET({ fresh }) {',
      '  if (fresh) { let state = {}; }',
      '  state.y = 1;',
      '}'
    ].join('\n');
    expect(facts(src).importedStateWrites).toEqual([{ name: 'state', line: 8, via: 'assignment' }]);
  });
  it('does not flag .set/.update on package or $lib/server imports (DB/KV clients)', () => {
    const src = [
      "import { db } from '$lib/server/db';",
      "import { kv } from '@vercel/kv';",
      'export const actions = {',
      '  default: async () => {',
      '    await db.update(users).set({ name: "x" });',
      '    await kv.set("k", 1);',
      '  }',
      '};'
    ].join('\n');
    const f = facts(src);
    expect(f.importedStateWrites).toEqual([]);
    expect(f.importedStateWritesOutsideHandlers).toEqual([]);
  });
  it('still flags .set on a repo-local $lib store (the docs NEVER example)', () => {
    const src = "import { user } from '$lib/user';\nexport function load() {\n  user.set({});\n}";
    expect(facts(src).importedStateWrites).toEqual([{ name: 'user', line: 3, via: 'set-call' }]);
  });
  it('resolves renamed alias exports (export { handler as GET })', () => {
    const src =
      "import { state } from './shared.js';\nfunction handler() {\n  state.user = 1;\n}\nexport { handler as GET };";
    expect(facts(src, 'src/routes/api/+server.ts').importedStateWrites).toEqual([
      { name: 'state', line: 3, via: 'assignment' }
    ]);
  });
  it('does not flag .set/.update on a relative-path import into lib/server', () => {
    const src = [
      "import { db } from '../../lib/server/db';",
      'export const actions = {',
      '  default: async () => {',
      '    await db.update(users).set({ name: "x" });',
      '  }',
      '};'
    ].join('\n');
    const f = facts(src, 'src/routes/a/+page.server.ts');
    expect(f.importedStateWrites).toEqual([]);
    expect(f.importedStateWritesOutsideHandlers).toEqual([]);
  });
  it('still flags .set on a relative-path store import outside lib/server', () => {
    const src = "import { user } from '../user-store.js';\nexport function load() {\n  user.set({});\n}";
    expect(facts(src, 'src/routes/a/+page.server.ts').importedStateWrites).toEqual([
      { name: 'user', line: 3, via: 'set-call' }
    ]);
  });
  describe("SvelteKit 3's other server-only locations", () => {
    const writes = (spec: string) =>
      facts(
        `import { kv } from '${spec}';\nexport function load({ locals }) {\n  kv.set('user', locals.user);\n}`,
        'src/routes/a/+page.server.ts'
      ).importedStateWrites;
    const flagged = [{ name: 'kv', line: 3, via: 'set-call' }];
    it('leaves a write into a server directory outside src/routes to the collector', () => {
      expect(writes('../../server/kv')).toEqual([]);
      expect(writes('$lib/data/server/user')).toEqual([]);
      expect(writes('../../server')).toEqual([]);
    });
    it('leaves a write into a file with a server segment in its name to the collector', () => {
      expect(writes('../db.server')).toEqual([]);
      expect(writes('../../kv/server.js')).toEqual([]);
    });
    it('still flags a server directory under src/routes or static, and a name that only starts with server', () => {
      expect(writes('./server/store.js')).toEqual(flagged);
      expect(writes('../../../static/server/store.js')).toEqual(flagged);
      expect(writes('../../serverless/store')).toEqual(flagged);
      expect(writes('../../observer/store')).toEqual(flagged);
    });
  });
  it('does not flag .set on a $lib/server directory-entrypoint import', () => {
    const src = [
      "import { db } from '$lib/server';",
      'export const actions = {',
      '  default: async () => {',
      '    await db.set("k", 1);',
      '  }',
      '};'
    ].join('\n');
    expect(facts(src).importedStateWrites).toEqual([]);
  });
  it('follows a moved $lib when exempting the lib server directory (files.lib: "src/library")', () => {
    // Reproduces the final-review false positive: a project that moves `kit.files.lib` still
    // gets its `$lib/server/**` DB/KV singletons exempted, because the exemption is derived
    // from the resolved `$lib` entry rather than a hard-coded `src/lib/server`. Before the
    // fix, `$lib/server/db` resolves to `src/library/server/db`, which the literal
    // `src/lib/server` check misses, and this write is (wrongly) recorded.
    const aliases: KitAlias[] = [{ find: '$lib', replacement: 'src/library', match: 'prefix' }];
    const src = [
      "import { db } from '$lib/server/db';",
      'export async function load() {',
      '  db.set("k", 1);',
      '  return {};',
      '}'
    ].join('\n');
    expect(parseKitModuleFacts(src, 'src/routes/+page.server.ts', aliases).importedStateWrites).toEqual([]);
  });
  it('stays silent on a relative-path .set() outside src/lib/server when $lib is opaque', () => {
    // An unreadable kit.files.lib compiles to an opaque $lib entry (replacement: null). A
    // $lib/… specifier already resolves to undefined in that case (covered separately below), so
    // it can't distinguish the fix from a no-op. This test picks a RELATIVE specifier that
    // resolves OUTSIDE the default 'src/lib/server' — the one path shape where the two
    // behaviours diverge: pre-fix, libServerRoot ignores the opaque entry and falls back to the
    // 'src/lib' default, so this path (not under it) is (correctly, but for the wrong reason)
    // NOT exempt and the write IS flagged (see the unaliased sibling test above). Post-fix, the
    // true lib root is unknown, so isLocalStateSpecifier returns false unconditionally and the
    // write is not reported at all — a missed finding, not a false positive.
    const aliases: KitAlias[] = [{ find: '$lib', replacement: null, match: 'prefix' }];
    const src = "import { user } from '../user-store.js';\nexport function load() {\n  user.set({});\n}";
    expect(parseKitModuleFacts(src, 'src/routes/a/+page.server.ts', aliases).importedStateWrites).toEqual([]);
  });
  it('treats a ..-escaping specifier conservatively (not local, not a runes module)', () => {
    const src = "import { store } from '../../../../src/lib/user.js';\nexport function load() {\n  store.set(1);\n}";
    expect(facts(src, 'src/routes/a/+page.server.ts').importedStateWrites).toEqual([]);
    expect(
      resolveRunesModuleSpecifier('../../../../src/lib/quiz.svelte.ts', 'src/routes/a/+page.server.ts')
    ).toBeUndefined();
  });
});

describe('parseKitModuleFacts — runes-module imports (security/shared-state-import)', () => {
  it('resolves $lib and relative specifiers to repo-relative .svelte.ts paths', () => {
    const src =
      "import { quizState } from '$lib/quiz.svelte.js';\nimport { other } from '../store.svelte.ts';\nimport type { T } from '$lib/types.svelte.ts';\nimport pkg from 'some-pkg';";
    const f = facts(src, 'src/routes/deep/+page.server.ts');
    expect(f.runesModuleImports).toEqual([
      { source: '$lib/quiz.svelte.js', resolved: 'src/lib/quiz.svelte.js', names: ['quizState'], line: 1 },
      { source: '../store.svelte.ts', resolved: 'src/routes/store.svelte.ts', names: ['other'], line: 2 }
    ]);
  });
  it('canonicalises an extensionless .svelte specifier to .svelte.ts', () => {
    expect(resolveRunesModuleSpecifier('$lib/store.svelte', 'src/routes/+page.ts')).toBe('src/lib/store.svelte.ts');
    expect(resolveRunesModuleSpecifier('./a/../b.svelte.js', 'src/routes/x/+page.ts')).toBe('src/routes/x/b.svelte.js');
    expect(resolveRunesModuleSpecifier('$lib/util.ts', 'src/routes/+page.ts')).toBeUndefined();
    expect(resolveRunesModuleSpecifier('some-pkg', 'src/routes/+page.ts')).toBeUndefined();
  });
});

describe('parseKitModuleFacts — lifecycle calls (correctness/orphan-lifecycle)', () => {
  it('flags getContext inside load (the classic trap)', () => {
    const src =
      "import { getContext } from 'svelte';\nexport function load() {\n  const user = getContext('user');\n  return { user };\n}";
    expect(facts(src).lifecycleCalls).toEqual([{ name: 'getContext', line: 3, inHandler: true }]);
  });
  it('flags top-level and init-hook calls with inHandler false', () => {
    const src =
      "import { onMount, setContext } from 'svelte';\nonMount(() => {});\nexport async function init() {\n  setContext('k', 1);\n}";
    expect(facts(src, 'src/hooks.server.ts').lifecycleCalls).toEqual([
      { name: 'onMount', line: 2, inHandler: false },
      { name: 'setContext', line: 4, inHandler: false }
    ]);
  });
  it('flags a call in a static block of a top-level class, but not in a method', () => {
    const src = [
      "import { onMount, getContext } from 'svelte';",
      'class Widget {',
      '  static {',
      '    onMount(() => {});',
      '  }',
      '  user() {',
      "    return getContext('user');",
      '  }',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').lifecycleCalls).toEqual([{ name: 'onMount', line: 4, inHandler: false }]);
  });
  it('reads a function a static block declares under a lifecycle name as that local, not the import', () => {
    const src = [
      "import { onMount } from 'svelte';",
      'class Local {',
      '  static {',
      '    const onMount = () => {};',
      '    onMount();',
      '  }',
      '}',
      'class Imported {',
      '  static {',
      '    onMount(() => {});',
      '  }',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').lifecycleCalls).toEqual([{ name: 'onMount', line: 10, inHandler: false }]);
  });
  it('does not flag calls inside non-handler helper functions', () => {
    const src = "import { getContext } from 'svelte';\nexport function useUser() {\n  return getContext('user');\n}";
    expect(facts(src, 'src/routes/+page.ts').lifecycleCalls).toEqual([]);
  });
  it('resolves aliases and ignores same-named imports from other modules', () => {
    const src =
      "import { getContext as ctx } from 'svelte';\nimport { setContext } from './di.js';\nexport const load = () => {\n  ctx('a');\n  setContext('b', 1);\n};";
    expect(facts(src).lifecycleCalls).toEqual([{ name: 'getContext', line: 4, inHandler: true }]);
  });
  it('flags calls in functions nested inside a handler (deliberate: usually invoked within the handler)', () => {
    const src =
      "import { getContext } from 'svelte';\nexport function load() {\n  return { getUser: () => getContext('user') };\n}";
    expect(facts(src).lifecycleCalls).toEqual([{ name: 'getContext', line: 3, inHandler: true }]);
  });
});

describe('parseKitModuleFacts — browser-global refs (correctness/server-browser-global)', () => {
  it('flags reads at top level and inside load with the right inHandler flags', () => {
    const src = "const w = window.innerWidth;\nexport function load() {\n  return { s: localStorage.getItem('k') };\n}";
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([
      { name: 'window', line: 1, inHandler: false },
      { name: 'localStorage', line: 3, inHandler: true }
    ]);
  });
  it('marks init-hook reads inInit rather than inHandler, and exempts helper functions', () => {
    const src = [
      'export async function init() {',
      '  document.title;',
      '}',
      'export function helper() {',
      '  return window.innerWidth;',
      '}'
    ].join('\n');
    expect(facts(src, 'src/hooks.server.ts').browserGlobalRefs).toEqual([
      { name: 'document', line: 2, inHandler: false, inInit: true }
    ]);
  });
  it('does not descend into closures nested inside a handler', () => {
    const src = 'export function load() {\n  return { getWidth: () => window.innerWidth };\n}';
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([]);
  });
  it('respects browser/typeof guards and handler-parameter shadowing inside handlers', () => {
    const src = [
      "import { browser } from '$app/environment';",
      'export function load({ window }) {',
      '  if (browser) {',
      '    document.title;',
      '  }',
      '  window.close();',
      "  return typeof localStorage !== 'undefined' ? localStorage.getItem('k') : null;",
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([]);
  });
  it('recognises the SvelteKit 3 $app/env browser import as a guard', () => {
    const src = [
      "import { browser } from '$app/env';",
      'export function load() {',
      "  if (browser && location.hash === '#x') return { h: true };",
      '  return {};',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([]);
  });
  it('does not treat browser as a guard when its falsy side still runs the read', () => {
    const src = [
      "import { browser } from '$app/environment';",
      'export function load() {',
      "  if (browser || location.hash === '#x') return { h: true };",
      '  const a = browser || navigator.userAgent;',
      '  const b = !browser || navigator.language;',
      '  return { a, b };',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([
      { name: 'location', line: 3, inHandler: true },
      { name: 'navigator', line: 4, inHandler: true }
    ]);
  });
  it("reads G as guarded right of typeof G === 'undefined' ||, and every global only when G is DOM-only", () => {
    const src = [
      'export function load() {',
      "  const a = typeof localStorage === 'undefined' || localStorage.getItem('t');",
      "  const b = typeof window === 'undefined' || document.title;",
      "  const c = typeof localStorage === 'undefined' || document.title;",
      "  const d = typeof window !== 'undefined' || document.title;",
      '  return { a, b, c, d };',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([
      { name: 'document', line: 4, inHandler: true },
      { name: 'document', line: 5, inHandler: true }
    ]);
  });
  it('does not read a typeof test on navigator or sessionStorage as a guard in any form', () => {
    const src = [
      'export function load() {',
      "  const offline = typeof navigator !== 'undefined' && !navigator.onLine;",
      "  const lang = typeof navigator === 'undefined' || navigator.language;",
      "  const s = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('k') : null;",
      "  if (typeof navigator === 'undefined') return {};",
      '  return { offline, lang, s, n: navigator.hardwareConcurrency };',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([
      { name: 'navigator', line: 2, inHandler: true, absentMember: 'onLine' },
      { name: 'navigator', line: 3, inHandler: true },
      { name: 'sessionStorage', line: 4, inHandler: true },
      { name: 'navigator', line: 6, inHandler: true }
    ]);
  });
  it("reads a typeof navigator or sessionStorage === 'undefined' test in || as leaving the guard to the other side", () => {
    const src = [
      'export function load() {',
      "  if (typeof window === 'undefined' || typeof navigator === 'undefined') return {};",
      '  return { w: window.innerWidth };',
      '}',
      'export const actions = {',
      '  default() {',
      "    if (typeof sessionStorage === 'undefined' || typeof document === 'undefined') return {};",
      '    return { t: document.title };',
      '  }',
      '};',
      "export const lang = typeof navigator === 'undefined' || typeof sessionStorage === 'undefined' ? '' : navigator.language;"
    ].join('\n');
    expect(facts(src, 'src/routes/+page.server.ts').browserGlobalRefs).toEqual([
      { name: 'navigator', line: 11, inHandler: false }
    ]);
  });
  it("does not read typeof window === 'undefined' || … as a guard when the file binds window itself", () => {
    const src = "const window = globalThis.win;\nexport const t = typeof window === 'undefined' || document.title;";
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([
      { name: 'document', line: 2, inHandler: false }
    ]);
  });
  it('collects the refs of a file that exports a literal ssr = false, and marks it ssrFalse', () => {
    const ssrOff =
      'export const ssr = false;\nconst w = window.innerWidth;\nexport function load() {\n  return { t: document.title };\n}';
    expect(facts(ssrOff, 'src/routes/+page.ts').browserGlobalRefs).toEqual([
      { name: 'window', line: 2, inHandler: false },
      { name: 'document', line: 4, inHandler: true }
    ]);
    expect(facts(ssrOff, 'src/routes/+page.ts').ssrFalse).toBe(true);
    const csrOff = 'export const csr = false;\nconst w = window.innerWidth;';
    expect(facts(csrOff, 'src/routes/+page.ts').browserGlobalRefs).toEqual([
      { name: 'window', line: 2, inHandler: false }
    ]);
    expect(facts(csrOff, 'src/routes/+page.ts').ssrFalse).toBeUndefined();
  });
  it('scans a function aliased to both a handler and init exactly once (handler wins)', () => {
    const src = 'function foo() {\n  document.title;\n}\nexport { foo as load, foo as init };';
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([
      { name: 'document', line: 2, inHandler: true }
    ]);
  });
  it('marks the alias-exported ssr = false form ssrFalse', () => {
    const src = 'const ssr = false;\nexport { ssr };\nconst w = window.innerWidth;';
    expect(facts(src, 'src/routes/+page.ts').ssrFalse).toBe(true);
    expect(facts('let off = false;\noff = true;\nexport { off as ssr };', 'src/routes/+page.ts').ssrFalse).toBe(true);
  });
  it('stops scanning a handler after an early-return browser guard', () => {
    const src = [
      "import { browser } from '$app/environment';",
      'export function load() {',
      '  if (!browser) return {};',
      '  return { w: window.innerWidth };',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([]);
  });
  it('recognises a module-level derived guard used inside a handler', () => {
    const src = [
      "import { browser } from '$app/environment';",
      'const canUse = browser;',
      'export function load() {',
      '  if (canUse) {',
      '    return { w: window.innerWidth };',
      '  }',
      '  return {};',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([]);
  });
  it('stops after a typeof early-return guard but still flags before it', () => {
    const src = [
      'export function load() {',
      '  const before = navigator.language;',
      "  if (typeof window === 'undefined') return {};",
      '  return { w: window.innerWidth };',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([
      { name: 'navigator', line: 2, inHandler: true }
    ]);
  });
});

describe('parseKitModuleFacts — a read of a navigator member Node defines', () => {
  const refs = (src: string) => facts(src, 'src/routes/+page.ts').browserGlobalRefs;
  const unmarked = (lines: string[], inHandler = false) =>
    lines.map((_, i) => ({ name: 'navigator', line: i + 1, inHandler }));

  it('marks a read of one of the members Node defines with the member, at the line of navigator', () => {
    const src = [
      "navigator.userAgent.includes('Mac');",
      'if (navigator?.language) 1;',
      '!navigator.clipboard;',
      '!navigator;',
      "!navigator['language'];",
      '!navigator',
      '  .platform;',
      '!(navigator as any).userAgent;',
      '!navigator!.hardwareConcurrency;',
      'export function load() {',
      '  return { l: !navigator.languages, k: !navigator.locks };',
      '}',
      '!navigator[userAgent];',
      '!window.language;'
    ].join('\n');
    expect(refs(src)).toEqual([
      { name: 'navigator', line: 1, inHandler: false, definedMember: 'userAgent' },
      { name: 'navigator', line: 2, inHandler: false, definedMember: 'language' },
      { name: 'navigator', line: 3, inHandler: false, absentMember: 'clipboard' },
      { name: 'navigator', line: 4, inHandler: false },
      { name: 'navigator', line: 5, inHandler: false },
      { name: 'navigator', line: 6, inHandler: false, definedMember: 'platform' },
      { name: 'navigator', line: 8, inHandler: false },
      { name: 'navigator', line: 9, inHandler: false },
      { name: 'navigator', line: 11, inHandler: true, definedMember: 'languages' },
      { name: 'navigator', line: 11, inHandler: true, definedMember: 'locks' },
      { name: 'navigator', line: 13, inHandler: false },
      { name: 'window', line: 14, inHandler: false }
    ]);
  });
  it('marks a read whose value is used up where it is read: compared, tested, negated, or turned into a boolean or number by a string method', () => {
    const src = [
      "if (navigator.platform.toUpperCase().indexOf('MAC') >= 0) 1;",
      "navigator.language === 'en';",
      "'x' !== navigator.userAgent;",
      "export const mac = navigator.userAgent.toLowerCase().includes('mac');",
      "navigator.userAgent.includes?.('Mac');",
      "(navigator.userAgent as string).startsWith('x');",
      'const many = navigator.hardwareConcurrency > 4;',
      'const none = !navigator.languages;',
      "const s = navigator.language ? 'a' : 'b';",
      "switch (navigator.platform) { case 'x': }",
      "const t = (navigator.userAgent.trim() as string).endsWith('x');"
    ].join('\n');
    expect(refs(src).map((r) => r.definedMember)).toEqual([
      'platform',
      'language',
      'userAgent',
      'userAgent',
      'userAgent',
      'userAgent',
      'hardwareConcurrency',
      'languages',
      'language',
      'platform',
      'userAgent'
    ]);
  });
  it('does not mark a read whose value is stored, returned, passed on, dereferenced, called, iterated or tested with in', () => {
    const lines = [
      'const ua = navigator.userAgent;',
      'let a; a = navigator.language;',
      'f(navigator.platform);',
      '/Mac/.test(navigator.platform);',
      '`${navigator.language}`;',
      "'' + navigator.userAgent;",
      "navigator.userAgent || '';",
      '[navigator.languages];',
      '({ n: navigator.hardwareConcurrency });',
      'export default navigator.language;',
      'navigator.userAgent;',
      'navigator.userAgent.match(/Chrome\\/(\\d+)/)[1];',
      'navigator.languages[1].toLowerCase();',
      "navigator.languages.includes('ja');",
      "navigator.locks.request('k', () => {});",
      "navigator.userAgent.split(' ');",
      "navigator.userAgent.split(' ')[0];",
      'navigator.userAgent.match(/x/);',
      'navigator.userAgent.search(/x/);',
      'navigator.userAgent.length;',
      'navigator.userAgent.slice().length;',
      "(navigator.userAgent || '').includes('x');",
      'navigator.hardwareConcurrency.toFixed();',
      'navigator.language();',
      'new navigator.userAgent();',
      'new navigator.userAgent.slice();',
      'navigator.userAgent`x`;',
      'f(navigator.userAgent.includes);',
      'navigator.userAgent[slice]();',
      "navigator.userAgent[includes]('x');",
      "new navigator.userAgent.includes('x');",
      "navigator.userAgent.split(' ').includes('x');",
      'navigator.userAgent.match(/x/) === null;',
      "(0, navigator.language) === 'x';",
      "`${navigator.language}` === 'x';",
      'typeof navigator.language;',
      '-navigator.hardwareConcurrency;',
      "a ? navigator.language : '';",
      "a ? '' : navigator.language;",
      'for (navigator.language; ; ) break;',
      'for (; ; navigator.platform) break;',
      "navigator.userAgent.replace(/x/, (m) => m).includes('x');",
      "navigator.language.replaceAll('a', 'b').includes('x');",
      'navigator.hardwareConcurrency.includes(1);',
      'const s = [...navigator.languages];',
      "const has = 'x' in navigator.userAgent;",
      'const i = navigator.userAgent in {};',
      'a instanceof navigator.userAgent;',
      'const [first] = navigator.languages;',
      'for (const c of navigator.userAgent) c;'
    ];
    expect(refs(lines.join('\n'))).toEqual(unmarked(lines));
    expect(refs('export const load = () => navigator.language;')).toEqual(unmarked([''], true));
    expect(refs('export function load() {\n  return navigator.language;\n}')).toEqual([
      { name: 'navigator', line: 2, inHandler: true }
    ]);
  });
  it('marks a read in every position that uses its value up', () => {
    const src = [
      "navigator.language === 'x';",
      "navigator.language !== 'x';",
      "navigator.language == 'x';",
      "navigator.language != 'x';",
      'navigator.hardwareConcurrency < 2;',
      'navigator.hardwareConcurrency <= 2;',
      'navigator.hardwareConcurrency > 2;',
      'navigator.hardwareConcurrency >= 2;',
      '!navigator.language;',
      'if (navigator.language) 1;',
      'while (navigator.language) break;',
      'do break; while (navigator.language);',
      'for (; navigator.language; ) break;',
      'navigator.language ? 1 : 2;',
      'switch (navigator.language) {',
      '  case navigator.platform:',
      '}'
    ].join('\n');
    expect(refs(src).filter((r) => !r.definedMember)).toEqual([]);
    expect(refs(src).map((r) => r.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  });
  it('marks a read through each string method that never returns null, and through each wrapper', () => {
    const methods = ['toLowerCase', 'toUpperCase', 'trim', 'slice', 'substring'];
    const tests = ['includes', 'startsWith', 'endsWith', 'indexOf', 'lastIndexOf'];
    const src = [
      ...methods.map((m) => `navigator.platform.${m}().${tests[0]}('x');`),
      ...tests.map((m) => `navigator.language.${m}('x');`),
      "navigator.userAgent!.includes('x');",
      "(navigator.userAgent satisfies string) === 'x';",
      "navigator.userAgent['includes']('x');"
    ].join('\n');
    expect(refs(src).map((r) => r.definedMember ?? null)).toEqual([
      ...methods.map(() => 'platform'),
      ...tests.map(() => 'language'),
      'userAgent',
      'userAgent',
      null
    ]);
  });
  it('does not mark a member that is written, updated, deleted or assigned through a pattern or loop', () => {
    const lines = [
      "navigator.userAgent = 'x';",
      'navigator.hardwareConcurrency++;',
      'delete navigator.language;',
      "navigator.language ||= 'x';",
      "({ a: navigator.language } = { a: 'x' });",
      "[navigator.platform = 'x'] = [];",
      "for (navigator.userAgent of ['x']);",
      'for (navigator.userAgent in { x: 1 });',
      "!(navigator.language = 'x');",
      "[navigator.language] = ['x'];"
    ];
    expect(refs(lines.join('\n'))).toEqual(unmarked(lines));
  });
  it('marks a read nested in an assignment, an update and a loop', () => {
    const src = [
      'let a, k;',
      "a = navigator.userAgent === 'x';",
      "a[navigator.language === 'x' ? 0 : 1]++;",
      'for (k of [!navigator.languages]) {',
      '  a = navigator.hardwareConcurrency > 1;',
      '}',
      'for (a[!navigator.platform] in window.list) {',
      '  document.title;',
      '}'
    ].join('\n');
    expect(refs(src)).toEqual([
      { name: 'navigator', line: 2, inHandler: false, definedMember: 'userAgent' },
      { name: 'navigator', line: 3, inHandler: false, definedMember: 'language' },
      { name: 'navigator', line: 4, inHandler: false, definedMember: 'languages' },
      { name: 'navigator', line: 5, inHandler: false, definedMember: 'hardwareConcurrency' },
      { name: 'navigator', line: 7, inHandler: false, definedMember: 'platform' },
      { name: 'window', line: 7, inHandler: false },
      { name: 'document', line: 8, inHandler: false }
    ]);
  });
  it('reports no read of a member through a navigator the file binds or a typeof guard covers', () => {
    expect(refs("const navigator = { userAgent: 'x' };\nexport const a = navigator.userAgent === 'x';")).toEqual([]);
    expect(refs('export function load({ navigator }) {\n  return { l: !navigator.language };\n}')).toEqual([]);
    expect(refs("export const a = typeof window === 'undefined' || !navigator.userAgent;")).toEqual([]);
    expect(refs("{\n  const navigator = { language: 'x' };\n  !navigator.language;\n}")).toEqual([]);
  });
  it('marks a used-up read behind a typeof test on navigator with the member', () => {
    expect(refs("export const a = typeof navigator === 'undefined' || !navigator.userAgent;")).toEqual([
      { name: 'navigator', line: 1, inHandler: false, definedMember: 'userAgent' }
    ]);
  });
});
describe('parseKitModuleFacts — a read of a navigator member Node lacks', () => {
  const refs = (src: string) => facts(src, 'src/routes/+page.ts').browserGlobalRefs;
  const unmarked = (lines: string[]) => lines.map((_, i) => ({ name: 'navigator', line: i + 1, inHandler: false }));

  it('marks a used-up read of a member Node lacks with the member, apart from the members Node defines', () => {
    const src = [
      'export function load() {',
      '  return { offline: !navigator.onLine };',
      '}',
      'navigator.onLine === false;',
      'if (navigator.share) 1;',
      'const sw = !!navigator.serviceWorker;',
      "const touch = navigator.maxTouchPoints > 0 ? 'touch' : 'mouse';",
      '!navigator.userAgent;'
    ].join('\n');
    expect(refs(src)).toEqual([
      { name: 'navigator', line: 2, inHandler: true, absentMember: 'onLine' },
      { name: 'navigator', line: 4, inHandler: false, absentMember: 'onLine' },
      { name: 'navigator', line: 5, inHandler: false, absentMember: 'share' },
      { name: 'navigator', line: 6, inHandler: false, absentMember: 'serviceWorker' },
      { name: 'navigator', line: 7, inHandler: false, absentMember: 'maxTouchPoints' },
      { name: 'navigator', line: 8, inHandler: false, definedMember: 'userAgent' }
    ]);
  });
  it('marks a used-up read of a member every object inherits as one Node defines', () => {
    const src = [
      'if (navigator.toString) 1;',
      '!navigator.constructor;',
      'navigator.hasOwnProperty === 1;',
      '!navigator.valueOf;'
    ].join('\n');
    expect(refs(src).map((r) => [r.definedMember, r.absentMember])).toEqual([
      ['toString', undefined],
      ['constructor', undefined],
      ['hasOwnProperty', undefined],
      ['valueOf', undefined]
    ]);
  });
  it('does not mark a member Node lacks that is dereferenced, called, stored, passed on, written or given a string method', () => {
    const lines = [
      "navigator.clipboard.writeText('x');",
      'navigator.clipboard?.writeText();',
      'navigator.share();',
      '!navigator.mediaDevices.getUserMedia;',
      'const online = navigator.onLine;',
      'f(navigator.onLine);',
      "navigator.vendor.includes('Apple');",
      "navigator.vendor.toLowerCase() === 'x';",
      'typeof navigator.share;',
      "const has = 'x' in navigator.serviceWorker;",
      'navigator.onLine = true;'
    ];
    expect(refs(lines.join('\n'))).toEqual(unmarked(lines));
  });
});
describe('parseKitModuleFacts — ssrDisabled (seo/ssr-disabled)', () => {
  it('records the declaration line for an inline export const ssr = false', () => {
    const src = 'export const prerender = true;\nexport const ssr = false;';
    expect(facts(src, 'src/routes/+page.ts').ssrDisabled).toEqual({ line: 2 });
  });
  it('handles satisfies and the alias-export form', () => {
    expect(facts('export const ssr = false satisfies boolean;', 'src/routes/+page.ts').ssrDisabled).toEqual({
      line: 1
    });
    expect(facts('const ssr = false;\nexport { ssr };', 'src/routes/+page.ts').ssrDisabled).toEqual({ line: 1 });
  });
  it('is absent for csr = false, ssr = true, a local `dev`, and non-exported forms', () => {
    expect(facts('export const csr = false;', 'src/routes/+page.ts').ssrDisabled).toBeUndefined();
    expect(facts('export const ssr = true;', 'src/routes/+page.ts').ssrDisabled).toBeUndefined();
    expect(facts('export const ssr = dev;', 'src/routes/+page.ts').ssrDisabled).toBeUndefined();
    expect(facts('const ssr = false;', 'src/routes/+page.ts').ssrDisabled).toBeUndefined();
  });
});

describe('parseKitModuleFacts — `dev` from $app/environment (false in every production build)', () => {
  const dev = "import { dev as isDev } from '$app/environment';\n";
  it('reads ssr = dev and csr = dev as opt-outs', () => {
    expect(facts(`${dev}export const ssr = isDev;`, 'src/routes/+layout.ts').ssrDisabled).toEqual({ line: 2 });
    expect(facts(`${dev}export const ssr = isDev;`, 'src/routes/+layout.ts').ssrEnabled).toBeUndefined();
    expect(facts(`${dev}export const csr = isDev;`, 'src/routes/+layout.ts').csrDisabled).toEqual({ line: 2 });
  });
  it("reads dev from SvelteKit 3's $app/env the same way", () => {
    const devEnv = "import { dev as isDev } from '$app/env';\n";
    expect(facts(`${devEnv}export const ssr = isDev;`, 'src/routes/+layout.ts').ssrDisabled).toEqual({ line: 2 });
    expect(facts(`${devEnv}export const csr = isDev;`, 'src/routes/+layout.ts').csrDisabled).toEqual({ line: 2 });
  });
  it('still scans the module scope of an `ssr = dev` file, which the server imports to read it', () => {
    const src = `${dev}export const ssr = isDev;\nconst width = window.innerWidth;`;
    expect(facts(src, 'src/routes/+layout.ts').browserGlobalRefs.map((r) => r.name)).toEqual(['window']);
    expect(facts(src, 'src/routes/+layout.ts').ssrFalse).toBeUndefined();
    expect(facts('export const ssr = false;', 'src/routes/+layout.ts').ssrFalse).toBe(true);
  });
  it('sets csrEnabled for any other csr export', () => {
    expect(facts('export const csr = true;', 'src/routes/watch/+page.ts').csrEnabled).toBe(true);
    expect(facts('export const csr = false;', 'src/routes/+page.ts').csrEnabled).toBeUndefined();
  });
});

describe('parseKitModuleFacts — pageOptionsOpaque (options SvelteKit imports the file to read)', () => {
  const opaque = (src: string) => facts(src, 'src/routes/+page.ts').pageOptionsOpaque;
  it.each([
    '',
    'export const ssr = false;',
    'export let ssr: boolean = false, csr = true;',
    "export const prerender = 'auto';\nexport const trailingSlash = 'always';",
    'const off = false;\nexport { off as ssr };',
    'export const _off = false;\nexport { _off as ssr };',
    'export { ssr };\nconst ssr = false, csr = true;\nexport { csr };',
    "export const config = 1;\nexport { other } from './x';",
    "export * as _x from './x';",
    'export const load = async () => ({});',
    'export async function load() {}',
    'const load = (() => ({})) satisfies PageLoad;\nexport { load };',
    'export const _other = compute();\nexport class _C {}\nexport const snapshot = { capture() {} };',
    "export type T = { a: 1 };\nexport interface I { a: 1 }\nexport type { PageLoad } from './$types';"
  ])('is absent for %j', (src) => {
    expect(opaque(src)).toBeUndefined();
  });
  it.each([
    "import { dev } from '$app/environment';\nexport const ssr = dev;",
    'export const ssr = false as const;',
    'export const ssr = false satisfies boolean;',
    'export const ssr = undefined;',
    'export let ssr;',
    'export const csr = !dev;',
    "export const trailingSlash = 'always' as const;",
    'export const prerender = dev;',
    "export const config = { runtime: 'edge' };",
    'export const entries = () => [];',
    'export function entries() {\n  return [];\n}',
    'export class config {}',
    "export { ssr } from './x';",
    "const ssr = false;\nexport { ssr } from './x';",
    "import { ssr } from './x';\nexport { ssr };",
    'function load() {}\nexport { load };',
    'const l = () => ({});\nexport { l as load };',
    'const off = false, ssr = !dev;\nexport { ssr };',
    'const { off } = x;\nexport { off as ssr };',
    'if (x) {\n  var ssr = false;\n}\nexport { ssr };',
    'const c = f();\nexport { c as "config" };',
    'export const ssr = false;\nexport default 1;',
    "export * from './x';",
    "export * as load from './x';",
    'export const ssr = false;\nexport const { _a } = x;',
    'export const load = x, [_b] = y;'
  ])('is set for %j', (src) => {
    expect(opaque(src)).toBe(true);
  });
});

describe('parseKitModuleFacts — ssrEnabled (app-wide ssr = false override)', () => {
  it('is set when ssr is exported as anything but false or dev', () => {
    expect(facts('export const ssr = true;', 'src/routes/+page.ts').ssrEnabled).toBe(true);
    expect(facts('export const ssr = !dev;', 'src/routes/+page.ts').ssrEnabled).toBe(true);
    expect(facts('const ssr = true;\nexport { ssr };', 'src/routes/+page.server.ts').ssrEnabled).toBe(true);
    expect(facts("export { ssr } from './options';", 'src/routes/+layout.ts').ssrEnabled).toBe(true);
  });
  it('is absent for a literal ssr = false and when ssr is not exported', () => {
    expect(facts('export const ssr = false;', 'src/routes/+page.ts').ssrEnabled).toBeUndefined();
    expect(facts('const ssr = false;\nexport { ssr };', 'src/routes/+page.ts').ssrEnabled).toBeUndefined();
    expect(facts('export const csr = true;\nconst ssr = true;', 'src/routes/+page.ts').ssrEnabled).toBeUndefined();
  });
  it('marks ssrTrue only for a literal true, inline or through a same-file alias', () => {
    expect(facts('export const ssr = true;', 'src/routes/+page.ts').ssrTrue).toBe(true);
    expect(facts('const ssr = true;\nexport { ssr };', 'src/routes/+page.server.ts').ssrTrue).toBe(true);
    expect(facts('export const ssr = !dev;', 'src/routes/+page.ts').ssrTrue).toBeUndefined();
    expect(facts("export { ssr } from './options';", 'src/routes/+layout.ts').ssrTrue).toBeUndefined();
    expect(facts('export const ssr = false;', 'src/routes/+page.ts').ssrTrue).toBeUndefined();
  });
});

describe('parseKitModuleFacts — answeredPaths (paths the hooks handle answers before resolve)', () => {
  const answered = (body: string, file = 'src/hooks.server.ts') =>
    facts(`export async function handle({ event, resolve }) {\n${body}\n  return resolve(event);\n}`, file)
      .answeredPaths;
  it('reads an if on the path alone whose body returns or throws, before resolve', () => {
    expect(answered("  if (event.url.pathname === '/') return new Response(null, { status: 302 });")).toEqual([
      { op: 'eq', v: '/' }
    ]);
    expect(
      answered(
        "  const { pathname } = event.url;\n  if (pathname.startsWith('/old') || '/x' === pathname) { throw new Error(); }"
      )
    ).toEqual([
      { op: 'starts', v: '/old' },
      { op: 'eq', v: '/x' }
    ]);
  });
  it('is absent for a test that reads anything else, a body that may fall through, after resolve, or outside hooks.server', () => {
    expect(answered("  if (event.url.pathname === '/' && !event.locals.user) return new Response();")).toBeUndefined();
    expect(answered("  if (event.url.pathname === '/') console.log('/');")).toBeUndefined();
    expect(
      answered("  const r = await resolve(event);\n  if (event.url.pathname === '/') return new Response();")
    ).toBeUndefined();
    expect(
      answered("  if (event.url.pathname === '/') return new Response();", 'src/routes/+page.server.ts')
    ).toBeUndefined();
  });
  it('reads exactly the path tests whose branch always exits, through every alias and exit form', () => {
    const src = [
      "import { redirect, error } from '@sveltejs/kit';",
      'export function preview({ event, resolve }) {',
      "  if (event.url.pathname === '/decoy') return new Response();",
      '  return resolve(event);',
      '}',
      'export async function handle({ event, resolve }) {',
      "  const req = { url: new URL('http://x/y') };",
      '  const path = event.url.pathname;',
      '  const { pathname: p } = event.url;',
      '  const { search } = event.url;',
      '  const { pathname: q } = req.url;',
      '  let moving = event.url.pathname;',
      '  const query = event.url.search;',
      "  if (event.url.pathname == '/loose') return new Response();",
      "  if (path === '/alias') return new Response();",
      "  if (p === '/renamed') return new Response();",
      "  if (event.url.pathname === '/old') redirect(308, '/new');",
      "  if (event.url.pathname === '/gone') { error(410); }",
      "  if (event.url.pathname === '/log') console.log('/log');",
      "  if (event.url.pathname === '/m') req.redirect('/m');",
      "  if (event.url.pathname === '/n') req.count = 1;",
      "  if (event.url.pathname === '/block') { console.log('block'); }",
      "  if (event.url.pathname !== '/ne') return new Response();",
      "  if (event.url.pathname.startsWith('/api') && event.url.pathname === '/api/x') return new Response();",
      "  if (event.url.pathname.endsWith('.map')) return new Response();",
      "  if (event.url['pathname'] === '/computed') return new Response();",
      "  if (event['url'].pathname === '/computed-url') return new Response();",
      "  if (new URL(event.request.url).pathname === '/request') return new Response();",
      "  if (event.locals.pathname === '/locals') return new Response();",
      "  if (req.url.pathname === '/req') return new Response();",
      "  if (event.url.search === '?debug') return new Response();",
      "  if ('/left' === event.url.search) return new Response();",
      "  if (search === '?q') return new Response();",
      "  if (q === '/q') return new Response();",
      "  if (moving === '/let') return new Response();",
      "  if (query === '?query') return new Response();",
      '  return resolve(event);',
      '}'
    ].join('\n');
    expect(facts(src, 'src/hooks.server.ts').answeredPaths).toEqual([
      { op: 'eq', v: '/loose' },
      { op: 'eq', v: '/alias' },
      { op: 'eq', v: '/renamed' },
      { op: 'eq', v: '/old' },
      { op: 'eq', v: '/gone' }
    ]);
  });
  it('reads a handle exported as a name bound in the same file, unless the file assigns the name again', () => {
    const h =
      "let h = async ({ event, resolve }) => {\n  if (event.url.pathname === '/') return new Response();\n  return resolve(event);\n};\n";
    const paths = (src: string) => facts(src, 'src/hooks.server.ts').answeredPaths;
    expect(paths(`${h}export const handle = h;`)).toEqual([{ op: 'eq', v: '/' }]);
    expect(paths(`${h}h = null;\nexport const handle = h;`)).toBeUndefined();
    expect(paths(`${h}h = null;\nexport { h as handle };`)).toBeUndefined();
  });
  it('does not read an exported handle the file assigns again', () => {
    expect(
      facts(
        "export let handle = async ({ event, resolve }) => {\n  if (event.url.pathname === '/') return new Response();\n  return resolve(event);\n};\nhandle = null;",
        'src/hooks.server.ts'
      ).answeredPaths
    ).toBeUndefined();
  });
  it('stops at a statement that writes the event URL, and not at one that writes anything else', () => {
    const health = "\n  if (event.url.pathname === '/health') return new Response('ok');";
    expect(answered(`  if (event.url.pathname === '/health') event.url.pathname = '/page';${health}`)).toBeUndefined();
    expect(answered(`  event.url = new URL('http://x/page');${health}`)).toBeUndefined();
    expect(answered(`  event[key].pathname = '/page';${health}`)).toBeUndefined();
    expect(
      answered(
        `  event.locals.user = null;\n  const req = { url: new URL('http://x') };\n  req.url.pathname = '/page';${health}`
      )
    ).toEqual([{ op: 'eq', v: '/health' }]);
    expect(
      answered(`${health}\n  event.url.pathname = '/page';\n  if (event.url.pathname === '/x') return new Response();`)
    ).toEqual([{ op: 'eq', v: '/health' }]);
  });
  it('stops at a reassignment of event, and not at a URL write to an event a nested scope binds itself', () => {
    const health = "\n  if (event.url.pathname === '/health') return new Response('ok');";
    expect(answered(`  event = { ...event, url: new URL('http://x/page') };${health}`)).toBeUndefined();
    expect(answered(`  ({ event } = { event: other });${health}`)).toBeUndefined();
    expect(answered(`  for (event of [other]) track(event);${health}`)).toBeUndefined();
    expect(answered(`  var event = { url: new URL('http://x/page') };${health}`)).toBeUndefined();
    expect(answered(`  { var event; event.url.pathname = '/page'; }${health}`)).toBeUndefined();
    expect(answered(`  for (var event of [other]) track(event);${health}`)).toBeUndefined();
    expect(answered(`  { const other = 1; event.url.pathname = '/page'; }${health}`)).toBeUndefined();
    expect(
      answered(`  { const event = { url: new URL('http://x') }; event.url.pathname = '/page'; }${health}`)
    ).toEqual([{ op: 'eq', v: '/health' }]);
    expect(answered(`  const f = (event) => { event.url.pathname = '/page'; };${health}`)).toEqual([
      { op: 'eq', v: '/health' }
    ]);
    expect(
      answered(`  for (const event of [{ url: new URL('http://x') }]) event.url.pathname = '/page';${health}`)
    ).toEqual([{ op: 'eq', v: '/health' }]);
    expect(answered(`  try { track(); } catch (event) { event.url.pathname = '/page'; }${health}`)).toEqual([
      { op: 'eq', v: '/health' }
    ]);
  });
  it('stops where the event or its URL reaches another binding', () => {
    const health = "\n  if (event.url.pathname === '/health') return new Response('ok');";
    for (const before of [
      "const e = event;\n  e.url.pathname = '/page';",
      "const { url } = event;\n  url.pathname = '/page';",
      "const { 'url': u } = event;\n  u.pathname = '/page';",
      'const { ...rest } = event;',
      'const { [key]: value } = event;',
      'const { locals = keep(event) } = event;',
      'const { target = rewrite(event) } = options;',
      "const u = event.url;\n  u.pathname = '/page';",
      'rewrite(event);',
      'rewrite(event as RequestEvent);',
      'rewrite({ event });',
      'audit(event).catch(() => {});',
      'rewrite(event.url);',
      'rewrite(event?.url);',
      'rewrite(event[key]);',
      'track(cache[key(event)]);',
      'log({ [tag(event)]: 1 });',
      "try { throw event; } catch (e) { e.url.pathname = '/page'; }",
      "try { throw event; } catch (event) { event.url.pathname = '/page'; }",
      'const later = () => rewrite(event);',
      'if (rewrite(event)) return new Response();',
      "if (event.url.pathname === '/x') return new Response();\n  else rewrite(event);"
    ]) {
      expect(answered(`  ${before}${health}`), before).toBeUndefined();
    }
  });
  it('reads past a use of the event that hands its URL to nothing, and past an escape in an answering branch', () => {
    const health = "\n  if (event.url.pathname === '/health') return new Response('ok');";
    for (const before of [
      'const { locals, cookies } = event;',
      'const { pathname, searchParams } = event.url;',
      'const { ...parts } = event.url;',
      "log({ event: 'start' });",
      'event.locals.user = await auth(event.cookies, event.request.headers);',
      'track(event.url.pathname, event.url.searchParams.get("q"));',
      'const f = (event) => rewrite(event);',
      'try { track(); } catch (event) { rewrite(event); }',
      'const options = {} as { event?: string };',
      'const ctx = {} as Partial<typeof event>;',
      'type Hook = { event: string };',
      'class Helper { event() {} static event = 1; }',
      'event: for (const x of xs) { if (x) continue event; break event; }',
      'enum Code { event = 1 }',
      'enum Code { event = 1, Copy = event }',
      "enum Code { 'event' = 1, Copy = event }",
      'class R { constructor(private event = 1) { track(event); } }'
    ]) {
      expect(answered(`  ${before}${health}`), before).toEqual([{ op: 'eq', v: '/health' }]);
    }
    expect(answered("  if (event.url.pathname === '/health') return proxy(event);")).toEqual([
      { op: 'eq', v: '/health' }
    ]);
    expect(answered("  if (event.url.pathname === '/health') { log(event.url); throw rewrite(event); }")).toEqual([
      { op: 'eq', v: '/health' }
    ]);
    expect(answered(`${health}\n  rewrite(event);\n  if (event.url.pathname === '/x') return new Response();`)).toEqual(
      [{ op: 'eq', v: '/health' }]
    );
  });
  it('stops where resolve is handed on or aliased, in an answering branch too', () => {
    const health = "\n  if (event.url.pathname === '/health') return new Response('ok');";
    for (const before of [
      "if (event.url.pathname === '/api') return api({ event, resolve });",
      "if (event.url.pathname === '/api') return api(event, resolve);",
      "if (event.url.pathname === '/api') return sequence(a, b)({ event, resolve });",
      "if (event.url.pathname === '/api') return resolve.call(null, event);",
      "if (event.url.pathname === '/api') { const r = resolve; return r(event); }",
      "if (event.url.pathname === '/api') { var resolve = wrap(); return resolve(event); }",
      'const r = resolve;',
      'const handlers = { resolve };',
      'const { render = resolve } = options;',
      'track(cache[key(resolve)]);',
      'log({ [tag(resolve)]: 1 });'
    ]) {
      expect(answered(`  ${before}${health}`), before).toBeUndefined();
    }
  });
  it('reads past a name resolve that binds nothing the handle receives', () => {
    const health = "\n  if (event.url.pathname === '/health') return new Response('ok');";
    for (const before of [
      'await new Promise((resolve) => { setTimeout(resolve, 10); resolve(); });',
      'log({ resolve: 1 });',
      'track(options.resolve);',
      'type R = typeof resolve;',
      'resolve: for (const x of xs) { if (x) break resolve; }',
      'enum Code { resolve = 1 }',
      'enum Code { resolve = 1, Copy = resolve }',
      "enum Code { 'resolve' = 1, Copy = resolve }",
      'class R { constructor(public resolve: unknown) { use(resolve); } }'
    ]) {
      expect(answered(`  ${before}${health}`), before).toEqual([{ op: 'eq', v: '/health' }]);
    }
  });
  it('stops at resolve or the event in a parameter property default or an enum initializer', () => {
    const health = "\n  if (event.url.pathname === '/health') return new Response('ok');";
    for (const before of [
      'class R { constructor(public response = resolve(event)) {} }',
      'class R { constructor(private readonly target = rewrite(event)) {} }',
      'enum Code { Ok = check(resolve) }',
      'enum Code { Ok = check(event) }'
    ]) {
      expect(answered(`  ${before}${health}`), before).toBeUndefined();
    }
  });
  it('stops at resolve or the event in a parameter decorator, though the function binds that name', () => {
    const health = "\n  if (event.url.pathname === '/health') return new Response('ok');";
    for (const before of [
      'class R { m(@d(resolve) x) {} }',
      'class R { constructor(@d(resolve) private resolve: unknown) {} }',
      'class R { m(@d(event) x) {} }',
      'class R { m(@d(event) event) {} }',
      "class R { constructor(@d(event.url.pathname = '/page') private event: unknown) {} }"
    ]) {
      expect(answered(`  ${before}${health}`), before).toBeUndefined();
    }
  });
  it('does not read a branch whose exit call is a name the handle or the branch binds itself', () => {
    const kit = "import { redirect } from '@sveltejs/kit';\n";
    const paths = (src: string) => facts(`${kit}${src}`, 'src/hooks.server.ts').answeredPaths;
    const handle = (decl: string, branch: string) =>
      `const h = ({ event, resolve }) => {\n  ${decl}\n  if (event.url.pathname === '/') ${branch}\n  return resolve(event);\n};\nexport const handle = h;`;
    expect(paths(handle('const redirect = () => ({});', 'redirect();'))).toBeUndefined();
    expect(paths(handle('', "track('/');"))).toBeUndefined();
    expect(paths(handle('', '{ const redirect = () => ({}); redirect(); }'))).toBeUndefined();
    expect(
      paths(
        "export const handle = function redirect({ event, resolve }) {\n  if (event.url.pathname === '/') redirect();\n  return resolve(event);\n};"
      )
    ).toBeUndefined();
    expect(paths(handle('const other = () => ({});', "redirect(307, '/x');"))).toEqual([{ op: 'eq', v: '/' }]);
    expect(paths(handle('{ const redirect = () => ({}); }', "redirect(307, '/x');"))).toEqual([{ op: 'eq', v: '/' }]);
  });
});

describe('parseKitModuleFacts — pageChunkTokens (what a transformPageChunk replaces)', () => {
  it('reads the string literals, and same-file const strings, a hooks transformPageChunk replaces', () => {
    const src = `const SLOT = '<!--seo-head-->';
export const handle = async ({ event, resolve }) =>
  resolve(event, { transformPageChunk: ({ html }) => html.replace(SLOT, head()).replaceAll('%x%', 'y') });`;
    expect(facts(src, 'src/hooks.server.ts').pageChunkTokens).toEqual(['%x%', '<!--seo-head-->']);
    expect(facts(src, 'src/routes/+page.server.ts').pageChunkTokens).toBeUndefined();
  });
});

describe('parseKitModuleFacts — loadNeverRendersOutsideBuild', () => {
  const kit = "import { redirect } from '@sveltejs/kit';\nimport { building } from '$app/environment';\n";
  const of = (body: string) => facts(kit + `export function load() {\n${body}\n}`, 'src/routes/+page.server.ts');
  it('reads an `if (building)` as not taken, and only when building comes from $app/environment', () => {
    expect(of("  if (building) return;\n  redirect(307, '/en');").loadNeverRendersOutsideBuild).toBe(true);
    expect(of("  if (building) return {};\n  else redirect(307, '/en');").loadNeverRendersOutsideBuild).toBe(true);
    expect(of("  if (building) return;\n  if (x) redirect(307, '/en');").loadNeverRendersOutsideBuild).toBeUndefined();
    const local = facts(
      "import { redirect } from '@sveltejs/kit';\nconst building = true;\nexport function load() {\n  if (building) return;\n  redirect(307, '/en');\n}",
      'src/routes/+page.server.ts'
    );
    expect(local.loadNeverRendersOutsideBuild).toBeUndefined();
    expect(of("  redirect(307, '/en');").loadNeverRendersOutsideBuild).toBeUndefined();
  });
  it("reads building from SvelteKit 3's $app/env the same way", () => {
    const src = `import { redirect } from '@sveltejs/kit';\nimport { building } from '$app/env';\nexport function load() {\n  if (building) return;\n  redirect(307, '/en');\n}`;
    expect(facts(src, 'src/routes/+page.server.ts').loadNeverRendersOutsideBuild).toBe(true);
  });
  it('records a prerender export in any form', () => {
    expect(facts('export const prerender = true;', 'src/routes/+layout.ts').prerenderExported).toBe(true);
    expect(facts('export const ssr = false;', 'src/routes/+layout.ts').prerenderExported).toBeUndefined();
  });
});

describe('parseKitModuleFacts — loadNeverRenders (routes whose load always redirects or errors)', () => {
  const kit = "import { redirect } from '@sveltejs/kit';\n";
  const always = (src: string, file = 'src/routes/old/+page.ts') => facts(kit + src, file).loadNeverRenders;
  it('is set when a top-level statement of load calls or throws redirect()', () => {
    expect(always("export function load() {\n  redirect(301, '/');\n}")).toBe(true);
    expect(always("export async function load() {\n  throw redirect(302, '/');\n}")).toBe(true);
    expect(always("export const load = () => redirect(301, '/');")).toBe(true);
    expect(
      always("export const load = (async () => {\n  await x();\n  redirect(301, '/');\n}) satisfies PageLoad;")
    ).toBe(true);
    expect(
      always("const load = () => {\n  redirect(301, '/');\n};\nexport { load };", 'src/routes/old/+page.server.ts')
    ).toBe(true);
    expect(
      facts(
        "import { redirect as go } from '@sveltejs/kit';\nexport function load() {\n  go(301, '/');\n}",
        'src/routes/+page.ts'
      ).loadNeverRenders
    ).toBe(true);
    expect(always("export function load() {\n  return redirect(307, '/');\n}")).toBe(true);
    // A guard that returns a redirect exits too, so the scan goes on to the redirect that follows.
    expect(
      always(
        "export async function load({ parent }) {\n  const data = await parent();\n  if (!data.user) {\n    return redirect(303, '/');\n  }\n  try {\n    await logout();\n  } catch (e) {\n    console.error(e);\n  }\n  return redirect(303, '/');\n}"
      )
    ).toBe(true);
    expect(
      always("export function load({ url }) {\n  if (url.search) return redirect(303, '/');\n  return {};\n}")
    ).toBeUndefined();
    // A block's own `redirect` is not SvelteKit's, so returning its call renders.
    expect(
      always(
        "export function load({ url }) {\n  if (url.search) {\n    const redirect = () => ({});\n    return redirect();\n  }\n  redirect(302, '/');\n}"
      )
    ).toBeUndefined();
  });
  it('reads a load exported as a name bound in the same file, unless the file assigns the name again', () => {
    const go = "const go = () => {\n  redirect(301, '/');\n};\n";
    expect(always(`${go}export const load = go;`)).toBe(true);
    expect(always(`${go}export const load = go satisfies PageLoad;`)).toBe(true);
    const moved = "let go = () => {\n  redirect(301, '/');\n};\ngo = () => ({});\n";
    expect(always(`${moved}export const load = go;`)).toBeUndefined();
    expect(always(`${moved}export { go as load };`)).toBeUndefined();
  });
  it('is not set when the file assigns the exported load again', () => {
    expect(always("export let load = () => {\n  redirect(301, '/');\n};\nload = () => ({});")).toBeUndefined();
    expect(always("export function load() {\n  redirect(301, '/');\n}\nload = () => ({});")).toBeUndefined();
  });
  it("is set when every path throws SvelteKit's error(), and not for another error()", () => {
    const withError = "import { error } from '@sveltejs/kit';\n";
    expect(
      facts(withError + "export function load() {\n  error(503, 'down');\n}", 'src/routes/x/+page.server.ts')
        .loadNeverRenders
    ).toBe(true);
    expect(
      facts(
        "import { error, redirect } from '@sveltejs/kit';\n" +
          "export function load({ url }) {\n  if (url.search) redirect(303, '/');\n  else throw error(404);\n}",
        'src/routes/x/+page.ts'
      ).loadNeverRenders
    ).toBe(true);
    expect(
      facts("import { error } from './log';\nexport function load() {\n  error('x');\n}", 'src/routes/x/+page.ts')
        .loadNeverRenders
    ).toBeUndefined();
    expect(
      facts(
        withError + 'export function load({ url }) {\n  if (url.search) error(404);\n  return {};\n}',
        'src/routes/x/+page.ts'
      ).loadNeverRenders
    ).toBeUndefined();
  });
  it('is set when every if/else and try/catch path ends in a redirect', () => {
    expect(
      always(
        [
          'export const load = async ({ url }) => {',
          "  if (!url.search) throw redirect(303, '/login');",
          '  try {',
          '    const r = await exchange();',
          "    if (!r.ok) throw redirect(303, '/login');",
          "    throw redirect(303, '/');",
          '  } catch (err) {',
          '    if (isRedirect(err)) throw err;',
          "    throw redirect(303, '/login');",
          '  }',
          '};'
        ].join('\n')
      )
    ).toBe(true);
    expect(
      always("export function load({ url }) {\n  if (url.search) redirect(301, '/a');\n  else redirect(301, '/b');\n}")
    ).toBe(true);
    expect(
      always("export function load() {\n  try {\n    redirect(301, '/');\n  } catch (e) {\n    throw e;\n  }\n}")
    ).toBe(true);
  });
  it('is absent when some if/else or try/catch path can finish without redirecting', () => {
    expect(
      always("export function load({ url }) {\n  if (url.search) redirect(301, '/a');\n  else log();\n}")
    ).toBeUndefined();
    expect(
      always("export function load() {\n  try {\n    redirect(301, '/');\n  } catch (e) {\n    log(e);\n  }\n}")
    ).toBeUndefined();
    expect(
      always("export function load() {\n  try {\n    redirect(301, '/');\n  } catch (e) {\n    throw other;\n  }\n}")
    ).toBeUndefined();
    expect(
      always(
        "export function load() {\n  try {\n    redirect(301, '/');\n  } catch (e) {\n    throw e;\n  } finally {\n    return {};\n  }\n}"
      )
    ).toBeUndefined();
    expect(
      always("export function load({ url }) {\n  if (url.search) return {};\n  else redirect(301, '/');\n}")
    ).toBeUndefined();
  });
  it('is set when load calls a same-file function that always redirects', () => {
    const run = [
      'async function run(code) {',
      "  if (!code) throw new Error('code');",
      '  const r = await exchange(code);',
      "  redirect(302, r.next ?? '/');",
      '}'
    ].join('\n');
    expect(
      always(
        [
          run,
          'export const load = async ({ url }) => {',
          "  if (!url.search) redirect(302, '/login');",
          '  try {',
          '    await run(url.searchParams.get("code"));',
          '  } catch (e) {',
          '    if (isRedirect(e)) throw e;',
          "    redirect(302, '/login');",
          '  }',
          '};'
        ].join('\n'),
        'src/routes/old/+page.server.ts'
      )
    ).toBe(true);
    expect(always("function go() {\n  redirect(301, '/');\n}\nexport function load() {\n  go();\n}")).toBe(true);
    expect(
      always("const go = async () => {\n  redirect(301, '/');\n};\nexport async function load() {\n  await go();\n}")
    ).toBe(true);
    expect(always("const go = () => redirect(301, '/');\nexport const load = () => go();")).toBe(true);
    expect(always("async function go() {\n  redirect(301, '/');\n}\nexport function load() {\n  return go();\n}")).toBe(
      true
    );
    expect(
      always(
        "async function run() {\n  redirect(301, '/');\n}\nconst go = () => run();\nexport async function load() {\n  await go();\n}"
      )
    ).toBe(true);
  });
  it('is absent when the called function can return, is async and not awaited, or is not the module one', () => {
    expect(
      always("async function go() {\n  redirect(301, '/');\n}\nexport async function load() {\n  go();\n}")
    ).toBeUndefined();
    expect(
      always(
        "function go(x) {\n  if (x) return;\n  redirect(301, '/');\n}\nexport function load({ url }) {\n  go(url.search);\n}"
      )
    ).toBeUndefined();
    expect(
      always("function go() {\n  redirect(301, '/');\n}\nexport function load({ go }) {\n  go();\n}")
    ).toBeUndefined();
    expect(
      always("function go() {\n  redirect(301, '/');\n}\nexport function load() {\n  const go = log;\n  go();\n}")
    ).toBeUndefined();
    expect(
      always("function go(redirect) {\n  redirect(301, '/');\n}\nexport function load() {\n  go(log);\n}")
    ).toBeUndefined();
    expect(
      always(
        "async function run() {\n  redirect(301, '/');\n}\nconst go = () => run();\nexport function load() {\n  go();\n}"
      )
    ).toBeUndefined();
    expect(
      always(
        "async function run() {\n  redirect(301, '/');\n}\nfunction go() {\n  return run();\n}\nexport function load() {\n  go();\n}"
      )
    ).toBeUndefined();
    expect(always("function* go() {\n  redirect(301, '/');\n}\nexport function load() {\n  go();\n}")).toBeUndefined();
    expect(
      always('function a() {\n  b();\n}\nfunction b() {\n  a();\n}\nexport function load() {\n  a();\n}')
    ).toBeUndefined();
  });
  it('is absent when the file assigns the called function again', () => {
    expect(
      always(
        "let helper = () => redirect(307, '/');\nhelper = () => ({});\nconst go = () => {\n  helper();\n  return {};\n};\nexport const load = go;"
      )
    ).toBeUndefined();
    expect(
      always(
        "function go() {\n  redirect(301, '/');\n}\nfunction reset() {\n  go = () => {};\n}\nexport function load() {\n  go();\n}"
      )
    ).toBeUndefined();
    expect(
      always(
        "function go() {\n  redirect(301, '/');\n}\nfunction f(go) {\n  go = 1;\n}\nexport function load() {\n  go();\n}"
      )
    ).toBe(true);
  });
  it('is absent when load shadows the imported redirect with its own binding', () => {
    expect(
      always('export function load() {\n  function redirect() {}\n  redirect();\n  return { ok: true };\n}')
    ).toBeUndefined();
    expect(always("export function load({ redirect }) {\n  redirect(301, '/');\n}")).toBeUndefined();
    expect(always("export function load() {\n  const redirect = log;\n  redirect('x');\n}")).toBeUndefined();
    expect(
      always(
        "export function load({ url }) {\n  if (url.search) {\n    const redirect = log;\n    redirect('x');\n  } else redirect(303, '/');\n  return {};\n}"
      )
    ).toBeUndefined();
    expect(
      always(
        "export function load() {\n  try {\n    redirect(303, '/');\n  } catch (redirect) {\n    redirect();\n  }\n}"
      )
    ).toBeUndefined();
  });
  it('is absent when the redirect is conditional, nested, preceded by a return, or not the kit redirect', () => {
    expect(always("export function load({ url }) {\n  if (url.search) redirect(301, '/');\n}")).toBeUndefined();
    expect(always("export function load() {\n  try {\n    redirect(301, '/');\n  } catch {}\n}")).toBeUndefined();
    expect(always("export function load() {\n  const go = () => redirect(301, '/');\n  go();\n}")).toBeUndefined();
    expect(
      always(
        "export function load({ locals }) {\n  if (locals.user) return { user: locals.user };\n  redirect(302, '/login');\n}"
      )
    ).toBeUndefined();
    expect(always("export function actions() {\n  redirect(303, '/');\n}")).toBeUndefined();
    expect(
      facts("export function load() {\n  redirect(301, '/');\n}", 'src/routes/+page.ts').loadNeverRenders
    ).toBeUndefined();
  });
});

const prefix = (find: string, replacement: string | null): KitAlias => ({ find, replacement, match: 'prefix' });
const contents = (find: string, replacement: string | null): KitAlias => ({ find, replacement, match: 'contents' });
const exact = (find: string, replacement: string | null): KitAlias => ({ find, replacement, match: 'exact' });
const LIB = prefix('$lib', 'src/lib');
const IMPORTER = 'src/routes/a/+page.server.ts';
const resolve = (spec: string, aliases?: KitAlias[]) => resolveRepoLocalPath(spec, IMPORTER, aliases);

describe('resolveRepoLocalPath — alias entries', () => {
  it('resolves a prefix entry for the bare key and for a nested specifier', () => {
    const aliases = [LIB, prefix('$a', 'src/a')];
    expect(resolve('$a', aliases)).toBe('src/a');
    expect(resolve('$a/x/y.svelte.ts', aliases)).toBe('src/a/x/y.svelte.ts');
  });

  it('a contents entry matches a nested specifier but not the bare key', () => {
    const aliases = [LIB, contents('$a', 'src/a')];
    expect(resolve('$a/x', aliases)).toBe('src/a/x');
    expect(resolve('$a', aliases)).toBeUndefined();
  });

  it('an exact entry matches the bare key but not a nested specifier', () => {
    const aliases = [LIB, exact('$a', 'src/a')];
    expect(resolve('$a', aliases)).toBe('src/a');
    expect(resolve('$a/x', aliases)).toBeUndefined();
  });

  it('takes the FIRST matching entry, not the one with the longest key', () => {
    // Kit pushes entries in declaration order and Vite's alias plugin uses entries.find(),
    // so `$a` answers `$a/b/c` and the `$a/b` entry is unreachable. A longest-key rule would
    // answer src/y/c — a different, possibly existing file.
    const aliases = [LIB, prefix('$a', 'src/x'), prefix('$a/b', 'src/y')];
    expect(resolve('$a/b/c', aliases)).toBe('src/x/b/c');
  });

  it('resolves the same pair differently when the declaration order is reversed', () => {
    const aliases = [LIB, prefix('$a/b', 'src/y'), prefix('$a', 'src/x')];
    expect(resolve('$a/b/c', aliases)).toBe('src/y/c');
  });

  it('an opaque entry blocks rather than falling through to a later entry', () => {
    // undefined is also what today's code answers for this specifier, so this pins the
    // "no worse than today" claim as well as the blocking behaviour.
    const aliases = [LIB, prefix('$a', null), prefix('$a/b', 'src/y')];
    expect(resolve('$a/b/c', aliases)).toBeUndefined();
  });

  it('does not match across a segment boundary', () => {
    expect(resolve('$libFoo/x', [LIB])).toBeUndefined();
  });

  it('resolves above the project root only inside a directory an alias names there', () => {
    const aliases = [LIB, prefix('$out', '../../plugins')];
    expect(resolve('$out/a/View.svelte', aliases)).toBe('../../plugins/a/View.svelte');
    expect(resolveRepoLocalPath('./Hero.svelte', '../../plugins/a/View.svelte', aliases)).toBe(
      '../../plugins/a/Hero.svelte'
    );
    expect(resolveRepoLocalPath('../../widgets/x', '../../plugins/a/View.svelte', aliases)).toBeUndefined();
    expect(resolve('$out/../../x', aliases)).toBeUndefined();
    expect(resolve('../../../../../sibling/x', aliases)).toBeUndefined();
    expect(resolve('../../../../../sibling/x', [LIB])).toBeUndefined();
  });

  it('returns undefined for a literal absolute alias value, rather than a bogus project-relative path', () => {
    // Unchecked, normalizePosix drops the leading empty segment of `/opt/shared/src/x` and
    // answers `opt/shared/src/x` — a project-relative path that names a different, possibly
    // existing file. An absolute target is outside the analyzed project by definition.
    expect(resolve('$shared/x', [LIB, prefix('$shared', '/opt/shared/src')])).toBeUndefined();
  });

  it('returns undefined for a Windows drive-letter absolute alias value', () => {
    // Values are posixified first, so a config's `'C:\\shared\\src'` becomes `C:/shared/src` —
    // it doesn't start with `/`, so the plain absolute-path guard misses it and it would
    // otherwise pass through as a bogus project-relative path.
    expect(resolve('$shared/x', [LIB, prefix('$shared', 'C:/shared/src')])).toBeUndefined();
  });

  it('resolves a nested specifier under a value that names a file, without special-casing it', () => {
    // Kit never branches on whether the value is a file, so neither does this: the nonsense
    // path simply matches no real file downstream.
    expect(resolve('$f/x', [LIB, prefix('$f', 'src/f.js')])).toBe('src/f.js/x');
  });

  it('defaults to $lib -> src/lib when no list is passed', () => {
    expect(resolveRepoLocalPath('$lib/q.svelte.ts', IMPORTER)).toBe('src/lib/q.svelte.ts');
  });

  it('resolves a bare $lib under the default list', () => {
    // A deliberate widening: today this returns undefined. Kit's prefix mode resolves it.
    expect(resolveRepoLocalPath('$lib', IMPORTER)).toBe('src/lib');
  });

  it('resolves a $lib specifier to undefined when the $lib entry is opaque', () => {
    // An unreadable kit.files.lib compiles to { find: '$lib', replacement: null, match: 'prefix' }.
    // The opaque-entry-blocks behaviour already covers this generically; this pins it for $lib
    // specifically, since $lib's own exemption logic (libServerRoot) depends on this staying true.
    expect(resolve('$lib/x.svelte.ts', [prefix('$lib', null)])).toBeUndefined();
  });

  it('resolves a relative specifier whatever the list says', () => {
    expect(resolve('../../lib/q.svelte.ts', [LIB, prefix('.', 'src/nonsense')])).toBe('src/lib/q.svelte.ts');
  });

  it('returns undefined for a bare package', () => {
    expect(resolve('drizzle-orm', [LIB, prefix('$a', 'src/a')])).toBeUndefined();
  });
});

describe('parseKitModuleFacts — alias-resolved specifiers', () => {
  const src = `import { s } from '$a/store.svelte';\ns.set(1);\n`;
  const aliases: KitAlias[] = [
    { find: '$lib', replacement: 'src/lib', match: 'prefix' },
    { find: '$a', replacement: 'src/a', match: 'prefix' }
  ];

  it('records no runes-module import for an unknown alias', () => {
    expect(parseKitModuleFacts(src, 'src/routes/+page.server.ts').runesModuleImports).toEqual([]);
  });

  it('records the import once the alias list explains the specifier', () => {
    expect(parseKitModuleFacts(src, 'src/routes/+page.server.ts', aliases).runesModuleImports).toEqual([
      { source: '$a/store.svelte', resolved: 'src/a/store.svelte.ts', names: ['s'], line: 1 }
    ]);
  });

  it('records the set-call write once the alias list explains the specifier', () => {
    const wrapped = `import { s } from '$a/store.svelte';\nexport function load() {\n  s.set(1);\n}\n`;
    expect(parseKitModuleFacts(wrapped, 'src/routes/+page.server.ts').importedStateWrites).toEqual([]);
    expect(parseKitModuleFacts(wrapped, 'src/routes/+page.server.ts', aliases).importedStateWrites).toEqual([
      { name: 's', line: 3, via: 'set-call' }
    ]);
  });
});

describe('parseKitModuleFacts — loadGated (loads that send a request without a session away)', () => {
  const gated = (body: string, imports = "import { redirect, error } from '@sveltejs/kit';\n") =>
    facts(imports + body, 'src/routes/(app)/+layout.server.ts').loadGated;
  it('is set for a top-level negated read of locals that redirects or errors 401/403', () => {
    expect(gated("export const load = async ({ locals }) => {\n  if (!locals.user) redirect(302, '/login');\n};")).toBe(
      true
    );
    expect(
      gated('export function load(event) {\n  if (!event.locals.session) {\n    throw redirect(303, `/login`);\n  }\n}')
    ).toBe(true);
    expect(
      gated(
        'export async function load({ locals }) {\n  const session = await locals.auth();\n  if (!session) error(401);\n}'
      )
    ).toBe(true);
    expect(
      gated("export function load({ locals: { user } }) {\n  if (!user || !user.admin) return redirect(302, '/');\n}")
    ).toBe(true);
  });
  it('is set when a negated locals read is any operand of an ||, whatever the other operands read', () => {
    expect(
      gated(
        "export function load({ locals, url }) {\n  if (!url.searchParams || !locals.user) redirect(302, '/login');\n}"
      )
    ).toBe(true);
    expect(
      gated(
        "export function load({ locals, url }) {\n  if (!locals.user || url.pathname === '/admin') redirect(302, '/login');\n}"
      )
    ).toBe(true);
  });
  it('is not set for a test that also reads the URL, a positive test, a non-auth error, or a gate after a return', () => {
    expect(
      gated(
        "export function load({ locals, url }) {\n  if (!locals.user && url.pathname !== '/') redirect(302, '/login');\n}"
      )
    ).toBeUndefined();
    expect(
      gated("export function load({ locals }) {\n  if (locals.user) redirect(302, '/dashboard');\n}")
    ).toBeUndefined();
    expect(gated('export function load({ locals }) {\n  if (!locals.db) error(500);\n}')).toBeUndefined();
    expect(
      gated(
        "export function load({ locals, url }) {\n  if (url.search) return {};\n  if (!locals.user) redirect(302, '/login');\n}"
      )
    ).toBeUndefined();
    expect(
      gated("export function load({ locals }) {\n  if (!locals.user) redirect(302, '/login');\n}", '')
    ).toBeUndefined();
  });
  it('is not set when the session read depends on the request, the binding is reassigned, or the exit can be bypassed', () => {
    expect(
      gated("export function load({ locals, url }) {\n  if (!locals.get(url.pathname)) redirect(302, '/login');\n}")
    ).toBeUndefined();
    expect(
      gated("export function load({ locals, params }) {\n  if (!locals[params.k]) redirect(302, '/login');\n}")
    ).toBeUndefined();
    expect(
      gated(
        "export function load({ locals, url }) {\n  let user = locals.user;\n  user = url.searchParams.get('u');\n  if (!user) redirect(302, '/login');\n}"
      )
    ).toBeUndefined();
    expect(
      gated(
        "export function load({ locals, url }) {\n  if (!locals.user) {\n    if (url.search) return {};\n    redirect(302, '/login');\n  }\n}"
      )
    ).toBeUndefined();
  });
  it('is not set when load binds its own redirect or error, inline or exported as a name', () => {
    const own = [
      'export const load = ({ locals }) => {\n  const redirect = () => ({});\n  if (!locals.user) return redirect();\n  return {};\n};',
      'const go = ({ locals }) => {\n  const redirect = () => ({});\n  if (!locals.user) return redirect();\n  return {};\n};\nexport const load = go;',
      'export function load({ locals }) {\n  if (!locals.user) error(401);\n  function error() {}\n}',
      "export function load({ locals }) {\n  if (!locals.user) redirect(302, '/login');\n  if (locals.x) {\n    var redirect = () => {};\n  }\n}"
    ];
    for (const src of own) expect(gated(src), src).toBeUndefined();
    expect(
      gated(
        "const go = ({ locals }) => {\n  const other = () => ({});\n  if (!locals.user) redirect(302, '/login');\n  return other();\n};\nexport const load = go;"
      )
    ).toBe(true);
  });
  it('is not set when the branch binds its own redirect, which hides the import only inside that branch', () => {
    expect(
      gated(
        "const go = ({ locals }) => {\n  if (!locals.user) {\n    const redirect = () => ({});\n    redirect(302, '/login');\n  }\n  return {};\n};\nexport const load = go;"
      )
    ).toBeUndefined();
    expect(
      gated(
        "export function load({ locals }) {\n  if (locals.x) {\n    const redirect = () => ({});\n  }\n  if (!locals.user) redirect(302, '/login');\n}"
      )
    ).toBe(true);
  });
  it('reads error() by its import, not by its local name', () => {
    const kit = (spec: string) => `import { ${spec} } from '@sveltejs/kit';\n`;
    const load = (call: string) => `export function load({ locals }) {\n  if (!locals.user) ${call};\n}`;
    expect(gated(load('fail(500)'), kit('error as fail'))).toBeUndefined();
    expect(gated(load('fail(401)'), kit('error as fail'))).toBe(true);
    expect(gated(load("error(302, '/login')"), kit('redirect as error'))).toBe(true);
  });
  it('reads a string-keyed locals destructuring, an optional-chained read, error 403 and a block that exits after a log', () => {
    const load = (params: string, body: string) => `export async function load(${params}) {\n${body}\n}`;
    expect(gated(load("{ 'locals': l }", "  if (!l.user) redirect(302, '/login');"))).toBe(true);
    expect(gated(load('{ locals }', "  if (!locals.session?.user) redirect(302, '/login');"))).toBe(true);
    expect(gated(load('{ locals }', '  if (!locals.user) error(403);'))).toBe(true);
    expect(
      gated(load('{ locals }', "  if (!locals.user) {\n    console.log('anon');\n    redirect(302, '/login');\n  }"))
    ).toBe(true);
  });
  it('is not set for reads of anything but locals, an && of reads, or a branch that does not exit with a redirect or 401/403', () => {
    const load = (params: string, body: string) => `export async function load(${params}) {\n${body}\n}`;
    const none = [
      load('{ url, locals }', "  if (!url.username) redirect(302, '/login');"),
      load('event', "  const other = getOther();\n  if (!other.locals.user) redirect(302, '/login');"),
      load('event', '  if (!event) error(401);'),
      load('event', '  if (!event.platform) error(401);'),
      load('{ locals }', "  if (!locals.user && !locals.admin) redirect(302, '/login');"),
      load('{ locals, url }', "  if ((!locals.user && url.search) || url.hash) redirect(302, '/login');"),
      load('{ locals }', "  if (!locals.user) throw new Error('no');"),
      load('{ locals }', '  if (!locals.user) return { guest: true };'),
      load('{ locals }', "  if (!locals.user) {\n    console.log('anon');\n  }"),
      load('{ locals }', "  const x = 1;\n  if (!x) redirect(302, '/login');")
    ];
    for (const src of none) expect(gated(src), src).toBeUndefined();
    expect(
      gated(
        load('{ locals }', '  if (!locals.user) return fail(401);'),
        "import { redirect, error, fail } from '@sveltejs/kit';\n"
      )
    ).toBeUndefined();
  });
  it('leaves the other facts intact when load reads its event directly', () => {
    const f = facts(
      'export function load(event) {\n  const e = event;\n  if (!e) return;\n}\nlet n = 0;\nexport function GET() {\n  n = 1;\n}'
    );
    expect(f.loadGated).toBeUndefined();
    expect(f.moduleStateReassignments).toHaveLength(1);
  });
});

describe('parseKitModuleFacts — collection edges', () => {
  it("takes a store's updater from a function declaration, and nothing else bound by name", () => {
    const src = [
      "import { count } from '$lib/stores';",
      'function bump(n) {',
      '  return n + 1;',
      '}',
      'const table = { name: "posts" };',
      'export default function () {}',
      'export const actions = {',
      '  default: async () => {',
      '    count.update(bump);',
      '    count.update(table);',
      '  }',
      '};'
    ].join('\n');
    expect(facts(src).importedStateWrites).toEqual([{ name: 'count', line: 9, via: 'set-call' }]);
  });

  it('records value specifiers only, and no side-effect import, as a runes-module import', () => {
    const src = [
      "import { type Quiz, quiz } from '$lib/quiz.svelte.js';",
      "import '$lib/setup.svelte.js';",
      'export function load() {}'
    ].join('\n');
    expect(facts(src).runesModuleImports).toEqual([
      { source: '$lib/quiz.svelte.js', resolved: 'src/lib/quiz.svelte.js', names: ['quiz'], line: 1 }
    ]);
  });

  it('treats var as module state and const as not', () => {
    const src = [
      'var hits = 0;',
      'const limit = 10;',
      'export function load() {',
      '  hits++;',
      '  limit = 20;',
      '  return hits;',
      '}'
    ].join('\n');
    expect(facts(src).moduleStateReassignments).toEqual([{ name: 'hits', line: 4, inHandler: true }]);
  });

  it('flags every module binding a destructuring assignment writes', () => {
    const src = [
      'let first;',
      'let second;',
      'let unrelated;',
      'export function load({ pair }) {',
      '  [first, { second }] = pair;',
      '  ({ first } = pair);',
      '}'
    ].join('\n');
    expect(facts(src).moduleStateReassignments).toEqual([
      { name: 'first', line: 5, inHandler: true },
      { name: 'second', line: 5, inHandler: true },
      { name: 'first', line: 6, inHandler: true }
    ]);
  });

  it('honours a browser guard at the top level, and its own module bindings', () => {
    const src = [
      "import { browser } from '$app/environment';",
      'if (browser) console.log(window.innerWidth);',
      'const document = { title: "x" };',
      'console.log(document.title);',
      'export function load() {}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').browserGlobalRefs).toEqual([]);
  });

  it('counts a write that starts right where a browser-only branch ends', () => {
    const src = [
      "import { browser } from '$app/environment';",
      'let a;',
      'let b;',
      'export function load() {',
      '  if(browser){a=1}b=2;',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+page.ts').moduleStateReassignments).toEqual([
      { name: 'b', line: 5, inHandler: true }
    ]);
  });

  it('sorts browser-global refs by line across the top-level and handler scans', () => {
    const src = [
      'export function load() {',
      '  return { w: window.innerWidth };',
      '}',
      'const t = document.title;',
      'export const ssrOnly = navigator.language;',
      'export function GET() {',
      '  return localStorage.length;',
      '}'
    ].join('\n');
    expect(facts(src, 'src/routes/+server.ts').browserGlobalRefs).toEqual([
      { name: 'window', line: 2, inHandler: true },
      { name: 'document', line: 4, inHandler: false },
      { name: 'navigator', line: 5, inHandler: false },
      { name: 'localStorage', line: 7, inHandler: true }
    ]);
  });

  it('does not take reads of an imported binding for writes', () => {
    const src = [
      "import { state } from './shared.js';",
      'export function load() {',
      '  if (state.count > 0) return state.value;',
      '  return { ready: state.ready };',
      '}'
    ].join('\n');
    const f = facts(src);
    expect(f.importedStateWrites).toEqual([]);
    expect(f.importedStateWritesOutsideHandlers).toEqual([]);
  });

  it('does not take a binding the module exports under another name for an import', () => {
    const src = [
      'const cache = { hits: 0 };',
      'export { cache as shared };',
      'export function load() {',
      '  cache.hits = 1;',
      '}'
    ].join('\n');
    expect(facts(src).importedStateWrites).toEqual([]);
  });

  it("takes a namespace import's own set function for a call, not a store write", () => {
    const src = [
      "import * as gist from '$lib/db/gist.js';",
      'export async function PUT({ params }) {',
      '  await gist.set(params.id, {});',
      '}'
    ].join('\n');
    expect(facts(src).importedStateWrites).toEqual([]);
  });

  it('names the export a deep namespace store write targets', () => {
    const src = [
      "import * as stores from '$lib/stores';",
      'export function load() {',
      '  stores.user.profile.set(null);',
      '}'
    ].join('\n');
    expect(facts(src).storeWriteTargets).toEqual([
      { name: 'stores', imported: 'user', resolved: 'src/lib/stores', line: 3 }
    ]);
  });

  it('keeps store-write targets to handlers', () => {
    const src = "import { count } from '$lib/stores';\nfunction reset() {\n  count.set(0);\n}";
    const f = facts(src);
    expect(f.importedStateWritesOutsideHandlers).toEqual([{ name: 'count', line: 3 }]);
    expect(f).not.toHaveProperty('storeWriteTargets');
  });

  it('flags every target form of a destructuring assignment into an imported binding', () => {
    const at = (line: string) =>
      facts(`import { state } from './shared.js';\nexport function load({ obj, arr }) {\n  ${line}\n}`)
        .importedStateWrites;
    const hit = [{ name: 'state', line: 3, via: 'assignment' }];
    expect(at('({ a: state.y } = obj);')).toEqual(hit);
    expect(at('({ ...state.rest } = obj);')).toEqual(hit);
    expect(at('[, state.second] = arr;')).toEqual(hit);
    expect(at('[state.x = 0] = arr;')).toEqual(hit);
    expect(at('[...state.rest] = arr;')).toEqual(hit);
    expect(at('({ a: local } = obj);')).toEqual([]);
  });

  it('flags each imported root a destructuring assignment writes, once per root', () => {
    const src = [
      "import { first, second } from './shared.js';",
      'export function load({ obj, rows }) {',
      '  [first.x, second.y] = rows;',
      '  ({ a: first.a, b: [first.b, second.b] } = obj);',
      '  for ([second.x, first.x] of rows) {}',
      '}',
      '({ a: first.top, b: second.top } = {});'
    ].join('\n');
    const f = facts(src);
    expect(f.importedStateWrites).toEqual([
      { name: 'first', line: 3, via: 'assignment' },
      { name: 'second', line: 3, via: 'assignment' },
      { name: 'first', line: 4, via: 'assignment' },
      { name: 'second', line: 4, via: 'assignment' },
      { name: 'second', line: 5, via: 'assignment' },
      { name: 'first', line: 5, via: 'assignment' }
    ]);
    expect(f.importedStateWritesOutsideHandlers).toEqual([
      { name: 'first', line: 7 },
      { name: 'second', line: 7 }
    ]);
  });
});

describe('parseKitModuleFacts — pendingFlagGuard (a load guarded by an imported flag)', () => {
  const guard = (imports: string, body: string, params = '') =>
    facts(
      `import { redirect, error } from '@sveltejs/kit';\n${imports}\nexport async function load(${params}) {\n${body}\n}`,
      'src/routes/+page.server.ts'
    ).pendingFlagGuard;
  const named = "import { ENABLED } from '$lib/flags';";
  const hit = { resolved: 'src/lib/flags', name: 'ENABLED' };

  it('reads a leading if (!FLAG) whose branch exits first, in every exit form', () => {
    expect(guard(named, "  if (!ENABLED) redirect(307, '/');")).toEqual(hit);
    expect(guard(named, "  if (!ENABLED) throw redirect(307, '/');")).toEqual(hit);
    expect(guard(named, '  if (!ENABLED) return error(404);')).toEqual(hit);
    expect(guard(named, "  const n = 1;\n  if (!ENABLED) { console.log('off'); error(404); }")).toEqual(hit);
  });

  it("is absent when the flag's name or the exit's is bound by the load itself, by its own name or in the branch", () => {
    const load = (fn: string) =>
      facts(
        `import { redirect } from '@sveltejs/kit';\n${named}\nconst go = ${fn};\nexport const load = go;`,
        'src/routes/+page.server.ts'
      ).pendingFlagGuard;
    expect(load("function ENABLED() {\n  if (!ENABLED) redirect(307, '/');\n  return {};\n}")).toBeUndefined();
    expect(load("function other() {\n  if (!ENABLED) redirect(307, '/');\n  return {};\n}")).toEqual(hit);
    expect(
      guard(named, '  if (!ENABLED) {\n    const redirect = () => ({});\n    redirect();\n  }\n  return {};')
    ).toBeUndefined();
  });

  it('names the export an aliased import reads, and the member a guard tests', () => {
    expect(guard("import { ENABLED as on } from '$lib/flags';", '  if (!on) error(404);')).toEqual(hit);
    expect(guard("import { flags } from '$lib/flags';", '  if (!flags.beta) error(404);')).toEqual({
      resolved: 'src/lib/flags',
      name: 'flags',
      member: 'beta'
    });
  });

  it('is absent for a namespace import, a branch that may not exit, or a guard after a return', () => {
    expect(guard("import * as flags from '$lib/flags';", '  if (!flags.BETA) error(404);')).toBeUndefined();
    expect(guard(named, "  if (!ENABLED) console.log('off');")).toBeUndefined();
    expect(guard(named, "  if (!ENABLED) track('off');")).toBeUndefined();
    expect(guard(named, "  if (!ENABLED) { console.log('off'); }")).toBeUndefined();
    expect(guard(named, '  if (!ENABLED) { if (Math.random() > 0.5) return {}; error(404); }')).toBeUndefined();
    expect(guard(named, '  while (!ENABLED) await tick();')).toBeUndefined();
    expect(guard(named, '  if (Math.random() > 0.5) return {};\n  if (!ENABLED) error(404);')).toBeUndefined();
  });

  it("is absent when the flag or the exit is one of the load's own bindings", () => {
    expect(guard(named, '  if (!ENABLED) error(404);', '{ ENABLED }')).toBeUndefined();
    expect(guard(named, '  function ENABLED() {}\n  if (!ENABLED) error(404);')).toBeUndefined();
    expect(guard("import { Flag } from '$lib/flags';", '  class Flag {}\n  if (!Flag) error(404);')).toBeUndefined();
    expect(guard(named, '  function error() {}\n  if (!ENABLED) error(404);')).toBeUndefined();
    expect(guard(named, '  if (!ENABLED) error(404);\n  {\n    var ENABLED = true;\n  }')).toBeUndefined();
    expect(guard(named, '  if (!ENABLED) error(404);\n  for (var error of []);')).toBeUndefined();
  });
});

describe('parseKitModuleFacts — pendingLoadFactory', () => {
  it('reads the imported function the load export calls, not another export', () => {
    const src = [
      "import { makeLoad, makeOther } from '$lib/load';",
      'export const prerender = makeOther();',
      "export const load = makeLoad('/x');"
    ].join('\n');
    expect(facts(src).pendingLoadFactory).toEqual({ resolved: 'src/lib/load', name: 'makeLoad' });
  });

  it('reads a load exported as a name bound in the same file to the call, unless the file assigns the name again', () => {
    const imp = "import { makeLoad } from '$lib/load';\n";
    expect(facts(`${imp}const l = makeLoad('/x');\nexport const load = l;`).pendingLoadFactory).toEqual({
      resolved: 'src/lib/load',
      name: 'makeLoad'
    });
    const moved = `${imp}let l = makeLoad('/x');\nl = () => ({});\n`;
    expect(facts(`${moved}export const load = l;`).pendingLoadFactory).toBeUndefined();
    expect(facts(`${moved}export { l as load };`).pendingLoadFactory).toBeUndefined();
  });
  it('does not read a load export the file assigns again', () => {
    const src = "import { makeLoad } from '$lib/load';\nexport let load = makeLoad('/x');\nload = () => ({});";
    expect(facts(src).pendingLoadFactory).toBeUndefined();
  });
});

describe('parseClientExports', () => {
  it('names exports built from an installed package or a plain local class, and nothing else', () => {
    const src = [
      "import { PrismaClient } from '@prisma/client';",
      "import { drizzle } from 'drizzle-orm/node-postgres';",
      "import Redis from 'ioredis';",
      "import { SvelteKitAuth } from '@auth/sveltekit';",
      "import { writable } from 'svelte/store';",
      "import { persisted } from 'svelte-persisted-store';",
      "import { Local } from './local';",
      "import { Aliased } from '$lib/aliased';",
      "import { Scoped } from '@/scoped';",
      "import { Tilde } from '~/tilde';",
      "import { Hash } from '#hash';",
      'class Plain {}',
      'class Cached {',
      '  cache = new Map();',
      '}',
      'class Built {',
      '  constructor() {',
      '    this.seen = new Set();',
      '  }',
      '}',
      'class Busy {',
      '  constructor() {',
      '    this.n = 0;',
      '    this.seen = new Set();',
      '  }',
      '}',
      'class Conn {',
      '  constructor() {',
      "    this.url = 'x';",
      '  }',
      '}',
      'class Lazy {',
      '  reset() {',
      '    this.cache = new Map();',
      '  }',
      '}',
      'class Derived extends Plain {}',
      'function Factory() {}',
      'export { Cached as CachedStore };',
      'export const prisma = new PrismaClient();',
      'export const db = drizzle(process.env.DB);',
      'export const redis = await new Redis();',
      'export const auth = SvelteKitAuth({});',
      'export const viaMember = Redis.createClient();',
      'export const plain = new Plain();',
      'export const cached = new Cached();',
      'export const built = new Built();',
      'export const busy = new Busy();',
      'export const conn = new Conn();',
      'export const lazy = new Lazy();',
      'export const derived = new Derived();',
      'export const made = new Factory();',
      'export const store = writable(0);',
      "export const saved = persisted('k', 0);",
      'export const local = new Local();',
      'export const aliased = new Aliased();',
      'export const scoped = new Scoped();',
      'export const tilde = new Tilde();',
      'export const hash = new Hash();',
      'export const { destructured } = new PrismaClient();'
    ].join('\n');
    expect([...parseClientExports(src, 'src/lib/server/db.ts')].sort()).toEqual([
      'auth',
      'conn',
      'db',
      'lazy',
      'plain',
      'prisma',
      'redis',
      'viaMember'
    ]);
  });

  it('names an export built by a member constructor of an installed package, but not of a local module or class', () => {
    const src = [
      "import pg from 'pg';",
      "import * as Redis from 'ioredis';",
      "import * as stores from 'svelte/store';",
      "import { Local } from './local';",
      'class Plain {}',
      'export const pool = new pg.Pool();',
      'export const cluster = new Redis.default.Cluster([]);',
      'export const store = new stores.Store();',
      'export const local = new Local.Inner();',
      'export const plain = new Plain.Inner();'
    ].join('\n');
    expect([...parseClientExports(src, 'src/lib/server/db.ts')].sort()).toEqual(['cluster', 'pool']);
  });
});

describe('parseKitModuleFacts — loadNeverRenders edges', () => {
  const kit = "import { redirect } from '@sveltejs/kit';\nimport { building } from '$app/environment';\n";
  const never = (body: string, before = '') =>
    facts(`${kit}${before}export async function load() {\n${body}\n}`, 'src/routes/+page.server.ts');

  it('reads an if/else whose braced branches both redirect', () => {
    expect(
      never("  if (Math.random() > 0.5) {\n    redirect(307, '/a');\n  } else {\n    redirect(307, '/b');\n  }")
        .loadNeverRenders
    ).toBe(true);
  });

  it('does not take a returned catch parameter or a thrown unawaited async helper for a redirect', () => {
    expect(
      never("  try {\n    redirect(307, '/a');\n  } catch (e) {\n    return e;\n  }").loadNeverRenders
    ).toBeUndefined();
    expect(
      never('  throw go();', "async function go() {\n  redirect(307, '/a');\n}\n").loadNeverRenders
    ).toBeUndefined();
  });

  it('takes a class the body declares under the import name for a different binding', () => {
    expect(never("  class redirect {}\n  redirect(307, '/a');").loadNeverRenders).toBeUndefined();
  });

  it('reads a while loop on building as entered at build time and skipped on a request', () => {
    const parsed = never("  while (building) return {};\n  redirect(307, '/a');");
    expect(parsed.loadNeverRenders).toBeUndefined();
    expect(parsed.loadNeverRendersOutsideBuild).toBe(true);
  });

  it('takes a var in a nested block for a binding of the whole load, but not a let or a var in a nested function', () => {
    for (const test of ['while', 'if']) {
      const parsed = never(
        `  {\n    var building = true;\n  }\n  ${test} (building) return {};\n  redirect(307, '/a');`
      );
      expect(parsed.loadNeverRenders).toBeUndefined();
      expect(parsed.loadNeverRendersOutsideBuild).toBeUndefined();
    }
    expect(
      never("  if (Math.random() > 0.5) {\n    var redirect = log;\n  }\n  redirect(307, '/a');").loadNeverRenders
    ).toBeUndefined();
    expect(never("  for (var redirect of []);\n  redirect(307, '/a');").loadNeverRenders).toBeUndefined();
    expect(never("  {\n    var { redirect } = obj;\n  }\n  redirect(307, '/a');").loadNeverRenders).toBeUndefined();
    expect(
      never('  go();', "function go() {\n  {\n    var redirect = log;\n  }\n  redirect(307, '/a');\n}\n")
        .loadNeverRenders
    ).toBeUndefined();
    expect(never("  {\n    let redirect = log;\n  }\n  redirect(307, '/a');").loadNeverRenders).toBe(true);
    expect(never("  const f = () => {\n    var redirect = log;\n  };\n  redirect(307, '/a');").loadNeverRenders).toBe(
      true
    );
    expect(
      never("  class A {\n    static {\n      var redirect = log;\n    }\n  }\n  redirect(307, '/a');").loadNeverRenders
    ).toBe(true);
  });
});

describe('parseInMemoryExports', () => {
  it('names exports initialised to a container, and not to functions, facades or other values', () => {
    const src = [
      'function get() {}',
      'function set() {}',
      'export let pending;',
      'export const count = 0;',
      'export const list = [];',
      'export const obj = { a: 1 };',
      'export const empty = {};',
      'export const refs = { count, list };',
      'export const methods = { get() {}, set };',
      'export const fnExprs = { a: function () {}, b: () => 1 };',
      'export const mixed = { a: function () {}, b: 1 };',
      'export const facade = { ...clients };',
      "export const facadeWithName = { ...clients, name: 'db' };",
      'export const facadeWithMap = { ...clients, cache: new Map() };',
      'export const facadeWithNested = { ...clients, inner: { x: 1 } };',
      'export const map = new Map();',
      'export const custom = new Custom();',
      'export const viaGlobal = new globalThis.Map();',
      'class Klass {}',
      'export const reg = { Klass };',
      'export const { de } = { de: [] };'
    ].join('\n');
    expect([...parseInMemoryExports(src, 'src/lib/state.ts')].sort()).toEqual([
      'empty',
      'facadeWithMap',
      'facadeWithNested',
      'list',
      'map',
      'mixed',
      'obj',
      'refs',
      'reg'
    ]);
  });

  it('reads a container through a type assertion around it or a property', () => {
    const src = [
      'function get() {}',
      'export const seen = new Map() as Map<string, number>;',
      'export const rows = [] satisfies Row[];',
      'export const byId = {} as unknown as Record<string, Row>;',
      'export const facadeWithMap = { ...clients, cache: new Map() as Cache };',
      'export const methods = { get: get as Getter, set: (() => {}) as Setter } as Api;',
      'export const custom = new Custom() as Map<string, number>;'
    ].join('\n');
    expect([...parseInMemoryExports(src, 'src/lib/state.ts')].sort()).toEqual([
      'byId',
      'facadeWithMap',
      'rows',
      'seen'
    ]);
  });
});

describe('parseFalseExports', () => {
  it('names const exports that are false, and the false own properties after the last computed or spread key', () => {
    const src = [
      'const dyn = "x";',
      'let C = false;',
      'export const A = false;',
      'export const B = true;',
      'export let D = false;',
      'export const { E } = { E: false };',
      'export { C };',
      'export const flags = { on: true, off: false, [dyn]: false, kept: false, other: true };',
      "export const quoted = { early: false, 'str': false, 1: false, late: false, 'early': true };",
      'export const spread = { early: false, ...rest, late: false };',
      'export const proto = { early: false, __proto__: false, late: false };',
      "export const quotedProto = { early: false, '__proto__': false };"
    ].join('\n');
    expect([...parseFalseExports(src, 'src/lib/flags.ts')].sort()).toEqual([
      'A',
      'flags.kept',
      'proto.early',
      'proto.late',
      'quoted.1',
      'quoted.late',
      'quoted.str',
      'quotedProto.early',
      'spread.late'
    ]);
  });

  it('drops a false member the module writes to, and every member of one written through a computed key', () => {
    const src = [
      'export const assigned = { on: false, off: false };',
      'assigned.on = true;',
      'export const quoted = { on: false, off: false };',
      "quoted['on'] ||= true;",
      'export const updated = { on: false, off: false };',
      'updated.on++;',
      'export const deleted = { on: false, off: false };',
      'delete deleted.on;',
      'export const arrayPat = { on: false, off: false };',
      '[arrayPat.on] = [true];',
      'export const objectPat = { on: false, off: false };',
      '({ v: objectPat.on = objectPat.off } = { v: true });',
      'export const looped = { on: false, off: false };',
      'for (looped.on of [true]);',
      'export const cast = { on: false, off: false };',
      '(cast as any).on = true;',
      'export const castTarget = { on: false, off: false };',
      '(castTarget.on as boolean) = true;',
      'export const restPat = { on: false, off: false };',
      '[...restPat.on] = [true];',
      'export const inFunction = { on: false, off: false };',
      'export function enable() { inFunction.on = true; }',
      'export const computed = { on: false, off: false };',
      'computed[key()] = true;',
      'export const shadowed = { on: false };',
      'function local(shadowed) { shadowed.on = true; }',
      'export const selfNamed = { on: false };',
      'const localFn = function selfNamed() { selfNamed.on = true; };',
      'export const selfClass = { on: false };',
      'const LocalClass = class selfClass { static m() { selfClass.on = true; } };',
      'export const castKey = { on: false, off: false };',
      "castKey['on' as const] = true;",
      'export const deeper = { on: false };',
      'deeper.on.x = 1;',
      'export const other = { on: false };',
      'other.extra = true;'
    ].join('\n');
    expect([...parseFalseExports(src, 'src/lib/flags.ts')].sort()).toEqual([
      'arrayPat.off',
      'assigned.off',
      'cast.off',
      'castKey.off',
      'castTarget.off',
      'deeper.on',
      'deleted.off',
      'inFunction.off',
      'looped.off',
      'objectPat.off',
      'other.on',
      'quoted.off',
      'restPat.off',
      'selfClass.on',
      'selfNamed.on',
      'shadowed.on',
      'updated.off'
    ]);
  });
});

describe('parseKitModuleFacts — export forms', () => {
  it('reads transformPageChunk tokens from exported consts only when const, and nothing outside the option', () => {
    const src = [
      "export const LANG = '%lang%';",
      "let MUTABLE = '%mut%';",
      "const outside = 'x'.replace('%outside%', '');",
      'export const handle = ({ event, resolve }) =>',
      '  resolve(event, {',
      "    filterSerializedResponseHeaders: (n) => n.replace('%hdr%', '') !== '',",
      "    transformPageChunk: ({ html }) => html.replace(LANG, 'en').replace(MUTABLE, '').includes('%inc%') ? html : html",
      '  });'
    ].join('\n');
    expect(facts(src, 'src/hooks.server.ts').pageChunkTokens).toEqual(['%lang%']);
  });

  it('reads a page-option export in every value form, but not a type-only one or a differently named one', () => {
    const prerendered = (src: string) => facts(src, 'src/routes/+page.ts').prerenderExported;
    expect(prerendered('export const a = 1, prerender = true;')).toBe(true);
    expect(prerendered('export function prerender() {}')).toBe(true);
    expect(prerendered('const a = 1;\nconst prerender = true;\nexport { a, prerender };')).toBe(true);
    expect(prerendered("const p = true;\nexport { p as 'prerender' };")).toBe(true);
    expect(prerendered('export function load() {}')).toBeUndefined();
    expect(prerendered('const a = 1;\nexport { a };')).toBeUndefined();
    expect(prerendered('type prerender = boolean;\nexport type { prerender };')).toBeUndefined();
    expect(prerendered('type prerender = boolean;\nexport { type prerender };')).toBeUndefined();
  });
});

describe('resolveRepoLocalPath — path edges', () => {
  it('resolves a bare . or .. against the importer, and refuses a path that climbs out of the project', () => {
    expect(resolve('.')).toBe('src/routes/a');
    expect(resolve('..')).toBe('src/routes');
    expect(resolveRepoLocalPath('../..', 'src/x.ts')).toBeUndefined();
  });
  it('drops empty path segments, from a doubled slash or a trailing-slash replacement', () => {
    expect(resolve('./nested//x')).toBe('src/routes/a/nested/x');
    expect(resolve('$lib/x', [prefix('$lib', 'src/lib/')])).toBe('src/lib/x');
  });
  it('resolves the bare key of an alias that names a directory above the project root', () => {
    expect(resolve('$out', [LIB, prefix('$out', '../../plugins')])).toBe('../../plugins');
  });
});

describe('parseKitModuleFacts — updaters, helpers and ssrTrue', () => {
  it('reads a function expression as an updater, and an argument-free update as no write', () => {
    const src = [
      "import { count } from '$lib/stores';",
      'export function load() {',
      '  count.update(function (n) {',
      '    return n + 1;',
      '  });',
      '  count.update();',
      '}'
    ].join('\n');
    expect(facts(src).importedStateWrites).toEqual([{ name: 'count', line: 3, via: 'set-call' }]);
  });
  it('takes a function inside an exported object other than actions for a helper', () => {
    const src = 'let n = 0;\nexport const config = {\n  onInit: () => {\n    n = 1;\n  }\n};';
    expect(facts(src).moduleStateReassignments).toEqual([{ name: 'n', line: 4, inHandler: false }]);
  });
  it('marks ssrTrue only when the ssr export itself is the literal true', () => {
    expect(
      facts('export const prerender = true;\nexport const ssr = flag;', 'src/routes/+page.ts').ssrTrue
    ).toBeUndefined();
    expect(facts("export const ssr = 'yes';", 'src/routes/+page.ts').ssrTrue).toBeUndefined();
  });
});
