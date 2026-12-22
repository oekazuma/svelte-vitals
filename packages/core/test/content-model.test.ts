import { describe, it, expect } from 'vitest';
import { a11yPermittedContents } from '../src/internal.js';
import { parseComponentFacts } from '../src/component-parse.js';
import { defineConfig, defaultProject, type Result } from '../src/types.js';
import type { RuleContext } from '../src/rule.js';

const config = defineConfig({});
const ctx = (src: string): RuleContext => ({
  heads: [],
  project: defaultProject,
  config,
  components: [{ file: 'src/lib/C.svelte', ...parseComponentFacts(src, 'src/lib/C.svelte') }]
});
const isFinding = (r: Result) => r.detection.presence === 'none' || r.detection.value === 'absent';
const findings = async (src: string) => (await a11yPermittedContents.check(ctx(src))).filter(isFinding);
/** Line, severity, and the part of the message that says why the model rejects the child. */
const reasons = async (src: string) =>
  (await findings(src)).map((r) => `${r.line} ${r.severity} ${r.message.split(' — ')[1]}`);
const lines = async (src: string) => (await findings(src)).map((r) => r.line);
const graded = async (src: string) => (await findings(src)).map((r) => `${r.line} ${r.severity}`);

describe('content-model evaluation', () => {
  it('excludes by :not and :has arguments that nest parentheses', async () => {
    expect(await graded('<footer>\n  <div><header>x</header></div>\n</footer>')).toEqual(['2 info']);
    expect(await lines('<address>\n  <header>x</header>\n  <h1>y</h1>\n</address>')).toEqual([2, 3]);
  });

  it('lets a transparent parent pass the child on to the next ancestor', async () => {
    expect(await lines('<span>\n  <a href="/x"><div>x</div></a>\n</span>')).toEqual([2]);
    expect(await lines('<span>\n  <a href="/x"><div tabindex="-1">x</div></a>\n</span>')).toEqual([2]);
    const unseen =
      '<script>\n  let { html } = $props();\n</script>\n<span>\n  <a href="/x"><div>{@html html}</div></a>\n</span>';
    expect(await lines(unseen)).toEqual([5]);
    expect(await lines('<p>\n  <ins><div>x</div></ins>\n  <ins><span>y</span></ins>\n</p>')).toEqual([2]);
    expect(await lines('<span>\n  <a href="/x">\n    <div>x</div>\n  </a>\n</span>')).toEqual([3]);
    expect(await lines('<p>\n  <ins>\n    <div>x</div>\n  </ins>\n</p>')).toEqual([3]);
  });

  it('judges a <span> or <fieldset> at the top of a component, where an unseen menu may sit above it', async () => {
    const src = [
      '<span><div>x</div></span>',
      '<span><p>x</p></span>',
      '<span><b>x</b></span>',
      '<fieldset><li>x</li></fieldset>',
      '<fieldset><legend>x</legend><div>y</div></fieldset>'
    ].join('\n');
    expect(await graded(src)).toEqual(['1 info', '2 info', '4 warning']);
  });

  it('matches link attributes by name and literal value, and stays silent when they are unknowable', async () => {
    const src = [
      '<p><link href="/x" /></p>',
      '<p><link rel="icon" /></p>',
      '<p><link rel="dns-prefetch" href="x" /></p>',
      '<p><link {...a} /></p>',
      '<p><link rel={r} /></p>'
    ].join('\n');
    expect(await lines(src)).toEqual([1, 2]);
  });

  it('rejects nested media through the audio/video filter, with or without src, unless the subtree is unseen', async () => {
    const src = [
      '<p><video><video></video></video></p>',
      '<p><video src="x"><video></video></video></p>',
      '<p><video src="x"><span></span></video></p>',
      '<p><video><div><span></span></div></video></p>',
      '<p><video><div><span><Comp /></span></div></video></p>',
      '<p><video><div><Comp /></div></video></p>',
      '<p><video src="x"><div><Comp /></div></video></p>'
    ].join('\n');
    expect(await graded(src)).toEqual(['1 warning', '2 warning', '4 info']);
  });

  it('names what a transparent filter excludes, with or without src, in the child or its subtree', async () => {
    const src = [
      '<p><video><video></video></video></p>',
      '<p><video src="x"><video></video></video></p>',
      '<p><audio src="x"><audio></audio></audio></p>',
      '<p><video {...a}><video></video></video></p>',
      '<p><video><span><audio></audio></span></video></p>',
      '<noscript><noscript></noscript></noscript>'
    ].join('\n');
    expect(await reasons(src)).toEqual([
      "1 warning `<video>`'s content model excludes `<video>`",
      "2 warning `<video>`'s content model excludes `<video>`",
      "3 warning `<audio>`'s content model excludes `<audio>`",
      "4 warning `<video>`'s content model excludes `<video>`",
      "5 warning it contains `<audio>`, which `<video>`'s content model excludes",
      "6 warning `<noscript>`'s content model excludes `<noscript>`"
    ]);
  });

  it('names what an exclusion caught when the category admits the child', async () => {
    const src = [
      '<footer><div><header>x</header></div></footer>',
      '<footer><header>x</header></footer>',
      '<address><h1>x</h1></address>',
      '<dl><dt><div><section>x</section></div></dt></dl>',
      '<address><div><p>x</p><h2>y</h2><footer>z</footer></div></address>',
      '<ruby><ruby><ruby>x<rt>a</rt></ruby><rt>b</rt></ruby><rt>c</rt></ruby>',
      '<form><form><form></form></form></form>',
      '<footer><li>x</li></footer>'
    ].join('\n');
    expect(await reasons(src)).toEqual([
      "1 info it contains `<header>`, which `<footer>`'s content model excludes",
      "2 info `<footer>`'s content model excludes `<header>`",
      "3 warning `<address>`'s content model excludes `<h1>`",
      "4 info it contains `<section>`, which `<dt>`'s content model excludes",
      "5 info it contains `<h2>`, which `<address>`'s content model excludes",
      "6 info it contains `<ruby>`, which `<ruby>`'s content model excludes",
      "7 info `<form>`'s content model excludes `<form>`",
      "7 info `<form>`'s content model excludes `<form>`",
      "8 warning `<footer>`'s content model is flow content"
    ]);
  });

  it('describes closed, empty and category models', async () => {
    const src = [
      '<iframe><p>x</p></iframe>',
      '<table><colgroup><div></div></colgroup></table>',
      '<table><colgroup span="2"><col /></colgroup></table>',
      '<dl><div><p>x</p></div></dl>',
      '<select><span>x</span></select>',
      '<details><summary>s</summary><td>x</td></details>'
    ].join('\n');
    expect(await reasons(src)).toEqual([
      '1 warning `<iframe>` admits no element children',
      '2 warning `<colgroup>` admits only `<col>`, `<template>`',
      '3 warning `<colgroup>` admits no element children',
      '4 warning `<div>` admits only `<dt>`, `<dd>` and script-supporting elements',
      '5 warning `<select>` admits only `<button>`, `<option>`, `<optgroup>`, `<hr>`, `<noscript>`, `<div>` and script-supporting elements',
      "6 warning `<details>`'s content model is flow content"
    ]);
  });

  it('reads a div under select, optgroup or option as transparent, from its literal ancestors', async () => {
    expect(await lines('<select>\n  <div><li>x</li></div>\n</select>')).toEqual([2]);
    expect(await lines('<select>\n  <div><option>x</option></div>\n</select>')).toEqual([]);
    // No listed ancestor up to the boundary: the div admits flow content or what a listed element
    // admits in a slot a div could fill, which is not optgroup's leading legend.
    expect(
      await lines('<div><option>x</option><optgroup></optgroup></div>\n<div><li>x</li><legend>l</legend></div>')
    ).toEqual([2, 2]);
    // An ancestor no listed element admits rules them out, so the div's own model decides.
    expect(
      await lines(
        '<section><div><option>x</option></div></section>\n<fieldset><div><legend>l</legend></div></fieldset>'
      )
    ).toEqual([1, 2]);
  });

  it('decides the drop-down select arm from multiple and a literal size', async () => {
    expect(await lines('<select><button>b</button><option>o</option></select>')).toEqual([]);
    expect(await lines('<select size="1"><button>b</button></select>')).toEqual([]);
    expect(
      await lines('<select multiple><button>b</button></select>\n<select size="4"><button>b</button></select>')
    ).toEqual([1, 2]);
    expect(
      await lines('<select size=" 2"><button>b</button></select>\n<select size="\u00a02"><button>b</button></select>')
    ).toEqual([1]);
    expect(
      await lines('<script>\n  let { n } = $props();\n</script>\n<select size={n}><button>b</button></select>')
    ).toEqual([]);
    expect(
      await reasons(
        '<select><button><selectedcontent></selectedcontent></button></select>\n<div><button><selectedcontent></selectedcontent></button></div>'
      )
    ).toEqual(["2 info `<button>`'s content model excludes `<selectedcontent>`"]);
  });

  it('admits optional entries and anything inside an element whose model is open', async () => {
    expect(
      await lines(
        '<fieldset><legend>l</legend><input /></fieldset>\n<template><li>x</li></template>\n<ul><div>x</div></ul>'
      )
    ).toEqual([3]);
  });
});
