import { describe, it, expect } from 'vitest';
import { parseFile, HOLE } from '../src/providers/source/parse.js';

const parse = (src: string) => parseFile(src, 'x.svelte');
const headings = (src: string) => parse(src).headings;
const paths = (src: string) => headings(src).map((h) => h.path);
const step = (group: number, branch: number, extra: { always?: true; repeat?: true } = {}) => ({
  group,
  branch,
  ...extra
});
const props = (...names: string[]) => `<script>let { ${names.join(', ')} } = $props();</script>`;

describe('heading records', () => {
  it('describes a plain heading by its level, line and document position', () => {
    expect(headings('\n<h2>x</h2>')).toStrictEqual([{ level: 2, line: 2, order: [1] }]);
  });

  it('marks a role="heading" element as an ARIA heading', () => {
    expect(headings('<div role="heading" aria-level="3">x</div>')).toStrictEqual([
      { level: 3, line: 1, order: [0], aria: true }
    ]);
  });

  it('marks a bits-ui dialog title as an overlay ARIA heading of level 2', () => {
    const src = `<script>import { Dialog } from 'bits-ui';</script>\n<Dialog.Title>x</Dialog.Title>`;
    expect(headings(src)).toStrictEqual([
      { level: 2, line: 2, order: [src.indexOf('<Dialog')], aria: true, overlay: true }
    ]);
  });

  it('reads the title of an AlertDialog and of an aliased import', () => {
    const alert = `<script>import { AlertDialog } from 'bits-ui';</script><AlertDialog.Title />`;
    expect(headings(alert).map((h) => h.overlay)).toEqual([true]);
    const alias = `<script>import { Dialog as D } from 'bits-ui';</script><D.Title />`;
    expect(headings(alias).map((h) => h.overlay)).toEqual([true]);
  });

  it('reads no heading from another part of bits-ui, another library, or a shadowed name', () => {
    expect(headings(`<script>import { Popover } from 'bits-ui';</script><Popover.Title />`)).toEqual([]);
    expect(headings(`<script>import { Dialog } from 'other-ui';</script><Dialog.Title />`)).toEqual([]);
    expect(
      headings(`<script>import { Dialog } from 'bits-ui';</script>{#each items as Dialog}<Dialog.Title />{/each}`)
    ).toEqual([]);
  });

  it.each([
    ['level={3}', 3],
    ['level="4"', 4],
    ['level={1}', 1],
    ['level="1"', 1],
    ['level={0}', 0],
    ['level="0"', 0],
    ['level="-2"', 0],
    ['level="2.5"', 0],
    ['level={n}', 0],
    ['', 2],
    ['class="t"', 2],
    ['class="t" level="5"', 5]
  ])('reads <Dialog.Title %s> as level %i', (attrs, level) => {
    const src = `<script>import { Dialog } from 'bits-ui'; let n = 2;</script><Dialog.Title ${attrs}>x</Dialog.Title>`;
    expect(headings(src).map((h) => h.level)).toEqual([level]);
  });

  it.each([
    ['aria-level="3"', 3],
    ['aria-level="1"', 1],
    ['aria-level="0"', 0],
    ['aria-level="-2"', 0],
    ['aria-level="2.5"', 0],
    ['aria-level={n}', 0],
    ['', 2],
    ['class="t"', 2],
    ['class:aria-level={n}', 2],
    ['class="t" aria-level="6"', 6],
    ['{...rest} aria-level="4"', 4]
  ])('reads a role="heading" element with %s as level %i', (attrs, level) => {
    const src = `<script>let n = 2, rest = {};</script><div role="heading" ${attrs}>x</div>`;
    expect(headings(src).map((h) => h.level)).toEqual([level]);
  });

  it('reads role="heading" case-insensitively and trimmed', () => {
    expect(headings('<div role=" Heading ">x</div>').map((h) => h.level)).toEqual([2]);
    expect(headings('<div role="banner">x</div>')).toEqual([]);
  });

  it('reads a heading inside an <svg> only when a <foreignObject> sits in that svg', () => {
    expect(headings('<svg><h1>x</h1></svg><p>foreignObject</p>')).toEqual([]);
    expect(headings('<svg><foreignObject><h1>x</h1></foreignObject></svg>').map((h) => h.level)).toEqual([1]);
  });

  it('reads a <svelte:element> that may render several heading levels as one of unknown level', () => {
    const el = (tag: string) => parse(`<svelte:element this={${tag}} />`);
    expect(el(`a ? 'h1' : 'h2'`).headings.map((h) => h.level)).toEqual([0]);
    expect(el(`a ? 'h1' : b ? 'h2' : 'span'`).headings.map((h) => h.level)).toEqual([0]);
    expect(el(`a ? 'h1' : 'span'`).headings.map((h) => h.level)).toEqual([1]);
    expect(el(`a ? 'span' : 'em'`).headings).toEqual([]);
    expect(el('tag').headings.map((h) => h.level)).toEqual([0]);
    expect(el('tag').dynamicHeading).toBe(true);
    expect(el(`a ? 'span' : 'em'`).dynamicHeading).toBe(false);
  });

  it('skips headings in <svelte:head>', () => {
    expect(headings('<svelte:head><h1>x</h1></svelte:head>')).toEqual([]);
  });
});

describe('dynamic headings', () => {
  it('flags a component a load hands over as possibly rendering a heading', () => {
    const dyn = (src: string) => parse(src).dynamicHeading;
    expect(dyn(`${props('data')}<data.component />`)).toBe(true);
    expect(dyn(`${props('other')}<other.post.component />`)).toBe(false);
    expect(dyn(`<script>let props = $props();</script><props.data.component />`)).toBe(true);
    expect(dyn(`<script>let props = $props();</script><props.other.component />`)).toBe(false);
    expect(dyn(`<script>let props = $props();</script><stray.data.component />`)).toBe(false);
    expect(dyn(`${props('data')}<Plain />`)).toBe(false);
  });

  it('does not flag a member whose root the template binds itself', () => {
    expect(parse(`${props('data')}{#each list as data}<data.component />{/each}`).dynamicHeading).toBe(false);
  });
});

describe('group counting', () => {
  it('numbers each {#if} group once, in document order', () => {
    const pf = parse('{#if a}<h1>A</h1>{/if}<b>{#if b}<h2>B</h2>{:else}<p>C</p>{/if}</b>');
    expect(pf.headingGroups).toBe(2);
    expect(pf.headings.map((h) => h.path)).toEqual([[step(0, 0)], [step(1, 0)]]);
  });

  it('gives {#if} blocks that exclude one another one shared group', () => {
    const pf = parse('{#if open}<h1>A</h1>{/if}{#if !open}<h2>B</h2>{/if}');
    expect(pf.headingGroups).toBe(1);
    expect(pf.headings.map((h) => h.path)).toEqual([[step(0, 0)], [step(0, 1)]]);
  });

  it('numbers each exclusive set after the one before it', () => {
    const pf = parse('{#if a}<h1>A</h1>{/if}{#if !a}<h2>B</h2>{/if}{#if b}<h3>C</h3>{/if}{#if !b}<h4>D</h4>{/if}');
    expect(pf.headingGroups).toBe(2);
    expect(pf.headings.map((h) => h.path)).toEqual([[step(0, 0)], [step(0, 1)], [step(1, 0)], [step(1, 1)]]);
  });

  it('numbers an {#each} and a <svelte:boundary> as groups too', () => {
    const pf = parse('{#each xs as x}<h1>A</h1>{/each}<svelte:boundary><h2>B</h2></svelte:boundary><h3>C</h3>');
    expect(pf.headingGroups).toBe(2);
    expect(pf.headings.map((h) => h.path)).toEqual([[{ group: 0, branch: 0, repeat: true }], [step(1, 0)], undefined]);
  });

  it('numbers the places a component hands its content to among the groups, one per component', () => {
    const pf = parse('<A><h1>x</h1></A><B><h2>y</h2></B>');
    expect(pf.headingGroups).toBe(2);
    expect(pf.headings.map((h) => h.path)).toEqual([[step(0, HOLE)], [step(1, HOLE)]]);
  });

  it("numbers a component's named snippets apart from its children", () => {
    const pf = parse('<A>{#snippet head()}<h1>x</h1>{/snippet}<h2>y</h2></A>');
    expect(pf.headings.map((h) => h.path)).toEqual([[step(0, HOLE)], [step(1, HOLE)]]);
  });
});

describe('which {#if} blocks exclude one another', () => {
  it('reads a member access as one reference, whitespace aside', () => {
    expect(paths('{#if s.open}<h1>A</h1>{/if}{#if !s.open}<h2>B</h2>{/if}')).toEqual([[step(0, 0)], [step(0, 1)]]);
    expect(paths('{#if s  .  open}<h1>A</h1>{/if}{#if !s.open}<h2>B</h2>{/if}')).toEqual([[step(0, 0)], [step(0, 1)]]);
    expect(paths('{#if s . open . deep}<h1>A</h1>{/if}{#if !s.open.deep}<h2>B</h2>{/if}')).toEqual([
      [step(0, 0)],
      [step(0, 1)]
    ]);
  });

  it('does not read a computed member as a reference', () => {
    expect(paths('{#if s[0]}<h1>A</h1>{/if}{#if !s[0]}<h2>B</h2>{/if}')).toEqual([[step(0, 0)], [step(1, 0)]]);
  });

  it('does not read other unary operators as a negation', () => {
    expect(paths('{#if x}<h1>A</h1>{/if}{#if -x}<h2>B</h2>{/if}')).toEqual([[step(0, 0)], [step(1, 0)]]);
  });

  it('excludes strict equality to different literals of one reference', () => {
    expect(paths('{#if step === 1}<h1>A</h1>{/if}{#if step === 2}<h2>B</h2>{/if}')).toEqual([
      [step(0, 0)],
      [step(0, 1)]
    ]);
    expect(paths(`{#if step === 'a'}<h1>A</h1>{/if}{#if 'b' === step}<h2>B</h2>{/if}`)).toEqual([
      [step(0, 0)],
      [step(0, 1)]
    ]);
  });

  it('excludes loose equality only between numbers', () => {
    expect(paths('{#if step == 1}<h1>A</h1>{/if}{#if step == 2}<h2>B</h2>{/if}')).toEqual([[step(0, 0)], [step(0, 1)]]);
    expect(paths(`{#if step == '0'}<h1>A</h1>{/if}{#if step == '00'}<h2>B</h2>{/if}`)).toEqual([
      [step(0, 0)],
      [step(1, 0)]
    ]);
  });

  it('does not exclude equalities on different references', () => {
    expect(paths('{#if a === 1}<h1>A</h1>{/if}{#if b === 2}<h2>B</h2>{/if}')).toEqual([[step(0, 0)], [step(1, 0)]]);
    expect(paths('{#if a == 1}<h1>A</h1>{/if}{#if b == 2}<h2>B</h2>{/if}')).toEqual([[step(0, 0)], [step(1, 0)]]);
  });

  it('does not read an inequality as a fact', () => {
    expect(paths('{#if step !== 1}<h1>A</h1>{/if}{#if step === 2}<h2>B</h2>{/if}')).toEqual([
      [step(0, 0)],
      [step(1, 0)]
    ]);
    expect(paths('{#if step != 1}<h1>A</h1>{/if}{#if step == 2}<h2>B</h2>{/if}')).toEqual([[step(0, 0)], [step(1, 0)]]);
  });

  it('reads blocks through elements, <svelte:element> and {#key}', () => {
    const both = '{#if a}<h1>A</h1>{/if}{#if !a}<h2>B</h2>{/if}';
    expect(paths(`<div>${both}</div>`)).toEqual([[step(0, 0)], [step(0, 1)]]);
    expect(paths(`<svelte:element this="div">${both}</svelte:element>`)).toEqual([[step(0, 0)], [step(0, 1)]]);
    expect(paths(`{#key k}${both}{/key}`)).toEqual([[step(0, 0)], [step(0, 1)]]);
  });

  it('reads a block beside an element that holds another one, below <svelte:element> and {#key} too', () => {
    const inner = (open: string, close: string) => `{#if a}<h1>A</h1>{/if}${open}{#if !a}<h2>B</h2>{/if}${close}`;
    expect(paths(inner('<div>', '</div>'))).toEqual([[step(0, 0)], [step(0, 1)]]);
    expect(paths(inner('<svelte:element this="div">', '</svelte:element>'))).toEqual([[step(0, 0)], [step(0, 1)]]);
    expect(paths(inner('{#key k}', '{/key}'))).toEqual([[step(0, 0)], [step(0, 1)]]);
  });

  it('does not read blocks across a component', () => {
    const [, inside] = paths('{#if a}<h1>A</h1>{/if}<C>{#if !a}<h2>B</h2>{/if}</C>');
    expect(inside).toContainEqual(step(2, 0));
    expect(inside).not.toContainEqual(step(0, 1));
  });

  it("puts a block in a component's content in another arm than a block outside it that it excludes", () => {
    expect(paths('{#if a}<h1>A</h1>{/if}<C>{#if !a}<h1>B</h1>{/if}</C>')).toEqual([
      [step(3, 0), step(0, 0)],
      [step(3, 1), step(1, HOLE), step(2, 0)]
    ]);
  });

  it('puts a block in one set only, even when it excludes members of two', () => {
    // `{#if x}` and `{#if !x && y}` exclude one another, as do `{#if !x && y}` and `{#if !y}`, but `{#if x}` and `{#if !y}` do not.
    expect(paths('{#if x}<h1>A</h1>{/if}{#if !x && y}<h2>B</h2>{/if}{#if !y}<h3>C</h3>{/if}')).toEqual([
      [step(0, 0)],
      [step(0, 1)],
      [step(1, 0)]
    ]);
  });

  it('keeps a set to blocks that exclude every member of it', () => {
    expect(paths('{#if x}<h1>A</h1>{/if}{#if !x}<h2>B</h2>{/if}{#if !x && y}<h3>C</h3>{/if}')).toEqual([
      [step(0, 0)],
      [step(0, 1)],
      [step(1, 0)]
    ]);
  });
});

describe('where children render', () => {
  const R = '{@render children()}';
  const at = (src: string, nth = 0) => {
    let i = -1;
    for (let k = 0; k <= nth; k++) i = src.indexOf('{@render', i + 1);
    return i;
  };

  it('records one place per distinct branch path and none when there is only one', () => {
    expect(parse(`${R}${R}`).childrenSites).toBeUndefined();
    expect(parse(`${R}<p>${R}</p>`).childrenSites).toBeUndefined();
  });

  it('records each distinct path, in document order, with its offset', () => {
    const src = `{#if a}${R}{:else}${R}{/if}`;
    expect(parse(src).childrenSites).toStrictEqual([
      { path: [step(0, 0)], offset: at(src, 0) },
      { path: [step(0, 1)], offset: at(src, 1) }
    ]);
  });

  it('tells paths apart that share their first step or are a prefix of one another', () => {
    const nested = `{#if a}{#if b}${R}{:else}${R}{/if}{/if}`;
    expect(parse(nested).childrenSites?.map((s) => s.path)).toEqual([
      [step(0, 0), step(1, 0)],
      [step(0, 0), step(1, 1)]
    ]);
    const prefix = `${R}{#if a}${R}{/if}`;
    expect(parse(prefix).childrenSites?.map((s) => s.path)).toEqual([[], [step(0, 0)]]);
  });

  it('keeps the request-path test a place renders under, and none for a place under no test', () => {
    const src = `<script>import { page } from '$app/state';</script>{#if page.url.pathname === '/'}${R}{/if}${R}`;
    expect(parse(src).childrenSites).toStrictEqual([
      { path: [step(0, 0)], offset: at(src, 0), url: { and: [{ op: 'eq', v: '/' }] } },
      { path: [], offset: at(src, 1) }
    ]);
  });

  it('tells apart paths of different blocks that take the same branch, and keeps one place read twice below a block', () => {
    expect(parse(`{#if a}${R}{/if}{#if b}${R}{/if}`).childrenSites?.map((s) => s.path)).toEqual([
      [step(0, 0)],
      [step(1, 0)]
    ]);
    expect(parse(`{#if a}${R}${R}{/if}`).childrenSites).toBeUndefined();
    expect(parse(`{#if a}${R}<p>${R}</p>{/if}`).childrenSites).toBeUndefined();
  });

  it('reads a <slot> that passes props as unnamed', () => {
    expect(parse('{#if a}<slot item={x} />{:else}<slot item={y} />{/if}').childrenSites?.map((s) => s.path)).toEqual([
      [step(0, 0)],
      [step(0, 1)]
    ]);
    expect(parse('{#if a}<slot class="x" />{:else}<slot name="y" />{/if}').childrenSites).toBeUndefined();
  });

  it('counts only {@render children()} and an unnamed <slot />, also through an alias of the prop', () => {
    const other = `{#if a}{@render foo()}{:else}${R}{/if}`;
    expect(parse(other).childrenSites).toBeUndefined();
    const alias = `<script>let { children: kids } = $props();</script>{#if a}{@render kids()}{:else}{@render kids()}{/if}`;
    expect(parse(alias).childrenSites?.map((s) => s.path)).toEqual([[step(0, 0)], [step(0, 1)]]);
    const slots = '{#if a}<slot />{:else}<slot />{/if}<slot name="x" />';
    expect(parse(slots).childrenSites?.map((s) => s.path)).toEqual([[step(0, 0)], [step(0, 1)]]);
  });

  it('reads the render of a snippet prop under the prop name, whatever the local alias', () => {
    expect([...parse('{@render foo()}').renderPaths]).toEqual([['foo', []]]);
    expect([...parse('{#if a}{@render foo()}{/if}').renderPaths]).toEqual([['foo', [step(0, 0)]]]);
    expect([...parse('{#if a}{@render foo()}{:else}{@render foo()}{/if}').renderPaths]).toEqual([['foo', []]]);
    expect([...parse('<script>let { row: r } = $props();</script>{@render r()}').renderPaths]).toEqual([['row', []]]);
    expect([...parse(`<script>let { children: kids } = $props();</script>{@render kids()}`).renderPaths]).toEqual([
      ['children', []]
    ]);
  });

  it('reads the render of a member of a whole $props() binding under the prop name', () => {
    const paths = (script: string, markup: string) => [...parse(`<script>${script}</script>${markup}`).renderPaths];
    const whole = 'let props = $props();';
    expect(paths(whole, '{@render props.row()}')).toEqual([['row', []]]);
    expect(paths(whole, '{#if a}{@render props.children?.()}{/if}')).toEqual([['children', [step(0, 0)]]]);
    expect(paths(whole, '{@render other.row()}{@render props.a.row()}{@render props["row"]()}')).toEqual([]);
    expect(paths('const props = other;', '{@render props.row()}')).toEqual([]);
    expect(paths(`${whole} const { children: kids } = $derived(props);`, '{@render kids()}')).toEqual([
      ['children', []]
    ]);
    expect(paths(`${whole} const kids = $derived(props.children);`, '{@render kids()}')).toEqual([['children', []]]);
  });

  it('tells a snippet handed to a component from the prop of the same name rendered outside it', () => {
    const src = '<Card>{#snippet children()}<h3>a</h3>{/snippet}</Card><h1>b</h1>{@render children()}';
    expect(parse(src).headings.map((h) => h.level)).toEqual([3, 1]);
    expect([...parse(src).renderPaths]).toEqual([['children', []]]);
  });

  it('reads a heading of a snippet only other snippets render once, in its place', () => {
    const tree = '{#snippet tree(n)}<h2>g</h2>{@render leaf(n)}{@render tree(n)}{/snippet}';
    const leaf = '{#snippet leaf(n)}<h3>l</h3>{/snippet}';
    for (const src of [`${tree}${leaf}`, `${leaf}${tree}`])
      expect(
        parse(`<Tree row={tree} />${src}`).headings.map((h) => h.level),
        src
      ).toEqual([2, 3]);
    const nested = `{#snippet side()}<h1>s</h1>${tree}<Tree row={tree} />{/snippet}{@render side()}${leaf}`;
    expect(parse(nested).headings.map((h) => h.level)).toEqual([1, 2, 3]);
  });

  it('does not take a name the template binds for the snippet or prop it hides', () => {
    const row = '{#snippet row()}<h1>own</h1>{/snippet}';
    for (const src of [
      '{#each rows as row}{@render row()}{/each}',
      '{#each rows as r, row}{@render row()}{/each}',
      '{#each rows as { row }}{@render row()}{/each}',
      '{#await rows then row}{@render row()}{/await}',
      '{#await rows}w{:catch row}{@render row()}{/await}',
      '{#if a}{@const row = rows[0]}{@render row()}{/if}',
      '{#if a}{const row = rows[0]}{@render row()}{/if}',
      '{#if a}{let { row } = rows[0]}{@render row()}{/if}',
      '{#snippet wrap(row)}{@render row()}{/snippet}{@render wrap(a)}'
    ]) {
      expect(
        parse(`${row}${src}`).headings.map((h) => h.line),
        src
      ).toEqual([1]);
      expect([...parse(src).renderPaths.keys()], src).not.toContain('row');
    }
    expect([...parse('{#each rows as row}x{:else}{@render row()}{/each}').renderPaths.keys()]).toEqual(['row']);
  });

  it('keeps the first offset a prop renders at', () => {
    const src = `{#if a}${R}{:else}${R}{/if}`;
    expect([...parse(src).renderOffsets]).toEqual([['children', at(src, 0)]]);
    const named = `{@render foo()}<p>{@render foo()}</p><slot />`;
    expect([...parse(named).renderOffsets]).toEqual([
      ['foo', 0],
      ['children', named.indexOf('<slot')]
    ]);
  });
});

describe('snippets', () => {
  it('reads a snippet that renders itself once', () => {
    const src = '{#snippet tree()}<h1>x</h1>{@render tree()}{/snippet}{@render tree()}';
    expect(headings(src).map((h) => h.level)).toEqual([1]);
  });

  it('puts a heading of a rendered snippet at the render, in document order', () => {
    const src = '{#snippet row()}<h2>x</h2>{/snippet}<h1>a</h1>{@render row()}';
    expect(headings(src).map((h) => [h.level, h.order])).toEqual([
      [1, [src.indexOf('<h1>')]],
      [2, [src.indexOf('{@render'), src.indexOf('<h2>')]]
    ]);
  });
});

describe('{#await} and {#each}', () => {
  it('numbers the arms of an {#await} block pending, then, catch', () => {
    expect(paths('{#await p}<h1>A</h1>{:then v}<h2>B</h2>{:catch}<h3>C</h3>{/await}')).toEqual([
      [step(0, 0)],
      [step(0, 1)],
      [step(0, 2)]
    ]);
    expect(paths('{#await p then v}<h1>A</h1>{/await}')).toEqual([[step(0, 1)]]);
  });

  it('reads the fallback of an {#each} outside the loop', () => {
    expect(paths('{#each xs as x}{:else}<h1>A</h1>{/each}')).toEqual([undefined]);
  });
});

describe('arms an {:else} block always renders', () => {
  it('marks the arms of a chain that ends in {:else} when every arm renders a heading', () => {
    const src = '{#if a}<h1>A</h1>{:else if b}<h2>B</h2>{:else}<h3>C</h3>{/if}';
    expect(paths(src)).toEqual([
      [step(0, 0, { always: true })],
      [step(0, 1, { always: true })],
      [step(0, 2, { always: true })]
    ]);
  });

  it('marks only the covered step of a heading nested below the block', () => {
    const src = '{#if a}<h1>A</h1>{:else}<h2>B</h2><div>{#if y}<h3>E</h3>{/if}</div>{/if}';
    expect(paths(src)).toEqual([
      [step(0, 0, { always: true })],
      [step(0, 1, { always: true })],
      [step(0, 1, { always: true }), step(1, 0)]
    ]);
  });

  it('reads an empty {:else} without failing', () => {
    expect(paths('{#if a}<h1>A</h1>{:else}{/if}')).toEqual([[step(0, 0)]]);
    expect(paths('{#if a}<h1>A</h1>{:else}   {/if}')).toEqual([[step(0, 0)]]);
    expect(paths('{#if a}<h1>A</h1>{:else if b}<h2>B</h2>{:else}{/if}')).toEqual([[step(0, 0)], [step(0, 1)]]);
  });
});

describe('places that cannot render together', () => {
  it('puts two headings under contradicting tests into one exclusive group', () => {
    expect(paths('{#if open}<h1>A</h1>{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}')).toEqual([
      [step(3, 0), step(0, 0)],
      [step(3, 1), step(1, 0), step(2, 0)]
    ]);
  });

  it('reads contradicting tests below a block both places share', () => {
    const src = '{#if g}{#if open}<h1>A</h1>{/if}{#if x}{#if !open}<h2>B</h2>{/if}{/if}{/if}';
    expect(paths(src)).toEqual([
      [step(4, 0), step(0, 0), step(1, 0)],
      [step(4, 1), step(0, 0), step(2, 0), step(3, 0)]
    ]);
  });

  it('puts a place in the first group it fits and leaves out one that excludes only some of its members', () => {
    const src =
      '{#if a1}{#if x}<h1>A</h1>{/if}{/if}' +
      '{#if b1}{#if !x}{#if y}<h2>B</h2>{/if}{/if}{/if}' +
      '{#if c1}{#if !y}<h3>C</h3>{/if}{/if}';
    expect(paths(src)).toEqual([
      [step(7, 0), step(0, 0), step(1, 0)],
      [step(7, 1), step(2, 0), step(3, 0), step(4, 0)],
      [step(5, 0), step(6, 0)]
    ]);
  });

  it('puts a place whose own tests contradict one another in a group once', () => {
    expect(paths('{#if x}{#if !x}<h1>A</h1>{/if}{/if}{#if y}<h2>B</h2>{/if}')).toEqual([
      [step(3, 0), step(0, 0), step(1, 0)],
      [step(3, 1), step(2, 0)]
    ]);
  });

  it('leaves a heading under no test, and one under tests nothing contradicts, out of any group', () => {
    expect(paths('<h1>A</h1>{#if open}<h2>B</h2>{/if}')).toEqual([undefined, [step(0, 0)]]);
    expect(paths('{#if a}<h1>A</h1>{/if}{#if b}{#if c}<h2>B</h2>{/if}{/if}')).toEqual([
      [step(0, 0)],
      [step(1, 0), step(2, 0)]
    ]);
  });

  it('reads a place in a component hole, whatever the block of the component', () => {
    expect(paths('{#if open}<C><h1>A</h1></C>{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}')).toEqual([
      [step(4, 0), step(0, 0), step(1, HOLE)],
      [step(4, 1), step(2, 0), step(3, 0)]
    ]);
  });

  it('counts the groups it adds', () => {
    expect(parse('{#if open}<h1>A</h1>{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}').headingGroups).toBe(4);
    const two =
      '{#if a}<h1>A</h1>{/if}{#if o1}{#if !a}<h2>B</h2>{/if}{/if}{#if b}<h3>C</h3>{/if}{#if o2}{#if !b}<h4>D</h4>{/if}{/if}';
    expect(parse(two).headingGroups).toBe(8);
    expect(paths(two)).toEqual([
      [step(6, 0), step(0, 0)],
      [step(6, 1), step(1, 0), step(2, 0)],
      [step(7, 0), step(3, 0)],
      [step(7, 1), step(4, 0), step(5, 0)]
    ]);
  });

  it('reads no place under a block with several arms', () => {
    const multi = '{#if open}{#if k}<h1>A</h1>{:else}text{/if}{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
    expect(paths(multi)).toEqual([
      [step(0, 0), step(1, 0)],
      [step(2, 0), step(3, 0)]
    ]);
  });

  it('reads an {#await} that has only a pending arm as one arm, and the other arms as unknown conditions', () => {
    const pending = '{#if open}{#await p}<h1>A</h1>{/await}{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
    expect(paths(pending)).toEqual([
      [step(4, 0), step(0, 0), step(1, 0)],
      [step(4, 1), step(2, 0), step(3, 0)]
    ]);
    const then = '{#if open}{#await p then v}<h1>A</h1>{/await}{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
    expect(paths(then)).toEqual([
      [step(0, 0), step(1, 1)],
      [step(2, 0), step(3, 0)]
    ]);
  });

  it('reads a place in an {#each} body under no test', () => {
    const src = '{#if open}{#each xs as x}<h1>A</h1>{/each}{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
    expect(paths(src)).toEqual([
      [step(0, 0), { group: 1, branch: 0, repeat: true }],
      [step(2, 0), step(3, 0)]
    ]);
  });

  it('reads a place under a snippet with parameters under no test', () => {
    const tail = '{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
    expect(paths(`{#snippet row(x)}<h1>A</h1>{/snippet}{#if open}{@render row(1)}{/if}${tail}`)).toEqual([
      [step(0, 0)],
      [step(1, 0), step(2, 0)]
    ]);
    expect(paths(`{#snippet row()}<h1>A</h1>{/snippet}{#if open}{@render row()}{/if}${tail}`)).toEqual([
      [step(3, 0), step(0, 0)],
      [step(3, 1), step(1, 0), step(2, 0)]
    ]);
  });

  it('reads a place under a component content snippet with parameters under no test', () => {
    const tail = '{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
    const pf = (inner: string) => paths(`{#if open}<C>${inner}</C>{/if}${tail}`)[0];
    expect(pf('{#snippet row(x)}<h1>A</h1>{/snippet}')).toEqual([step(0, 0), step(1, HOLE)]);
    expect(pf('{#snippet row()}<h1>A</h1>{/snippet}')).toEqual([step(4, 0), step(0, 0), step(1, HOLE)]);
  });

  describe('a component and a snippet render', () => {
    it('numbers a component under a contradicting test like a heading', () => {
      const src = '{#if open}<C />{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
      const pf = parse(src);
      expect(pf.components[0]!.path).toEqual([step(3, 1), step(0, 0)]);
      expect(pf.headings[0]!.path).toEqual([step(3, 0), step(1, 0), step(2, 0)]);
    });

    it('leaves a component that sits in two arms where it is', () => {
      const src =
        '{#snippet s()}<C />{/snippet}{#if open}{@render s()}{/if}{#if x}{@render s()}{/if}' +
        '{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
      const pf = parse(src);
      expect(pf.components[0]!.path).toEqual([]);
      expect(pf.headings[0]!.path).toEqual([step(2, 0), step(3, 0)]);
    });

    it('keeps the offset of the first render of a snippet that holds a component', () => {
      const src = '{#snippet s()}<C />{/snippet}{#if a}{@render s()}{/if}{@render s()}';
      expect(parse(src).components[0]!.offset).toBe(src.indexOf('{@render'));
    });

    it('numbers a <slot /> under a contradicting test', () => {
      const src = '{#if open}<slot />{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
      expect([...parse(src).renderPaths]).toEqual([['children', [step(3, 1), step(0, 0)]]]);
    });

    it('numbers the render of a snippet prop under a contradicting test', () => {
      const src = '{#if open}{@render foo()}{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
      const pf = parse(src);
      expect([...pf.renderPaths]).toEqual([['foo', [step(3, 1), step(0, 0)]]]);
      expect(pf.headings[0]!.path).toEqual([step(3, 0), step(1, 0), step(2, 0)]);
    });
  });

  describe('how many classes of condition a file may hold', () => {
    const filler = (n: number) => Array.from({ length: n }, (_, i) => `{#if f${i}}<h3>F</h3>{/if}`).join('');
    const pair = '{#if open}<h1>A</h1>{/if}{#if other}{#if !open}<h2>B</h2>{/if}{/if}';
    const lengths = (src: string) =>
      headings(src)
        .filter((h) => h.level < 3)
        .map((h) => h.path!.length);

    it('reads eighty classes', () => {
      expect(lengths(`${filler(78)}${pair}`)).toEqual([2, 3]);
    });

    it('gives up on a file past eighty classes', () => {
      expect(lengths(`${filler(79)}${pair}`)).toEqual([1, 2]);
    });

    it('does not count a heading under no test as a class', () => {
      expect(lengths(`${filler(78)}<h4>x</h4>${pair}`)).toEqual([2, 3]);
    });

    it('does not read a file with a single class', () => {
      expect(lengths('{#if open}<h1>A</h1>{/if}')).toEqual([1]);
    });
  });
});

describe('a place beside an {:else} block that its tests decide', () => {
  const always = { always: true as const };

  it('puts a heading in the arm its tests leave', () => {
    const src = '{#if !rule}<h2>A</h2>{:else}<h3>B</h3>{/if}{#if open}{#if rule}<h4>C</h4>{/if}{/if}';
    expect(paths(src)).toEqual([
      [step(0, 0, always)],
      [step(0, 1, always)],
      [step(0, 1, always), step(1, 0), step(2, 0)]
    ]);
  });

  it("puts a heading in a component's content in the arm its tests leave", () => {
    const src = '{#if !rule}<h2>A</h2>{:else}<h3>B</h3>{/if}<C>{#if rule}<h4>C</h4>{/if}</C>';
    expect(paths(src)[2]).toEqual([step(0, 1, always), step(1, HOLE), step(2, 0)]);
  });

  it("does not count a heading in a component's content as an arm of a block", () => {
    expect(paths('{#if x}<h2>A</h2>{:else}<p>B</p>{/if}<C><h3>C</h3></C>')).toEqual([[step(0, 0)], [step(1, HOLE)]]);
  });

  it('leaves a heading whose tests mention nothing the block tests', () => {
    const src = '{#if x && !x}<h2>A</h2>{:else}<h3>B</h3>{/if}{#if y}<h4>C</h4>{/if}';
    expect(paths(src)[2]).toEqual([step(1, 0)]);
  });

  it('reads a block whose test shares only some references with the heading', () => {
    const src = '{#if a && b}<h2>A</h2>{:else}<h3>B</h3>{/if}{#if !a}<h4>C</h4>{/if}';
    expect(paths(src)[2]).toEqual([step(0, 1, always), step(1, 0)]);
  });

  it('leaves a heading in a <svelte:boundary> snippet beside an {:else} block of the boundary', () => {
    const src =
      '<svelte:boundary>{#if open}<h2>a</h2>{:else}<h3>b</h3>{/if}{#snippet failed()}{#if open}<h1>c</h1>{/if}{/snippet}</svelte:boundary>';
    expect(paths(src)[2]).toEqual([step(0, 1), step(2, 0)]);
  });

  it("puts a heading in a component's content in the arm its tests leave of a block inside another block", () => {
    const src = '{#if a}{#if open}<h2>x</h2>{:else}<h3>y</h3>{/if}{/if}<C>{#if open}<h1>z</h1>{/if}</C>';
    expect(paths(src)[2]).toEqual([step(1, 0, always), step(2, HOLE), step(3, 0)]);
  });

  it('does not count a heading its tests put in an arm as that arm always having one', () => {
    const src = '{#if a}<p>x</p>{:else}<h2>E</h2>{/if}{#if q}<p>y</p>{:else if a}<h2>R</h2>{/if}';
    expect(paths(src)).toEqual([[step(0, 1)], [step(1, 1), step(0, 0, always)]]);
  });

  it('adds no arm for tests that already sit in different arms of one block', () => {
    expect(paths('{#if a}{#if open}<h1>A</h1>{/if}{:else}{#if !open}<h2>B</h2>{/if}{/if}')).toEqual([
      [step(0, 0), step(1, 0)],
      [step(0, 1), step(2, 0)]
    ]);
  });

  it('leaves a heading that a block without an {:else} would decide', () => {
    expect(paths('{#if rule}<h2>A</h2>{/if}{#if open}{#if rule}<h4>C</h4>{/if}{/if}')).toEqual([
      [step(0, 0)],
      [step(1, 0), step(2, 0)]
    ]);
    const chain = '{#if rule}<h2>A</h2>{:else if x}<h3>B</h3>{/if}{#if open}{#if rule}<h4>C</h4>{/if}{/if}';
    expect(paths(chain)[2]).toEqual([step(1, 0), step(2, 0)]);
  });

  it('puts a heading of an exclusive sibling block in the arm its test leaves', () => {
    const src = '{#if !rule}<h2>A</h2>{:else}<h3>B</h3>{/if}{#if rule}<h4>C</h4>{/if}{#if !rule}<h5>D</h5>{/if}';
    expect(paths(src)).toEqual([
      [step(1, 0, always)],
      [step(1, 1, always)],
      [step(0, 0), step(1, 1, always)],
      [step(0, 1), step(1, 0, always)]
    ]);
  });

  describe('a block below another block', () => {
    const inner = (extra: string) =>
      `{#if outer}{#if !rule}<h2>A</h2>{:else}<h3>B</h3>{/if}${extra}{:else}{#if rule}<h5>E</h5>{/if}{/if}`;

    it('puts a heading in the same arm below the block, before its own steps', () => {
      const src = inner('{#if rule}<h4>C</h4>{/if}');
      expect(paths(src)[2]).toEqual([step(0, 0), step(1, 1, always), step(2, 0)]);
    });

    it('leaves a heading outside the arm the block sits in', () => {
      const src = `${inner('')}{#if rule}<h4>C</h4>{/if}`;
      expect(paths(src)[3]).toEqual([step(3, 0)]);
    });

    it('leaves a heading in another arm of the same block and one in another block', () => {
      const src = `${inner('')}{#if other}{#if rule}<h6>F</h6>{/if}{/if}`;
      expect(paths(src)[2]).toEqual([step(0, 1), step(2, 0)]);
      expect(paths(src)[3]).toEqual([step(3, 0), step(4, 0)]);
    });

    it('puts a heading that sits below an exclusive group after its own steps', () => {
      const src =
        '{#if outer}{#if !rule}<h2>A</h2>{:else}<h3>B</h3>{/if}{#if rule}{#if open}<h4>C</h4>{/if}{/if}{/if}' +
        '{#if z}{#if !open}<h5>D</h5>{/if}{/if}';
      expect(paths(src)[2]).toEqual([step(6, 0), step(0, 0), step(2, 0), step(3, 0), step(1, 1, always)]);
    });
  });
});

describe('optional parts of a parsed file', () => {
  it('lists the imported bindings the script calls, and nothing for a file that calls none', () => {
    expect(parse('<h1>x</h1>')).not.toHaveProperty('scriptCalls');
    expect(parse(`<script>import { f } from './f'; let n = 1;</script>`)).not.toHaveProperty('scriptCalls');
    expect(parse(`<script>import { f } from './f'; f();</script>`).scriptCalls).toEqual(['f']);
  });

  it('records the headings an imported flag decides', () => {
    expect(parse('{#if a}<h1>x</h1>{/if}')).not.toHaveProperty('headingFlagGates');
    const pf = parse(
      `<script>import { FLAG } from './flags';</script>{#if a}<h1>x</h1>{/if}{#if !FLAG}<h2>y</h2>{/if}`
    );
    expect([...pf.headingFlagGates!]).toEqual([[1, { name: 'FLAG', negate: true }]]);
  });

  it('records the headings the request path decides', () => {
    expect(parse('{#if a}<h1>x</h1>{/if}')).not.toHaveProperty('headingUrlGates');
    const src = `<script>import { page } from '$app/state';</script>{#if a}<h1>x</h1>{/if}{#if page.url.pathname === '/'}<h2>y</h2>{/if}`;
    expect([...parse(src).headingUrlGates!]).toEqual([[1, { op: 'eq', v: '/' }]]);
  });

  it('records a gate only for the one {#if} that holds it', () => {
    const pf = parse('<script>let { show } = $props();</script>{#if show}<h1>x</h1>{/if}');
    expect([...pf.headingGates]).toEqual([[0, { prop: 'show', kind: 'truthy', negate: false }]]);
    expect([...parse('{#if show}<h1>x</h1>{/if}').headingGates]).toEqual([]);
  });
});
