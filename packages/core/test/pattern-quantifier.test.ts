import { describe, it, expect } from 'vitest';
import { correctnessPatternQuantifier } from '../src/internal.js';
import { parseComponentFacts } from '../src/component-parse.js';
import { defaultProject, defineConfig } from '../src/types.js';

/** `[line, message]` of each finding in a component. */
async function findings(source: string) {
  const file = 'src/lib/Code.svelte';
  const results = await correctnessPatternQuantifier.check({
    components: [{ file, ...parseComponentFacts(source, file) }],
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
  return results.filter((r) => r.detection.presence === 'none').map((r) => [r.line, r.message] as const);
}
const count = async (source: string) => (await findings(source)).length;

describe('correctness/pattern-quantifier', () => {
  it('reports a quantifier that renders as a digit, with what the element gets', async () => {
    expect(await findings('<form>\n<input\n  pattern="[0-9]{6}" />\n</form>')).toEqual([
      [2, 'The pattern "[0-9]{6}" on <input> comes out as "[0-9]6": Svelte reads {6} as an expression']
    ]);
  });

  it('reports each element once, however many quantifiers its pattern has', async () => {
    expect(await findings('<input pattern="[0-9]{2}:[0-9]{2}" />')).toEqual([
      [1, 'The pattern "[0-9]{2}:[0-9]{2}" on <input> comes out as "[0-9]2:[0-9]2": Svelte reads {2} as an expression']
    ]);
  });

  it('reports a range, which renders as its last number', async () => {
    expect(await findings('<input pattern="[a-z]{2,4}" />')).toEqual([
      [1, 'The pattern "[a-z]{2,4}" on <input> comes out as "[a-z]4": Svelte reads {2,4} as an expression']
    ]);
    expect(await count('<input pattern="[a-z]{(2, 4)}" />')).toBe(1);
  });

  it('reports a pattern without quotes and one with a computed part', async () => {
    expect(await count('<input pattern=[0-9]{6} />')).toBe(1);
    expect(await findings('<input pattern="{prefix}[0-9]{6}" />')).toEqual([
      [1, 'The pattern "{prefix}[0-9]{6}" on <input> comes out as "{prefix}[0-9]6": Svelte reads {6} as an expression']
    ]);
  });

  it('shows entities and literals beside the quantifier as the text they render', async () => {
    expect(await findings(`<input pattern="[A-Z]{2}&#45;[0-9]{2}{'$'}" />`)).toEqual([
      [
        1,
        'The pattern "[A-Z]{2}&#45;[0-9]{2}{\'$\'}" on <input> comes out as "[A-Z]2-[0-9]2$": Svelte reads {2} as an expression'
      ]
    ]);
  });

  it('reports a pattern passed to a component', async () => {
    expect(await findings('<Input type="text" pattern="[0-9]{6}" />')).toEqual([
      [1, 'The pattern "[0-9]{6}" on <Input> comes out as "[0-9]6": Svelte reads {6} as an expression']
    ]);
    expect(await count('<Form.Input {...props} pattern="[0-9]{6}" />')).toBe(1);
  });

  it('tells the props of a component apart by case, and not the attributes of an input', async () => {
    expect(await count('<Widget Pattern="v{6}" />')).toBe(0);
    expect(await count('<Input TYPE="number" pattern="[0-9]{6}" />')).toBe(1);
    expect(await count('<input Pattern="[0-9]{6}" />')).toBe(1);
    expect(await count('<input TYPE="number" pattern="[0-9]{6}" />')).toBe(0);
    expect(await count('<inPUT pattern="[0-9]{6}" />')).toBe(1);
    expect(await count('<svelte:element this="input" pattern="[0-9]{6}" />')).toBe(0);
  });

  it('reads an element inside a block and a snippet', async () => {
    expect(await count('{#if open}<input pattern="[0-9]{6}" />{/if}')).toBe(1);
    expect(await count('{#snippet field()}<input pattern="[0-9]{6}" />{/snippet}')).toBe(1);
  });

  it('leaves out braces written as a string', async () => {
    expect(await count(`<input pattern="[a-z]{'{2,3}'}(-[A-Z]{'{2}'})?" />`)).toBe(0);
    expect(await count(`<input pattern="[0-9 ]{'{'}6,7{'}'}" />`)).toBe(0);
    expect(await count(`<input pattern="[A-Za-z0-9]{'{'}0,39}" />`)).toBe(0);
    expect(await count(`<input pattern={'[0-9]{6}'} />`)).toBe(0);
    expect(await count('<input pattern={`[0-9]{6}`} />')).toBe(0);
  });

  it('leaves out a number between braces written as strings, and still reads the rest of the pattern', async () => {
    expect(await count(`<input pattern="[0-9]{'{'}{6}{'}'}" />`)).toBe(0);
    expect(await count(`<input pattern="[0-9]{'{'}{2},{4}{'}'}" />`)).toBe(0);
    expect(await findings(`<input pattern="[A-Z]{'{'}{2}{'}'}[0-9]{6}" />`)).toEqual([
      [
        1,
        `The pattern "[A-Z]{'{'}{2}{'}'}[0-9]{6}" on <input> comes out as "[A-Z]{2}[0-9]6": Svelte reads {6} as an expression`
      ]
    ]);
  });

  it('leaves out a computed part, and a value that is one number', async () => {
    expect(await count('<input pattern="[0-9]{length}" />')).toBe(0);
    expect(await count('<input pattern={6} />')).toBe(0);
    expect(await count('<input pattern="{6}" />')).toBe(0);
    expect(await count('<input pattern />')).toBe(0);
    expect(await count('<input pattern="[0-9]+" />')).toBe(0);
  });

  it('leaves out an input whose type has no use for a pattern, or is computed', async () => {
    expect(await count('<input type="number" pattern="[0-9]{6}" />')).toBe(0);
    expect(await count('<Input type="date" pattern="[0-9]{4}" />')).toBe(0);
    expect(await count('<input {type} pattern="[0-9]{6}" />')).toBe(0);
    expect(await count('<input type="TEL" pattern="[0-9]{6}" />')).toBe(1);
  });

  it('leaves out other attributes and other elements', async () => {
    expect(await count('<input title="Code{6}" />')).toBe(0);
    expect(await count('<div pattern="[0-9]{6}"></div>')).toBe(0);
  });
});
