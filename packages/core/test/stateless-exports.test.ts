import { describe, expect, it } from 'vitest';
import { parseComponentFacts } from '../src/component-parse.js';

const stateless = (src: string) => parseComponentFacts(src, 'src/lib/store.svelte.ts').statelessExports;

describe('statelessExports: the exports of a runes module that never reach its module-scope $state', () => {
  it('lists functions, constants and classes whose code does not touch the state', () => {
    expect(
      stateless(
        [
          'const user = $state({ name: "" });',
          'export const LABELS = ["a"];',
          'export function format(s: string) { return LABELS.includes(s) ? s : ""; }',
          'export class Store { items = $state([]); }',
          'export const create = () => new Store();',
          'export const rename = (name: string) => { user.name = name; };'
        ].join('\n')
      )
    ).toEqual(['LABELS', 'format', 'Store', 'create']);
  });

  it('leaves out an export that reaches the state through another name of the file', () => {
    expect(
      stateless(
        [
          'class Store { items = $state([]); }',
          'const store = new Store();',
          'const read = () => store.items;',
          'export const count = () => read().length;',
          'export const total = $derived(store.items.length);',
          'export { store };'
        ].join('\n')
      )
    ).toEqual([]);
  });

  it('leaves out an object the state is put into after it is declared', () => {
    expect(
      stateless(
        [
          'export const registry = {};',
          'const user = $state({});',
          'registry.user = user;',
          'export const n = 1;'
        ].join('\n')
      )
    ).toEqual(['n']);
  });

  it('leaves out what holds $state through a function, a class or an object', () => {
    expect(
      stateless(
        [
          'const user = $state({});',
          'const createSession = () => { let name = $state(""); return { login: (n) => { name = n; } }; };',
          'class Cart { items = $state([]); }',
          'class Big extends Cart {}',
          'export const session = createSession();',
          'export const app = { cart: new Cart() };',
          'export const cast = new Cart() as Cart;',
          'export const big = [new Big()];',
          'export { createSession, Big };'
        ].join('\n')
      )
    ).toEqual(['createSession', 'Big']);
  });

  it('leaves out a function that reaches a variable the state is assigned to later', () => {
    expect(
      stateless(
        [
          'const user = $state({});',
          'class Cart { items = $state([]); }',
          'let cart; let current; const held = {}; let n = 0;',
          'export const getCart = () => (cart ??= new Cart());',
          'export function open() { current = user; held.user = user; n = 1; }',
          'export const getCurrent = () => current;',
          'export const getHeld = () => held;',
          'export const getN = () => n;'
        ].join('\n')
      )
    ).toEqual(['getN']);
  });

  it('leaves out what the state is put into through a method call or a destructuring assignment', () => {
    expect(
      stateless(
        [
          'const user = $state({});',
          'const list = []; const byId = new Map(); const held = {}; let current; let last; let n = 0;',
          'function init() {',
          '  list.push(user);',
          '  byId.set("a", user);',
          '  Object.assign(held, { user });',
          '  [current, { last } = {}] = [user];',
          '  console.log(user);',
          '}',
          'init();',
          'export const getList = () => list[0];',
          'export const getById = () => byId.get("a");',
          'export const getHeld = () => held;',
          'export const getCurrent = () => current;',
          'export const getLast = () => last;',
          'export const getN = () => (console.log(n), n);'
        ].join('\n')
      )
    ).toEqual(['getN']);
  });

  it('leaves out what the state is put into under another name', () => {
    expect(
      stateless(
        [
          'const user = $state({});',
          'const list = []; const held = { items: [] }; const rows = [{}]; const a = {}; const b = {}; const kept = {}; const spare = [];',
          'const alias = list; const again = alias; const { items } = held; let other = kept;',
          'function init(flag) {',
          '  again.push(user);',
          '  items.push(user);',
          '  for (const row of rows) row.user = user;',
          '  const one = flag ? a : b;',
          '  one.user = user;',
          '  other = user;',
          '  (spare as string[]).push("x");',
          '}',
          'init();',
          'export const getList = () => list[0];',
          'export const getHeld = () => held;',
          'export const getRows = () => rows;',
          'export const getA = () => a;',
          'export const getB = () => b;',
          'export const getKept = () => kept;',
          'export const getSpare = () => spare;'
        ].join('\n')
      )
    ).toEqual(['getKept', 'getSpare']);
  });

  it('leaves out a function that reaches an imported object the state is put into', () => {
    expect(
      stateless(
        [
          "import { registry, list, log, held } from './registry';",
          'const user = $state({});',
          'const alias = held;',
          'function init() { registry.current = user; list.push(user); Object.assign(alias, { user }); log.info(user); }',
          'init();',
          'export const getCurrent = () => registry.current;',
          'export const getList = () => list[0];',
          'export const getHeld = () => held;',
          'export const getN = () => (log.info(1), 1);',
          'export { registry, log };'
        ].join('\n')
      )
    ).toEqual(['getN']);
  });

  it('leaves out what a destructuring assignment or a loop puts the state into under another name', () => {
    expect(
      stateless(
        [
          'const user = $state({});',
          'const a = {}; const b = {}; const c = {}; const d = {}; const e = {}; const spare = {};',
          'const toA = a; const toB = b; const toC = c; const toD = d; let other = spare; let n;',
          'function init() {',
          '  [toA.user] = [user];',
          '  ({ list: [toB.user] } = { list: [user] });',
          '  [toC.user = user] = [];',
          '  for (toD.user of [user]);',
          '  const local = user;',
          '  e.user = local;',
          '  [other, n] = [user, 1];',
          '}',
          'init();',
          'export const getA = () => a;',
          'export const getB = () => b;',
          'export const getC = () => c;',
          'export const getD = () => d;',
          'export const getE = () => e;',
          'export const getSpare = () => spare;'
        ].join('\n')
      )
    ).toEqual(['getSpare']);
  });

  it('leaves out what a local name holds the state for through a nested var or the default of a pattern', () => {
    expect(
      stateless(
        [
          'const user = $state({});',
          'const a = {}; const b = {}; const c = {}; const d = {}; const e = {}; const spare = {};',
          'function init({ own = user } = {}, last = user) {',
          '  { var local = user; }',
          '  a.user = local;',
          '  const { x = user, y = 1 } = {};',
          '  b.user = x;',
          '  const { list: [z = user] } = { list: [] };',
          '  c.user = z;',
          '  d.user = own;',
          '  e.user = last;',
          '  spare.n = y;',
          '}',
          'init();',
          'export const getA = () => a;',
          'export const getB = () => b;',
          'export const getC = () => c;',
          'export const getD = () => d;',
          'export const getE = () => e;',
          'export const getSpare = () => spare;'
        ].join('\n')
      )
    ).toEqual(['getSpare']);
  });

  it('leaves out an imported object that a top-level statement passes on or keeps the state in', () => {
    expect(
      stateless(
        [
          "import { registry, byId, log } from './registry';",
          'const user = $state({});',
          'function keep(map, value, key) { map.set(key, value); }',
          "keep(registry, user, registry.get('next'));",
          "byId['set']('current', user);",
          "log['info'](user);",
          'export const getRegistry = () => registry;',
          'export const getById = () => byId;',
          'export const viaLog = () => (log.info(1), 1);'
        ].join('\n')
      )
    ).toEqual(['viaLog']);
  });

  it('lists a function that reads a container the state is only looked up in', () => {
    expect(
      stateless(
        [
          "const locale = $state({ current: 'en' });",
          'const catalogs = new Map();',
          'export const load = (name) => catalogs.set(name, {});',
          'export function t(key) { const name = locale.current; return catalogs.get(name)[key]; }'
        ].join('\n')
      )
    ).toEqual(['load']);
  });

  it('lists what returns a Map, Set or list the state is only looked up in, and not one of another class', () => {
    expect(
      stateless(
        [
          "const locale = $state({ current: 'en' });",
          "const catalogs = new Map(); const known = new Set(); const names = ['en']; const cache = new Cache();",
          'const [first] = [1]; const keyed = {};',
          'const filled = new Map();',
          'export function t() {',
          '  if (known.has(locale.current) || names.includes(locale.current)) return catalogs.get(locale.current);',
          "  filled.get('list').push(locale);",
          '  (first ? keyed : null).get(locale);',
          '  return cache.get(locale);',
          '}',
          'export const getCatalogs = () => catalogs;',
          'export const getKnown = () => known;',
          'export const getNames = () => names;',
          'export const getCache = () => cache;',
          'export const getFilled = () => filled;',
          'export const getKeyed = () => keyed;'
        ].join('\n')
      )
    ).toEqual(['getCatalogs', 'getKnown', 'getNames']);
  });

  it('leaves out a container whose method is named by a variable, or whose class is declared or imported in the file', () => {
    expect(
      stateless(
        [
          "import { Set } from 'immutable';",
          'class Map { saved; has(value) { this.saved = value; } }',
          'const user = $state({});',
          'const catalogs = new Map(); const known = new Set(); const named = new WeakMap(); const quoted = new WeakMap();',
          "const get = 'set';",
          'catalogs.has(user);',
          'known.has(user);',
          "named[get]('current', user);",
          "quoted['get'](user);",
          'export const getCatalogs = () => catalogs;',
          'export const getKnown = () => known;',
          'export const getNamed = () => named;',
          'export const getQuoted = () => quoted;'
        ].join('\n')
      )
    ).toEqual(['getQuoted']);
  });

  it('leaves out a container that a call hands to a function, which may put the state into it', () => {
    expect(
      stateless(
        [
          'const user = $state({});',
          'const registry = []; const byId = new Map(); const LIMIT = 10;',
          'function fill(list, value) { list.push(value); }',
          'function add(list) { list.push(user); }',
          'export function init() { fill(registry, user); add(byId); log(LIMIT, user); }',
          'export const getRegistry = () => registry;',
          'export const getById = () => byId;',
          'export const getLimit = () => LIMIT;'
        ].join('\n')
      )
    ).toEqual(['getLimit']);
  });

  it('lists a Map or list that a top-level statement only looks the state up in', () => {
    expect(
      stateless(
        [
          "const locale = $state({ current: 'en' });",
          "const catalogs = new Map(); const names = ['en']; const filled = new Map(); const cache = new Cache();",
          'catalogs.get(locale.current);',
          'if (names.includes(locale.current)) console.log(1);',
          "filled.get('list').push(locale);",
          'cache.get(locale);',
          'export const getCatalogs = () => catalogs;',
          'export const getNames = () => names;',
          'export const getFilled = () => filled;',
          'export const getCache = () => cache;'
        ].join('\n')
      )
    ).toEqual(['getCatalogs', 'getNames']);
  });

  it('lists a function that only shares a logger or a method name with a top-level statement on the state', () => {
    expect(
      stateless(
        [
          "import { log, track, Report } from './logger';",
          "import { registry } from './registry';",
          'const user = $state({});',
          'const seen = [];',
          'log.info(user);',
          'log.child().info(user);',
          'track(user);',
          'new Report(user);',
          'console.log(user);',
          'remember(seen, registry, user);',
          'function remember(list, held, value) { list[0] = held.value = value; }',
          'export const viaLog = () => (log.info(1), 1);',
          'export const viaTrack = () => track(1);',
          'export const viaReport = () => new Report(1);',
          'export const viaConsole = (x) => (console.log(x), x);',
          'export const viaMethod = (x) => x.info(1);',
          'export const getSeen = () => seen[0];',
          'export const getHeld = () => registry.value;'
        ].join('\n')
      )
    ).toEqual(['viaLog', 'viaTrack', 'viaReport', 'viaConsole', 'viaMethod']);
  });

  it('leaves out a function that reaches what is imported from another runes module', () => {
    expect(
      stateless(
        [
          "import { user } from './user.svelte';",
          "import type { User } from './types.svelte';",
          'const n = $state(0);',
          'export const get = () => user;',
          'export const name = (u: User) => u.name;'
        ].join('\n')
      )
    ).toEqual(['name']);
  });

  it('lists an alias export under the name other files import, and no default export', () => {
    expect(
      stateless('let n = $state(0);\nconst fmt = (x) => x;\nexport { fmt as format, fmt as default, n as count };')
    ).toEqual(['format']);
  });

  it('is left out of a module without module-scope $state', () => {
    expect(stateless('export const format = (x) => x;')).toBeUndefined();
  });
});
