import { describe, expect, it } from 'vitest';
import { parseComponentFacts } from '../src/component-parse.js';
import { emptyComponentFacts } from '../src/component.js';
import { performanceSequentialAwaits } from '../src/rules/perf/sequential-awaits.js';
import { defaultProject, defineConfig } from '../src/types.js';

const lines = (...script: string[]) =>
  parseComponentFacts(['<script>', ...script, '</script>'].join('\n'), 'src/routes/+page.svelte').sequentialAwaits;

describe('sequentialAwaits: top-level awaits of a component script', () => {
  it('records an await that uses nothing from the awaits before it', () => {
    expect(
      lines(
        "import { getUser, getPosts, getStats } from './data.remote';",
        'const user = await getUser();',
        'const posts = await getPosts(user.id);',
        'let stats = $state(await getStats());',
        "const { default: Chart } = await import('./Chart.svelte');"
      )
    ).toEqual([5, 6]);
  });

  it('leaves out $derived awaits, which Svelte warns about itself, and does not count them as the earlier await', () => {
    expect(
      lines(
        "import { a, b, c } from './data.remote';",
        'const x = $derived(await a());',
        'const y = $derived(await b());',
        'const z = $derived.by(async () => await b());',
        'const w = await c();'
      )
    ).toBeUndefined();
  });

  it('leaves out await untrack(…) of a name', () => {
    expect(
      lines(
        "import { untrack } from 'svelte';",
        "import { a, b } from './data.remote';",
        'const q = $derived(b());',
        'const x = await a();',
        'const y = await untrack(() => q);',
        'const z = await q;'
      )
    ).toBeUndefined();
  });

  it('follows a function of the script that uses or fills in what an earlier await gives', () => {
    const imports = "import { getUser, getPosts } from './data.remote';";
    expect(
      lines(
        imports,
        'const user = await getUser();',
        'const posts = await load();',
        'function load() { return fetchPosts(); }',
        'async function fetchPosts() { return getPosts(user.id); }'
      )
    ).toBeUndefined();
    expect(
      lines(
        imports,
        'let user = $state();',
        'let posts = $state();',
        'const loadUser = async () => { user = await getUser(); };',
        'async function loadPosts() { posts = await getPosts(user.id); }',
        'await loadUser();',
        'await loadPosts();'
      )
    ).toBeUndefined();
    expect(
      lines(
        imports,
        'const view = $state({});',
        'async function loadUser() { view.user = await getUser(); }',
        'await loadUser();',
        'const posts = await getPosts(view.user.id);'
      )
    ).toBeUndefined();
    expect(
      lines(
        imports,
        'let user = $state();',
        'async function loadUser() { user = await getUser(); }',
        'async function loadPosts() { return getPosts(user?.id); }',
        'const { locale } = await getLocale();',
        'if (locale) await loadUser();',
        'const posts = await loadPosts();'
      )
    ).toBeUndefined();
  });

  it('records the call of a function of the script that uses nothing of the earlier awaits', () => {
    expect(
      lines(
        "import { getUser, getPosts } from './data.remote';",
        'let posts = $state();',
        'const user = await getUser();',
        'await loadPosts();',
        'async function loadPosts() { posts = await getPosts(); }'
      )
    ).toEqual([5]);
  });

  it.each([
    ['a $derived of the state', ['const id = $derived(user?.id);', 'user = await getUser();', 'await getPosts(id);']],
    [
      'a $derived.by a called function fills in',
      ['const id = $derived.by(() => user?.id);', 'await loadUser();', 'await getPosts(id);']
    ],
    ['a callback of .then()', ['await getUser().then((u) => { user = u; });', 'await getPosts(user.id);']],
    [
      'a function called between the awaits',
      ['const u = await getUser();', 'keep(u);', 'await loadPosts();', 'function keep(u) { user = u; }']
    ],
    ['functions handed to another call', ['await retry(loadUser);', 'await retry(loadPosts);']],
    ['a promise of a called function', ['const p = loadUser();', 'await p;', 'await loadPosts();']],
    [
      'a catch block',
      ['try { read(); } catch { await loadUser(); }', 'const a = await first();', 'await loadPosts();']
    ],
    [
      'functions declared in a try block',
      [
        'try {',
        'const one = async () => { user = await getUser(); };',
        'await one();',
        'await getPosts(user.id);',
        '} catch {}'
      ]
    ],
    [
      'methods of an object',
      ['const api = { async one() { user = await getUser(); } };', 'await api.one();', 'await loadPosts();']
    ],
    ['an object awaited for its effect', ['await session.load();', 'await getPosts(session.user.id);']],
    [
      'a container a function fills',
      ['async function loadIds() { ids.push(...(await getIds())); }', 'await loadIds();', 'await getPosts(ids);']
    ],
    [
      'Object.assign in a function',
      ['async function loadIds() { Object.assign(ids, await getIds()); }', 'await loadIds();', 'await getPosts(ids);']
    ],
    [
      'a statement that hands an earlier result to an object',
      ['const token = await first();', 'api.setToken(token);', 'await api.getPosts();']
    ],
    [
      'a callback registered before the await that runs it',
      ['auth.subscribe((u) => { user = u; });', 'await auth.init();', 'await getPosts(user.id);']
    ],
    [
      'a callback added to a promise that is awaited later',
      ['const p = getUser();', 'p.then((u) => { user = u; });', 'await p;', 'await getPosts(user.id);']
    ],
    [
      'a function of the file registered as a callback',
      [
        'const keep = (u) => { user = u; };',
        'const p = getUser();',
        'p.then(keep);',
        'await p;',
        'await getPosts(user.id);'
      ]
    ],
    [
      'a property a function assigns after its await, called twice',
      [
        'const view = $state({});',
        'async function show(id) { view.user = await first(id); }',
        'await show(1);',
        'await show(2);'
      ]
    ],
    [
      'a property a function assigns in a statement after its await, called twice',
      [
        'const view = $state({});',
        'async function show(id) { const user = await first(id); view.user = user; }',
        'await show(1);',
        'await show(2);'
      ]
    ],
    [
      'a list a function adds to after its await, called twice',
      [
        'const rows = $state([]);',
        'async function page(n) { const found = await first(n); rows.push(...found); }',
        'await page(1);',
        'await page(2);'
      ]
    ],
    [
      'a property a then callback assigns',
      [
        'const view = $state({});',
        'await first(1).then((user) => { view.user = user; });',
        'await first(2).then((user) => { view.user = user; });'
      ]
    ],
    [
      'a property a named then callback assigns',
      [
        'const view = $state({});',
        'const keep = (user) => { view.user = user; };',
        'await first(1).then(keep);',
        'await first(2).then(keep);'
      ]
    ],
    [
      'a property a catch callback assigns',
      [
        'const view = $state({});',
        'await first(1).catch((error) => { view.error = error; });',
        'await first(2).catch((error) => { view.error = error; });'
      ]
    ],
    [
      'a property a finally callback assigns',
      [
        'const view = $state({});',
        'async function show(id) { return first(id).finally(() => { view.last = id; }); }',
        'await show(1);',
        'await show(2);'
      ]
    ],
    [
      'a property assigned by a function that is called after an await',
      [
        'const view = $state({});',
        'function keep(user) { view.user = user; }',
        'const apply = (user) => keep(user);',
        'async function show(id) { const user = await first(id); apply(user); }',
        'await show(1);',
        'await show(2);'
      ]
    ],
    [
      'a property a callback made after an await assigns',
      [
        'const view = $state({});',
        'async function show(id) { const rows = await first(id); rows.forEach((row) => { view.last = row; }); }',
        'await show(1);',
        'await show(2);'
      ]
    ],
    [
      'a property assigned by a function that is called between two waits of one statement',
      [
        'const view = $state({});',
        'function keep(id) { view.id = id; }',
        'async function show(id) { return fetch(await key(), keep(id)); }',
        'await show(1);',
        'await show(2);'
      ]
    ],
    [
      'a property assigned by a function that is given what was waited for',
      [
        'const view = $state({});',
        'function keep(user) { view.user = user; }',
        'async function show(id) { keep(await first(id)); }',
        'await show(1);',
        'await show(2);'
      ]
    ],
    [
      'a property two functions give a different constant after their await',
      [
        'const view = $state({});',
        'async function one() { await first(1); view.step = 1; }',
        'async function two() { await first(2); view.step = 2; }',
        'await one();',
        'await two();'
      ]
    ],
    [
      'a Map two functions give a different constant after their await',
      [
        'const steps = new Map();',
        "const mark = () => { steps.set('k', 1); };",
        'async function one() { await first(1); mark(); }',
        "async function two() { await first(2); steps.set('k', 2); }",
        'await one();',
        'await two();'
      ]
    ],
    [
      'a property the second function gives another constant before its await',
      [
        'const view = $state({});',
        'async function one() { await first(1); view.step = 1; }',
        'async function two() { view.step = 2; await first(2); }',
        'await one();',
        'await two();'
      ]
    ],
    [
      'a constant a statement between the awaits assigns',
      [
        'let step = $state(0);',
        'async function two() { await first(2); step = 2; }',
        'await first(1);',
        'step = 1;',
        'await two();'
      ]
    ],
    [
      'a list two functions add a constant to after their await',
      [
        'const names = $state([]);',
        "async function one() { await first(1); names.push('one'); }",
        "async function two() { await first(2); names.push('two'); }",
        'await one();',
        'await two();'
      ]
    ],
    [
      'a property a function assigns under a literal key, called twice',
      [
        'const view = $state({});',
        "async function show(id) { view['user'] = await first(id); }",
        'await show(1);',
        'await show(2);'
      ]
    ],
    [
      'a property assigned under a literal key and read by name',
      ['const view = $state({});', "view['user'] = await first(1);", 'await getPosts(view.user.id);']
    ],
    [
      'a property a block assigns after its await',
      [
        'const view = $state({});',
        'if (ready) { const user = await first(1); view.user = user; }',
        'await getPosts(view.user.id);'
      ]
    ],
    [
      'a container a function removes from',
      [
        'const drop = async () => { const id = await first(); ids.delete(id); };',
        'await drop();',
        'await getPosts(ids);'
      ]
    ],
    ['the object of a chained call', ['await session.query().run();', 'await getPosts(session.rows);']],
    [
      'a loop that assigns a name of the script',
      ['const list = await getIds();', 'let cur;', 'for (cur of list) {}', 'await getPosts(cur);']
    ],
    [
      'a name that is given a second function',
      ['let run = () => first();', 'run = loadPosts;', 'await loadUser();', 'await run();']
    ],
    ['a const taken from the state', ['await loadUser();', 'const { id } = user;', 'await getPosts(id);']],
    [
      'a const taken from an object awaited for its effect',
      ['await session.load();', 'const { user: own } = session;', 'await getPosts(own.id);']
    ],
    [
      'a test of an object awaited for its effect',
      ['await session.load();', 'const list = session.user ? await getPosts() : [];']
    ],
    [
      'an object in an awaited Promise.all',
      ['await Promise.all([session.load(), first()]);', 'await getPosts(session.user.id);']
    ],
    [
      'an object awaited in a branch',
      ['const a = await first();', 'if (!session.user) await session.load();', 'await getPosts(session.user.id);']
    ],
    ['a method that reads the object', ['await session.load();', 'await getPosts(session.userId());']],
    ['the store of an awaited object', ['await session.load();', 'await getPosts($session.user.id);']],
    ['a promise awaited by name', ['const q = getUser();', 'await q;', 'await getPosts(q.current.id);']],
    ['a function assigned later', ['let load;', 'load = loadUser;', 'await load();', 'await loadPosts();']],
    [
      'promises collected in a list',
      ['const jobs = [];', 'jobs.push(loadUser());', 'await Promise.all(jobs);', 'await loadPosts();']
    ],
    [
      'a method given an awaited value',
      ['const form = new FormData();', "form.append('user', await getUser());", 'await send(form);']
    ],
    [
      'for await',
      ['const a = await first();', 'for await (const id of getIds()) ids.push(id);', 'await getPosts(ids);']
    ],
    [
      'a sum each call adds to after its await',
      [
        'let total = 0;',
        'const add = async (k) => { total += await getIds(k); };',
        "await add('a');",
        "await add('b');"
      ]
    ],
    [
      'a list each call adds to after its await',
      ['const page = async (n) => { ids.push(...(await getIds(n))); };', 'await page(1);', 'await page(2);']
    ],
    [
      'a name two calls assign after their await',
      ['const refresh = async () => { user = await first(); };', 'await loadUser();', 'await refresh();']
    ]
  ])('follows %s', (_name, script) => {
    expect(
      lines(
        "import { session, retry, getUser, getPosts, getIds, first } from './data.remote';",
        'let user = $state();',
        'const ids = $state([]);',
        'async function loadUser() { user = await getUser(); }',
        'async function loadPosts() { return getPosts(user.id); }',
        ...script
      )
    ).toBeUndefined();
  });

  it('does not take what a function only writes, or a name of its own, for something it reads', () => {
    expect(
      lines(
        'let hits = 0;',
        'let failed = $state(false);',
        'const data = $state({});',
        'let result = 1;',
        'async function load(key) {',
        '  hits += 1; failed = false;',
        '  let result; result = await fetch(key);',
        '  data[key] = result;',
        '}',
        "await load('a');",
        "await load('b');",
        'const c = await getC(result);'
      )
    ).toEqual([12, 13]);
  });

  it('takes functions that only reset a flag, count or log after their await for independent', () => {
    expect(
      lines(
        'let loading = $state(false);',
        'let hits = 0;',
        'const user = $state({}); const posts = $state({});',
        'async function load(target, path) {',
        '  loading = true; target.value = await fetch(path);',
        '  loading = false; hits += 1; hits++; logger.info(path);',
        '}',
        "await load(user, '/user');",
        "await load(posts, '/posts');"
      )
    ).toEqual([10]);
  });

  it('takes functions that store a constant, or store before they wait, for independent', () => {
    expect(
      lines(
        'const user = $state({}); const posts = $state({});',
        'async function load(target, path) { target.value = await fetch(path); loading.set(false); open.add(1); }',
        "await load(user, '/user');",
        "await load(posts, '/posts');"
      )
    ).toEqual([5]);
    expect(
      lines(
        'const view = $state({});',
        'function keep(id) { view.id = id; }',
        'async function show(id) { keep(id); return fetch(id); }',
        'const a = await show(1);',
        'const b = await show(2);'
      )
    ).toEqual([6]);
    expect(
      lines(
        'const view = $state({});',
        'function keep(id) { view.id = id; return id; }',
        'async function show(id) { const row = await fetch(keep(id)); return row; }',
        'const a = await show(1);',
        'const b = await show(2);'
      )
    ).toEqual([6]);
  });

  it('takes functions that end on the same constant, or set theirs before the other waits, for independent', () => {
    expect(
      lines(
        "let status = $state('');",
        "async function one() { status = 'busy'; await first(1); status = 'ready'; }",
        'async function two() { status = "busy"; await first(2); status = "ready"; }',
        'await one();',
        'await two();'
      )
    ).toEqual([6]);
    expect(
      lines(
        'let step = $state(0);',
        'step = 5;',
        'async function one() { step = 1; await first(1); }',
        'async function two() { step = 2; await first(2); }',
        'await one();',
        'await two();'
      )
    ).toEqual([7]);
    expect(
      lines(
        'const done = $state({}); const limit = $state({});',
        'async function one(id) { await first(1); done[id] = 1n; limit.a = 1n; }',
        'async function two(id) { await first(2); done[id] = 2n; limit.b = 2n; }',
        'await one(1);',
        'await two(2);'
      )
    ).toEqual([6]);
  });

  it('reads a function called in the binding of a for await as one that runs after the wait, and one in its iterable as one before it', () => {
    const script = (loop: string) =>
      lines(
        "import { getUser, rows } from './data.remote';",
        'const view = $state({});',
        'function keep(id) { view.user = id; return id; }',
        `async function list() { ${loop} }`,
        'view.user = await getUser();',
        'await list();'
      );
    expect(script('for await (const [x = keep(1)] of rows()) {}')).toBeUndefined();
    expect(script('for await (const x of rows(keep(1))) {}')).toEqual([7]);
  });

  it('does not count the constants of a nested function that nothing calls', () => {
    const script = (nested: string) =>
      lines(
        'const view = $state({});',
        'async function one() { await first(1); view.step = 1; }',
        `async function two() { await first(2); ${nested} }`,
        'await one();',
        'await two();'
      );
    expect(script('const unused = () => { view.step = 2; };')).toEqual([6]);
    expect(script('const set = () => { view.step = 2; }; set();')).toBeUndefined();
  });

  it('gives a path the constant of the write that runs last, a call to a function included', () => {
    const script = (one: string, two: string) =>
      lines(
        'let step = $state(0);',
        'function mark() { step = 1; }',
        `async function one() { await first(1); ${one} }`,
        `async function two() { await first(2); ${two} }`,
        'await one();',
        'await two();'
      );
    expect(script('mark(); step = 2;', 'step = 1;')).toBeUndefined();
    expect(script('mark(); step = 2;', 'mark(); step = 2;')).toEqual([7]);
    expect(script('step = 2; mark();', 'step = 1;')).toEqual([7]);
    expect(script('const set = () => { step = 1; }; step = 2; set();', 'step = 2;')).toBeUndefined();
    expect(script('const set = () => { step = 2; }; step = 1; set();', 'step = 2;')).toEqual([7]);
  });

  it('takes the constant a write that may not run leaves for unknown', () => {
    const script = (two: string) =>
      lines(
        'let x = $state(0);',
        "function mark() { x = 'a'; }",
        "async function one() { await first(1); x = 'b'; }",
        `async function two(flag, list) { await first(2); ${two} }`,
        'await one();',
        'await two(true, []);'
      );
    for (const two of [
      "if (flag) x = 'a'; else x = 'b';",
      "if (flag) mark(); else x = 'b';",
      "flag ? (x = 'a') : (x = 'b');",
      "x = 'b'; flag || (x = 'a');",
      "switch (flag) { case 1: x = 'b'; break; default: mark(); }",
      "x = 'a'; for (const f of list) x = 'b';",
      "try { mark(); work(); } catch { x = 'b'; }",
      "x = 'a'; if (flag) return; x = 'b';",
      "x = 'a'; try { if (flag) return; } catch {} x = 'b';",
      "x = 'a'; try { if (flag) throw 0; x = 'b'; } catch {}"
    ])
      expect(script(two), two).toBeUndefined();
    for (const two of [
      "if (flag) work(); x = 'b';",
      "for (const f of list) { if (f) break; } x = 'b';",
      "try { work(); } finally { x = 'b'; }",
      "try { throw 0; } catch {} x = 'b';",
      "try { if (flag) throw 0; } catch {} x = 'b';"
    ])
      expect(script(two), two).toEqual([7]);
  });

  it('runs the arguments of a call before the function, and keeps the order of what a nested function does', () => {
    const script = (one: string, two: string) =>
      lines(
        'let step = $state(0);',
        'function inner() { step = 2; }',
        'function outer() { step = 1; }',
        'function mark() { step = 1; }',
        `async function one() { await first(1); step = ${one}; }`,
        `async function two() { await first(2); ${two} }`,
        'await one();',
        'await two();'
      );
    expect(script('2', 'outer(inner());')).toBeUndefined();
    expect(script('2', 'inner(outer());')).toEqual([9]);
    expect(script('1', 'const set = () => { mark(); step = 2; }; set();')).toBeUndefined();
    expect(script('1', 'const set = () => { step = 2; mark(); }; set();')).toEqual([9]);
  });

  it('gives a function that calls back into its caller everything it does, whichever was looked at first', () => {
    expect(
      lines(
        'let x = $state(0);',
        'let y = $state(0);',
        'function f() { y = 2; g(); }',
        'function g() { x = 1; f(); }',
        'async function viaG() { await first(1); g(); }',
        'async function setX() { await first(2); x = 5; }',
        'async function viaF() { await first(3); f(); }',
        'await viaG();',
        'await setX();',
        'await viaF();'
      )
    ).toBeUndefined();
  });

  it('takes the constant that functions calling each other leave for unknown, whichever was looked at first', () => {
    const script = (first: string, second: string) =>
      lines(
        'let step = $state(0);',
        'function f(n) { step = 1; if (n) g(n - 1); }',
        'function g(n) { step = 2; if (n) f(n - 1); }',
        'function again(n) { step = 3; if (n) again(n - 1); }',
        `async function one() { await a(); ${first} }`,
        `async function two() { await b(); ${second} }`,
        'await one();',
        'await two();'
      );
    for (const call of ['f(1);', 'g(1);'])
      for (const other of ['f(1);', 'g(1);', 'step = 1;', 'step = 2;']) {
        expect(script(call, other), `${call} ${other}`).toBeUndefined();
        expect(script(other, call), `${other} ${call}`).toBeUndefined();
      }
    expect(script('f(1); step = 1;', 'g(1); step = 1;')).toEqual([9]);
    expect(script('again(1);', 'step = 3;')).toEqual([9]);
  });

  it('summarizes a deep chain of nested helpers that each call the two before', () => {
    const helpers = Array.from({ length: 60 }, (_, i) => `function f${i + 1}() { f${i}(); f${Math.max(i - 1, 0)}(); }`);
    expect(
      lines(
        'let step = $state(0);',
        'async function one() { await first(1); step = 2; }',
        'async function two() {',
        '  function f0() { step = 1; }',
        ...helpers.map((h) => `  ${h}`),
        '  await first(2);',
        '  f60();',
        '}',
        'await one();',
        'await two();'
      )
    ).toBeUndefined();
  });

  it('takes calls on one object, or calls that each store their own result, for independent', () => {
    expect(
      lines(
        'const byId = $state({});',
        'const load = async (id) => { byId[id] = await fetch(id); };',
        "await load('a');",
        "await load('b');"
      )
    ).toEqual([5]);
    expect(
      lines(
        'const view = $state({});',
        'const loadUser = async () => { view.user = await getUser(); };',
        'const loadPosts = async () => { view.posts = await getPosts(); };',
        'await loadUser();',
        'await loadPosts();'
      )
    ).toEqual([6]);
    expect(
      lines(
        'const view = $state({});',
        "const loadUser = async () => { const user = await getUser(); view['user'] = user; };",
        "const loadPosts = async () => { const posts = await getPosts(); view['posts'] = posts; };",
        'await loadUser();',
        'await loadPosts();'
      )
    ).toEqual([6]);
    expect(lines("await cache.set('a', 1);", "await cache.set('b', 2);")).toEqual([3]);
    expect(
      lines(
        'function get(id) { return db.get(id); }',
        'const all = () => db.all();',
        'await db.ping();',
        'const a = await get(1);',
        'const b = await all();'
      )
    ).toEqual([5, 6]);
    expect(
      lines(
        'const load = async (id) => { logger.info(id); return fetch(id); };',
        "const a = await load('a');",
        "const b = await load('b');"
      )
    ).toEqual([4]);
  });

  it('does not link an await to an earlier one through console', () => {
    expect(lines('const a = await getA();', 'console.log(a);', 'const b = await getB(() => console.log(1));')).toEqual([
      4
    ]);
  });

  it('follows functions and state of the module script', () => {
    const source = [
      '<script module>',
      'let user;',
      'async function loadUser() { user = await getUser(); }',
      'async function loadPosts() { return getPosts(user.id); }',
      '</script>',
      '<script>',
      'await loadUser();',
      'await loadPosts();',
      '</script>'
    ].join('\n');
    expect(parseComponentFacts(source, 'src/routes/+page.svelte').sequentialAwaits).toBeUndefined();
  });

  it('tells apart the members of one object', () => {
    expect(
      lines(
        'const view = $state({});',
        'async function loadUser() { view.user = await getUser(); }',
        'await loadUser();',
        'const tags = await getTags(view.filter);',
        'const posts = await getPosts(view.user);'
      )
    ).toEqual([5]);
    expect(lines('await locals.session.touch();', 'const tags = await getTags(locals.db);')).toEqual([3]);
  });

  it('does not take an exported function for one that ran, or a type for a read', () => {
    expect(
      lines(
        'let last;',
        'const user = await getUser();',
        'export function save() { last = user.id; }',
        'const a = await getA(last);'
      )
    ).toEqual([5]);
    expect(
      parseComponentFacts(
        [
          '<script lang="ts">',
          'let user: User;',
          'async function loadUser() { user = await getUser(); }',
          'async function loadTags(): Promise<typeof user> { return getTags(); }',
          'await loadUser();',
          'await loadTags();',
          '</script>'
        ].join('\n'),
        'src/routes/+page.svelte'
      ).sequentialAwaits
    ).toEqual([6]);
  });

  it('reads an exported declaration like any other', () => {
    expect(lines('const a = await getA();', 'export const b = await getB();')).toEqual([3]);
  });

  it('takes tick() for no request', () => {
    expect(lines("import { tick } from 'svelte';", 'await tick();', 'const a = await getA();')).toBeUndefined();
  });

  it('knows tick, settled and untrack by their import from svelte, whatever their local name', () => {
    for (const [imported, wait] of [
      ['{ tick as flush }', 'flush()'],
      ['* as svelte', 'svelte.settled()'],
      ['{ untrack as peek }', 'peek(() => q)']
    ])
      expect(
        lines(`import ${imported} from 'svelte';`, 'const q = getQ();', 'const a = await getA();', `await ${wait};`),
        wait
      ).toBeUndefined();
    expect(
      lines("import { tick } from './clock.remote';", 'const a = await getA();', 'await tick();', 'await getB();')
    ).toEqual([4, 5]);
    expect(
      parseComponentFacts(
        "<script module>\nimport { tick as flush } from 'svelte';\n</script>\n<script>\nconst a = await getA();\nawait flush();\n</script>",
        'A.svelte'
      ).sequentialAwaits
    ).toBeUndefined();
  });

  it('records await untrack(…) when its callback starts the request', () => {
    expect(
      lines("import { untrack } from 'svelte';", 'const a = await getA();', 'const b = await untrack(() => getB(1));')
    ).toEqual([4]);
  });

  it('does not read an await inside a function', () => {
    expect(
      lines(
        "import { a, b } from './data.remote';",
        'const x = await a();',
        'async function load() { const y = await b(); }'
      )
    ).toBeUndefined();
  });
});

describe('performance/sequential-awaits in a component', () => {
  it('reports each recorded line of a component at info severity', async () => {
    const results = await performanceSequentialAwaits.check({
      heads: [],
      project: defaultProject,
      config: defineConfig({}),
      components: [
        { ...emptyComponentFacts('src/routes/+page.svelte'), sequentialAwaits: [4] },
        emptyComponentFacts('src/lib/Card.svelte')
      ]
    });
    expect(results.map((r) => ({ file: r.location, line: r.line, severity: r.severity }))).toEqual([
      { file: 'src/routes/+page.svelte', line: 4, severity: 'info' }
    ]);
  });
});
