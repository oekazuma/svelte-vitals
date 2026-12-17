import { describe, it, expect } from 'vitest';
import type { ComponentFacts, EachBlockFact, KitAlias } from '@svelte-vitals/core/internal';
import { parseFile } from '../src/providers/source/parse.js';
import {
  dropConstantListEachBlocks,
  falseImports,
  resolveComponentFiles,
  titleSetterCalled,
  type ResolveCtx
} from '../src/providers/source/resolve.js';
import { createMemoryRuntime } from './helpers/memory-runtime.js';

const ENTRY = 'src/routes/+page.svelte';

function ctxOf(files: Record<string, string>, aliases?: readonly KitAlias[]): ResolveCtx {
  return { rt: createMemoryRuntime(files), cwd: '', cache: new Map(), aliases };
}

/** What `<Name />` resolves to when the page runs `script` over `files`. */
async function filesOf(script: string, name: string, files: Record<string, string>, aliases?: readonly KitAlias[]) {
  const source = `<script>${script}</script><${name} />`;
  const ctx = ctxOf({ ...files, [ENTRY]: source }, aliases);
  return (await resolveComponentFiles(ctx, name, parseFile(source, ENTRY), ENTRY)).files;
}

describe('resolveComponentFiles — what a barrel forwards', () => {
  const view = { 'src/lib/View.svelte': '<p>v</p>' };

  it('follows an export written with a string name, and a re-export that names its source binding as a string', async () => {
    const files = {
      ...view,
      'src/lib/mod.ts': `export { default as "Hero Banner" } from './View.svelte';`,
      'src/lib/index.ts': `export { "Hero Banner" as Hero } from './mod';`
    };

    expect(await filesOf(`import { Hero } from '$lib';`, 'Hero', files)).toEqual(['src/lib/View.svelte']);
    expect(await filesOf(`import { "Hero Banner" as Hero } from '$lib/mod';`, 'Hero', files)).toEqual([
      'src/lib/View.svelte'
    ]);
  });

  it('follows nothing a type-only export names', async () => {
    const files = {
      ...view,
      'src/lib/a.ts': `export type { default as A } from './View.svelte';`,
      'src/lib/b.ts': `export { type default as B, default as C } from './View.svelte';`,
      'src/lib/all.ts': `export type * from './c';`,
      'src/lib/c.ts': `export { default as D } from './View.svelte';`
    };

    expect(await filesOf(`import { A } from '$lib/a';`, 'A', files)).toEqual([]);
    expect(await filesOf(`import { B } from '$lib/b';`, 'B', files)).toEqual([]);
    expect(await filesOf(`import { C } from '$lib/b';`, 'C', files)).toEqual(['src/lib/View.svelte']);
    expect(await filesOf(`import { D } from '$lib/all';`, 'D', files)).toEqual([]);
  });

  it('follows no export a namespace re-export (export * as ns) hides behind its name', async () => {
    const files = {
      ...view,
      'src/lib/ns.ts': `export * as ns from './c';`,
      'src/lib/c.ts': `export { default as D } from './View.svelte';`
    };

    expect(await filesOf(`import { D } from '$lib/ns';`, 'D', files)).toEqual([]);
  });

  it('does not forward a default export through export *', async () => {
    const files = {
      ...view,
      'src/lib/barrel.ts': `export * from './c';`,
      'src/lib/c.ts': `export { default } from './View.svelte';\nexport { default as Named } from './View.svelte';`
    };

    expect(await filesOf(`import Thing from '$lib/barrel';`, 'Thing', files)).toEqual([]);
    expect(await filesOf(`import { Named } from '$lib/barrel';`, 'Named', files)).toEqual(['src/lib/View.svelte']);
  });

  it('tries each export * source in turn until one has the name', async () => {
    const files = {
      ...view,
      'src/lib/barrel.ts': `export * from './first';\nexport * from './second';`,
      'src/lib/first.ts': `export const unrelated = 1;`,
      'src/lib/second.ts': `export { default as Late } from './View.svelte';`
    };

    expect(await filesOf(`import { Late } from '$lib/barrel';`, 'Late', files)).toEqual(['src/lib/View.svelte']);
  });

  it('stops at a barrel that re-exports a name from itself, through another barrel', async () => {
    const files = {
      'src/lib/a.ts': `export { X } from './b';`,
      'src/lib/b.ts': `export { X } from './a';`
    };

    expect(await filesOf(`import { X } from '$lib/a';`, 'X', files)).toEqual([]);
  });

  it('follows eight barrels but not nine', async () => {
    const chain = (length: number) => {
      const barrels = Array.from({ length }, (_, i): [string, string] => [
        `src/lib/b${i}.ts`,
        i === length - 1 ? `export { default as X } from './End.svelte';` : `export { X } from './b${i + 1}';`
      ]);
      return { 'src/lib/End.svelte': '<p>end</p>', ...Object.fromEntries(barrels) };
    };

    expect(await filesOf(`import { X } from '$lib/b0';`, 'X', chain(8))).toEqual(['src/lib/End.svelte']);
    expect(await filesOf(`import { X } from '$lib/b0';`, 'X', chain(9))).toEqual([]);
  });

  it('does not take an empty module for a barrel that exports the name', async () => {
    expect(await filesOf(`import { X } from '$lib/empty';`, 'X', { 'src/lib/empty.ts': '' })).toEqual([]);
  });
});

describe('resolveComponentFiles — which file a specifier names', () => {
  const view = '<p>v</p>';

  it('takes a markdown component module as a component, by its default export only', async () => {
    const files = { 'src/lib/doc.md': '# t', 'src/lib/page.svx': '# t' };

    expect(await filesOf(`import Doc from '$lib/doc.md';`, 'Doc', files)).toEqual(['src/lib/doc.md']);
    expect(await filesOf(`import Doc from '$lib/page.svx';`, 'Doc', files)).toEqual(['src/lib/page.svx']);
    expect(await filesOf(`import { metadata } from '$lib/doc.md';`, 'metadata', files)).toEqual([]);
    expect(await filesOf(`import { metadata } from '$lib/page.svx';`, 'metadata', files)).toEqual([]);
    expect(await filesOf(`import Doc from '$lib/missing.md';`, 'Doc', files)).toEqual([]);
    expect(await filesOf(`import Doc from '$lib/missing.svx';`, 'Doc', files)).toEqual([]);
  });

  it('takes an existing .svelte file only for its default export, and a missing one as a runes module', async () => {
    const files = {
      'src/lib/View.svelte': view,
      'src/lib/store.svelte.js': `export { default as FromJs } from './View.svelte';`,
      'src/lib/other.svelte.ts': `export { default as FromTs } from './View.svelte';`
    };

    expect(await filesOf(`import View from '$lib/View.svelte';`, 'View', files)).toEqual(['src/lib/View.svelte']);
    expect(await filesOf(`import { View } from '$lib/View.svelte';`, 'View', files)).toEqual([]);
    expect(await filesOf(`import { FromJs } from '$lib/store.svelte';`, 'FromJs', files)).toEqual([
      'src/lib/View.svelte'
    ]);
    expect(await filesOf(`import { FromTs } from '$lib/other.svelte';`, 'FromTs', files)).toEqual([
      'src/lib/View.svelte'
    ]);
  });

  it('looks an extensionless specifier up as .svelte first, then .js, .ts, /index.js and /index.ts', async () => {
    const via = (path: string, name: string) => `export { default as ${name} } from '${path}View.svelte';`;
    const files = {
      'src/lib/View.svelte': view,
      'src/lib/a.js': via('./', 'FromJs'),
      'src/lib/b.ts': via('./', 'FromTs'),
      'src/lib/c/index.js': via('../', 'FromIndexJs'),
      'src/lib/d/index.ts': via('../', 'FromIndexTs')
    };

    expect(await filesOf(`import { FromJs } from '$lib/a';`, 'FromJs', files)).toEqual(['src/lib/View.svelte']);
    expect(await filesOf(`import { FromTs } from '$lib/b';`, 'FromTs', files)).toEqual(['src/lib/View.svelte']);
    expect(await filesOf(`import { FromIndexJs } from '$lib/c';`, 'FromIndexJs', files)).toEqual([
      'src/lib/View.svelte'
    ]);
    expect(await filesOf(`import { FromIndexTs } from '$lib/d';`, 'FromIndexTs', files)).toEqual([
      'src/lib/View.svelte'
    ]);
  });

  it('prefers a .svelte file over a module of the same name for a default import', async () => {
    const files = {
      'src/lib/Same.svelte': view,
      'src/lib/Same.js': `export { default } from './Other.svelte';`,
      'src/lib/Other.svelte': view
    };

    expect(await filesOf(`import Same from '$lib/Same';`, 'Same', files)).toEqual(['src/lib/Same.svelte']);
  });

  it('lets an explicit .js specifier name its .ts source, and reads a .ts specifier as itself', async () => {
    const files = {
      'src/lib/View.svelte': view,
      'src/lib/src.ts': `export { default as FromSource } from './View.svelte';`
    };

    expect(await filesOf(`import { FromSource } from '$lib/src.js';`, 'FromSource', files)).toEqual([
      'src/lib/View.svelte'
    ]);
    expect(await filesOf(`import { FromSource } from '$lib/src.ts';`, 'FromSource', files)).toEqual([
      'src/lib/View.svelte'
    ]);
    expect(await filesOf(`import { FromSource } from '$lib/src.json';`, 'FromSource', files)).toEqual([]);
  });

  it('does not take a function that sets the title, or a constant list, for the component of that name', async () => {
    const files = {
      'src/lib/t.ts': `export function Banner() { document.title = 'x'; }\nexport const Rows = [1, 2];\nexport const OFF = false;`
    };

    expect(await filesOf(`import { Banner } from '$lib/t';`, 'Banner', files)).toEqual([]);
    expect(await filesOf(`import { Rows } from '$lib/t';`, 'Rows', files)).toEqual([]);
    expect(await filesOf(`import { OFF } from '$lib/t';`, 'OFF', files)).toEqual([]);
  });

  it('does not read data.json as the module data.j.ts', async () => {
    const files = {
      'src/lib/View.svelte': view,
      'src/lib/data.j.ts': `export { default as X } from './View.svelte';`
    };

    expect(await filesOf(`import { X } from '$lib/data.json';`, 'X', files)).toEqual([]);
  });

  it('leaves an export named by the string "*" unresolved, a known limitation', async () => {
    const files = { 'src/lib/View.svelte': view, 'src/lib/m.ts': `export { default as "*" } from './View.svelte';` };

    expect(await filesOf(`import { "*" as Star } from '$lib/m';`, 'Star', files)).toEqual([]);
  });
});

describe('resolveComponentFiles — a workspace package built from its src/', () => {
  const aliases: KitAlias[] = [
    { find: '@r/ui', replacement: 'packages/ui/dist', match: 'prefix', root: 'packages/ui' }
  ];
  const built = (files: Record<string, string>) => filesOf(`import { X } from '@r/ui/barrel';`, 'X', files, aliases);
  const src = {
    'packages/ui/src/barrel.ts': `export { default as X } from './View.svelte';`,
    'packages/ui/src/View.svelte': '<p>v</p>'
  };

  it('falls back to src/ and to src/lib/ for a dist/ entry that is not there', async () => {
    expect(await built(src)).toEqual(['packages/ui/src/View.svelte']);
    expect(
      await built({
        'packages/ui/src/lib/barrel.ts': `export { default as X } from './View.svelte';`,
        'packages/ui/src/lib/View.svelte': '<p>v</p>'
      })
    ).toEqual(['packages/ui/src/lib/View.svelte']);
  });

  it.each([
    ['a .svelte file', 'packages/ui/dist/barrel.svelte'],
    ['a .js file', 'packages/ui/dist/barrel.js'],
    ['a .ts file', 'packages/ui/dist/barrel.ts'],
    ['an index.js', 'packages/ui/dist/barrel/index.js'],
    ['an index.ts', 'packages/ui/dist/barrel/index.ts']
  ])('does not fall back to src/ when dist/ has %s that lacks the export', async (_, built_) => {
    expect(await built({ ...src, [built_]: `export const other = 1;` })).toEqual([]);
  });

  it('does not fall back to src/ for a .js specifier whose built .ts source lacks the export', async () => {
    const files = {
      'packages/ui/dist/mod.ts': `export const other = 1;`,
      'packages/ui/src/mod.ts': `export { default as X } from './View.svelte';`,
      'packages/ui/src/View.svelte': '<p>v</p>'
    };

    expect(await filesOf(`import { X } from '@r/ui/mod.js';`, 'X', files, aliases)).toEqual([]);
  });

  it('falls back to src/ for a dist/ entry that only has a similarly named neighbour', async () => {
    // `dist/bar.ts` is not an entry of `dist/barrel`, whose first three letters it shares.
    expect(await built({ ...src, 'packages/ui/dist/bar.ts': `export const other = 1;` })).toEqual([
      'packages/ui/src/View.svelte'
    ]);
  });

  it('tries nothing under src/ for a path outside the package dist/', async () => {
    const files = { ...src, 'packages/ui/other/barrel.ts': `export const other = 1;` };

    expect(
      await filesOf(`import { X } from '@r/ui/barrel';`, 'X', files, [
        { ...aliases[0]!, replacement: 'packages/ui/other' }
      ])
    ).toEqual([]);
  });
});

describe('resolveComponentFiles — a component loaded with import()', () => {
  const files = { 'src/lib/A.svelte': '<p>a</p>', 'src/lib/B.svelte': '<p>b</p>' };
  const resolveBinding = async (script: string) => {
    const source = `<script>${script}</script><C />`;
    return resolveComponentFiles(ctxOf({ ...files, [ENTRY]: source }), 'C', parseFile(source, ENTRY), ENTRY);
  };

  it('lists a component only loaded with import() as client-only and not complete', async () => {
    const r = await resolveBinding(
      `let C = $state(null); onMount(async () => { C = (await import('$lib/A.svelte')).default; });`
    );

    expect(r).toEqual({ files: ['src/lib/A.svelte'], complete: false, clientOnly: new Set(['src/lib/A.svelte']) });
  });
});

describe('resolveComponentFiles — a component both imported and loaded with import()', () => {
  it('does not list it as client-only', async () => {
    const source = `<script>import A from '$lib/A.svelte'; let C = $state(null); C = A; onMount(async () => { C = (await import('$lib/A.svelte')).default; });</script><C />`;
    const ctx = ctxOf({ 'src/lib/A.svelte': '<p>a</p>', [ENTRY]: source });

    expect(await resolveComponentFiles(ctx, 'C', parseFile(source, ENTRY), ENTRY)).toEqual({
      files: ['src/lib/A.svelte'],
      complete: false
    });
  });
});

describe('dropConstantListEachBlocks', () => {
  const facts = (eachBlocks: EachBlockFact[]): ComponentFacts => ({
    ...({} as ComponentFacts),
    file: 'src/routes/+page.svelte',
    eachBlocks
  });
  const files = {
    'src/lib/lists.ts': `export const items = [1, 2, 3];\nexport let mutable = [1];\nexport const label = 'x';`
  };

  it('drops the blocks over an imported constant list and keeps every other block, in order', async () => {
    const plain = { hasKey: false, line: 1 };
    const constant = { hasKey: false, line: 2, importedList: { source: '$lib/lists', imported: 'items' } };
    const notList = { hasKey: false, line: 3, importedList: { source: '$lib/lists', imported: 'label' } };
    const unknown = { hasKey: false, line: 4, importedList: { source: '$lib/missing', imported: 'items' } };
    const [out] = await dropConstantListEachBlocks(ctxOf(files), [facts([plain, constant, notList, unknown, plain])]);

    expect(out!.eachBlocks).toEqual([plain, notList, unknown, plain]);
  });

  it('keeps a block over the default export of a component or markdown file, which is no list', async () => {
    const block = { hasKey: false, line: 1, importedList: { source: '$lib/View.svelte', imported: 'default' } };
    const md = { hasKey: false, line: 2, importedList: { source: '$lib/doc.md', imported: 'default' } };
    const [out] = await dropConstantListEachBlocks(ctxOf({ 'src/lib/View.svelte': '', 'src/lib/doc.md': '' }), [
      facts([block, md])
    ]);

    expect(out!.eachBlocks).toEqual([block, md]);
  });

  it('returns a component with no imported list unchanged', async () => {
    const c = facts([{ hasKey: true, line: 1 }]);
    const [out] = await dropConstantListEachBlocks(ctxOf(files), [c]);

    expect(out).toBe(c);
  });

  it('keeps a block over a list the module declares with let', async () => {
    const mutable = { hasKey: false, line: 1, importedList: { source: '$lib/lists', imported: 'mutable' } };
    const [out] = await dropConstantListEachBlocks(ctxOf(files), [facts([mutable])]);

    expect(out!.eachBlocks).toEqual([mutable]);
  });
});

describe('falseImports', () => {
  it('names the imports of a repo-local module that exports the literal false', async () => {
    const files = { 'src/lib/flags.ts': `export const OFF = false;\nexport const ON = true;` };
    const source = `<script>import { OFF, ON } from '$lib/flags'; import { pkg } from 'some-package';</script>`;
    const parsed = parseFile(source, ENTRY);

    expect(await falseImports(ctxOf(files), ENTRY, parsed, ['OFF', 'ON', 'pkg', 'unknown', 'OFF'])).toEqual(
      new Set(['OFF'])
    );
  });

  it('does not take the default of a component file for the literal false', async () => {
    const parsed = parseFile(`<script>import View from '$lib/View.svelte';</script>`, ENTRY);

    expect(await falseImports(ctxOf({ 'src/lib/View.svelte': '' }), ENTRY, parsed, ['View'])).toEqual(new Set());
  });
});

describe('titleSetterCalled', () => {
  const called = async (moduleSource: string, script: string) => {
    const source = `<script>${script}</script>`;
    return titleSetterCalled(ctxOf({ 'src/lib/t.ts': moduleSource }), ENTRY, parseFile(source, ENTRY));
  };
  const SET = `document.title = 'x';`;

  it('sees a call of an exported function declaration, arrow or function expression', async () => {
    expect(
      await called(`export function setTitle() { ${SET} }`, `import { setTitle } from '$lib/t'; setTitle();`)
    ).toBe(true);
    expect(
      await called(`export const setTitle = () => { ${SET} };`, `import { setTitle } from '$lib/t'; setTitle();`)
    ).toBe(true);
    expect(
      await called(`export const setTitle = function () { ${SET} };`, `import { setTitle } from '$lib/t'; setTitle();`)
    ).toBe(true);
    expect(
      await called(
        `export const setTitle = (() => { ${SET} }) as () => void;`,
        `import { setTitle } from '$lib/t'; setTitle();`
      )
    ).toBe(true);
  });

  it('sees a function exported under another name, and not one the module keeps to itself', async () => {
    const mod = `function inner() { ${SET} }\nexport { inner as renamed };`;

    expect(await called(mod, `import { renamed } from '$lib/t'; renamed();`)).toBe(true);
    expect(await called(mod, `import { inner } from '$lib/t'; inner();`)).toBe(false);
  });

  it('sees a default export that is a function or names one', async () => {
    expect(await called(`export default function () { ${SET} }`, `import t from '$lib/t'; t();`)).toBe(true);
    expect(await called(`export default () => { ${SET} };`, `import t from '$lib/t'; t();`)).toBe(true);
    expect(await called(`export default function (this: void) { ${SET} }`, `import t from '$lib/t'; t();`)).toBe(true);
    expect(await called(`function fn() { ${SET} }\nexport default fn;`, `import t from '$lib/t'; t();`)).toBe(true);
    expect(await called(`export default (function () { ${SET} });`, `import t from '$lib/t'; t();`)).toBe(true);
  });

  it('does not see a function that never sets the title', async () => {
    expect(await called(`export function f() { return 1; }`, `import { f } from '$lib/t'; f();`)).toBe(false);
    expect(await called(`export default () => 1;`, `import t from '$lib/t'; t();`)).toBe(false);
    expect(await called(`export default function () {}`, `import t from '$lib/t'; t();`)).toBe(false);
    expect(await called(`function fn() {}\nexport default fn;`, `import t from '$lib/t'; t();`)).toBe(false);
  });

  it('does not see a value that is not a function, or a name the module re-exports from elsewhere', async () => {
    expect(await called(`export const v = (document.title = 'x');`, `import { v } from '$lib/t'; v();`)).toBe(false);
    expect(
      await called(
        `function x() { ${SET} }\nexport { x as y } from './other';\nexport const { z } = { z: 1 };`,
        `import { y, z } from '$lib/t'; y(); z();`
      )
    ).toBe(false);
  });

  it('does not see a default export that is a class, however its methods set the title', async () => {
    expect(await called(`export default class { run() { ${SET} } }`, `import T from '$lib/t'; T();`)).toBe(false);
    expect(await called(`export default { run() { ${SET} } };`, `import T from '$lib/t'; T();`)).toBe(false);
  });

  it('does not see a call of a name the module does not export', async () => {
    expect(await called(`export function f() { ${SET} }`, `import { g } from '$lib/t'; g();`)).toBe(false);
  });
});
