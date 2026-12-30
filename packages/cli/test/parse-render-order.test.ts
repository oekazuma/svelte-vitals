import { describe, it, expect } from 'vitest';
import type { AST } from 'svelte/compiler';
import { argsOf, parseFile, tagsInHead } from '../src/providers/source/parse.js';

const parse = (markup: string) => parseFile(markup, 'x.svelte');
const text = (data: string) => ({ type: 'Text', data, raw: data, start: 0, end: 0 }) as AST.Text;

describe('parse: image facts', () => {
  const image = (markup: string) => parse(markup).images[0]!;

  it('reads an svg only from a string literal or an svg-named source', () => {
    expect(image("<img src={'/a.svg'} />").svg).toBe(true);
    expect(image('<img src={`/a.svg`} />').svg).toBe(true);
    expect(image('<img src={5} />').svg).toBeUndefined();
    expect(image('<img src={null} />').svg).toBeUndefined();
    expect(image("<img src={'/a.png'} />").svg).toBeUndefined();
  });

  it('reads a QR code from a lone expression named for one', () => {
    expect(image('<img src={qrCode} />').qr).toBe(true);
    expect(image('<img src="{qrCode}" />').qr).toBe(true);
    expect(image('<img src="{qrCode}x" />').qr).toBeUndefined();
    expect(image('<img src="x{qrCode}" />').qr).toBeUndefined();
    expect(image('<img src="qr.png" />').qr).toBeUndefined();
  });

  it('lets only a <source> in the picture carry the srcset', () => {
    expect(image('<picture><source srcset="a.webp" /><img src="a.png" /></picture>').hasSrcset).toBe(true);
    expect(image('<picture><source type="image/webp" /><img src="a.png" /></picture>').hasSrcset).toBe(false);
    expect(image('<picture><div srcset="a.webp"></div><img src="a.png" /></picture>').hasSrcset).toBe(false);
    expect(image('<picture><div {...rest}></div><img src="a.png" /></picture>').hasSrcset).toBe(false);
    expect(image('<picture><source {...rest} /><img src="a.png" /></picture>').hasSrcset).toBe(true);
  });
});

describe('parse: where images sit in render order', () => {
  const lines = (markup: string) => parse(markup).images.map((i) => i.line);
  const before = (markup: string) => parse(markup).imagesBeforeChildren;

  it('tells a snippet handed to a component from the prop or snippet of the same name rendered outside it', () => {
    const card = '<Card>{#snippet children()}<img src="a" />{/snippet}</Card>\n<img src="b" />\n';
    expect(lines(`${card}{@render children()}`)).toEqual([1, 2]);
    expect(before(`${card}{@render children()}`)).toBe(2);
    expect(lines(`${card}{#snippet children()}<img src="c" />{/snippet}{@render children()}`)).toEqual([1, 2, 3]);
    const arms =
      '{#if a}{#snippet s()}<img src="a" />{/snippet}\n{:else}\n{#snippet s()}<img src="b" />{/snippet}<i>i</i>';
    expect(lines(`${arms}<img src="c" />\n{@render s()}{/if}`)).toEqual([1, 3, 3]);
    expect(lines(`<Card>{#snippet s()}<img src="a" />{/snippet}\n<img src="b" />{@render s()}</Card>`)).toEqual([2, 1]);
  });

  it('reads a snippet only other snippets render in their place', () => {
    const tree = '{#snippet tree(n)}<img src="a" />{@render leaf(n)}{@render tree(n)}{/snippet}';
    const leaf = '{#snippet leaf(n)}<img src="b" />{/snippet}';
    expect(lines(`<Tree row={tree} />\n${tree}\n${leaf}`)).toEqual([2, 3]);
    expect(lines(`<Tree row={tree} />\n${leaf}\n${tree}`)).toEqual([3, 2]);
    const pair =
      '{#snippet x()}{@render leaf()}{@render y()}{/snippet}{#snippet y()}<img src="c" />{@render x()}{/snippet}';
    expect(lines(`${leaf}\n${pair}`)).toEqual([1, 2]);
    const nested = `{#snippet side()}${tree.replace('{@render leaf(n)}', '')}<Tree row={tree} />{/snippet}`;
    expect(lines(`${nested}\n{@render side()}`)).toEqual([1]);
    expect(lines(nested.replace('{/snippet}<Tree', '{/snippet}{@render side()}<Tree'))).toEqual([1]);
  });

  it('does not take a snippet of the file named children for the children', () => {
    expect(before('{#snippet children()}<p>p</p>{/snippet}<img src="a" />{@render children()}')).toBeUndefined();
  });

  it('places a rendered snippet’s images at its render, once', () => {
    expect(parse('{#snippet s()}<img src="a" />{/snippet}{@render s()}').images).toHaveLength(1);
    expect(parse('{#snippet s()}<img src="a" />{/snippet}').images).toHaveLength(1);
    expect(
      parse('{#snippet a()}{@render b()}{/snippet}{#snippet b()}{@render a()}<img src="a" />{/snippet}').images
    ).toHaveLength(1);
    expect(lines('{@render s()}\n<img src="b" />\n{#snippet s()}\n<img src="a" />\n{/snippet}')).toStrictEqual([4, 2]);
  });

  it('records the images before the one place the children render', () => {
    expect(before('<img src="a" /><slot /><img src="b" />')).toBe(1);
    expect(before('<img src="a" />{@render children()}<img src="b" />')).toBe(1);
    expect(before('{@render children()}')).toBe(0);
  });

  it('follows the children by the name the script gives them', () => {
    const named = (props: string, markup: string) => before(`<script>let ${props} = $props();</script>${markup}`);
    expect(named('{ children: kids }', '<img src="a" />{@render kids()}<img src="b" />')).toBe(1);
    expect(named('{ kids: children }', '<img src="a" />{@render children()}')).toBeUndefined();
  });

  it('leaves a render of anything but the children, and a named slot, out', () => {
    expect(before('<img src="a" />{@render foo()}')).toBeUndefined();
    expect(before('<img src="a" />{@render obj.foo()}')).toBeUndefined();
    expect(before('<img src="a" /><slot name="x" />')).toBeUndefined();
    expect(before('<img src="a" /><slot name="x" foo="y" />')).toBeUndefined();
    expect(before('<img src="a" /><slot /><slot name="x" foo="y" />')).toBe(1);
    expect(before('<img src="a" /><slot foo="b" />')).toBe(1);
    expect(before('<img src="a" /><slot /><slot name="x" />')).toBe(1);
  });

  it('records none when the children render in two places', () => {
    expect(before('<img src="a" /><slot /><slot />')).toBeUndefined();
    expect(
      before('{#snippet s()}{@render children()}{/snippet}<img src="a" />{@render s()}<img src="b" />{@render s()}')
    ).toBeUndefined();
  });

  it('counts the children a snippet renders at each render of it, and only those', () => {
    const parsed = parse(
      '<img src="a" />{@render children()}{#snippet s()}<img src="b" />{/snippet}{@render s()}{@render s()}'
    );
    expect(parsed.images).toHaveLength(2);
    expect(parsed.imagesBeforeChildren).toBe(1);
  });
});

describe('parse: <svelte:element> headings', () => {
  const heading = (tag: string) => {
    const parsed = parse(`<svelte:element this=${tag} />`);
    return { levels: parsed.headings.map((h) => h.level), dynamic: parsed.dynamicHeading };
  };

  it('reads a literal tag, or a conditional of two, as the one level they share', () => {
    expect(heading("{'h1'}")).toStrictEqual({ levels: [1], dynamic: false });
    expect(heading("{c ? 'h1' : 'H1'}")).toStrictEqual({ levels: [1], dynamic: false });
  });

  it('reads a conditional that is not two string literals as a heading of unknown level', () => {
    expect(heading("{c ? 'h1' : x}")).toStrictEqual({ levels: [0], dynamic: true });
    expect(heading("{c ? 'h1' : 3}")).toStrictEqual({ levels: [0], dynamic: true });
    expect(heading("{c ? x : 'h1'}")).toStrictEqual({ levels: [0], dynamic: true });
    expect(heading('{3}')).toStrictEqual({ levels: [0], dynamic: true });
  });

  it('reads a tag name as a heading only when it is exactly h1 to h6', () => {
    expect(heading('"h1x"')).toStrictEqual({ levels: [], dynamic: false });
    expect(heading('"xh1"')).toStrictEqual({ levels: [], dynamic: false });
    expect(heading('"h7"')).toStrictEqual({ levels: [], dynamic: false });
  });
});

describe('parse: a component rendered inside <svelte:head>', () => {
  const child = parse(
    '<script>let { desc } = $props();</script><meta name="description" content={desc} /><meta name="robots" content="noindex" /><svelte:element this="script" type="application/ld+json">"x"</svelte:element>'
  );

  it('yields its tags with the props the use passes, and no JSON-LD', () => {
    const use = parse('<C desc="Hello" />').components[0]!;
    const args = argsOf(parse('<script>let { desc } = $props();</script><C />'), use, new Map());
    expect(tagsInHead(child, args)).toStrictEqual([
      { kind: 'meta', name: 'description', value: 'static', text: 'Hello' },
      { kind: 'meta', name: 'robots', value: 'static', noindex: true }
    ]);
    expect(tagsInHead(child, new Map())[0]).toStrictEqual({ kind: 'meta', name: 'description', value: 'dynamic' });
  });

  it('takes a prop passed as one literal expression', () => {
    const use = parse("<C desc={'Hello'} other={x} bare />").components[0]!;
    const args = argsOf(parse('<C />'), use, new Map());
    expect([...args.keys()]).toStrictEqual(['desc']);
    expect(tagsInHead(child, args)[0]).toStrictEqual({
      kind: 'meta',
      name: 'description',
      value: 'static',
      text: 'Hello'
    });
  });

  it('reads the same component again with other args', () => {
    const first = tagsInHead(child, new Map([['desc', [text('One')]]]));
    const second = tagsInHead(child, new Map([['desc', [text('Two')]]]));
    expect([first[0], second[0]]).toStrictEqual([
      { kind: 'meta', name: 'description', value: 'static', text: 'One' },
      { kind: 'meta', name: 'description', value: 'static', text: 'Two' }
    ]);
  });
});

describe('parse: the literals a component passes on', () => {
  it('binds a prop passed as a lone expression, quoted or not, and no mixed value', () => {
    const parent = parse(
      '<script>let { title } = $props();</script><C a="{title} x" b="{title}" c={title} d="x{title}" e="{title}{title}" {title} />'
    );
    const args = argsOf(parent, parent.components[0]!, new Map([['title', [text('Hi')]]]));
    expect([...args].map(([name, nodes]) => [name, nodes.map((t) => t.data)])).toStrictEqual([
      ['b', ['Hi']],
      ['c', ['Hi']],
      ['title', ['Hi']]
    ]);
  });
});
