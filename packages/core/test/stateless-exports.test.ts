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
