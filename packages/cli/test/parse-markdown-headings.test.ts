import { describe, it, expect } from 'vitest';
import { parseFile } from '../src/providers/source/parse.js';

const template = (md: string, file = 'x.md') => parseFile(md, file).template.source;
const levels = (md: string) => parseFile(md, 'x.md').headings.map((h) => [h.level, h.line]);

describe('markdown component modules: the template an .md/.svx file compiles to', () => {
  it('turns each ATX heading into an element on its own line and blanks every other line', () => {
    expect(template('# One\n\ntext\n## Two\n')).toBe('<h1>One</h1>\n\n\n<h2>Two</h2>\n');
  });

  it('reads .svx like .md and anything else as a plain template', () => {
    expect(template('# One', 'x.svx')).toBe('<h1>One</h1>');
    expect(template('# One', 'notes.md.svelte')).toBe('# One');
    expect(parseFile('# One', 'notes.md.svelte').headings).toEqual([]);
  });

  it('skips a front matter block, including headings written inside it', () => {
    expect(levels('---\n# comment\ntitle: x\n---\n# Real')).toEqual([[1, 5]]);
  });

  it('closes front matter on a delimiter followed by trailing whitespace only', () => {
    expect(levels('---\n---x\n# Hidden\n---  \n# Shown')).toEqual([[1, 5]]);
  });

  it('closes front matter only on a line that is the delimiter', () => {
    expect(levels('---\nfoo---\n# Hidden\n---\n# Shown')).toEqual([[1, 5]]);
  });

  it('opens front matter on a delimiter followed by whitespace', () => {
    expect(levels('---  \n# Hidden\n---\n# Shown')).toEqual([[1, 4]]);
    expect(levels('---\t\n# Hidden\n---\n# Shown')).toEqual([[1, 4]]);
  });

  it('does not open front matter on text that merely contains or starts with the delimiter', () => {
    expect(levels('a---\n# Shown')).toEqual([[1, 2]]);
    expect(levels('---x\n# Shown')).toEqual([[1, 2]]);
  });

  it('does not read a delimiter that is not on the first line as front matter', () => {
    expect(levels('# Top\n---\n# Below\n---\n# End')).toEqual([
      [1, 1],
      [1, 3],
      [1, 5]
    ]);
  });

  it('ends front matter at the first closing delimiter, not on the opening line', () => {
    expect(template('---\n# in\n---\n# out')).toBe('\n\n\n<h1>out</h1>');
  });

  describe('fenced code', () => {
    it('hides headings inside a fence and reads the ones after it', () => {
      expect(template('```js\n# not a heading\n```\n# Real')).toBe('\n\n\n<h1>Real</h1>');
      expect(template('~~~\n# not a heading\n~~~\n# Real')).toBe('\n\n\n<h1>Real</h1>');
    });

    it('closes a fence with a longer run of the same character', () => {
      expect(levels('```\n# hidden\n````\n# Shown')).toEqual([[1, 4]]);
      expect(levels('~~~\n# hidden\n~~~~\n# Shown')).toEqual([[1, 4]]);
    });

    it('closes a fence with a closer indented up to three spaces', () => {
      expect(levels('```\n# hidden\n   ```\n# Shown')).toEqual([[1, 4]]);
    });

    it('keeps a fence open at a closer indented four spaces or followed by text', () => {
      expect(levels('```\n# hidden\n    ```\n# still hidden')).toEqual([]);
      expect(levels('```\n# hidden\n``` js\n# still hidden')).toEqual([]);
    });

    it('keeps a fence open at a closer of the other character or a shorter run', () => {
      expect(levels('```\n# hidden\n~~~\n# still hidden')).toEqual([]);
      expect(levels('````\n# hidden\n```\n# still hidden\n````\n# Shown')).toEqual([[1, 6]]);
      expect(levels('~~~~\n# hidden\n~~~\n# still hidden\n~~~~\n# Shown')).toEqual([[1, 6]]);
    });

    it('opens a fence indented up to three spaces but not four', () => {
      expect(levels('   ```\n# hidden\n```\n# Shown')).toEqual([[1, 4]]);
      expect(levels('    ```\n# Shown')).toEqual([[1, 2]]);
    });

    it('opens a fence of a run longer than three', () => {
      expect(levels('````\n# hidden\n```\n# hidden too\n````\n# Shown')).toEqual([[1, 6]]);
      expect(levels('~~~~\n# hidden\n~~~\n# hidden too\n~~~~\n# Shown')).toEqual([[1, 6]]);
    });

    it('opens a fence on a line that carries an info string', () => {
      expect(template('```ts title="a"\nx\n```')).toBe('\n\n');
    });
  });

  describe('ATX headings', () => {
    it('reads one indented up to three spaces but not four or after other text', () => {
      expect(template('   # Three')).toBe('<h1>Three</h1>');
      expect(template('    # Four')).toBe('');
      expect(template('text # not')).toBe('');
    });

    it('reads levels one to six and nothing deeper', () => {
      expect(template('###### Six')).toBe('<h6>Six</h6>');
      expect(template('####### Seven')).toBe('');
    });

    it('reads a heading with no text as an empty one', () => {
      expect(template('#')).toBe('<h1></h1>');
      expect(template('##   ')).toBe('<h2></h2>');
    });

    it('trims the run of spaces after the marker and the trailing ones', () => {
      expect(template('#   Spaced\t\t')).toBe('<h1>Spaced</h1>');
      expect(template('#\tTabbed  ')).toBe('<h1>Tabbed</h1>');
    });

    it('drops a closing run of hashes, however long or far', () => {
      expect(template('## Title ##')).toBe('<h2>Title</h2>');
      expect(template('## Title  ##')).toBe('<h2>Title</h2>');
      expect(template('## Title ###')).toBe('<h2>Title</h2>');
      expect(template('## Title ##  ')).toBe('<h2>Title</h2>');
    });

    it('keeps a hash that is part of the text', () => {
      expect(template('# C# rocks')).toBe('<h1>C# rocks</h1>');
    });

    it('replaces markup characters in the text with spaces', () => {
      expect(template('# a<b>c{d}e&f<g')).toBe('<h1>a b c d e f g</h1>');
    });
  });
});
