import { describe, it, expect } from 'vitest';
import { parse } from 'svelte/compiler';
import {
  collectComponentBindings,
  collectComponentResolution,
  collectImports,
  importOf
} from '../src/providers/source/imports.js';

function imports(src: string) {
  return collectImports(parse(src, { modern: true }));
}

describe('collectImports', () => {
  it('captures named, aliased, and default imports from instance and module scripts', () => {
    const map = imports(
      `<script module>import Mod from 'mod';</script>` +
        `<script>import { MetaTags } from 'svelte-meta-tags'; import { MetaTags as M } from 'svelte-meta-tags'; import Seo from 'svelte-seo'; import Wrap from '$lib/Seo.svelte';</script>`
    );
    expect(map.get('MetaTags')).toEqual({ source: 'svelte-meta-tags', imported: 'MetaTags' });
    expect(map.get('M')).toEqual({ source: 'svelte-meta-tags', imported: 'MetaTags' });
    expect(map.get('Seo')).toEqual({ source: 'svelte-seo', imported: 'default' });
    expect(map.get('Wrap')).toEqual({ source: '$lib/Seo.svelte', imported: 'default' });
    expect(map.get('Mod')).toEqual({ source: 'mod', imported: 'default' });
  });

  it('captures the imported name from a string-literal specifier', () => {
    const map = imports(`<script>import { 'a-b' as c } from 'mod';</script>`);
    expect(map.get('c')).toEqual({ source: 'mod', imported: 'a-b' });
  });

  it('returns an empty map when there is no script', () => {
    expect(imports('<title>x</title>').size).toBe(0);
  });
});

describe('importOf', () => {
  it('does not read a plain name as a member of a namespace import that its prefix names', () => {
    const map = imports(`<script>import * as Fo from 'm';</script>`);
    expect(importOf(map, 'Foo')).toBeUndefined();
    expect(importOf(map, 'Fo.Foo')).toEqual({ source: 'm', imported: 'Foo' });
  });
});

describe('collectComponentBindings', () => {
  const bindings = (src: string) => collectComponentBindings(parse(src, { modern: true }));

  it('hides the import of each name a destructured tag binds, with a value it does not follow', () => {
    for (const tag of ['{const { A } = x}', '{@const { A } = x}'])
      expect(bindings(`<script>import A from './A.svelte';</script>{#if y}${tag}<A />{/if}`).get('A'), tag).toEqual([
        ''
      ]);
  });

  it('gives each use of a name what it means there', () => {
    const { uses } = collectComponentResolution(
      parse(
        "<script>import C from './C.svelte'; import Panel from './Panel.svelte';</script>" +
          '<C open />{#if x}{const C = Panel}<C />{/if}<svelte:component this={C} />',
        { modern: true }
      )
    );
    expect([...uses].sort(([a], [b]) => a - b).map(([, c]) => c)).toEqual([['C'], ['Panel'], ['C']]);
  });
  it('does not take a member of what a tag declares for one of the namespace import of that name', () => {
    const uses = (template: string) => [
      ...collectComponentResolution(
        parse(`<script>import * as Ui from './ui'; import Other from './Other.svelte';</script>${template}`, {
          modern: true
        })
      ).uses.values()
    ];
    for (const tag of ['{const Ui = Other}', '{@const Ui = Other}', '{const { Ui } = x}'])
      expect(uses(`{#if x}${tag}<Ui.Title />{/if}`), tag).toEqual([['']]);
    expect(uses('{#if x}{const Ui = Other}<svelte:component this={Ui.Title} />{/if}')).toEqual([['']]);
    expect(uses('<Ui.Title />{#if x}{const Ui = Other}{/if}')).toEqual([]);
  });

  it('does not take a name a block binds for the import of that name', () => {
    const uses = (template: string) => [
      ...collectComponentResolution(
        parse(`<script>import C from './C.svelte'; import * as Ui from './ui';</script>${template}`, { modern: true })
      ).uses.values()
    ];
    for (const template of [
      '{#each items as C}<C />{/each}',
      '{#each items as Ui}<Ui.Title />{/each}',
      '{#snippet row(C)}<C />{/snippet}',
      '{#await load() then C}<svelte:component this={C} />{/await}'
    ])
      expect(uses(template), template).toEqual([['']]);
    for (const template of [
      '<C />',
      '{#each items as C}{C}{/each}<C />',
      '{#each items as item}<C /><Ui.Title />{/each}'
    ])
      expect(uses(template), template).toEqual([]);
  });

  const dyn = (source: string) => ({ source, imported: 'default' });

  it('reads undefined and null as no component', () => {
    for (const none of ['undefined', 'null'])
      expect(bindings(`<script>const C = cond ? A : ${none};</script>`).get('C'), none).toEqual(['A', 'undefined']);
  });

  it('reads what a let that import() fills holds before that', () => {
    const start = (init: string) =>
      bindings(
        `<script lang="ts">let C${init}; onMount(async () => { C = (await import('./a.svelte')).default; });</script>`
      ).get('C')?.[0];
    for (const init of [
      '',
      ': any',
      ' = null',
      ' = $state()',
      ' = $state.raw<any>(undefined)',
      ' = $state(null as any)'
    ])
      expect(start(init), init).toBe('undefined');
    for (const init of [' = Plain', ' = $state(Plain)', ' = $state.raw(Plain as any)', ' = $state(x ? Plain : null)'])
      expect(start(init), init).toBe('Plain');
    for (const init of [' = make()', ' = $state(make())', ' = $derived(null)']) expect(start(init), init).toBe('');
  });

  it('keeps a write it cannot follow as an unknown value of a let that import() fills', () => {
    const held = (script: string, template = '') =>
      bindings(
        `<script lang="ts">let C = $state(Plain); ${script} onMount(async () => { C = (await import('./a.svelte')).default; });</script>${template}`
      ).get('C');
    const loaded = dyn('./a.svelte');
    for (const write of ['({ C } = { C: Other });', '[C] = [Other];', '(C as any) = Other;', 'C ??= Other;'])
      expect(held(write), write).toEqual(['Plain', loaded, '']);
    expect(held('', '<Picker bind:value={C} />')).toEqual(['Plain', loaded, '']);
    expect(held('')).toEqual(['Plain', loaded]);
    expect(held('C = Other;')).toEqual(['Plain', 'Other', loaded]);
    expect(held('function other(C) { [C] = [1]; }')).toEqual(['Plain', loaded]);
  });

  it('reads the operands of a logical expression', () => {
    const map = bindings(`<script>const C = flag && B; const D = flag || E; const F = flag ?? G;</script>`);
    expect(map.get('C')).toEqual(['undefined', 'B']);
    expect(map.get('D')).toEqual(['flag', 'E']);
    expect(map.get('F')).toEqual(['flag', 'G']);
  });

  it('reads any other expression as an unknown value', () => {
    expect(bindings(`<script>const C = cond ? foo() : B;</script>`).get('C')).toEqual(['', 'B']);
  });

  it('follows a let only when it holds $derived and nothing assigns it', () => {
    expect(bindings(`<script>let C = cond ? A : B;</script>`).has('C')).toBe(false);
    expect(bindings(`<script>let C = $derived(cond ? A : B);</script>`).get('C')).toEqual(['A', 'B']);
    expect(bindings(`<script>let C = $derived(cond ? A : B); C = D;</script>`).has('C')).toBe(false);
  });

  it('follows a binding with a type assertion around it', () => {
    const held = (init: string) => bindings(`<script lang="ts">let C = ${init};</script>`).get('C');
    expect(held('$derived(cond ? A : B) as Component')).toEqual(['A', 'B']);
    expect(held('$derived((cond ? A : B) as Component)')).toEqual(['A', 'B']);
    expect(bindings(`<script lang="ts">const C = (cond ? A : B) as Component;</script>`).get('C')).toEqual(['A', 'B']);
    expect(bindings(`<script lang="ts">const C = cond ? (A as Component) : B!;</script>`).get('C')).toEqual(['A', 'B']);
  });

  it('reads a {@const} binding even when a script let of the same name holds a call', () => {
    const map = bindings(`<script>let C = foo();</script>{#if x}{@const C = A}{/if}`);
    expect(map.get('C')).toEqual(['A']);
  });

  it('follows every component a {const} tag declares, and a {let} tag only through $derived', () => {
    const map = bindings(`{const C = A, D = $derived(cond ? A : B)}{#if x}{let E = A, F = $derived(B)}{/if}`);
    expect(map.get('C')).toEqual(['A']);
    expect(map.get('D')).toEqual(['A', 'B']);
    expect(map.has('E')).toBe(false);
    expect(map.get('F')).toEqual(['B']);
  });

  it('does not follow a $derived that a destructuring or a child component assigns to', () => {
    for (const write of [
      '<button onclick={() => ({ C } = { C: B })}>x</button>',
      '<button onclick={() => ([, C = A] = pair)}>x</button>',
      '<Picker bind:value={C} />'
    ]) {
      expect(bindings(`{let C = $derived(A)}${write}<C />`).has('C'), write).toBe(false);
      expect(bindings(`<script>let C = $derived(A);</script>${write}<C />`).has('C'), write).toBe(false);
    }
    expect(bindings(`<script>let C = $derived(A);</script><Picker value={C} bind:other /><C />`).get('C')).toEqual([
      'A'
    ]);
  });

  it('does not follow a $derived that the template assigns to', () => {
    expect(bindings(`{let C = $derived(A)}<button onclick={() => (C = B)}>x</button><C />`).has('C')).toBe(false);
    expect(
      bindings(`<script>let C = $derived(A);</script><button onclick={() => (C = B)}>x</button><C />`).has('C')
    ).toBe(false);
  });

  it('does not follow a $derived that is assigned through a type assertion', () => {
    const script = '<script lang="ts"></script>';
    for (const write of [
      '<button onclick={() => ((C as typeof A) = B)}>x</button>',
      '<button onclick={() => ([(C as typeof A)] = [B])}>x</button>',
      '<Picker bind:value={C as typeof A} />'
    ])
      expect(bindings(`${script}{let C = $derived(A)}${write}<C />`).has('C'), write).toBe(false);
  });

  it('does not take an {#each} item or a snippet parameter for the import of that name', () => {
    expect(bindings(`{#each [B] as A}{const C = A}<C />{/each}`).has('C')).toBe(false);
    expect(bindings(`{#snippet row(A)}{@const C = A}<C />{/snippet}`).has('C')).toBe(false);
    expect(bindings(`{#each list as item}{const C = A}<C />{/each}`).get('C')).toEqual(['A']);
  });

  it('does not take what another tag declares for the import of that name', () => {
    expect(bindings(`{#if x}{const A = local}{const C = A}<C />{/if}`).has('C')).toBe(false);
    expect(bindings(`{#if x}{const A = local}<A />{/if}{#if y}{const C = A}<C />{/if}`).get('C')).toEqual(['A']);
  });

  it('tells the assignment of a tag local or a function local from one of the script variable of that name', () => {
    const script = '<script>let C = $derived(A); function f() { let C; C = 1; }</script><C />';
    expect(
      bindings(`${script}{#if x}{let C = $state(0)}<button onclick={() => (C = 1)}>x</button>{/if}`).get('C')
    ).toEqual(['A']);
    expect(
      bindings(
        `{#if x}{let C = $derived(A)}<C />{/if}{#if y}{let C = $derived(B)}<button onclick={() => (C = A)}>x</button>{/if}`
      ).get('C')
    ).toEqual(['A']);
  });

  it('tells the module script variable from the instance script variable of the same name', () => {
    expect(
      bindings(`<script module>let C = 0; C = 1;</script><script>let C = $derived(A);</script><C />`).get('C')
    ).toEqual(['A']);
    expect(bindings(`<script module>let C = $derived(A);</script><script>C = B;</script><C />`).has('C')).toBe(false);
    expect(
      bindings(`<script module>let C = $derived(A);</script><button onclick={() => (C = B)}>x</button><C />`).has('C')
    ).toBe(false);
  });

  it('gives a use only what its name means there, when the template uses the name', () => {
    const script = `<script>import Row from './Row.svelte'; import Other from './Other.svelte';</script>`;
    expect(bindings(`${script}<Row />{#if x}{@const Row = Other}{/if}`).get('Row')).toEqual(['Row']);
    expect(bindings(`${script}<Row />{#if x}{@const Row = Other}<Row />{/if}`).get('Row')).toEqual(['Other', 'Row']);
    expect(bindings(`<script>const C = $derived(A);</script>{#if x}{const C = B}<C />{/if}`).get('C')).toEqual(['B']);
    expect(bindings(`<script>const C = $derived(A);</script>{#if x}{const C = B}{/if}`).get('C')).toEqual(['A', 'B']);
  });

  it('reads the name of a component outside the scope of its own let: directives', () => {
    const script = `<script>import Row from './Row.svelte';</script>`;
    expect(bindings(`${script}{#if x}{@const C = Row}<C let:C>{C}</C>{/if}`).get('C')).toEqual(['Row']);
    expect(bindings(`${script}{#if x}{@const C = Row}<svelte:component this={C} let:C />{/if}`).get('C')).toEqual([
      'Row'
    ]);
  });

  it('keeps a tag local that hides an import of its name open, even when it may hold nothing known', () => {
    expect(bindings(`<script>import C from './C.svelte';</script>{#if x}{let C = other}<C />{/if}`).get('C')).toEqual([
      ''
    ]);
  });

  it('leaves the component open when a plain {let} tag of another block has the name of a {const}', () => {
    expect(bindings(`{#if x}{const C = A}<C />{/if}{#if y}{let C = B}<C />{/if}`).get('C')).toEqual(['A', '']);
  });

  it('adds what the name of a tag means where the template uses it outside the block of the tag', () => {
    const script = `<script>import C from './C.svelte'; import Other from './Other.svelte';</script>`;
    const tag = '{#if flag}{const C = Other}<C />{/if}';
    expect(bindings(`${script}${tag}`).get('C')).toEqual(['Other']);
    for (const use of ['<C />', '<svelte:component this={C} />', '{#if x}<p><C /></p>{/if}'])
      expect(bindings(`${script}${use}${tag}`).get('C'), use).toEqual(['Other', 'C']);
    for (const use of ['{#each list as C}<C />{/each}', '{#snippet row(C)}<C />{/snippet}'])
      expect(bindings(`${script}${use}${tag}`).get('C'), use).toEqual(['Other', '']);
    expect(bindings(`${script}{#if y}{const { C } = item}<C />{/if}${tag}`).get('C')).toEqual(['', 'Other']);
    expect(bindings(`<script>const C = $derived(A);</script><C />${tag}`).get('C')).toEqual(['A', 'Other']);
    expect(bindings(`{const C = A}<C />{#if x}<C />{/if}`).get('C')).toEqual(['A']);
  });

  it('keeps what a tag declares next to what a function loads into a script let of that name', () => {
    const script = `<script>let C = $state(null); onMount(async () => { C = (await import('./a.svelte')).default; });</script>`;
    expect(bindings(`${script}{#if x}{const C = A}<C />{/if}`).get('C')).toEqual(['A', 'undefined', dyn('./a.svelte')]);
  });

  it('unwraps $derived only for a single argument', () => {
    expect(bindings(`<script>const C = foo(A);</script>`).has('C')).toBe(false);
    expect(bindings(`<script>const C = $derived(A, B);</script>`).has('C')).toBe(false);
    expect(bindings(`<script>const C = $derived(cond ? A : B);</script>`).get('C')).toEqual(['A', 'B']);
  });

  it('keeps a binding that may hold a component and drops one that never does', () => {
    const map = bindings(`<script>const C = foo(); const D = cond ? A : foo();</script>`);
    expect(map.has('C')).toBe(false);
    expect(map.get('D')).toEqual(['A', '']);
  });

  it('follows a $: assignment only for an undeclared name assigned once, with =', () => {
    expect(bindings(`<script>$: C = cond ? A : B;</script>`).get('C')).toEqual(['A', 'B']);
    expect(bindings(`<script>let C = X; $: C = cond ? A : B;</script>`).has('C')).toBe(false);
    expect(bindings(`<script>$: C = cond ? A : B; function f() { C = D; }</script>`).has('C')).toBe(false);
    expect(bindings(`<script>$: C ||= cond ? A : B;</script>`).has('C')).toBe(false);
    expect(bindings(`<script>foo: C = cond ? A : B;</script>`).has('C')).toBe(false);
  });

  it('follows a component a function loads with import() into a let', () => {
    const map = bindings(
      `<script>
        let C = $state(null);
        let D = $state(null);
        let E = $state(null);
        async function load() { C = (await import('./a.svelte')).default; }
        const g = async function () { D = (await import('./b.svelte')).default; };
        onMount(async () => { E = (await import('./c.svelte')).default; });
      </script>`
    );
    expect(map.get('C')).toEqual(['undefined', dyn('./a.svelte')]);
    expect(map.get('D')).toEqual(['undefined', dyn('./b.svelte')]);
    expect(map.get('E')).toEqual(['undefined', dyn('./c.svelte')]);
  });

  it('follows a module a function loads with Promise.all', () => {
    const map = bindings(
      `<script>
        let C = $state(null);
        onMount(async () => {
          const [M] = await Promise.all([import('./a.svelte')]);
          C = M.default;
        });
      </script>`
    );
    expect(map.get('C')).toEqual(['undefined', dyn('./a.svelte')]);
  });

  it('tells modules apart that two functions load into a local of the same name', () => {
    const map = bindings(
      `<script>
        let C = $state(null);
        let D = $state(null);
        let E = $state(null);
        let F = $state(null);
        async function first() { const m = await import('./a.svelte'); C = m.default; }
        async function second() { const m = await import('./b.svelte'); D = m.default; }
        async function third() { const { default: x } = await import('./c.svelte'); if (x) { E = x; } }
        async function fourth() { const { default: x } = await import('./d.svelte'); F = x; }
      </script>`
    );
    expect(map.get('C')).toEqual(['undefined', dyn('./a.svelte')]);
    expect(map.get('D')).toEqual(['undefined', dyn('./b.svelte')]);
    expect(map.get('E')).toEqual(['undefined', dyn('./c.svelte')]);
    expect(map.get('F')).toEqual(['undefined', dyn('./d.svelte')]);
  });

  it('follows a var that a nested block loads a module into', () => {
    const map = bindings(
      `<script>
        let C = $state(null);
        let D = $state(null);
        let E = $state(null);
        async function first() { if (x) { var m = await import('./a.svelte'); } C = m.default; }
        async function second() { try { var { default: m } = await import('./b.svelte'); } catch {} D = m; }
        async function third() { for (const x of y) { var [m] = await Promise.all([import('./c.svelte')]); } E = m.default; }
      </script>`
    );
    expect(map.get('C')).toEqual(['undefined', dyn('./a.svelte')]);
    expect(map.get('D')).toEqual(['undefined', dyn('./b.svelte')]);
    expect(map.get('E')).toEqual(['undefined', dyn('./c.svelte')]);
  });

  it('does not take an assignment to a local of a function for one to the script variable of that name', () => {
    const map = bindings(
      `<script>
        let C = $state(null);
        onMount(async () => { C = (await import('./a.svelte')).default; });
        async function other() { let C; C = (await import('./b.svelte')).default; }
        const third = async (C) => { C = (await import('./c.svelte')).default; };
      </script>`
    );
    expect(map.get('C')).toEqual(['undefined', dyn('./a.svelte')]);
  });

  it('does not read other calls as Promise.all', () => {
    for (const call of ['Other.all([import("./a.svelte")])', 'Promise.race([import("./a.svelte")])']) {
      const map = bindings(
        `<script>let C = $state(null); onMount(async () => { const [M] = await ${call}; C = M.default; });</script>`
      );
      expect(map.has('C')).toBe(false);
    }
    expect(
      bindings(
        `<script>let C = $state(null); onMount(async () => { const [M] = await Promise.all(list); C = M.default; });</script>`
      ).has('C')
    ).toBe(false);
  });

  it('follows only a let that a plain assignment fills', () => {
    const load = `(await import('./a.svelte')).default`;
    expect(bindings(`<script>var C = null; onMount(async () => { C = ${load}; });</script>`).has('C')).toBe(false);
    expect(bindings(`<script>let C = null; onMount(async () => { C ??= ${load}; });</script>`).has('C')).toBe(false);
    expect(bindings(`<script>let C = null; onMount(async () => { Y = ${load}; });</script>`).has('Y')).toBe(false);
  });
});
