import { describe, expect, it } from 'vitest';
import { parseKitModuleFacts } from '../src/kit-module-parse.js';

const facts = (...lines: string[]) => parseKitModuleFacts(lines.join('\n'), 'src/lib/data.remote.ts');

describe('parseKitModuleFacts: remote functions', () => {
  it('reads the function handed to query, command, form and prerender as a request handler', () => {
    const { moduleStateReassignments } = facts(
      "import { query, command, form, prerender } from '$app/server';",
      "import * as v from 'valibot';",
      'let last;',
      'export const a = query(async () => { last = 1; });',
      'export const b = command(v.string(), async (id) => { last = id; });',
      "export const c = form('unchecked', async (data) => { last = data; });",
      'export const d = prerender(() => { last = 4; }, { dynamic: true });'
    );
    expect(moduleStateReassignments).toEqual([4, 5, 6, 7].map((line) => ({ name: 'last', line, inHandler: true })));
  });

  it('reads a renamed import, a method such as query.batch, and a function named elsewhere in the file', () => {
    const { importedStateWrites } = facts(
      "import { query as q } from '$app/server';",
      "import { user } from '$lib/user.svelte';",
      'async function save(id) { user.id = id; }',
      'export const one = q(save);',
      "export const many = q.batch('unchecked', async (ids) => { user.ids = ids; return (id) => id; });"
    );
    expect(importedStateWrites).toEqual([
      { name: 'user', line: 3, via: 'assignment' },
      { name: 'user', line: 5, via: 'assignment' }
    ]);
  });

  it('does not read the function of a prerender that only runs at build time as a request handler', () => {
    const { moduleStateReassignments, browserGlobalRefs } = facts(
      "import { prerender } from '$app/server';",
      'let last;',
      'export const a = prerender(() => { last = window.name; });',
      "export const b = prerender('unchecked', () => { last = 2; }, { inputs: () => [1] });",
      'export const c = prerender(() => { last = 3; }, options);'
    );
    expect(moduleStateReassignments).toEqual([{ name: 'last', line: 5, inHandler: true }]);
    expect(browserGlobalRefs).toHaveLength(1);
  });

  it('reads a function named through an alias as build-only when prerender is all that takes either name', () => {
    const { moduleStateReassignments } = facts(
      "import { prerender, query } from '$app/server';",
      'let last;',
      'const work = () => { last = 1; };',
      'const alias = work;',
      'export const a = prerender(alias);',
      'const shared = () => { last = 2; };',
      'const other = shared;',
      'export const b = prerender(other);',
      'export const c = query(shared);'
    );
    expect(moduleStateReassignments).toEqual([{ name: 'last', line: 6, inHandler: true }]);
  });

  it('reads a file whose handler returns a function by its concise body', () => {
    expect(() =>
      parseKitModuleFacts('export const GET = () => () => window.name;', 'src/routes/api/+server.ts')
    ).not.toThrow();
  });

  it('takes the own name of a handler for the handler, not for the browser global', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      'export const a = query(async function location() { return location.name; });',
      'export const b = query(async function history() { return location.name; });'
    );
    expect(browserGlobalRefs.map(({ name, line }) => ({ name, line }))).toEqual([{ name: 'location', line: 3 }]);
  });

  it('scans the resolver a query.batch function returns as a request handler', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      "export const a = query.batch('unchecked', async (ids) => (id) => window.name);",
      "export const b = query.batch('unchecked', async (ids) => { return (id) => document.title; });"
    );
    expect(browserGlobalRefs.map(({ name, line, inHandler }) => ({ name, line, inHandler }))).toEqual([
      { name: 'window', line: 2, inHandler: true },
      { name: 'document', line: 3, inHandler: true }
    ]);
  });

  it('scans a query.batch resolver returned by name or by a branch', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      'const shared = (id) => window.name;',
      'const other = (id) => document.title;',
      "export const a = query.batch('unchecked', async (ids) => shared);",
      "export const b = query.batch('unchecked', async (ids) => { const pick = other; return ids.length ? pick : (id) => location.href; });",
      "export const c = query.batch('unchecked', async (ids) => { function own(id) { return history.length; } return own; });",
      "export const d = query.batch('unchecked', async (ids) => { var own = (id) => screen.width; return own; });"
    );
    expect(browserGlobalRefs.map(({ name, line, inHandler }) => ({ name, line, inHandler }))).toEqual([
      { name: 'window', line: 2, inHandler: true },
      { name: 'document', line: 3, inHandler: true },
      { name: 'location', line: 5, inHandler: true },
      { name: 'history', line: 6, inHandler: true },
      { name: 'screen', line: 7, inHandler: true }
    ]);
  });

  it('reads the name a query.batch function returns in the scope it is returned from', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      'const pick = (id) => window.name;',
      "export const a = query.batch('unchecked', async (ids) => { const pick = (id) => id; return pick; });",
      "export const b = query.batch('unchecked', async (pick) => pick);",
      "export const c = query.batch('unchecked', async (ids) => { let own = (id) => window.name; own = make(ids); return own; });",
      "export const d = query.batch('unchecked', async (ids) => { const one = two; const two = one; return one; });",
      "export const e = query.batch('unchecked', async (ids) => { if (ids.length) { var pick = make(ids); } return pick; });"
    );
    expect(browserGlobalRefs).toEqual([]);
  });

  it('reads the names the function around a query.batch resolver binds as its own', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      "export const a = query.batch('unchecked', async (ids) => { const document = await read(ids); return (id) => document.title; });",
      "export const b = query.batch('unchecked', async (location) => (id) => location.href);",
      "export const c = query.batch('unchecked', async (ids) => { const document = await read(ids); return (id) => window.name; });"
    );
    expect(browserGlobalRefs.map(({ name, line }) => ({ name, line }))).toEqual([{ name: 'window', line: 4 }]);
  });

  it('reads a query.batch resolver declared in a switch case, with the names the cases share', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      "export const a = query.batch('unchecked', async (ids) => { switch (ids.length) { default: const own = (id) => window.name; return own; } });",
      "export const b = query.batch('unchecked', async (ids) => { switch (ids.length) { case 0: const document = await read(ids); default: return (id) => document.title; } });",
      "export const c = query.batch('unchecked', async (ids) => { switch (history.length) { default: const history = await read(ids); return (id) => history.length; } });",
      "export const d = query.batch('unchecked', async (ids) => { switch (ids.length) { case 0: let own = (id) => window.name; default: own = make(ids); return own; } });"
    );
    expect(browserGlobalRefs.map(({ name, line }) => ({ name, line }))).toEqual([
      { name: 'window', line: 2 },
      { name: 'history', line: 4 }
    ]);
  });

  it('reads a browser guard that a query.batch resolver declares, only in that resolver', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      "export const a = query.batch('unchecked', async (ids) => (id) => { const live = typeof window !== 'undefined'; return live ? window.name : id; });",
      "export const b = query.batch('unchecked', async (ids) => (id) => { const live = typeof window !== 'undefined'; if (!live) return id; return window.name; });",
      "export const c = query.batch('unchecked', async (ids) => (id) => { const live = typeof window !== 'undefined'; return live ? id : id + document.title + (live && window.name); });",
      "export const d = query.batch('unchecked', async (ids) => (id) => { const live = typeof window !== 'undefined'; return window.name; });",
      "export const e = query.batch('unchecked', async (live) => { const own = (id) => { const live = typeof window !== 'undefined'; return live; }; return live ? own : location.href; });"
    );
    expect(browserGlobalRefs.map(({ name, line }) => ({ name, line }))).toEqual([
      { name: 'window', line: 5 },
      { name: 'location', line: 6 }
    ]);
  });

  it('does not take a name a function binds itself for the browser guard of the same name around it', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      "const live = typeof window !== 'undefined';",
      "export const a = query.batch('unchecked', async (ids) => (live) => (live ? window.name : null));",
      "export const b = query('unchecked', async (live) => (live ? window.name : null));",
      "export const c = query('unchecked', async (id) => { const live = await isLive(id); if (live) return id; return window.name; });",
      "export const d = query('unchecked', async (id) => { if (id) { const live = await isLive(id); return live && window.name; } return live && window.name; });",
      "export const e = query('unchecked', async (id) => { const live = typeof document !== 'undefined'; return live ? window.name : null; });"
    );
    expect(browserGlobalRefs.map(({ name, line }) => ({ name, line }))).toEqual([
      { name: 'window', line: 3 },
      { name: 'window', line: 4 },
      { name: 'window', line: 5 },
      { name: 'window', line: 6 }
    ]);
  });

  it('takes a variable of a block for a browser guard only when nothing assigns it again', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      "import { browser } from '$app/environment';",
      "export const a = query('unchecked', async (id) => { if (id) { let live = browser; if (id > 1) live = true; if (live) return document.title; } });",
      "export const b = query('unchecked', async (id) => { switch (id) { default: let live = browser; live ||= id > 1; return live ? window.name : id; } });",
      "export const c = query('unchecked', async (id) => { if (id) { let live = browser; if (live) return document.title; } });",
      "export const d = query('unchecked', async (id) => { let live = browser; if (id > 1) live = false; if (live) return document.title; });",
      "export const e = query('unchecked', async (id) => { if (id) { const live = browser; { let live = false; live = true; } if (live) return document.title; } });",
      "export const f = query('unchecked', async (id) => { if (id) { const live = browser; const set = (live) => { live = id; }; if (live) return document.title; } });",
      "export const g = query('unchecked', async (id) => { if (id) { let live = browser; const set = () => { live = true; }; if (live) return document.title; } });",
      "export const h = query('unchecked', async (id) => { if (id) { let live = browser; (live as boolean) = true; if (live) return document.title; } });",
      "export const i = query('unchecked', async (id) => { let live = id; switch ((live = id + 1)) { default: const live = browser; if (live) return document.title; } });"
    );
    expect(browserGlobalRefs.map(({ name, line }) => ({ name, line }))).toEqual([
      { name: 'document', line: 3 },
      { name: 'window', line: 4 },
      { name: 'document', line: 9 },
      { name: 'document', line: 10 }
    ]);
  });

  it('takes typeof of a name bound where it is read for no browser guard', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      "export const a = query('unchecked', async (id) => { if (id) { const window = { id }; const live = typeof window !== 'undefined'; if (live) return document.title; } });",
      "export const b = query('unchecked', async (window) => (typeof window !== 'undefined' ? document.title : null));",
      "export const c = query('unchecked', async (id) => { const window = await open(id); if (typeof window === 'undefined') return id; return document.title; });",
      "export const d = query('unchecked', async (id) => { if (id) { const window = { id }; use(window); } return typeof window !== 'undefined' ? document.title : null; });",
      "export const e = query('unchecked', async (id) => { const live = typeof window !== 'undefined'; if (id) { const window = { id }; return live ? document.title : window; } });"
    );
    expect(browserGlobalRefs.map(({ name, line }) => ({ name, line }))).toEqual([
      { name: 'document', line: 2 },
      { name: 'document', line: 3 },
      { name: 'document', line: 4 }
    ]);
  });

  it('does not scan a query.batch resolver that only the browser would return', () => {
    const { browserGlobalRefs } = facts(
      "import { query } from '$app/server';",
      "import { browser } from '$app/environment';",
      'const shared = (id) => window.name;',
      "export const a = query.batch('unchecked', async (ids) => { if (browser) return (id) => window.name; return (id) => id; });",
      "export const b = query.batch('unchecked', async (ids) => { if (browser) return shared; return (id) => id; });",
      "export const c = query.batch('unchecked', async (ids) => (browser ? shared : (id) => id));",
      "export const d = query.batch('unchecked', async (ids) => { const live = typeof window !== 'undefined'; return (id) => (live ? window.name : id); });"
    );
    expect(browserGlobalRefs).toEqual([]);
  });

  it('records no store-write target for a write that only a build-time prerender makes', () => {
    const { storeWriteTargets, importedStateWrites } = facts(
      "import { prerender, command } from '$app/server';",
      "import * as ns from '$lib/state';",
      "export const warm = prerender(() => ns.client.set('warm', '1')); export const save = command(() => ns.user.set('u'));"
    );
    expect(importedStateWrites).toEqual([{ name: 'ns', line: 3, via: 'set-call' }]);
    expect(storeWriteTargets).toEqual([{ name: 'ns', imported: 'user', resolved: 'src/lib/state', line: 3 }]);
  });

  it('reads a function named elsewhere in the file as build-only when prerender is all that takes it', () => {
    const { moduleStateReassignments } = facts(
      "import { prerender, query } from '$app/server';",
      'let last;',
      'const once = () => { last = 1; };',
      'async function both() { last = 2; }',
      'export const a = prerender(once);',
      'export const b = prerender(both);',
      'export const c = query(both);'
    );
    expect(moduleStateReassignments).toEqual([{ name: 'last', line: 4, inHandler: true }]);
  });

  it('does not read an exported function as build-only, which other files can call', () => {
    const { moduleStateReassignments } = parseKitModuleFacts(
      [
        "import { prerender } from '$app/server';",
        'let last;',
        'export const GET = () => { last = 1; };',
        'export function POST() { last = 2; }',
        'const a = prerender(GET);',
        'const b = prerender(POST);'
      ].join('\n'),
      'src/routes/api/+server.ts'
    );
    expect(moduleStateReassignments).toEqual([3, 4].map((line) => ({ name: 'last', line, inHandler: true })));
  });

  it('reads a function that is exported where it is declared as one another file can call', () => {
    for (const [how, found] of [
      ['export default function work() { last = 1; }', true],
      ['export function work() { last = 1; }', true],
      ['function work() { last = 1; } export default work;', true],
      ['function work() { last = 1; } export default function other() {}', false]
    ] as const) {
      const { moduleStateReassignments } = facts(
        "import { prerender } from '$app/server';",
        'let last;',
        how,
        'export const a = prerender(work);'
      );
      expect(moduleStateReassignments.length > 0, how).toBe(found);
    }
  });

  it('reads the dynamic option of a prerender only as off when it is a literal false', () => {
    const { moduleStateReassignments } = facts(
      "import { prerender } from '$app/server';",
      'let last;',
      'export const a = prerender(() => { last = 1; }, { dynamic: false });',
      'export const b = prerender(() => { last = 2; }, { dynamic: flag });'
    );
    expect(moduleStateReassignments).toEqual([{ name: 'last', line: 4, inHandler: true }]);
  });

  it('leaves out the store a build-only function writes to', () => {
    const parsed = facts(
      "import { prerender, query } from '$app/server';",
      "import { cache } from '$lib/server/cache';",
      "import { seen } from '$lib/seen';",
      'export const a = prerender(() => { cache.set(1); seen.set(1); });',
      'export const b = query(() => { cache.set(2); seen.set(2); });'
    );
    expect(parsed.pendingServerStoreWrites.map((w) => [w.name, w.line])).toEqual([['cache', 5]]);
    expect(parsed.importedStateWrites.map((w) => [w.name, w.line])).toEqual([['seen', 5]]);
  });

  it('reads a function in a TypeScript wrapper as build-only too', () => {
    const { moduleStateReassignments } = facts(
      "import { prerender } from '$app/server';",
      'let last;',
      'const once = () => { last = 1; };',
      'const twice = () => { last = 2; };',
      'export const a = prerender(once as Loader);',
      'export const b = prerender(twice!);',
      "export const c = prerender('unchecked', (() => { last = 3; }) satisfies Loader);",
      'export const d = prerender((() => { last = 4; }) as Loader, { dynamic: true });'
    );
    expect(moduleStateReassignments).toEqual([{ name: 'last', line: 8, inHandler: true }]);
  });

  it('does not take a local function named prerender for the imported one', () => {
    const { moduleStateReassignments } = facts(
      "import { prerender, query } from '$app/server';",
      'let last;',
      'export const a = query(() => {',
      '  const prerender = (fn) => fn();',
      '  prerender(() => { last = 1; });',
      '});'
    );
    expect(moduleStateReassignments).toEqual([{ name: 'last', line: 5, inHandler: true }]);
    const inSwitch = facts(
      "import { prerender, query } from '$app/server';",
      'let last;',
      'export const a = query((kind) => {',
      '  switch (kind) {',
      "    case 'a': const prerender = (fn) => fn(); break;",
      '    default: prerender(() => { last = 1; });',
      '  }',
      '});'
    );
    expect(inSwitch.moduleStateReassignments).toEqual([{ name: 'last', line: 6, inHandler: true }]);
  });

  it('does not take a write to a declaration of a switch case for a write to the import of its name', () => {
    const { importedStateWrites } = facts(
      "import { command } from '$app/server';",
      "import { user } from '$lib/user.svelte';",
      'export const save = command((kind) => {',
      '  switch ((user.kind = kind)) {',
      "    case 'a': const user = {}; user.name = kind; break;",
      '    default: user.id = kind;',
      '  }',
      '});'
    );
    expect(importedStateWrites).toEqual([{ name: 'user', line: 4, via: 'assignment' }]);
  });

  it('does not take a function of the same name from elsewhere for a remote function', () => {
    const { moduleStateReassignments } = facts(
      "import { query } from '$lib/db';",
      'let last;',
      'export const a = query(() => { last = 1; });'
    );
    expect(moduleStateReassignments).toEqual([{ name: 'last', line: 3, inHandler: false }]);
  });

  it('reads a QUERY endpoint as a request handler', () => {
    const { moduleStateReassignments } = parseKitModuleFacts(
      'let last;\nexport const QUERY = async ({ request }) => { last = await request.json(); };',
      'src/routes/api/+server.ts'
    );
    expect(moduleStateReassignments).toEqual([{ name: 'last', line: 2, inHandler: true }]);
  });
});
