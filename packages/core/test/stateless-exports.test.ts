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

  it('lists an alias export under the name other files import', () => {
    expect(stateless('let n = $state(0);\nconst fmt = (x) => x;\nexport { fmt as format, n as count };')).toEqual([
      'format'
    ]);
  });

  it('is left out of a module without module-scope $state', () => {
    expect(stateless('export const format = (x) => x;')).toBeUndefined();
  });
});
