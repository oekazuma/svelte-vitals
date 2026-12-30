import { describe, it, expect } from 'vitest';
import type { BranchStep } from '@svelte-vitals/core/internal';
import { commonPrefix, decidedArms, parseFile, ruledOutArms } from '../src/providers/source/parse.js';

const childOf = (test: string, decl = 'let { title } = $props();') =>
  parseFile(`<script>${decl}</script>{#if ${test}}<h1>x</h1>{/if}`, 'c.svelte');
// Each operator against 1, 2 and 3, for a value of length 2.
const LENGTH_TABLE = {
  '>': [true, false, false],
  '>=': [true, true, false],
  '<': [false, false, true],
  '<=': [false, true, true],
  '===': [false, true, false],
  '!==': [true, false, true]
} satisfies Record<string, boolean[]>;
const useOf = (tag: string) => parseFile(tag, 'x.svelte').components[0]!;
const decided = (test: string, tag: string, decl?: string, supplied?: string[]) => [
  ...decidedArms(childOf(test, decl), useOf(tag).attributes, undefined, supplied).values()
];

describe('decidedArms: what a use passes', () => {
  it('reads a snippet the tag content supplies as truthy and nothing more', () => {
    const decl = 'let { children } = $props();';
    expect(decided('children', '<C />', decl, ['children'])).toStrictEqual([true]);
    expect(decided('!children', '<C />', decl, ['children'])).toStrictEqual([false]);
    expect(decided('children === 1', '<C />', decl, ['children'])).toStrictEqual([]);
    expect(decided("typeof children === 'function'", '<C />', decl, ['children'])).toStrictEqual([]);
    expect(decided('children.length > 0', '<C />', decl, ['children'])).toStrictEqual([]);
  });

  it('leaves a bound prop undecided, whatever its default', () => {
    expect(decided('title', '<C bind:title />')).toStrictEqual([]);
    expect(decided('title', '<C bind:title />', 'let { title = "x" } = $props();')).toStrictEqual([]);
    expect(decided('title', '<C title="x" />')).toStrictEqual([true]);
  });

  it('decides nothing for a tag with a spread', () => {
    expect(decided('title', '<C {...rest} title="x" />')).toStrictEqual([]);
  });

  it('reads a prop given an array, an object or a template literal by its type', () => {
    expect(decided('title', '<C title={[...a]} />')).toStrictEqual([true]);
    expect(decided('!title', '<C title={[...a]} />')).toStrictEqual([false]);
    expect(decided("typeof title === 'object'", '<C title={[...a]} />')).toStrictEqual([true]);
    expect(decided("typeof title === 'string'", '<C title={[...a]} />')).toStrictEqual([false]);
    expect(decided('title', '<C title={{ a: 1 }} />')).toStrictEqual([true]);
    expect(decided("typeof title === 'object'", '<C title={{ a: 1 }} />')).toStrictEqual([true]);
    expect(decided("typeof title === 'string'", '<C title={{ a: 1 }} />')).toStrictEqual([false]);
    expect(decided("typeof title === 'string'", '<C title={`a${b}`} />')).toStrictEqual([true]);
    expect(decided("typeof title === 'object'", '<C title={`a${b}`} />')).toStrictEqual([false]);
  });

  it('reads an object like a value that equals no literal, and a template literal as possibly empty', () => {
    expect(decided("title === 'x'", '<C title={{}} />')).toStrictEqual([false]);
    expect(decided("title !== 'x'", '<C title={{}} />')).toStrictEqual([true]);
    expect(decided('title.length > 0', '<C title={{}} />')).toStrictEqual([]);
    expect(decided('title', '<C title={`a${b}`} />')).toStrictEqual([]);
    expect(decided("title === 'x'", '<C title={`a${b}`} />')).toStrictEqual([]);
    expect(decided("title === 'x'", '<C title={`x`} />')).toStrictEqual([true]);
    expect(decided("title === 'x'", '<C title={`y`} />')).toStrictEqual([false]);
  });

  it('reads a translation call with a blank key as unknown', () => {
    expect(decided('title', "<C title={t(' ')} />")).toStrictEqual([]);
    expect(decided('title', "<C title={t('K')} />")).toStrictEqual([true]);
  });

  it('reads translated text as truthy only', () => {
    expect(decided('!title', "<C title={t('K')} />")).toStrictEqual([false]);
    expect(decided("typeof title === 'string'", "<C title={t('K')} />")).toStrictEqual([]);
    expect(decided("title === 'K'", "<C title={t('K')} />")).toStrictEqual([]);
    expect(decided('title.length > 0', "<C title={t('K')} />")).toStrictEqual([]);
  });

  it('reads a quoted attribute by its parts', () => {
    expect(decided('title', '<C title="a{b}" />')).toStrictEqual([]);
    expect(decided('title', '<C title="{b}x" />')).toStrictEqual([]);
    expect(decided('title', '<C title="{\'\'}" />')).toStrictEqual([false]);
    expect(decided('title', "<C title=\"{''}{'x'}\" />")).toStrictEqual([]);
    expect(decided('title', "<C title=\"{'x'}{''}\" />")).toStrictEqual([]);
    expect(decided('title', '<C title="" />')).toStrictEqual([false]);
    expect(decided("title === 'ab'", '<C title="ab" />')).toStrictEqual([true]);
    expect(decided('title', '<C title />')).toStrictEqual([true]);
    expect(decided('title', '<C title={x} />')).toStrictEqual([]);
    expect(decided('title', '<C title={null} />')).toStrictEqual([false]);
  });

  it('reads a blank string as truthy, and as falsy once an alias trims it', () => {
    const trimmed = 'let { title } = $props(); const t = $derived(title?.trim());';
    expect(decided('title', '<C title=" " />')).toStrictEqual([true]);
    expect(decided('!title', '<C title=" " />')).toStrictEqual([false]);
    expect(decided('t', '<C title=" " />', trimmed)).toStrictEqual([false]);
    expect(decided('t', '<C title=" x " />', trimmed)).toStrictEqual([true]);
  });

  it('compares and measures a trimmed alias by the trimmed value', () => {
    const trimmed = 'let { title } = $props(); const t = $derived(title.trim());';
    expect(decided("t === 'x'", '<C title=" x " />', trimmed)).toStrictEqual([true]);
    expect(decided("t === 'x'", '<C title="x" />', trimmed)).toStrictEqual([true]);
    expect(decided("t === 'x'", '<C title="y" />', trimmed)).toStrictEqual([false]);
    expect(decided("t === ''", '<C title="  " />', trimmed)).toStrictEqual([true]);
    expect(decided('t.length > 0', '<C title="  " />', trimmed)).toStrictEqual([false]);
    expect(decided('t.length === 1', '<C title=" x " />', trimmed)).toStrictEqual([true]);
  });

  it('decides nothing for a trimmed alias of a value that is not a string', () => {
    const trimmed = 'let { title } = $props(); const t = $derived(title.trim());';
    for (const value of ['{3}', '{[1]}', '{{ a: 1 }}']) {
      expect(decided('t', `<C title=${value} />`, trimmed), value).toStrictEqual([]);
      expect(decided("typeof t === 'object'", `<C title=${value} />`, trimmed), value).toStrictEqual([]);
    }
  });

  it('reads an alias that falls back to an empty string as that string', () => {
    const nullish = "let { title } = $props(); const t = $derived(title?.trim() ?? '');";
    expect(decided("t === ''", '<C />', nullish)).toStrictEqual([true]);
    expect(decided("typeof t === 'string'", '<C />', nullish)).toStrictEqual([true]);
    expect(decided('t.length > 0', '<C title={null} />', nullish)).toStrictEqual([false]);
    const falsy = "let { count } = $props(); const t = $derived(count || '');";
    expect(decided('t === 0', '<C count={0} />', falsy)).toStrictEqual([false]);
    expect(decided('t === 2', '<C count={2} />', falsy)).toStrictEqual([true]);
    const kept = "let { count } = $props(); const t = $derived(count ?? '');";
    expect(decided('t === 0', '<C count={0} />', kept)).toStrictEqual([true]);
  });

  it('decides nothing for a trimmed combination of props', () => {
    const own = 'let { title, subtitle } = $props();';
    const both = `${own} const t = $derived((title || subtitle)?.trim());`;
    const named = `${own} const a = $derived(title || subtitle); const t = $derived(a?.trim());`;
    for (const use of ['<C title=" " />', '<C title=" " subtitle="x" />', '<C subtitle=" " />']) {
      expect(decided('t', use, both), use).toStrictEqual([]);
      expect(decided('t', use, named), use).toStrictEqual([]);
    }
    expect(decided('t', '<C subtitle="x" />', `${own} const t = $derived((title || subtitle) ?? '');`)).toStrictEqual([
      true
    ]);
  });

  it('takes the steps of an alias in the order they run', () => {
    const count = (init: string) => `let { count } = $props(); const t = $derived(${init});`;
    expect(decided("t === ''", '<C count={0} />', count("(count || '').trim()"))).toStrictEqual([true]);
    expect(decided("t === ''", '<C count={0} />', count("count.trim() || ''"))).toStrictEqual([]);
  });

  it('follows a trimmed alias through another alias, a member of the whole props and a derived test', () => {
    const use = '<C title=" x " />';
    const own = 'let { title } = $props(); const a = $derived(title.trim());';
    expect(decided("t === 'x'", use, `${own} const t = $derived(a);`)).toStrictEqual([true]);
    expect(decided("t === 'x'", use, 'const p = $props(); const t = $derived(p.title.trim());')).toStrictEqual([true]);
    expect(decided('t', use, `${own} const t = $derived(a === 'x');`)).toStrictEqual([true]);
    expect(decided('t', use, `${own} const t = $derived(a !== 'x');`)).toStrictEqual([false]);
    expect(decided("t === ' x '", use, 'let { title } = $props(); const t = $derived(title);')).toStrictEqual([true]);
    expect(
      decided(
        "t === ''",
        '<C />',
        `let { title } = $props(); const a = $derived(title?.trim()); const t = $derived(a ?? '');`
      )
    ).toStrictEqual([true]);
  });

  it('reads a conditional expression only when both branches decide alike', () => {
    expect(decided('title', "<C title={c ? 'Edit' : 'New'} />")).toStrictEqual([true]);
    expect(decided('title', "<C title={c ? '' : 'New'} />")).toStrictEqual([]);
    expect(decided('title', "<C title={c ? '' : null} />")).toStrictEqual([false]);
    expect(decided('title', '<C title={c ? x : y} />')).toStrictEqual([]);
  });

  it('reads null as an object', () => {
    expect(decided("typeof title === 'object'", '<C title={null} />')).toStrictEqual([true]);
    expect(decided("typeof title === 'undefined'", '<C title={null} />')).toStrictEqual([false]);
  });

  it('decides a length test on a string value', () => {
    for (const [op, expected] of Object.entries(LENGTH_TABLE)) {
      [1, 2, 3].forEach((m, i) => {
        expect(decided(`title.length ${op} ${m}`, '<C title="ab" />'), `${op} ${m}`).toStrictEqual([expected[i]]);
      });
    }
    expect(decided('title.length > 0', '<C title={3} />')).toStrictEqual([]);
  });

  it('decides a length test on an array literal, and the other tests on it', () => {
    for (const [op, expected] of Object.entries(LENGTH_TABLE)) {
      [1, 2, 3].forEach((m, i) => {
        expect(decided(`title.length ${op} ${m}`, '<C title={[1, 2]} />'), `${op} ${m}`).toStrictEqual([expected[i]]);
      });
    }
    expect(decided('title', '<C title={[]} />')).toStrictEqual([true]);
    expect(decided('!title', '<C title={[]} />')).toStrictEqual([false]);
    expect(decided("typeof title === 'object'", '<C title={[]} />')).toStrictEqual([true]);
    expect(decided("typeof title === 'string'", '<C title={[]} />')).toStrictEqual([false]);
    expect(decided("typeof title !== 'string'", '<C title={[]} />')).toStrictEqual([true]);
    expect(decided("title === 'x'", '<C title={[]} />')).toStrictEqual([false]);
    expect(decided("title !== 'x'", '<C title={[]} />')).toStrictEqual([true]);
  });

  it('reads an array with a spread or a hole as an object of unknown length', () => {
    expect(decided('title.length > 0', '<C title={[1, ...a]} />')).toStrictEqual([]);
    expect(decided('title.length === 0', '<C title={[...a]} />')).toStrictEqual([]);
    expect(decided('title.length > 1', '<C title={[, 1]} />')).toStrictEqual([]);
    expect(decided('title.length === 0', '<C title={[]} />')).toStrictEqual([true]);
  });

  it('reads an array default for a prop the use omits', () => {
    const decl = 'let { title = [1, 2] } = $props();';
    expect(decided('title.length === 2', '<C />', decl)).toStrictEqual([true]);
    expect(decided('title.length === 2', '<C title={[1]} />', decl)).toStrictEqual([false]);
  });

  it('combines the tests of a compound condition', () => {
    const decl = 'let { a, b } = $props();';
    expect(decided('a && b', '<C a="x" b="y" />', decl)).toStrictEqual([true]);
    expect(decided('a && b', '<C a="" b="y" />', decl)).toStrictEqual([false]);
    expect(decided('a || b', '<C a="" b="" />', decl)).toStrictEqual([false]);
    expect(decided('a || b', '<C a="x" b={y} />', decl)).toStrictEqual([true]);
    expect(decided('a && b', '<C a="x" b={y} />', decl)).toStrictEqual([]);
  });
});

describe('ruledOutArms', () => {
  const ruled = (decl: string, markup: string, tag: string) => {
    const child = parseFile(`<script>${decl}</script>${markup}`, 'c.svelte');
    return [...ruledOutArms(child, useOf(tag).attributes, child.a11y.gates!)].map(([g, s]) => [g, [...s]]);
  };
  const chain = '{#if a}<h1>a</h1>{:else if b}<h1>b</h1>{:else}<h1>c</h1>{/if}';
  const decl = 'let { a, b } = $props();';

  it('rules out the arms after a test the use decides true', () => {
    expect(ruled(decl, chain, '<C a="x" />')).toStrictEqual([[0, [1, 2]]]);
  });

  it('rules out an arm whose own test the use decides false', () => {
    expect(ruled(decl, chain, '<C a="" b="y" />')).toStrictEqual([[0, [0, 2]]]);
    expect(ruled(decl, chain, '<C />')).toStrictEqual([[0, [0, 1]]]);
  });

  it('keeps a chain the use does not decide out of the result', () => {
    expect(ruled(decl, chain, '<C a={x} b={y} />')).toStrictEqual([]);
    expect(ruled(decl, chain, '<C {...rest} />')).toStrictEqual([]);
  });

  it('reads a snippet the tag content supplies', () => {
    const child = parseFile(
      '<script>let { head } = $props();</script>{#if head}<h1>a</h1>{:else}<h1>b</h1>{/if}',
      'c.svelte'
    );
    const out = ruledOutArms(child, useOf('<C />').attributes, child.a11y.gates!, ['head']);
    expect([...out].map(([g, s]) => [g, [...s]])).toStrictEqual([[0, [1]]]);
  });
});

describe('commonPrefix', () => {
  const s = (group: number, branch: number): BranchStep => ({ group, branch });

  it('keeps the leading steps both paths share', () => {
    expect(commonPrefix([s(1, 0), s(2, 1), s(3, 0)], [s(1, 0), s(2, 1), s(4, 0)])).toStrictEqual([s(1, 0), s(2, 1)]);
    expect(commonPrefix([s(1, 0), s(2, 1)], [s(1, 0), s(2, 1)])).toStrictEqual([s(1, 0), s(2, 1)]);
  });

  it('stops at a step that differs in branch or in group', () => {
    expect(commonPrefix([s(1, 0), s(2, 1)], [s(1, 0), s(2, 0)])).toStrictEqual([s(1, 0)]);
    expect(commonPrefix([s(1, 0), s(2, 1)], [s(1, 0), s(3, 1)])).toStrictEqual([s(1, 0)]);
    expect(commonPrefix([s(1, 0)], [s(2, 0)])).toStrictEqual([]);
    expect(commonPrefix([s(1, 0)], [s(1, 1)])).toStrictEqual([]);
  });

  it('is no longer than the shorter path', () => {
    expect(commonPrefix([s(1, 0)], [s(1, 0), s(2, 0)])).toStrictEqual([s(1, 0)]);
    expect(commonPrefix([s(1, 0), s(2, 0)], [s(1, 0)])).toStrictEqual([s(1, 0)]);
    expect(commonPrefix([], [s(1, 0)])).toStrictEqual([]);
    expect(commonPrefix([s(1, 0)], [])).toStrictEqual([]);
  });
});

describe('parse: which declarations are props', () => {
  const gates = (script: string, markup = '{#if title}<h1>x</h1>{/if}') =>
    parseFile(`<script>${script}</script>${markup}`, 'x.svelte').headingGates.size;

  it('reads a destructured $props() and an exported let, and nothing else', () => {
    expect(gates('let { title } = $props();')).toBe(1);
    expect(gates('export let title;')).toBe(1);
    expect(gates('let title;')).toBe(0);
    expect(gates('export const title = 1;')).toBe(0);
    expect(gates('let { title } = other();')).toBe(0);
    expect(gates('let props = other();', '{#if props.title}<h1>x</h1>{/if}')).toBe(0);
    expect(gates('let props = $props();', '{#if props.title}<h1>x</h1>{/if}')).toBe(1);
  });

  it('reads $props() through a type assertion and a whole binding taken apart later', () => {
    const typed = (script: string) =>
      parseFile(`<script lang="ts">${script}</script>{#if title}<h1>x</h1>{/if}`, 'x.svelte').headingGates.size;
    expect(typed('let { title } = $props() as Props;')).toBe(1);
    expect(typed('let { title } = $props() satisfies Props;')).toBe(1);
    expect(typed('let props = $props() as Props; const { title } = props;')).toBe(1);
    expect(typed('let props = $props(); const { title } = props as Props;')).toBe(1);
    expect(gates('let props = $props(); const { title } = $derived(props);')).toBe(1);
    expect(gates('let props = $props(); const title = $derived(props.title);')).toBe(1);
    expect(gates('let props = $props(); const { title } = other;')).toBe(0);
    expect(gates('let props = $props(); const { title } = $derived(other);')).toBe(0);
    expect(gates('let props = $props(); const { title } = $state(props);')).toBe(0);
    expect(gates('const { title } = props;')).toBe(0);
  });

  it('does not trust a whole $props() binding the component assigns or the template shadows', () => {
    const part = 'const { title } = props;';
    expect(gates(`let props = $props(); props = { title: 'x' }; ${part}`)).toBe(0);
    expect(gates("let props = $props(); props = { title: 'x' }; const title = $derived(props.title);")).toBe(0);
    const shadowed = '{#each tabs as props}<i>{props}</i>{/each}{#if props.title}<h1>x</h1>{/if}';
    expect(gates('let props = $props();', shadowed)).toBe(0);
    // A name the template binds hides nothing from the script.
    const child = '<B>{#snippet child({ props })}<a {...props}>x</a>{/snippet}</B>{#if title}<h1>x</h1>{/if}';
    expect(gates(`let props = $props(); ${part}`, child)).toBe(1);
    expect(gates('let props = $props(); const title = $derived(props.title);', child)).toBe(1);
  });

  it('leaves a prop undecided when only a part of the whole $props() binding gives it a default', () => {
    const decided = (script: string, test: string) => {
      const child = parseFile(`<script lang="ts">${script}</script>{#if ${test}}<h1>x</h1>{/if}`, 'c.svelte');
      const [use] = parseFile('<C />', 'x.svelte').components;
      return [...decidedArms(child, use!.attributes)];
    };
    const parted = 'let props = $props(); const { title = "T" } = $derived(props);';
    expect(decided(parted, 'title')).toEqual([]);
    expect(decided(parted, 'props.title')).toEqual([[0, false]]);
    expect(decided('let { title = "T" } = $props() as Props;', 'title')).toEqual([[0, true]]);
  });

  it('leaves an alias of a prop the component assigns undecided', () => {
    const shown = '{#if shown}<h1>x</h1>{/if}';
    const alias = 'const shown = $derived(title);';
    expect(gates(`let { title } = $props(); ${alias}`, shown)).toBe(1);
    expect(gates(`let { title } = $props(); title = false; ${alias}`, shown)).toBe(0);
    expect(gates(`let props = $props(); let { title } = props; title = false; ${alias}`, shown)).toBe(0);
    expect(gates(`let { title } = $props(); title = ''; ${alias}`, "{#if shown === 'x'}<h1>x</h1>{/if}")).toBe(0);
  });

  it('reads a $derived alias of a prop as the prop', () => {
    const d = (init: string) =>
      gates(`let { title } = $props(); const t = $derived(${init});`, '{#if t}<h1>x</h1>{/if}');
    expect(d('title')).toBe(1);
    expect(d('title.trim()')).toBe(1);
    expect(d("title?.trim() ?? ''")).toBe(1);
    expect(d("title || ''")).toBe(1);
    expect(d("title && ''")).toBe(0);
    expect(d("title ?? 'x'")).toBe(0);
    expect(d('title.trim(1)')).toBe(0);
    expect(d('title.trimEnd()')).toBe(0);
    expect(d("title['trim']()")).toBe(0);
    expect(d('title, 1')).toBe(0);
    expect(d('')).toBe(0);
  });

  it('reads an alias only when it is a const $derived', () => {
    const decl = (d: string) => gates(`let { title } = $props(); ${d}`, '{#if t}<h1>x</h1>{/if}');
    expect(decl('let t = $derived(title);')).toBe(0);
    expect(decl('const t = other(title);')).toBe(0);
    expect(decl('const t = $derived(title);')).toBe(1);
  });

  it('records the props a component holds under their local names', () => {
    const held = (script: string) => [...parseFile(`<script>${script}</script>`, 'x.svelte').heldProps];
    expect(held('let { title, label: l, count = 1 } = $props();')).toStrictEqual([
      ['title', 'title'],
      ['l', 'label'],
      ['count', 'count']
    ]);
    expect(held("let { title, label: l } = $props(); l = 'x';")).toStrictEqual([['title', 'title']]);
    expect(held("let { 'data-level': level } = $props();")).toStrictEqual([['level', 'data-level']]);
    expect(held('let props = $props(); const { title } = props;')).toStrictEqual([['title', 'title']]);
    expect(held('let props = $props(); props = {}; const { title } = props;')).toStrictEqual([]);
    expect(held('let { title } = other();')).toStrictEqual([]);
  });

  it('records the default of each prop that has one', () => {
    const defaults = (script: string) => [...parseFile(`<script>${script}</script>`, 'x.svelte').propDefaults];
    expect(
      defaults("let { a = 'x', b = [1], c } = $props(); export let d = 2; export let e; export const f = 3;")
    ).toStrictEqual([
      ['a', { value: 'x' }],
      ['b', { length: 1 }],
      ['d', { value: 2 }]
    ]);
    expect(defaults('let { a = 1 } = other(); let g = 4;')).toStrictEqual([]);
    expect(defaults('const { a = 1 } = $props();')).toStrictEqual([['a', { value: 1 }]]);
  });
});

describe('parse: names a layout and a page agree on', () => {
  const whenOf = (script: string, filename: string, markup = '{#if data.user}<main>x</main>{/if}') => {
    const parsed = parseFile(`<script>${script}</script>${markup}`, filename);
    return parsed.a11y.nodes.find((n) => n.kind === 'landmark')!.when;
  };
  const DATA = 'let { data } = $props();';

  it('shares the load data a page or layout reads through its data prop', () => {
    for (const file of [
      '+page.svelte',
      '+layout.svelte',
      '+layout@.svelte',
      '+page@(group).svelte',
      '+page@abc.svelte'
    ])
      expect(whenOf(DATA, file), file).toStrictEqual([{ t: 'page.data.user' }]);
    expect(whenOf('let { data: d } = $props();', '+page.svelte', '{#if d.user}<main>x</main>{/if}')).toStrictEqual([
      { t: 'page.data.user' }
    ]);
  });

  it('keeps the name of a file that is no page or layout to the file', () => {
    expect(whenOf(DATA, 'Card.svelte')).toStrictEqual([{ t: 'Card.svelte#data.user' }]);
    expect(whenOf(DATA, '+page.svelte.bak')).toStrictEqual([{ t: '+page.svelte.bak#data.user' }]);
    expect(whenOf(DATA, '+pages.svelte')).toStrictEqual([{ t: '+pages.svelte#data.user' }]);
  });

  it('shares only the data prop', () => {
    expect(whenOf('let { user } = $props();', '+page.svelte', '{#if user.name}<main>x</main>{/if}')).toStrictEqual([
      { t: '+page.svelte#user.name' }
    ]);
  });

  it('shares page.data from $app/state, under any local name', () => {
    const state = "import { page } from '$app/state';";
    expect(whenOf(state, 'x.svelte', '{#if page.data.user}<main>x</main>{/if}')).toStrictEqual([
      { t: 'page.data.user' }
    ]);
    expect(
      whenOf("import { page as p } from '$app/state';", 'x.svelte', '{#if p.data.user}<main>x</main>{/if}')
    ).toStrictEqual([{ t: 'page.data.user' }]);
    expect(whenOf(state, 'x.svelte', '{#if page.url.pathname}<main>x</main>{/if}')).toStrictEqual([
      { t: 'x.svelte#page.url.pathname' }
    ]);
  });

  it('shares a $derived of the load data with a type assertion around it', () => {
    const alias = (init: string) =>
      parseFile(
        `<script lang="ts">import { page } from '$app/state'; const user = ${init};</script>{#if user}<main>x</main>{/if}`,
        'x.svelte'
      ).a11y.nodes.find((n) => n.kind === 'landmark')!.when;
    expect(alias('$derived(page.data.user) as User')).toStrictEqual([{ t: 'page.data.user' }]);
    expect(alias('$derived(page.data!.user)')).toStrictEqual([{ t: 'page.data.user' }]);
  });

  it('shares $page.data from $app/stores', () => {
    const stores = "import { page } from '$app/stores';";
    expect(whenOf(stores, 'x.svelte', '{#if $page.data.user}<main>x</main>{/if}')).toStrictEqual([
      { t: 'page.data.user' }
    ]);
    expect(whenOf(stores, 'x.svelte', '{#if page.data.user}<main>x</main>{/if}')).toStrictEqual([
      { t: 'x.svelte#page.data.user' }
    ]);
    expect(
      whenOf("import { page } from '$app/state';", 'x.svelte', '{#if $page.data.user}<main>x</main>{/if}')
    ).toStrictEqual([{ t: 'x.svelte#$page.data.user' }]);
  });

  it('shares no other import', () => {
    expect(
      whenOf("import { page } from '$lib/page';", 'x.svelte', '{#if page.data.user}<main>x</main>{/if}')
    ).toStrictEqual([{ t: 'x.svelte#page.data.user' }]);
    expect(
      whenOf("import { navigating } from '$app/state';", 'x.svelte', '{#if navigating.data}<main>x</main>{/if}')
    ).toStrictEqual([{ t: 'x.svelte#navigating.data' }]);
  });

  it('shares a $derived of a shared name, and no other call', () => {
    const state = "import { page } from '$app/state';";
    const m = '{#if user}<main>x</main>{/if}';
    expect(whenOf(`${state} let user = $derived(page.data.user);`, 'x.svelte', m)).toStrictEqual([
      { t: 'page.data.user' }
    ]);
    expect(whenOf(`${state} let user = other(page.data.user);`, 'x.svelte', m)).toStrictEqual([{ t: 'x.svelte#user' }]);
    expect(whenOf(`${state} let user = $derived();`, 'x.svelte', m)).toStrictEqual([{ t: 'x.svelte#user' }]);
    expect(whenOf(`${state} let user = $derived(other.data.user);`, 'x.svelte', m)).toStrictEqual([
      { t: 'x.svelte#user' }
    ]);
  });
});
