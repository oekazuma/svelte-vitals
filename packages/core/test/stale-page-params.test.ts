import { describe, it, expect } from 'vitest';
import { correctnessStalePageParams } from '../src/internal.js';
import { parseComponentFacts } from '../src/component-parse.js';
import { defaultProject, defineConfig } from '../src/types.js';

const PAGE = 'src/routes/items/[id]/+page.svelte';

/** `[line, message]` of each finding over a set of components. */
async function findings(files: Record<string, string>) {
  const components = Object.entries(files).map(([file, source]) => ({ file, ...parseComponentFacts(source, file) }));
  const results = await correctnessStalePageParams.check({
    components,
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
  return results.filter((r) => r.detection.presence === 'none').map((r) => [r.line, r.message ?? ''] as const);
}
const inPage = (script: string, markup = '') =>
  findings({ [PAGE]: `<script>\nimport { page } from '$app/state';\n${script}\n</script>\n${markup}` });

describe('correctness/stale-page-params', () => {
  it('reports a value computed from page.params once', async () => {
    const found = await inPage('const id = page.params.id;\nconst item = getItem(Number(page.params.id));');
    expect(found.map(([line]) => line)).toEqual([3, 4]);
    expect(found[0]![1]).toContain('"id"');
    expect(found[0]![1]).toContain('page.params.id');
  });

  it('reads the $page store and a destructuring', async () => {
    expect(
      await findings({
        [PAGE]: "<script>import { page } from '$app/stores'; const id = $page.params.id;</script>"
      })
    ).toHaveLength(1);
    expect(await inPage('const { id } = page.params;')).toHaveLength(1);
    expect(await inPage('const { params } = page;')).toHaveLength(1);
  });

  it('accepts a value that follows the parameter', async () => {
    expect(await inPage('const id = $derived(page.params.id);')).toEqual([]);
    expect(await inPage('const load = () => getItem(page.params.id);')).toEqual([]);
    expect(
      await findings({ [PAGE]: "<script>import { page } from '$app/stores'; $: id = $page.params.id;</script>" })
    ).toEqual([]);
  });

  it('accepts a value the page loads again after navigation', async () => {
    const again = 'const q = query(page.params.id);';
    expect(
      await inPage(
        `import { afterNavigate } from '$app/navigation';\n${again}\nafterNavigate(() => q.reexecute(page.params.id));`
      )
    ).toEqual([]);
    expect(await inPage(`${again}\nfunction save() { q.reexecute(page.params.id); }`)).toHaveLength(1);
    expect(
      await findings({
        [PAGE]:
          "<script>import { page } from '$app/stores'; const q = query($page.params.id); page.subscribe((p) => q.reexecute(p.params.id));</script>"
      })
    ).toEqual([]);
  });

  it('accepts a first value kept on purpose', async () => {
    expect(await inPage('let id = $state(page.params.id);')).toEqual([]);
    expect(await inPage('let id = page.params.id; function pick(next) { id = next; }')).toEqual([]);
    expect(await inPage('let id = page.params.id;', '<input bind:value={id} />')).toEqual([]);
    expect(await inPage('const first = page.params.id; const id = $derived(page.params.id);')).toEqual([]);
    expect(await inPage('const q = writable(page.params.id); $effect(() => { q.set(page.params.id); });')).toEqual([]);
  });

  it('leaves out a token, which nobody navigates between', async () => {
    expect(await inPage('const token = page.params.token;')).toEqual([]);
    expect(await inPage('const token = page.params.resetToken;')).toEqual([]);
  });

  it('judges only pages and layouts', async () => {
    const source = "<script>import { page } from '$app/state'; const id = page.params.id;</script>";
    expect(await findings({ 'src/lib/Item.svelte': source })).toEqual([]);
    expect(await findings({ 'src/routes/items/[id]/+layout.svelte': source })).toHaveLength(1);
    expect(await findings({ 'src/routes/items/[id]/+page@.svelte': source })).toHaveLength(1);
  });

  it('leaves out a page a layout above it creates again', async () => {
    const page = "<script>import { page } from '$app/state'; const id = page.params.id;</script>";
    const keyed = '{#key page.url.pathname}<main>{@render children()}</main>{/key}';
    expect(await findings({ [PAGE]: page, 'src/routes/+layout.svelte': keyed })).toEqual([]);
    expect(await findings({ [PAGE]: page, 'src/routes/+layout.svelte': '{#key a}<slot />{/key}' })).toEqual([]);
    expect(await findings({ [PAGE]: page, 'src/routes/other/+layout.svelte': keyed })).toHaveLength(1);
    expect(
      await findings({ [PAGE]: page, 'src/routes/+layout.svelte': '{#key a}<Nav />{/key}{@render children()}' })
    ).toHaveLength(1);
  });

  it('reports a layout whose own page renders in a {#key}, which does not create the layout again', async () => {
    const layout = "<script>import { page } from '$app/state'; const id = page.params.id;</script>";
    const dir = PAGE.replace('+page.svelte', '');
    expect(
      await findings({ [`${dir}+layout.svelte`]: layout, [PAGE]: '{#key a}{@render children()}{/key}' })
    ).toHaveLength(1);
  });

  it('reports a value from $app/state that only a $: follows, since $: does not see that page change', async () => {
    const page = (from: string, name: string) =>
      `<script>import { page } from '${from}'; const id = ${name}.params.id; $: load(${name}.params.id);</script>`;
    expect(await findings({ [PAGE]: page('$app/state', 'page') })).toHaveLength(1);
    expect(await findings({ [PAGE]: page('$app/stores', '$page') })).toEqual([]);
  });

  it('reports a value whose parameter only another page in a function is read reactively', async () => {
    const script = (param: string) =>
      `<script>import { page } from '$app/state'; const id = page.params.id; function label(${param}) { $effect(() => log(page.params.id)); }</script>`;
    expect(await findings({ [PAGE]: script('page') })).toHaveLength(1);
    expect(await findings({ [PAGE]: script('other') })).toEqual([]);
  });

  it('leaves out another page object', async () => {
    expect(
      await findings({ [PAGE]: "<script>import { page } from './pdf'; const id = page.params.id;</script>" })
    ).toEqual([]);
  });
});
