import { describe, it, expect } from 'vitest';
import { parseFile } from '../src/providers/source/parse.js';

const a11y = (src: string) => parseFile(src, 'x.svelte').a11y;
const nodes = (src: string) => a11y(src).nodes;
const step = (group: number, branch: number) => ({ group, branch });
// A reference is named by the file it is read in, so that the same name in two files stays apart.
const t = (name: string) => ({ t: `x.svelte#${name}` });
const e = (name: string, v: string, loose = false) => ({ e: `${loose ? 'number:' : ''}x.svelte#${name}`, v });
const R = '{@render children()}';
const url = `<script>import { page } from '$app/state';</script>`;

describe('a11y nodes', () => {
  it('describes a landmark by its key, line and path alone', () => {
    expect(nodes('\n<main>x</main>')).toStrictEqual([
      { kind: 'landmark', key: 'main', line: 2, repeatable: false, path: [] }
    ]);
  });

  it('adds the conditions and branch of the {#if} arms above', () => {
    expect(nodes('{#if a}<main />{/if}')).toStrictEqual([
      { kind: 'landmark', key: 'main', line: 1, repeatable: false, path: [step(0, 0)], when: [t('a')] }
    ]);
  });

  it('adds the landmark ancestor, and the fixed one for a landmark that is no header or footer', () => {
    expect(nodes('<main><i id="x"></i></main>')[1]).toStrictEqual({
      kind: 'id',
      key: 'x',
      line: 1,
      repeatable: false,
      path: [],
      inLandmark: 'main',
      inFixedLandmark: 'main'
    });
    expect(nodes('<header><i id="x"></i></header>')[1]).toStrictEqual({
      kind: 'id',
      key: 'x',
      line: 1,
      repeatable: false,
      path: [],
      inLandmark: 'banner'
    });
  });

  it('numbers the component whose content holds a node', () => {
    const [comp, id] = nodes('<A><i id="z"></i></A>');
    expect(comp).toMatchObject({ kind: 'component', key: 'A' });
    expect(id).toStrictEqual({ kind: 'id', key: 'z', line: 1, repeatable: false, path: [], enclosing: 0 });
    expect(nodes('<A>{#snippet s()}<i id="n"></i>{/snippet}</A>')[1]).not.toHaveProperty('enclosing');
  });

  it('numbers each {#if} group once, in document order', () => {
    expect(nodes('{#if a}<i id="x"></i>{/if}{#if b}<i id="y"></i>{/if}').map((n) => n.path)).toEqual([
      [step(0, 0)],
      [step(1, 0)]
    ]);
  });

  it('gives each arm of a chain the tests that must hold for it', () => {
    const src = '{#if a}<i id="x"></i>{:else if b}<i id="y"></i>{:else}<i id="z"></i>{/if}';
    expect(nodes(src).map((n) => [n.path, n.when])).toEqual([
      [[step(0, 0)], [t('a')]],
      [[step(0, 1)], [{ not: t('a') }, t('b')]],
      [[step(0, 2)], [{ not: t('a') }, { not: t('b') }]]
    ]);
  });

  it('reads a test as an equality, a negation, a connective or an opaque part', () => {
    const when = (test: string) => nodes(`{#if ${test}}<i id="x"></i>{/if}`)[0]!.when;
    expect(when('a.b')).toEqual([t('a.b')]);
    expect(when('a . b . c')).toEqual([t('a.b.c')]);
    expect(when('a\n  .  b')).toEqual([t('a.b')]);
    expect(when('true')).toEqual([{ k: true }]);
    expect(when('!a')).toEqual([{ not: t('a') }]);
    expect(when('a && b')).toEqual([{ and: [t('a'), t('b')] }]);
    expect(when('a || b')).toEqual([{ or: [t('a'), t('b')] }]);
    expect(when('n === 1')).toEqual([e('n', '1')]);
    expect(when(`1 === n`)).toEqual([e('n', '1')]);
    expect(when(`n === 'a'`)).toEqual([e('n', '"a"')]);
    expect(when('n !== 1')).toEqual([{ not: e('n', '1') }]);
    expect(when('n == 1')).toEqual([e('n', '1', true)]);
    expect(when('n != 1')).toEqual([{ not: e('n', '1', true) }]);
  });

  it('reads a loose comparison to a string, a computed member and other operators as opaque', () => {
    const when = (test: string) => nodes(`{#if ${test}}<i id="x"></i>{/if}`)[0]!.when![0]!;
    for (const test of [`n == 'a'`, 'a[0]', '-a', 'a ?? b', 'f(a)', 'n === m', 'n > 1', 'n === undefined']) {
      expect(when(test), test).toHaveProperty('o');
    }
  });

  it('numbers opaque parts one after the other', () => {
    const [first, second] = nodes('{#if f(a)}<i id="x"></i>{/if}{#if g(b)}<i id="y"></i>{/if}').map(
      (n) => (n.when![0] as { o: number }).o
    );
    expect(second).toBe(first! + 1);
  });

  it('records no test below an {#each}, a snippet or an {:then} arm', () => {
    const inEach = nodes('{#each xs as x}{#if q}<i id="x"></i>{/if}{/each}')[0]!;
    expect(inEach).toStrictEqual({ kind: 'id', key: 'x', line: 1, repeatable: true, path: [step(0, 0)] });
    const inSnippet = nodes('{#snippet s()}{#if q}<i id="x"></i>{/if}{/snippet}')[0]!;
    expect(inSnippet).toStrictEqual({ kind: 'id', key: 'x', line: 1, repeatable: true, path: [step(0, 0)] });
    const await3 =
      '{#await p}{#if q}<i id="a"></i>{/if}{:then}{#if q}<i id="b"></i>{/if}{:catch}{#if q}<i id="c"></i>{/if}{/await}';
    expect(nodes(await3).map((n) => [n.key, n.path, n.when])).toEqual([
      ['a', [step(0, 0), step(1, 0)], [t('q')]],
      ['b', [step(0, 1), step(2, 0)], undefined],
      ['c', [step(0, 2), step(3, 0)], [t('q')]]
    ]);
  });

  it('reads the {:else} of an {#each} like unconditional content', () => {
    expect(nodes('{#each xs as x}{:else}<i id="f"></i>{/each}')).toStrictEqual([
      { kind: 'id', key: 'f', line: 1, repeatable: false, path: [] }
    ]);
  });

  it('reads the content of a slot fallback', () => {
    expect(nodes('<slot><i id="fb"></i></slot>').map((n) => n.key)).toEqual(['fb']);
  });

  it('reads a header or footer inside component content as not top-level', () => {
    const topLevel = (src: string) => nodes(src).find((n) => n.kind === 'landmark')!.topLevel;
    expect(topLevel('<header></header>')).toBe(true);
    expect(topLevel('<A><div><header></header></div></A>')).toBe(false);
    expect(topLevel('<div><A><header></header></A></div>')).toBe(false);
    expect(topLevel('<A><header></header></A>')).toBe(false);
    expect(topLevel('<div><div><header></header></div></div>')).toBe(false);
  });

  it('records no component attributes or snippets for a dynamic component', () => {
    expect(nodes('<svelte:component this={X} a="b" />')[0]).toStrictEqual({
      kind: 'component',
      key: 'X',
      line: 1,
      repeatable: false,
      path: [],
      at: expect.any(Number)
    });
    expect(nodes('<A a="b">{#snippet s()}x{/snippet}</A>')[0]).toHaveProperty('snippets', ['s']);
  });

  it('records an href fragment as an id reference and no other href', () => {
    expect(nodes('<a href="#top2">x</a>')).toMatchObject([{ kind: 'idref', key: 'top2', attr: 'href' }]);
    expect(nodes('<a href="/about">x</a>')).toEqual([]);
    expect(nodes('<a href="about#x">x</a>')).toEqual([]);
    expect(nodes('<a href="">x</a>')).toEqual([]);
  });

  it('keeps a landmark role on a header or footer out of the top-level approximation', () => {
    const [header, id] = nodes('<header role="banner"><i id="x"></i></header>');
    expect(header).toStrictEqual({ kind: 'landmark', key: 'banner', line: 1, repeatable: false, path: [] });
    expect(id).toMatchObject({ inLandmark: 'banner', inFixedLandmark: 'banner' });
    const plain = nodes('<header><i id="x"></i></header>');
    expect(plain[0]).toMatchObject({ topLevel: true });
  });

  it('counts an <aside> inside sectioning content only when it has a non-blank label', () => {
    const asides = (label: string) =>
      nodes(`<section><aside ${label}></aside></section>`).filter((n) => n.kind === 'landmark');
    expect(asides('aria-label="x"')).toHaveLength(1);
    expect(asides('aria-label="  "')).toHaveLength(0);
    expect(asides('aria-label=""')).toHaveLength(0);
    expect(asides('')).toHaveLength(0);
    expect(nodes('<aside></aside>').filter((n) => n.kind === 'landmark')).toHaveLength(1);
  });
});

describe('a11y unknowable content', () => {
  it('notes a spread on an element, a component, a <slot> and any other tag', () => {
    const kinds = (src: string) => a11y(src).unknowable;
    expect(kinds('<div {...p}></div>')).toEqual([{ kind: 'spread', line: 1 }]);
    expect(kinds('\n<A {...p} />')).toEqual([{ kind: 'spread', line: 2 }]);
    expect(kinds('<slot {...p} />')).toEqual([{ kind: 'spread', line: 1 }]);
    expect(kinds('<svelte:window {...p} />')).toEqual([{ kind: 'spread', line: 1 }]);
    expect(kinds('<div></div>')).toEqual([]);
  });
});

describe('a11y slots and children', () => {
  it('has no slot keys for a file without a slot', () => {
    expect(a11y('<div></div>')).toStrictEqual({
      nodes: [],
      unknowable: [],
      elementTags: ['div'],
      elementsUnknowable: false
    });
  });

  it('describes a bare {@render children()} by its path alone', () => {
    expect(a11y(R)).toStrictEqual({
      nodes: [],
      slotPaths: [[]],
      unknowable: [],
      elementTags: [],
      elementsUnknowable: false
    });
  });

  it('names the landmark a slot sits in, and the fixed one that is no header or footer', () => {
    expect(a11y(`<main>${R}</main>`)).toMatchObject({ slotInLandmark: 'main', slotInFixedLandmark: 'main' });
    const header = a11y(`<header>${R}</header>`);
    expect(header.slotInLandmark).toBe('banner');
    expect(header).not.toHaveProperty('slotInFixedLandmark');
    expect(a11y(`<div>${R}</div>`)).not.toHaveProperty('slotInLandmark');
  });

  it('keeps the landmark of the first slot only', () => {
    expect(a11y(`<main>${R}</main><nav role="navigation">${R}</nav>`).slotInLandmark).toBe('main');
  });

  it('records each distinct slot place once', () => {
    expect(a11y(`${R}${R}`).slotPaths).toEqual([[]]);
    expect(a11y(`{#if a}${R}{:else}${R}{/if}`).slotPaths).toEqual([[step(0, 0)], [step(0, 1)]]);
    expect(a11y(`{#if a}{#if b}${R}{:else}${R}{/if}{/if}`).slotPaths).toEqual([
      [step(0, 0), step(1, 0)],
      [step(0, 0), step(1, 1)]
    ]);
    expect(a11y(`${R}{#if a}${R}{/if}`).slotPaths).toEqual([[], [step(0, 0)]]);
  });

  it('tells slot places of different blocks that take the same branch apart, and keeps one place read twice', () => {
    expect(a11y(`{#if a}${R}{/if}{#if b}${R}{/if}`).slotPaths).toEqual([[step(0, 0)], [step(1, 0)]]);
    expect(a11y(`{#if a}${R}${R}{/if}`).slotPaths).toEqual([[step(0, 0)]]);
    expect(a11y(`{#if a}${R}<p>${R}</p>{/if}`).slotPaths).toEqual([[step(0, 0)]]);
  });

  it('reads a <slot> that passes props as unnamed', () => {
    expect(a11y('{#if a}<slot item={x} />{:else}<slot item={y} />{/if}').slotPaths).toEqual([
      [step(0, 0)],
      [step(0, 1)]
    ]);
  });

  it('records a slot per component that holds it, and the components by index', () => {
    const pf = a11y(`<A>${R}</A><B>${R}</B>`);
    expect(pf.slotPaths).toEqual([[], []]);
    expect(pf.slotEnclosing).toEqual([0, 1]);
    expect(a11y(`<A>${R}</A>`).slotEnclosing).toEqual([0]);
    expect(a11y(`${R}<A>${R}</A>`).slotEnclosing).toEqual([undefined, 0]);
    expect(a11y(R)).not.toHaveProperty('slotEnclosing');
  });

  it('counts a <slot /> with no name as a place', () => {
    expect(a11y('<slot />').slotPaths).toEqual([[]]);
    expect(a11y('<slot />')).not.toHaveProperty('namedSlots');
  });

  it('tells the places of a named <slot> from those of the children', () => {
    const arms = a11y('{#if a}<slot name="x" />{:else}<slot />{/if}');
    expect(arms.slotPaths).toEqual([[step(0, 0)], [step(0, 1)]]);
    expect(arms.namedSlots).toEqual(new Set([0]));
    expect(a11y('<slot name="x" /><slot name="y" />').namedSlots).toEqual(new Set([0]));
  });

  it('takes the landmark around the children, not the one around a named <slot>', () => {
    for (const src of [
      '<aside><slot name="x" /></aside><main><slot /></main>',
      '<main><slot /></main><aside><slot name="x" /></aside>'
    ]) {
      const pf = a11y(src);
      expect(pf.slotInLandmark, src).toBe('main');
      expect(pf.slotPaths, src).toEqual([[]]);
      expect(pf, src).not.toHaveProperty('namedSlots');
    }
    expect(a11y('<aside><slot name="x" /></aside><slot />')).not.toHaveProperty('slotInLandmark');
  });

  it('reads an aliased children prop and no other render as a slot', () => {
    expect(a11y('<script>let { children: kids } = $props();</script>{@render kids()}').slotPaths).toEqual([[]]);
    expect(a11y('{@render other()}')).not.toHaveProperty('slotPaths');
    expect(a11y('{@render a.b()}')).not.toHaveProperty('slotPaths');
    expect(a11y('<script>let children = $props();</script>{@render a.b()}')).not.toHaveProperty('slotPaths');
  });

  it('does not take a snippet of the file named children for the children', () => {
    const own = '{#snippet children()}<p>p</p>{/snippet}';
    expect(a11y(`${own}{@render children()}`)).not.toHaveProperty('slotPaths');
    expect(a11y(`<Card>${own}</Card>{@render children()}`).slotPaths).toEqual([[]]);
    const panel = '{#snippet panel(children)}<aside>{@render children()}</aside>{/snippet}{@render panel(nav)}';
    expect(a11y(`${panel}{@render children()}`)).not.toHaveProperty('slotInLandmark');
  });

  it('reads the children of a whole $props() binding', () => {
    const whole = (markup: string) => a11y(`<script>let props = $props();</script>${markup}`);
    expect(whole('{@render props.children()}').slotPaths).toEqual([[]]);
    expect(whole('{@render props.children?.()}').slotPaths).toEqual([[]]);
    expect(whole('{@render props.row()}')).not.toHaveProperty('slotPaths');
    expect(whole('<A content={props.children} />').childrenPassed).toBe(true);
    expect(whole('<A content={props.row} />')).not.toHaveProperty('childrenPassed');
    const panel = '{#snippet panel(props)}<aside>{@render props.children()}</aside>{/snippet}';
    expect(whole(`${panel}{@render panel(x)}`)).not.toHaveProperty('slotPaths');
    expect(whole('{#each tabs as props}{@render props.children()}{/each}')).not.toHaveProperty('slotPaths');
  });

  it('does not take a name the template binds for the children handed to a component', () => {
    const script = '<script>let { children: kids, rows } = $props();</script>';
    const passed = (markup: string) => a11y(`${script}${markup}`).childrenPassed;
    expect(passed('{#each rows as kids}<A content={kids} />{/each}')).toBeUndefined();
    expect(passed('{#each rows as kids}<A {kids} />{/each}')).toBeUndefined();
    expect(passed('{#each rows as kids}<i>{kids}</i>{/each}<A content={kids} />')).toBe(true);
    expect(passed('{#snippet children()}<b>x</b>{/snippet}<A content={children} />')).toBeUndefined();
    expect(passed('<B>{#snippet kids()}<b>x</b>{/snippet}</B><A content={kids} />')).toBe(true);
  });

  it('notes that children are handed to a component only for a prop that holds them', () => {
    expect(a11y('<A content={children} />').childrenPassed).toBe(true);
    expect(a11y('<script>let { children: kids } = $props();</script><A content={kids} />').childrenPassed).toBe(true);
    expect(a11y('<A content={other} />')).not.toHaveProperty('childrenPassed');
    expect(a11y('<A content="x" />')).not.toHaveProperty('childrenPassed');
    expect(a11y('<A {...rest} />')).not.toHaveProperty('childrenPassed');
    expect(a11y('<A content={a.b} />')).not.toHaveProperty('childrenPassed');
    expect(a11y('<svelte:component this={X} content={children} />').childrenPassed).toBe(true);
  });

  it('records the conditions of the places children render under only when one has any', () => {
    expect(a11y(R)).not.toHaveProperty('slotWhens');
    expect(a11y(`${R}{#if a}${R}{/if}`).slotWhens).toEqual([{ when: [] }, { when: [t('a')] }]);
    expect(a11y(`<main>{#if a}${R}{/if}</main>`).slotWhens).toEqual([
      { when: [t('a')], landmark: 'main', fixed: 'main' }
    ]);
  });

  it('records the request-path test of a place children render under', () => {
    const pf = a11y(`${url}{#if page.url.pathname === '/'}<main>${R}</main>{/if}${R}`);
    expect(pf.slotUrls).toEqual([{ and: [{ op: 'eq', v: '/' }] }, undefined]);
    expect(pf.slotLandmarks).toEqual([
      { landmark: 'main', fixed: 'main' },
      { landmark: undefined, fixed: undefined }
    ]);
    expect(a11y(R)).not.toHaveProperty('slotUrls');
    expect(a11y(R)).not.toHaveProperty('slotLandmarks');
  });
});

describe('a11y gates', () => {
  it('records no gate for an {#if} no prop, flag or request path decides', () => {
    const pf = a11y('{#if a}<i id="x"></i>{/if}');
    expect(pf).not.toHaveProperty('gates');
    expect(pf).not.toHaveProperty('flagGates');
    expect(pf).not.toHaveProperty('urlGates');
  });

  it('records the gate of a prop test per chain position', () => {
    const pf = a11y('<script>let { show } = $props();</script>{#if show}<i id="x"></i>{/if}');
    expect([...pf.gates!]).toEqual([[0, [{ prop: 'show', kind: 'truthy', negate: false }]]]);
  });

  it('records the gate of an imported flag', () => {
    const pf = a11y(`<script>import { FLAG } from './flags';</script>{#if FLAG}<i id="x"></i>{/if}`);
    expect([...pf.flagGates!]).toEqual([[0, { name: 'FLAG', negate: false }]]);
  });

  it('records the request-path test of an {#if}', () => {
    const pf = a11y(`${url}{#if page.url.pathname === '/'}<i id="x"></i>{/if}`);
    expect([...pf.urlGates!]).toEqual([[0, { op: 'eq', v: '/' }]]);
  });
});
