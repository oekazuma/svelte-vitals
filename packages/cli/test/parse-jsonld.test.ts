import { describe, it, expect } from 'vitest';
import { parseFile, parseHeadTags } from '../src/providers/source/parse.js';

const head = (inner: string) => `<svelte:head>${inner}</svelte:head>`;
const jsonld = (tags: ReturnType<typeof parseHeadTags>) => tags.find((t) => t.kind === 'jsonld')!;

describe('parse: jsonld raw capture (static)', () => {
  it('captures the literal JSON-LD text', () => {
    const src = head('<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage"}</script>');
    expect(jsonld(parseHeadTags(src, 'x.svelte')).jsonld).toBe('{"@context":"https://schema.org","@type":"WebPage"}');
  });
  it('captures the literal text even when it is not valid JSON (seo/json-ld-validity flags it later)', () => {
    const src = head('<script type="application/ld+json">{@html ld}</script>');
    expect(jsonld(parseHeadTags(src, 'x.svelte')).jsonld).toBe('{@html ld}');
  });
});

describe('parse: {@html} JSON-LD in <svelte:head>', () => {
  const jsonldTags = (inner: string) => parseHeadTags(head(inner), 'x.svelte').filter((t) => t.kind === 'jsonld');

  it('treats an {@html} whose expression names JSON-LD as a dynamic JSON-LD tag', () => {
    expect(jsonldTags('{@html schemaToJsonLd(data.breadcrumbJsonLd)}')).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
    expect(jsonldTags('{@html `<script type="application/ld+json">${JSON.stringify(ld)}</script>`}')).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
    expect(jsonldTags('{#if ld}{@html jsonLdScript}{/if}')).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
  });

  it('treats {@html NAME} as JSON-LD when the script binding NAME builds a JSON-LD block', () => {
    const src = (init: string) =>
      `<script>let { data } = $props(); const LT = '<'; let html = ${init};</script>${head('{@html html}')}`;
    const tags = (init: string) => parseHeadTags(src(init), 'x.svelte').filter((t) => t.kind === 'jsonld');
    expect(tags('$derived(`${LT}script type="application/ld+json">${JSON.stringify(data)}${LT}/script>`)')).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
    expect(tags('$derived(`${LT}style>${data.css}${LT}/style>`)')).toEqual([]);
    expect(tags('`${LT}meta name="description" content="Served as application/ld+json">`')).toEqual([]);
  });

  it('reads a binding built from another that holds the opening tag in fragments', () => {
    const src = `<script>let { data } = $props(); const OPEN = "<scr" + 'ipt type="application/ld+json">'; const CLOSE = "</scr" + "ipt>"; const html = $derived(OPEN + JSON.stringify(data) + CLOSE);</script>${head('{@html html}')}`;
    expect(parseHeadTags(src, 'x.svelte').filter((t) => t.kind === 'jsonld')).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
  });

  it('reads {@html} of a concatenation or template with a JSON-LD binding as a part, but not a call given one or a shadowing {#each} item', () => {
    const tags = (use: string) =>
      parseHeadTags(
        `<script>let { data } = $props(); const open = '<script type="application/ld+json">'; const close = '<' + '/script>'; const json = $derived(JSON.stringify(data)); const ldTag = (x) => open + JSON.stringify(x) + close;</script>` +
          head(`{@html ${use}}`),
        'x.svelte'
      ).filter((t) => t.kind === 'jsonld');
    expect(tags('open + json + close')).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
    expect(tags('`${open}${json}${close}`')).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
    expect(tags('json + close')).toEqual([]);
    expect(tags('ldTag(data)')).toEqual([]);
    expect(
      parseHeadTags(
        `<script>const open = '<script type="application/ld+json">';</script>` +
          head(`{#each items as open}{@html open + '</div>'}{/each}`),
        'x.svelte'
      ).filter((t) => t.kind === 'jsonld')
    ).toEqual([]);
  });

  it('reads a binding a function named for JSON-LD builds, and a list named for structured data', () => {
    const src = `<script>import { jsonLd } from '$lib/seo'; const siteLd = $derived(jsonLd({ name: 'x' })); const css = toCss({ id: jsonLdId(1) });</script>`;
    expect(parseHeadTags(src + head('{@html siteLd}'), 'x.svelte').filter((t) => t.kind === 'jsonld')).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
    expect(parseHeadTags(src + head('{@html css}'), 'x.svelte').filter((t) => t.kind === 'jsonld')).toEqual([]);
    expect(jsonldTags('{#each structuredData as ld, i (i)}{@html ld}{/each}')).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
  });

  it('reads a binding built by a call given a schema.org graph as JSON-LD', () => {
    const tags = (init: string) =>
      parseHeadTags(`<script>const faq = ${init};</script>` + head('{@html faq}'), 'x.svelte').filter(
        (t) => t.kind === 'jsonld'
      );
    expect(tags(`scriptTag({ '@context': 'https://schema.org', '@type': 'FAQPage' })`)).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
    expect(tags(`JSON.stringify({ '@context': 'https://schema.org' })`)).toEqual([]);
    expect(tags(`scriptTag({ type: 'FAQPage' })`)).toEqual([]);
  });

  it('leaves an unrelated {@html} injection unmatched', () => {
    expect(jsonldTags("{@html '<style>body{margin:0}</style>'}")).toEqual([]);
    expect(jsonldTags('{@html themeCss}')).toEqual([]);
  });
});

describe('parse: <svelte:element this="script"> JSON-LD in <svelte:head>', () => {
  const jsonldTags = (inner: string) => parseHeadTags(head(inner), 'x.svelte').filter((t) => t.kind === 'jsonld');

  it('reads a literal-tag svelte:element as the <script> it renders', () => {
    expect(
      jsonldTags('<svelte:element this={"script"} type="application/ld+json">{JSON.stringify(ld)}</svelte:element>')
    ).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
    expect(jsonldTags('<svelte:element this="script" type="application/ld+json">{ld}</svelte:element>')).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
  });

  it('leaves a svelte:element whose tag is not determinable unmatched', () => {
    expect(jsonldTags('<svelte:element this={tag} type="application/ld+json">{ld}</svelte:element>')).toEqual([]);
  });
});

describe('parse: JSON-LD outside <svelte:head>', () => {
  const jsonld = (src: string) => parseFile(src, 'x.svelte').headTags.filter((t) => t.kind === 'jsonld');

  it('reads JSON-LD the body renders, as present without a literal claim', () => {
    expect(
      jsonld('<main><script type="application/ld+json">{"@type":"Organization"}</script><h1>Hi</h1></main>')
    ).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
    expect(jsonld('{#if ok}<script type="application/ld+json">{"@type":"Organization"}</script>{/if}')).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
    const built = `<script>let { data } = $props(); const OPEN = "<scr" + 'ipt type="application/ld+json">'; const html = $derived(OPEN + JSON.stringify(data));</script>{@html html}`;
    expect(jsonld(built)).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
    expect(jsonld('<script>let { css } = $props();</script>{@html css}')).toEqual([]);
  });

  it('reads a determinable <svelte:element> script, and a snippet only where it renders', () => {
    expect(
      jsonld(
        '<main><svelte:element this="script" type="application/ld+json">{JSON.stringify(ld)}</svelte:element></main>'
      )
    ).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
    const snippet =
      '{#snippet schema()}<div><script type="application/ld+json">{"@type":"Thing"}</script></div>{/snippet}';
    expect(jsonld(snippet)).toEqual([]);
    expect(jsonld(`${snippet}{@render schema()}`)).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
    expect(jsonld(`<script>import Card from './Card.svelte';</script><Card>${snippet}</Card>`)).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
  });

  it('reads the item of a list named for JSON-LD as JSON-LD, in <svelte:head> and in the body', () => {
    const each = '{#each metadata.jsonLdScripts as script}{@html script}{/each}';
    expect(parseHeadTags(head(each), 'x.svelte').filter((t) => t.kind === 'jsonld')).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
    expect(jsonld(`<script>let { metadata } = $props();</script>${each}`)).toEqual([
      { kind: 'jsonld', value: 'dynamic' }
    ]);
    expect(jsonld('<script>let { blocks } = $props();</script>{#each blocks as block}{@html block}{/each}')).toEqual(
      []
    );
  });

  it('follows a binding only through a reference, not through a string that spells its name', () => {
    const src = (use: string) =>
      `<script>let { data } = $props(); const OPEN = '<scr' + 'ipt type="application/ld+json">'; const css = 'OPEN'; const ld = OPEN + JSON.stringify(data);</script>{@html ${use}}`;
    expect(jsonld(src('ld'))).toEqual([{ kind: 'jsonld', value: 'dynamic' }]);
    expect(jsonld(src('css'))).toEqual([]);
  });

  it('reads a member or label name, an import.meta part, a type and a local binding as no reference to a binding of that name', () => {
    const src = (name: string, init: string) =>
      `<script lang="ts">const ${name} = '<scr' + 'ipt type="application/ld+json">'; const html = ${init};</script>{@html html}`;
    const DYNAMIC = [{ kind: 'jsonld', value: 'dynamic' }];
    expect(jsonld(src('open', 'class { open() {} }'))).toEqual([]);
    expect(jsonld(src('open', 'class { open = 1 }'))).toEqual([]);
    expect(jsonld(src('open', 'class { static open = 1 }'))).toEqual([]);
    expect(jsonld(src('meta', 'import.meta.url'))).toEqual([]);
    expect(jsonld(src('open', '(open) => open'))).toEqual([]);
    expect(jsonld(src('open', 'function (open) { return open; }'))).toEqual([]);
    expect(jsonld(src('open', '() => { const open = 1; return open; }'))).toEqual([]);
    expect(jsonld(src('open', '() => { try { return 1; } catch (open) { return open; } }'))).toEqual([]);
    expect(jsonld(src('open', 'function open() { return 1; }'))).toEqual([]);
    expect(jsonld(src('open', '() => { open: for (;;) break open; }'))).toEqual([]);
    expect(jsonld(src('open', '() => { open: for (;;) continue open; }'))).toEqual([]);
    expect(jsonld(src('open', '(x as open)'))).toEqual([]);
    expect(jsonld(src('open', '(x) => open'))).toEqual(DYNAMIC);
    expect(jsonld(src('open', 'class { [open] = 1 }'))).toEqual(DYNAMIC);
    expect(jsonld(src('open', '({ open })'))).toEqual(DYNAMIC);
    expect(jsonld(src('open', '(open as string)'))).toEqual(DYNAMIC);
  });
});
