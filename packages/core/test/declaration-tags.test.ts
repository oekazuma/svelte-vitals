import { describe, it, expect } from 'vitest';
import { parseComponentFacts } from '../src/component-parse.js';

const facts = (src: string) => parseComponentFacts(src, 'A.svelte');
const constable = (src: string) => facts(src).constableStates;
const raw = (src: string) => facts(src).rawableStates;
const builtin = (src: string) => facts(src).nonreactiveBuiltinStates;
const stale = (src: string) => facts(src).stalePropDerivations;

const props = (names: string) => `<script>\nlet { ${names} } = $props();\n</script>\n`;

describe('$state declared by a {let} tag', () => {
  it('is read in a component without a script, in a block and in a snippet', () => {
    expect(constable('{let n = $state(1)}\n<p>{n}</p>')).toEqual([{ name: 'n', line: 1 }]);
    expect(constable('{#if a}\n{let n = $state(1)}<p>{n}</p>{/if}')).toEqual([{ name: 'n', line: 2 }]);
    expect(constable('{#snippet s()}\n{let n = $state(1)}<p>{n}</p>{/snippet}')).toEqual([{ name: 'n', line: 2 }]);
    expect(constable('{let a = $state(1), b = $state(2)}<button onclick={() => a++}>{a}{b}</button>')).toEqual([
      { name: 'b', line: 1 }
    ]);
  });

  it('is written by a handler, a bind:, a sibling snippet, another tag or an alias in a nested block', () => {
    for (const use of [
      '<button onclick={() => n++}>{n}</button>',
      '<input bind:value={n}>',
      '{#snippet s()}<button onclick={() => (n = 2)}>{n}</button>{/snippet}',
      '{const add = () => n++}<button onclick={add}>{n}</button>'
    ])
      expect(constable(`{let n = $state(1)}${use}`), use).toEqual([]);
    expect(
      constable('{let n = $state([])}{#if a}{const m = n}<button onclick={() => m.push(1)}>{n}</button>{/if}')
    ).toEqual([]);
  });

  it('is written by an assignment through a type assertion', () => {
    const ts = '<script lang="ts"></script>';
    for (const write of [
      '(n as number) = 1',
      '(n!) = 1',
      '(n as number)++',
      '[(n as number)] = [1]',
      '({ a: (n as number) } = { a: 1 })',
      '(n.a as number) = 1'
    ])
      expect(constable(`${ts}{let n = $state(0)}<button onclick={() => (${write})}>{n}</button>`), write).toEqual([]);
    expect(
      builtin(
        `${ts}{let m = $state(new Map())}<button onclick={() => { m.set(1, 2); (m as any) = new Map(m); }}>{m}</button>`
      )
    ).toEqual([]);
  });

  it('is told apart from a script state and from one of another block with the same name', () => {
    const write = '<button onclick={() => n++}>{n}</button>';
    const script = '<script>\nlet n = $state(0);\n</script>\n';
    expect(constable(`${script}<p>{n}</p>{#if a}\n{let n = $state(1)}${write}{/if}`)).toEqual([{ name: 'n', line: 2 }]);
    expect(constable(`${script}${write}{#if a}\n{let n = $state(1)}<p>{n}</p>{/if}`)).toEqual([{ name: 'n', line: 5 }]);
    expect(constable(`{#if a}{let n = $state(1)}${write}{:else}\n{let n = $state(2)}<p>{n}</p>{/if}`)).toEqual([
      { name: 'n', line: 2 }
    ]);
  });

  it('is not reported when a tag of a nested block may hold part of it', () => {
    for (const markup of [
      '{let o = $state({ a: { n: 1 } })}{#if x}{const p = o.a}<input bind:value={p.n}>{/if}',
      '{let o = $state([])}{#if x}{const rows = o}<List {rows} />{/if}',
      '{let o = $state([{ n: 1 }])}{#each o as item}{const it = item}<input bind:value={it.n}>{/each}',
      '{let o = $state([{ n: 1 }])}{#if x}{@const rows = $derived(o)}{#each rows as r}<input bind:value={r.n}>{/each}{/if}',
      '{let o = $state([{ rows: [] }])}{#each o as g}{#each g.rows as r}<input bind:value={r.n}>{/each}{/each}',
      '{let o = $state({ a: { rows: [] } })}{const a = o.a}{#if x}{const rows = a.rows}<List {rows} />{/if}',
      '{let o = $state({ a: { rows: [] } })}{const { rows } = o.a}{#if x}{const r = rows}<List rows={r} />{/if}'
    ])
      expect(constable(markup), markup).toEqual([]);
    expect(
      raw(
        '{let o = $state([])}{#if x}{const m = o}<button onclick={() => m.push(1)}>a</button>{/if}<button onclick={() => (o = [])}>b</button>'
      )
    ).toEqual([]);
  });

  it('is reported when a tag of a nested block only reads a primitive or another binding of the same name', () => {
    for (const primitive of ['1', '-1', '`a`', 'undefined', ''])
      expect(constable(`{let n = $state(${primitive})}{#if x}{const m = n}<p>{m}</p>{/if}`), primitive).toEqual([
        { name: 'n', line: 1 }
      ]);
    expect(constable('{let o = $state({})}<p>{o.a}</p>{#each list as o}{const m = o}<p>{m}</p>{/each}')).toEqual([
      { name: 'o', line: 1 }
    ]);
  });

  it('counts as raw-able when only reassigned, and not when its contents are written', () => {
    const list = '{let list = $state([])}\n';
    expect(raw(`${list}<button onclick={() => (list = [...list, 1])}>{list.length}</button>`)).toEqual([
      { name: 'list', line: 1 }
    ]);
    expect(raw(`${list}<button onclick={() => ((list = []), list.push(1))}>{list.length}</button>`)).toEqual([]);
  });

  it('counts as a non-reactive built-in when mutated in place', () => {
    expect(builtin('{let s = $state(new Set())}\n<button onclick={() => s.add(1)}>{s.size}</button>')).toEqual([
      { name: 's', type: 'Set', line: 1 }
    ]);
    expect(builtin('{let s = $state(new Set())}\n<button onclick={() => (s = new Set())}>{s.size}</button>')).toEqual(
      []
    );
  });
});

describe('a block and its own bindings', () => {
  it('reads the list of {#each rows as rows} as the outer state', () => {
    const markup =
      '{let rows = $state([{ done: false }])}\n{#each rows as rows}{const row = rows}<button onclick={() => (row.done = true)}>{row.done}</button>{/each}';
    expect(constable(markup)).toEqual([]);
  });

  it('reads the list of a nested {#each rows as rows} as the item of the outer one', () => {
    const markup =
      '{let rows = $state([{ done: false }])}\n{#each [[{ done: false }]] as rows}{#each rows as rows}{const row = rows}<p>{row.done}</p>{/each}{/each}{rows.length}';
    expect(constable(markup)).toEqual([{ name: 'rows', line: 1 }]);
  });

  it('reads {:then} outside the scope of what {:catch} binds, and the other way round', () => {
    const write = '<button onclick={() => n++}>{n}</button>';
    for (const declared of ['{let n = $state(0)}\n', '<script>let n = $state(0);</script>\n']) {
      expect(constable(`${declared}{n}{#await p then value}${write}{:catch n}{n}{/await}`)).toEqual([]);
      expect(constable(`${declared}{n}{#await p then n}{n}{:catch error}${write}{/await}`)).toEqual([]);
      expect(constable(`${declared}{n}{#await p then n}${write}{:catch n}${write}{/await}`)).toHaveLength(1);
    }
  });

  it('reads the {:else} of an {#each} outside the scope of its items', () => {
    const tag = '{let rows = $state([{ done: false }])}\n';
    const fallback = '{#each [] as rows}{rows}{:else}<button onclick={() => (rows[0].done = true)}>x</button>{/each}';
    expect(constable(`${tag}${fallback}{rows.length}`)).toEqual([]);
    const set =
      '{let rows = $state(new Set())}\n{#each [] as rows}{rows}{:else}<button onclick={() => rows.add(1)}>x</button>{/each}{rows.size}';
    expect(builtin(set)).toEqual([{ name: 'rows', type: 'Set', line: 1 }]);
    const nested =
      '{#each [] as rows}{rows}{:else}{#each rows as row}<input type="checkbox" bind:checked={row.done}>{/each}{/each}';
    expect(constable(`${tag}${nested}`)).toEqual([]);
  });

  it('reads the list of an {#each} outside the scope of its items', () => {
    const list = '{#each Array.from({ length: 1 }, () => seen.add(1)) as seen}{seen}{/each}{seen.size}';
    expect(builtin(`{let seen = $state(new Set())}\n${list}`)).toEqual([{ name: 'seen', type: 'Set', line: 1 }]);
  });

  it('reads the attributes of a component outside the scope of its let: directives', () => {
    const use = '<Row onadd={() => seen.add(1)} let:seen>{seen}</Row>{seen.size}';
    expect(builtin(`{let seen = $state(new Set())}\n${use}`)).toEqual([{ name: 'seen', type: 'Set', line: 1 }]);
  });

  it('is not given to $state.raw when the {:else} of an {#each} hands it out', () => {
    const replace = '<button onclick={() => (rows = [])}>{rows.length}</button>';
    const cache = '<button onclick={() => (cache = rows)}>x</button>';
    for (const declared of ['{let rows = $state([{ done: false }])}\n', '<script>let rows = $state([]);</script>\n']) {
      expect(raw(`${declared}${replace}{#each [] as rows}${cache}{/each}`)).toHaveLength(1);
      expect(raw(`${declared}${replace}{#each [] as rows}{rows}{:else}${cache}{/each}`)).toEqual([]);
    }
  });
});

describe('a prop read by a {const} or {let} tag', () => {
  it('is stale when the template shows the plain copy, at the top level and in a block', () => {
    expect(stale(`${props('item')}{const label = item.name}\n<p>{label}</p>`)).toEqual([{ name: 'label', line: 4 }]);
    expect(stale(`${props('item')}{#if item}{let label = item.name}<p>{label}</p>{/if}`)).toEqual([
      { name: 'label', line: 4 }
    ]);
  });

  it('is stale when a block shows the copy where its own binding of that name is not in scope', () => {
    for (const markup of [
      '{#each [] as label}{label}{:else}{label}{/each}',
      '{#each label as label}{label}{/each}',
      '{#await p}{label}{:then label}{label}{/await}',
      '{#await p then value}{label}{:catch label}{label}{/await}',
      '{#await p then label}{label}{:catch error}{label}{/await}',
      '<Row let:label><p slot="cell" title={label}>x</p></Row>'
    ])
      expect(stale(`${props('item')}{const label = item.name}\n${markup}`), markup).toEqual([
        { name: 'label', line: 4 }
      ]);
    for (const markup of [
      '{#each items as label, i}{label}{/each}',
      '{#each items as { label = 1 }}{label}{/each}',
      '{#await p then label}{label}{:catch label}{label}{/await}',
      '<Row><p slot="cell" title={label} let:label>{label}</p></Row>',
      '{other.label}{({ label: 1 }).a}'
    ])
      expect(stale(`${props('item')}{const label = item.name}\n${markup}`), markup).toEqual([]);
  });

  it('is stale when a class field of the template shows the copy', () => {
    for (const field of ['value = label', 'static value = label'])
      expect(
        stale(`${props('item')}{const label = item.name}<p>{new (class { ${field}; })().value}</p>`),
        field
      ).toEqual([{ name: 'label', line: 4 }]);
  });

  it('is stale in the content of an imported component', () => {
    const script = "<script>\nimport Card from './Card.svelte';\nlet { item } = $props();\n</script>\n";
    for (const tag of ['Card', 'Card.Root'])
      expect(stale(`${script}<${tag}>{const label = item.name}<p>{label}</p></${tag}>`)).toEqual([
        { name: 'label', line: 5 }
      ]);
  });

  it('is not stale in the content of a component a tag declares under the name of an import', () => {
    const script = "<script>\nimport Card from './Card.svelte';\nlet { item } = $props();\n</script>\n";
    const use = '{let Card = $derived(item.body)}<Card>{const label = item.name}<p>{label}</p></Card>';
    expect(stale(`${script}${use}`)).toEqual([]);
  });

  it('is not stale in content that another element, component or snippet call may run again', () => {
    for (const markup of [
      '<svelte:element this={item.tag}>{const label = item.name}<p>{label}</p></svelte:element>',
      '<svelte:element this={item.tag}>{#if item}{const label = item.name}<p>{label}</p>{/if}</svelte:element>',
      '<svelte:component this={item.body}>{const label = item.name}<p>{label}</p></svelte:component>',
      '<item.body>{const label = item.name}<p>{label}</p></item.body>',
      '<Body>{const label = Body.name}<p>{label}</p></Body>',
      '{#snippet row()}{const label = item.name}<p>{label}</p>{/snippet}{#key item.id}{@render row()}{/key}'
    ])
      expect(stale(`${props('item, Body')}${markup}`), markup).toEqual([]);
  });

  it('is not stale through $derived, in a {#key} or {#await} block, or when a template binding has the name of the prop', () => {
    for (const markup of [
      '{const label = $derived(item.name)}<p>{label}</p>',
      '{#key item}{const label = item.name}<p>{label}</p>{/key}',
      '{#await load(item) then v}{const label = item.name}<p>{label}{v}</p>{/await}',
      '{#each items as item}{const label = item.name}<p>{label}</p>{/each}',
      '{#snippet row(item)}{const label = item.name}<p>{label}</p>{/snippet}'
    ])
      expect(stale(`${props('item, items')}${markup}`), markup).toEqual([]);
  });
});
