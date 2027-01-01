import { describe, it, expect } from 'vitest';
import { correctnessDerivedFunction } from '../src/internal.js';
import { parseComponentFacts } from '../src/component-parse.js';
import { defaultProject, defineConfig } from '../src/types.js';

/** `[line, severity, message]` of each finding in a component with `script` on lines 2 onwards. */
async function findings(script: string, markup = '') {
  const file = 'src/lib/Code.svelte';
  const source = `<script>\n${script}\n</script>\n${markup}`;
  const results = await correctnessDerivedFunction.check({
    components: [{ file, ...parseComponentFacts(source, file) }],
    heads: [],
    project: defaultProject,
    config: defineConfig({})
  });
  return results.filter((r) => r.detection.presence === 'none').map((r) => [r.line, r.severity, r.message] as const);
}
const severities = async (script: string, markup = '') => (await findings(script, markup)).map((f) => f[1]);

const valid = 'const valid = $derived(() => name.length > 0);';
const total = 'const total = $derived(() => a + b);';

describe('correctness/derived-function', () => {
  it('warns about a derived function that is read without a call', async () => {
    expect(await findings(`let name = $state('');\n${valid}`, '<button disabled={!valid}>Save</button>')).toEqual([
      [
        3,
        'warning',
        'valid holds the function passed to $derived, not its result, and line 5 uses it as a value; use $derived.by'
      ]
    ]);
  });

  it('notes a derived function whose every read is a call', async () => {
    expect(await findings(total, '{total()}')).toEqual([
      [
        2,
        'info',
        'total is a plain function: $derived does nothing here, and each total() runs it again; use $derived.by'
      ]
    ]);
  });

  it('reports the read without a call when there are both', async () => {
    expect(await severities(valid, '{#if valid()}<b />{/if}<i class:on={valid}></i>')).toEqual(['warning']);
  });

  it.each([
    ['text', '{total}'],
    ['{@html}', '{@html total}'],
    ['an attribute', '<p title={total}></p>'],
    ['an attribute with other text', '<p title="Sum: {total}"></p>'],
    ['a component prop with other text', '<Card title="Sum: {total}" />'],
    ['class:', '<p class:big={total}></p>'],
    ['style:', '<p style:width={total}></p>'],
    ['{#if}', '{#if total}<b />{/if}'],
    ['{:else if}', '{#if other}<b />{:else if total}<i />{/if}'],
    ['{#each}', '{#each total as x}{x}{/each}'],
    ['{#key}', '{#key total}<b />{/key}'],
    ['a negation', '<Card open={!total} />'],
    ['arithmetic', '<Card size={total + 1} />'],
    ['a comparison', '<Card big={total > 5} />'],
    ['a logical test', '<Card big={total && other} />'],
    ['the result of a logical test', '{other && total}'],
    ['a conditional test', '<Card size={total ? 1 : 2} />'],
    ['the result of a conditional', '<p title={other ? total : null}></p>'],
    ['a template literal', '<Card size={`${total}px`} />'],
    ['a member', '<Card size={total.length} />'],
    ['a method of the value', '{#each total.filter(Boolean) as x}{x}{/each}'],
    ['a computed key', '{labels[total]}'],
    ['a list whose items take its name', '{#each total as total}{total}{/each}'],
    ['a spread', '<Card items={[...total]} />']
  ])('reads %s as a use of the value', async (_, markup) => {
    expect(await severities(`${total}\nlet other = $state(0);`, markup)).toEqual(['warning']);
  });

  it.each([
    ['if', 'function save() { if (!valid) return; }'],
    ['if without a negation', 'function save() { if (valid) send(); }'],
    ['for…of', 'function save() { for (const x of valid) send(x); }'],
    ['another $derived', 'const label = $derived(valid ? 1 : 2);']
  ])('reads %s in the script as a use of the value', async (_, use) => {
    expect(await severities(`${valid}\n${use}`)).toEqual(['warning']);
  });

  it('reports a function expression, a type assertion and a block body', async () => {
    expect(await severities('const total = $derived(function () { return a + b; });', '{total}')).toEqual(['warning']);
    expect(await severities('const total = $derived(() => { if (a) return b; return 0; });', '{total()}')).toEqual([
      'info'
    ]);
    const source = '<script lang="ts">\nconst total = $derived((() => a + b) as () => number);\n</script>\n{total}';
    expect(parseComponentFacts(source, 'src/lib/Code.svelte').derivedFunctions).toEqual([
      { name: 'total', line: 2, valueLine: 4 }
    ]);
  });

  it('reports a function passed to $derived.deep, and names the rune that takes one', async () => {
    const draft = 'const draft = $derived.deep(() => ({ name: user }));';
    expect(await findings(draft, '{draft}')).toEqual([
      [
        2,
        'warning',
        'draft holds the function passed to $derived.deep, not its result, and line 4 uses it as a value; use $derived.deep.by'
      ]
    ]);
    expect((await findings(draft, '{draft().name}'))[0]![2]).toContain('$derived.deep does nothing here');
  });

  it.each([
    ['$derived.by', 'const total = $derived.by(() => a + b);'],
    ['$derived.deep.by', 'const total = $derived.deep.by(() => a + b);'],
    ['an expression', 'const total = $derived(a + b);'],
    ['a parameter', 'const total = $derived((x) => x * rate);'],
    ['a rest parameter', 'const total = $derived((...xs) => xs.length * rate);'],
    ['an async function', 'const total = $derived(async () => load(id));'],
    ['a generator', 'const total = $derived(function* () { yield a; });'],
    ['a function that returns a function', 'const total = $derived(() => (x) => x * rate);'],
    ['a block that returns a function', 'const total = $derived(() => { return () => rate; });']
  ])('leaves %s alone', async (_, script) => {
    expect(await severities(script, '{total()}{total}')).toEqual([]);
  });

  it.each([
    ['no return', 'const next = $derived(() => { index++; });'],
    ['an empty return', 'const next = $derived(() => { if (busy) return; index++; });'],
    ['a return in an inner function only', 'const next = $derived(() => { list.forEach((x) => { return x; }); });'],
    ['an assignment', 'const next = $derived(() => (index = 1));'],
    ['an update', 'const next = $derived(() => index++);'],
    ['void', 'const next = $derived(() => void load());']
  ])('leaves a function that computes nothing alone: %s', async (_, script) => {
    expect(await severities(script, '<button onclick={next}>{next()}</button>')).toEqual([]);
  });

  it.each([
    ['a name', 'errors = { name: 1 };'],
    ['a member', 'errors.name = 1;'],
    ['a counter', 'runs++;'],
    ['a destructured name', '[errors] = [1];'],
    ['a member counter', 'errors.count++;'],
    ['a deleted member', 'delete errors.name;'],
    ['a destructured member', '[errors.name] = [1];'],
    ['a member of a local alias', 'const mine = errors; mine.count++;'],
    ['a member of an alias of a member', 'const all = errors.all; const first = all[0]; first.n = 1;'],
    ['a member of a destructured alias', 'const { all } = errors; all.n = 1;']
  ])('leaves a function that also sets something outside itself alone: %s', async (_, write) => {
    const script = `const valid = $derived(() => { ${write} return name.length > 0; });`;
    expect(await severities(script, '{#if valid()}<b />{/if}{valid}')).toEqual([]);
  });

  it('reports a function that sets only its own variables', async () => {
    const script =
      'const total = $derived(() => { let sum = 0; for (const x of xs) sum += x; xs.forEach((x) => { x.n = 1; }); return sum; });';
    expect(await severities(script, '{total()}')).toEqual(['info']);
  });

  it('reports a function that sets members of values it made', async () => {
    const script =
      'const total = $derived(() => { const by = {}; for (const x of xs) { by[x.k] ??= {}; const g = by[x.k]; g.n = 1; } return by; });';
    expect(await severities(script, '{total()}')).toEqual(['info']);
  });

  it.each([
    ['an event handler', '<button onclick={next}>Next</button>'],
    ['a legacy event handler', '<button on:click={next}>Next</button>'],
    ['a call inside an event handler', '<button onclick={() => next()}>Next</button>'],
    ['a call an event handler returns', '<button onclick={() => { return next(); }}>Next</button>'],
    ['a call a function expression returns', '<button onclick={function () { return next(); }}>Next</button>'],
    ['a component prop', '<List onNext={next} />'],
    ['a shorthand component prop', '<List {next} />'],
    ['a property of a custom element', '<my-list next={next}></my-list>'],
    ['an action', '<div use:sentinel={next}></div>'],
    ['an attachment', '<div {@attach next}></div>'],
    ['nothing', '']
  ])('leaves a function handed on as one alone: %s', async (_, markup) => {
    expect(await severities('const next = $derived(() => fetchPage(page + 1));', markup)).toEqual([]);
  });

  it('leaves a function that is only run or passed on in the script alone', async () => {
    const next = 'const next = $derived(() => fetchPage(page + 1));';
    expect(await severities(`${next}\nfunction go() { next(); }`)).toEqual([]);
    expect(await severities(`${next}\nasync function go() { await next(); }`)).toEqual([]);
    expect(await severities(`${next}\nsetContext('list', { next });\nregister(next);`)).toEqual([]);
    expect(await severities(`${next}\nnext.call(null);`)).toEqual([]);
  });

  it('counts a call whose result is used, also when others are not', async () => {
    expect(await severities(`${total}\nfunction log() { total(); console.log(total()); }`)).toEqual(['info']);
    expect(await severities(total, '<button onclick={() => { return save(total()); }}>Save</button>')).toEqual([
      'info'
    ]);
  });

  it('does not take another binding of the same name for the derived one', async () => {
    expect(await severities(total, '{#each rows as total}{total}{/each}')).toEqual([]);
    expect(await severities(total, '{#snippet row(total)}{#if total}<b />{/if}{/snippet}')).toEqual([]);
    expect(await severities(`${total}\nfunction f(total) { return !total; }`)).toEqual([]);
    expect(await severities(total, '{row.total}{format({ total: 1 })}')).toEqual([]);
  });

  it('leaves a derived the component assigns later alone', async () => {
    expect(await severities(`let total = $derived(() => a + b);\nfunction reset() { total = 0; }`, '{total}')).toEqual(
      []
    );
  });

  it('honours a directive above the declaration', async () => {
    const next = '// svelte-vitals-disable-next-line correctness/derived-function';
    expect(await severities(`${next}\n${total}`, '{total}')).toEqual([]);
  });
});
