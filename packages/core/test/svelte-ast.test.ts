import { describe, it, expect } from 'vitest';
import type { AST } from 'svelte/compiler';
import {
  parseSvelte,
  valueFromNodes,
  textFromNodes,
  attrText,
  attrValue,
  lineOf,
  findAttr,
  attrTextOf,
  attrValueOf
} from '../src/svelte-ast.js';

/** Test-only builders: fill in the position/expression fields real AST nodes carry but this module never reads. */
function text(data: string): AST.Text {
  return { type: 'Text', data, raw: data, start: 0, end: 0 };
}
function exprTag(): AST.ExpressionTag {
  return {
    type: 'ExpressionTag',
    expression: { type: 'Identifier', name: '_' } as AST.ExpressionTag['expression'],
    start: 0,
    end: 0
  };
}
function attr(name: string, value: AST.Attribute['value']): AST.Attribute {
  return { type: 'Attribute', name, name_loc: null, value, start: 0, end: 0 };
}

describe('valueFromNodes', () => {
  it('is dynamic when any node is an ExpressionTag', () => {
    expect(valueFromNodes([exprTag()])).toBe('dynamic');
  });
  it('is static when there is non-whitespace text', () => {
    expect(valueFromNodes([text('hello')])).toBe('static');
  });
  it('is absent when empty or whitespace-only', () => {
    expect(valueFromNodes([])).toBe('absent');
    expect(valueFromNodes([text('   ')])).toBe('absent');
  });
  it('is absent for a non-array', () => {
    const nodes: AST.Text[] | undefined = undefined;
    expect(valueFromNodes(nodes!)).toBe('absent');
  });
});

describe('textFromNodes', () => {
  it('returns the literal text when fully static', () => {
    expect(textFromNodes([text('hello')])).toBe('hello');
  });
  it('returns undefined when any node is an ExpressionTag', () => {
    expect(textFromNodes([exprTag()])).toBeUndefined();
  });
  it('returns undefined for whitespace-only text', () => {
    expect(textFromNodes([text('  ')])).toBeUndefined();
  });
});

describe('findAttr', () => {
  it('finds an attribute by name', () => {
    const attrs = [attr('href', true)];
    expect(findAttr(attrs, 'href')).toBe(attrs[0]);
  });
  it('returns undefined when absent', () => {
    expect(findAttr([attr('href', true)], 'src')).toBeUndefined();
  });
  it('returns undefined for a non-array', () => {
    const attrs: AST.Attribute[] | undefined = undefined;
    expect(findAttr(attrs!, 'href')).toBeUndefined();
  });
});

describe('attrText', () => {
  it('returns the literal string of a static attribute', () => {
    const attrs = [attr('name', [text('description')])];
    expect(attrText(attrs, 'name')).toBe('description');
  });
  it('returns empty string for a boolean attribute', () => {
    const attrs = [attr('disabled', true)];
    expect(attrText(attrs, 'disabled')).toBe('');
  });
  it('returns undefined for a dynamic attribute', () => {
    const attrs = [attr('name', exprTag())];
    expect(attrText(attrs, 'name')).toBeUndefined();
  });
  it('returns undefined for a mixed static/dynamic attribute (e.g. href="prefix{expr}")', () => {
    const attrs = [attr('href', [text('prefix'), exprTag()])];
    expect(attrText(attrs, 'href')).toBeUndefined();
  });
  it('returns undefined when the attribute is absent', () => {
    expect(attrText([], 'name')).toBeUndefined();
  });
});

describe('attrValue', () => {
  it('is dynamic for content={expr}', () => {
    const attrs = [attr('content', exprTag())];
    expect(attrValue(attrs, 'content')).toBe('dynamic');
  });
  it('is static for a literal content', () => {
    const attrs = [attr('content', [text('hi')])];
    expect(attrValue(attrs, 'content')).toBe('static');
  });
  it('is absent when the attribute is missing or boolean', () => {
    expect(attrValue([], 'content')).toBe('absent');
    expect(attrValue([attr('content', true)], 'content')).toBe('absent');
  });
});

describe('attrTextOf', () => {
  it('attrTextOf returns the literal text or undefined if dynamic/absent', () => {
    expect(attrTextOf(attr('x', [text('hi')]))).toBe('hi');
    expect(attrTextOf(attr('x', [exprTag()]))).toBeUndefined();
    expect(attrTextOf(attr('x', true))).toBeUndefined();
  });
});

describe('lineOf', () => {
  it('computes the 1-based line for an offset', () => {
    expect(lineOf('a\nb\nc', 2)).toBe(2);
    expect(lineOf('a\nb\nc', 4)).toBe(3);
  });
  it('returns 0 for an unknown/invalid offset', () => {
    expect(lineOf('abc', undefined)).toBe(0);
    expect(lineOf('abc', -1)).toBe(0);
  });
  it('counts the newlines before the offset for every offset, across more sources than it keeps indexed', () => {
    const counted = (s: string, o: number) =>
      1 + [...s.slice(0, Math.min(o, s.length))].filter((c) => c === '\n').length;
    const sources = [
      '',
      'a',
      '\n',
      'a\nb',
      '\n\n\n',
      'ab\ncd\r\nef\n',
      ...Array.from({ length: 12 }, (_, k) => `f${k}\n`.repeat(k + 2))
    ];
    for (let round = 0; round < 2; round++)
      for (const s of sources) for (let o = 0; o <= s.length + 2; o++) expect(lineOf(s, o)).toBe(counted(s, o));
  });
});

describe('parseSvelte', () => {
  // Svelte parses a <style> body as CSS whatever its `lang` says, so a preprocessor dialect made the
  // whole file unparseable — and one unparseable route file fails the entire run.
  const scss = `<h1 id="t">Hi</h1>\n<style lang="scss">\n  .a { color: red; // note\n    .b { color: blue; }\n  }\n</style>`;

  it('parses a component whose style block is in a CSS dialect', () => {
    const ast = parseSvelte(scss, 'src/routes/+page.svelte');
    expect(ast.fragment.nodes.some((n) => n.type === 'RegularElement' && n.name === 'h1')).toBe(true);
  });

  it('leaves every offset where it was, so reported lines stay correct', () => {
    const trailing = `${scss}\n<p>after</p>`;
    const ast = parseSvelte(trailing, 'src/routes/+page.svelte');
    const p = ast.fragment.nodes.find((n) => n.type === 'RegularElement' && n.name === 'p');
    expect(lineOf(trailing, p!.start)).toBe(7);
  });

  it('gives offsets into the source as passed when it starts with a BOM', () => {
    const source = '﻿<script>const r = $derived(page.route.id);</script>';
    const stmt = parseSvelte(source, 'src/routes/+layout.svelte').instance!.content.body[0];
    if (stmt?.type !== 'VariableDeclaration') throw new Error('expected a declaration');
    const init = stmt.declarations[0]!.init;
    if (init?.type !== 'CallExpression') throw new Error('expected a call');
    const arg = init.arguments[0]!;
    const { start, end } = arg as typeof arg & { start: number; end: number };
    expect(source.slice(start, end)).toBe('page.route.id');
  });

  it('still throws on a genuinely malformed component', () => {
    expect(() => parseSvelte('<div>{#if x}</div>', 'src/routes/+page.svelte')).toThrow();
  });

  it('leaves a source that already parses untouched, style-like text and all', () => {
    // The blanking scan is text, not parse, so it could match inside a string or an attribute.
    // It never runs on these: they parse on the first attempt.
    const embedded = `<script>const s = '<style lang="scss">.a { color: red; }</style>';</script><p>x</p>`;
    expect(() => parseSvelte(embedded, 'src/routes/+page.svelte')).not.toThrow();

    const dataLang = `<p>x</p><style data-lang="scss">.a { color: red; }</style>`;
    const ast = parseSvelte(dataLang, 'src/routes/+page.svelte');
    expect(ast.css?.children.length).toBe(1);
  });
});

describe('an attribute whose value is one literal expression', () => {
  const read = (value: string, name = 'title') => {
    const node = parseSvelte(`<p ${name}=${value}></p>`, 'x.svelte').fragment.nodes[0] as AST.RegularElement;
    const attributes = node.attributes as AST.Attribute[];
    return [attrText(attributes, name), attrTextOf(attributes[0]!), attrValueOf(attributes[0]!)];
  };

  it('reads as the text it renders', () => {
    for (const value of ["{'main'}", '{`main`}', `"{'main'}"`]) expect(read(value)).toEqual(['main', 'main', 'static']);
    expect(read('{5}')).toEqual(['5', '5', 'static']);
    expect(read('{-1}')).toEqual(['-1', '-1', 'static']);
    expect(read('{0}')).toEqual(['0', '0', 'static']);
    expect(read("{''}")).toEqual(['', undefined, 'absent']);
  });

  it('stays dynamic when it takes more than one literal to know', () => {
    for (const value of ['{main}', '{`a${b}`}', '{true}', '{null}', "{-'5'}", '{-n}', '{1 + 2}', `"a{'b'}"`])
      expect(read(value)).toEqual([undefined, undefined, 'dynamic']);
  });

  it('stays dynamic for a falsy literal on a boolean attribute, which the browser then has off', () => {
    for (const name of ['autofocus', 'autoplay', 'required', 'Required'])
      for (const value of ['{0}', "{''}"]) expect(read(value, name)).toEqual([undefined, undefined, 'dynamic']);
    expect(read('{1}', 'required')).toEqual(['1', '1', 'static']);
  });
});
