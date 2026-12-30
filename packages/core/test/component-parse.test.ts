import { describe, it, expect } from 'vitest';
import { parseComponentFacts } from '../src/component-parse.js';

describe('parseComponentFacts — each blocks (correctness/each-key)', () => {
  it('skips a local constant list that nothing can reorder, like an inline literal', () => {
    const blocks = (src: string) => parseComponentFacts(src, 'C.svelte').eachBlocks;
    const script = (body: string, markup: string) => `<script lang="ts">${body}</script>${markup}`;
    // Read only: member reads and the each itself.
    expect(
      blocks(
        script(
          "const tabs = [{ id: 'a' }, { id: 'b' }] as const; const n = tabs.length;",
          '{#each tabs as t}<b>{t.id}</b>{/each}'
        )
      )
    ).toEqual([]);
    expect(blocks(script("const days = ['Mo', 'Tu'];", '{#each days as d, i (i)}<i>{d}</i>{/each}'))).toEqual([]);
    // A parameter or an each item of the same name is a different binding.
    expect(
      blocks(
        script(
          'const n = [1, 3, 7]; let t = 0; const pick = n[t]; function step(arr, n) { return arr.slice(n); }',
          '{#each n as d}<i>{d}</i>{/each}{#each names as n (n)}<b>{n}</b>{/each}'
        )
      ).map((b) => b.hasKey)
    ).toEqual([true]);
    expect(
      blocks(
        script('const xs = [1, 2]; function add(xs) { xs.push(3); xs[0] = 0; }', '{#each xs as x}<i>{x}</i>{/each}')
      )
    ).toEqual([]);
    expect(
      blocks(script('const n = [1, 3, 7]; function grow() { n = [...n, 1]; }', '{#each n as d}<i>{d}</i>{/each}'))
    ).toHaveLength(1);
    expect(
      blocks(script('const xs = [1, 2]; function add() { xs.push(3); }', '{#each xs as x}<i>{x}</i>{/each}'))
    ).toHaveLength(1);
    // A type assertion around the list is still a read; a mutating call through one is not.
    expect(
      blocks(
        script(
          "const L = ['a', 'b'] as const; const ok = (L as readonly string[]).includes('a');",
          '{#each L as l}<i>{l}</i>{/each}'
        )
      )
    ).toEqual([]);
    expect(
      blocks(script("const L = ['a', 'b']; (L as string[]).push('c');", '{#each L as l}<i>{l}</i>{/each}'))
    ).toHaveLength(1);
    expect(
      blocks(
        script("const L = ['a', 'b']; function f() { (L as string[])[0] = 'c'; }", '{#each L as l}<i>{l}</i>{/each}')
      )
    ).toHaveLength(1);
    // A type position (`typeof examples`) is erased and cannot change the list.
    expect(
      blocks(
        script(
          'const examples = [{ a: 1 }]; let picked: (typeof examples)[0] | null = null;',
          '{#each examples as e, i (i)}<i>{e.a}</i>{/each}'
        )
      )
    ).toEqual([]);
    // A same-named property of another object or a type-position parameter is a different binding.
    expect(
      blocks(
        script(
          "const levels = ['info', 'warn']; let { config, onChange }: { config: { levels: string[] }; onChange: (levels: string[]) => void } = $props(); const on = new Set(config.levels);",
          '{#each levels as l}<b class:on={on.has(l) && config.levels.length}>{l}</b>{/each}'
        )
      )
    ).toEqual([]);
    expect(
      blocks(
        script(
          "interface Props { onStatusChange: (statuses: string[]) => void } let { onStatusChange }: Props = $props(); const statuses = [{ value: 'open' }];",
          '{#each statuses as s}<b>{s.value}</b>{/each}'
        )
      )
    ).toEqual([]);
    // Anything that can change the list keeps it reported.
    const reported = (body: string, markup = '{#each xs as x}<b>{x}</b>{/each}') => blocks(script(body, markup)).length;
    expect(reported('const xs = [1, 2]; xs.push(3);')).toBe(1);
    expect(reported("const xs = [1, 2]; xs['reverse']();")).toBe(1);
    expect(reported("const xs = [1, 2]; const m = 'sort'; xs[m]();")).toBe(1);
    expect(reported("const xs = [1, 2]; const n = xs['at'](0);", '{#each xs as x}<b>{x}{n}</b>{/each}')).toBe(0);
    expect(reported('const xs = [1, 2]; for (const x of xs) console.log(x);')).toBe(0);
    expect(reported('const xs = [1, 2]; for (const x of xs) xs.push(x);')).toBe(1);
    expect(reported('const xs = [1, 2]; xs[0] = 5;')).toBe(1);
    expect(reported('const xs = [1, 2]; sort(xs);')).toBe(1);
    // A copy into a new array cannot reorder the original; spreading it anywhere else is a pass.
    expect(reported('const xs = [1, 2]; const ys = [...xs, 3];')).toBe(0);
    expect(reported('const xs = [1, 2]; f(...xs);')).toBe(1);
    expect(reported('const xs = [1, 2]; const o = { ...xs };')).toBe(1);
    expect(reported('export const xs = [1, 2];')).toBe(1);
    expect(reported('const xs = [1, 2]; export { xs };')).toBe(1);
    expect(reported('let xs = [1, 2];')).toBe(1);
    expect(reported('const xs = $state([1, 2]);')).toBe(1);
    expect(reported('const xs = [1, 2]; const ys = xs as number[]; ys.push(3);')).toBe(1);
    expect(reported('const xs = [1, 2]; (<number[]>xs).push(3);')).toBe(1);
  });
  it('records the import an unkeyed or index-keyed each iterates, when the component only reads it', () => {
    const blocks = (script: string, markup = '{#each xs as x}<b>{x}</b>{/each}') =>
      parseComponentFacts(`<script lang="ts">${script}</script>${markup}`, 'C.svelte').eachBlocks;
    const list = { source: '$lib/data', imported: 'items' };
    expect(blocks("import { items as xs } from '$lib/data';")).toEqual([
      { hasKey: false, line: 1, importedList: list }
    ]);
    expect(blocks("import * as data from '$lib/data';", '{#each data.items as x, i (i)}<b>{x}</b>{/each}')).toEqual([
      { hasKey: true, line: 1, indexKey: true, importedList: list }
    ]);
    expect(blocks("import { xs } from '$lib/data';", '{#each xs as x (x.id)}<b>{x}</b>{/each}')).toEqual([
      { hasKey: true, line: 1 }
    ]);
    const bare = [{ hasKey: false, line: 1 }];
    expect(blocks("import { xs } from '$lib/data'; xs.push(3);")).toEqual(bare);
    expect(blocks("import { xs } from '$lib/data'; sort(xs);")).toEqual(bare);
    expect(blocks("import xs from '$lib/data.json';")).toEqual(bare);
    expect(blocks("import type { xs } from '$lib/data';")).toEqual(bare);
    expect(
      blocks("import * as data from '$lib/data'; data.items.sort();", '{#each data.items as x}<b>{x}</b>{/each}')
    ).toEqual(bare);
    expect(blocks("import * as data from '$lib/data'; use(data);", '{#each data.items as x}<b>{x}</b>{/each}')).toEqual(
      bare
    );
  });
  const facts = (src: string) => parseComponentFacts(src, 'C.svelte');
  it('detects keyed vs unkeyed {#each}', () => {
    const keyed = parseComponentFacts('{#each items as item (item.id)}<li>{item.name}</li>{/each}', 'C.svelte');
    expect(keyed.eachBlocks).toEqual([{ hasKey: true, line: 1 }]);
    const unkeyed = parseComponentFacts('{#each items as item}<li>{item}</li>{/each}', 'C.svelte');
    expect(unkeyed.eachBlocks).toEqual([{ hasKey: false, line: 1 }]);
  });
  it('ignores a constant inline array literal (fixed length, never reorders)', () => {
    const c = parseComponentFacts('{#each [1, 2, 3] as n}<li>{n}</li>{/each}', 'C.svelte');
    expect(c.eachBlocks).toEqual([]);
  });
  it('still flags an each over a spread array literal (dynamic length)', () => {
    const c = parseComponentFacts('{#each [...items] as n}<li>{n}</li>{/each}', 'C.svelte');
    expect(c.eachBlocks).toEqual([{ hasKey: false, line: 1 }]);
  });
  it('ignores an itemless each (the "render N times" pattern — no item identity to key on)', () => {
    const c = parseComponentFacts('{#each { length: 8 }, rank}<div>{rank}</div>{/each}', 'C.svelte');
    expect(c.eachBlocks).toEqual([]);
  });
  it('ignores an itemless each even if it is (pointlessly) given an index key', () => {
    const c = parseComponentFacts('{#each { length: 8 }, rank (rank)}<div>{rank}</div>{/each}', 'C.svelte');
    expect(c.eachBlocks).toEqual([]);
  });
  it('flags an each block keyed by its index', () => {
    const c = parseComponentFacts('{#each items as item, i (i)}<li>{item}</li>{/each}', 'C.svelte');
    expect(c.eachBlocks).toEqual([{ hasKey: true, line: 1, indexKey: true }]);
  });
  it('flags a renamed index key', () => {
    const c = parseComponentFacts('{#each items as item, idx (idx)}<li>{item}</li>{/each}', 'C.svelte');
    expect(c.eachBlocks).toEqual([{ hasKey: true, line: 1, indexKey: true }]);
  });
  it('does not set indexKey for item-based keys, other identifiers, or missing index', () => {
    const byId = parseComponentFacts('{#each items as item, i (item.id)}<li>{item}</li>{/each}', 'C.svelte');
    expect(byId.eachBlocks).toEqual([{ hasKey: true, line: 1 }]);
    const otherIdent = parseComponentFacts('{#each items as item, i (globalKey)}<li>{item}</li>{/each}', 'C.svelte');
    expect(otherIdent.eachBlocks).toEqual([{ hasKey: true, line: 1 }]);
    const noIndex = parseComponentFacts('{#each items as item (item)}<li>{item}</li>{/each}', 'C.svelte');
    expect(noIndex.eachBlocks).toEqual([{ hasKey: true, line: 1 }]);
  });
  it('does not set indexKey on composite keys containing the index', () => {
    const c = parseComponentFacts('{#each items as item, i (item.id + "-" + i)}<li>{item}</li>{/each}', 'C.svelte');
    expect(c.eachBlocks).toEqual([{ hasKey: true, line: 1 }]);
  });
  it('flags trivial stringifications of the index', () => {
    for (const key of ['String(i)', '`${i}`', 'i.toString()', 'String(i as number)']) {
      const c = parseComponentFacts(
        `<script lang="ts"></script>{#each items as item, i (${key})}<li>{item}</li>{/each}`,
        'C.svelte'
      );
      expect(c.eachBlocks, key).toEqual([{ hasKey: true, line: 1, indexKey: true }]);
    }
  });
  it('does not flag stringifications of non-index values or composite templates', () => {
    for (const key of ['String(item.id)', '`${item.id}`', '`row-${i}`', '`${i}-${item.id}`', 'item.id.toString()']) {
      const c = parseComponentFacts(`{#each items as item, i (${key})}<li>{item}</li>{/each}`, 'C.svelte');
      expect(c.eachBlocks, key).toEqual([{ hasKey: true, line: 1 }]);
    }
  });

  it('skips length-only placeholder lists entirely', () => {
    for (const list of ['Array(n)', 'new Array(8)', '[...Array(n)]', 'Array.from({ length: n })', '{ length: n }']) {
      const c = facts(`{#each ${list} as _, i (i)}<li>{i}</li>{/each}`);
      expect(c.eachBlocks, list).toEqual([]);
    }
    const unkeyed = facts('{#each [...Array(n)] as _, i}<li>{i}</li>{/each}');
    expect(unkeyed.eachBlocks).toEqual([]);
    expect(facts('{#each { length: 3 } as _}<li></li>{/each}').eachBlocks).toEqual([]);
  });

  it('skips Array.from over a length-only list', () => {
    for (const list of ['Array.from(new Array(n))', 'Array.from(Array(n).keys())', 'Array.from(Array(n), f)']) {
      expect(facts(`{#each ${list} as _row}<li></li>{/each}`).eachBlocks, list).toEqual([]);
    }
    expect(facts('{#each Array.from(items) as item}<li>{item}</li>{/each}').eachBlocks).toEqual([
      { hasKey: false, line: 1 }
    ]);
  });

  it('skips a length-only list filled with one value or spread from its keys', () => {
    for (const list of [
      'Array(5).fill(null)',
      'new Array(8).fill(0)',
      '[...Array(n).fill(null)]',
      '[...Array(6).keys()]',
      '[...Array(5)].fill(0)'
    ]) {
      expect(facts(`{#each ${list} as _}<li></li>{/each}`).eachBlocks, list).toEqual([]);
    }
  });

  it('still collects a fill over data or a map over a length-only list', () => {
    for (const list of ['xs.fill(0)', 'Array(5).fill(null).map(f)', 'Array(1, 2).fill(0)', '[...xs].fill(0)']) {
      expect(facts(`{#each ${list} as x}<li>{x}</li>{/each}`).eachBlocks, list).toEqual([{ hasKey: false, line: 1 }]);
    }
  });

  it('still collects an object literal with properties besides length', () => {
    const c = facts('{#each { length: n, 0: a } as item}<li>{item}</li>{/each}');
    expect(c.eachBlocks).toEqual([{ hasKey: false, line: 1 }]);
  });

  it('still collects spread lists with real items', () => {
    const c = facts('{#each [...items] as item, i (i)}<li>{item}</li>{/each}');
    expect(c.eachBlocks).toEqual([{ hasKey: true, line: 1, indexKey: true }]);
  });

  it('flags non-null-asserted and coerced index keys', () => {
    const withTs = (key: string) =>
      facts(`<script lang="ts"></script>{#each items as item, i (${key})}<li>{item}</li>{/each}`);
    expect(withTs('i!').eachBlocks).toEqual([{ hasKey: true, line: 1, indexKey: true }]);
    expect(withTs('String(i)!').eachBlocks).toEqual([{ hasKey: true, line: 1, indexKey: true }]);
    for (const key of ["i + ''", "'' + i", 'Number(i)']) {
      const c = facts(`{#each items as item, i (${key})}<li>{item}</li>{/each}`);
      expect(c.eachBlocks, key).toEqual([{ hasKey: true, line: 1, indexKey: true }]);
    }
  });

  it('does not flag composite concatenations or non-index coercions', () => {
    for (const key of ["i + '-row'", "'row' + i", 'Number(item.id)']) {
      const c = facts(`{#each items as item, i (${key})}<li>{item}</li>{/each}`);
      expect(c.eachBlocks, key).toEqual([{ hasKey: true, line: 1 }]);
    }
  });
});

describe('parseComponentFacts — $effect (correctness/effect-as-derived)', () => {
  const facts = (script: string) => parseComponentFacts(`<script>${script}</script>`, 'C.svelte').effects;

  it('flags an $effect whose body only assigns $state', () => {
    const e = facts('let count = $state(0); let double = $state(0); $effect(() => { double = count * 2; });');
    expect(e).toEqual([{ line: 1, assignsOnlyState: true, mountOnly: false }]);
  });
  it('does not flag an $effect that does other work', () => {
    const e = facts('let count = $state(0); $effect(() => { console.log(count); });');
    expect(e).toEqual([{ line: 1, assignsOnlyState: false, mountOnly: false }]);
  });
  it('does not flag assignment to a non-$state variable', () => {
    const e = facts('let count = $state(0); let plain = 0; $effect(() => { plain = count; });');
    expect(e[0]!.assignsOnlyState).toBe(false);
  });
  it('reports no effects when there are none', () => {
    expect(facts('let count = $state(0);')).toEqual([]);
  });
  it('treats $state.raw as a state declaration', () => {
    const e = facts('let big = $state.raw([]); $effect(() => { big = []; });');
    expect(e[0]!.assignsOnlyState).toBe(true);
  });
  it('does not treat $state.snapshot as a state declaration', () => {
    // `snap` is a snapshot read, not reactive state — assigning it is not the derive smell.
    const e = facts('let count = $state(0); let snap = $state.snapshot(count); $effect(() => { snap = count; });');
    expect(e[0]!.assignsOnlyState).toBe(false);
  });
  it('does not flag a compound assignment (accumulation, not derivation)', () => {
    // `+=` reads the previous value, so it can't become a self-referential $derived.
    const e = facts('let total = $state(0); let count = $state(0); $effect(() => { total += count; });');
    expect(e[0]!.assignsOnlyState).toBe(false);
  });
  it('does not flag an assignment that reads its own target', () => {
    const e = facts('let dir = $state(""); $effect(() => { dir = dir.trim(); });');
    expect(e[0]!.assignsOnlyState).toBe(false);
    const named = facts(
      'let items = $state([]); $effect(() => { items = [...data.items].map((i) => ({ items: i })); });'
    );
    expect(named[0]!.assignsOnlyState).toBe(true);
    const typed = parseComponentFacts(
      '<script lang="ts">let items = $state([]); $effect(() => { items = [...(data.items as typeof items)]; });</script>',
      'C.svelte'
    ).effects;
    expect(typed[0]!.assignsOnlyState).toBe(true);
  });
  it('flags an assign-only $effect.pre', () => {
    const e = facts('let count = $state(0); let double = $state(0); $effect.pre(() => { double = count * 2; });');
    expect(e).toEqual([{ line: 1, assignsOnlyState: true, mountOnly: false }]);
  });
  it('ignores non-effect $effect readers ($effect.tracking / $effect.root)', () => {
    const e = facts('let count = $state(0); const t = $effect.tracking(); $effect.root(() => {});');
    expect(e).toEqual([]);
  });

  // The "mount signal" idiom (hydration-mismatch guard, issue #92): a boolean
  // $state flipped to true in an $effect so a $derived reads false during SSR/prerender
  // and the client's first render, then its real value after mount. $derived can't
  // replace this — it evaluates eagerly during hydration, reintroducing the mismatch
  // the $effect exists to avoid. The check is intentionally structural (only-assigns),
  // not semantic, so the bare mount-flag effect is flagged (suppress it inline per the
  // docs) while adding *any* other statement — like mount-time listener setup — already
  // takes it out of "only assigns state" and it stops being flagged, whether or not that
  // extra statement happens to also be mount-only bookkeeping.
  it('flags a bare mount-flag effect (mounted = true) — the known false positive, suppress via inline directive', () => {
    const e = facts('let mounted = $state(false); $effect(() => { mounted = true; });');
    expect(e).toEqual([{ line: 1, assignsOnlyState: true, mountOnly: false }]);
  });
  it('does not flag the same mount-flag assignment once the effect also does other mount-time setup', () => {
    const e = facts(
      `let mounted = $state(false);
       $effect(() => {
         mounted = true;
         const onEvent = (e) => {};
         window.addEventListener('some-event', onEvent);
         return () => window.removeEventListener('some-event', onEvent);
       });`
    );
    expect(e[0]!.assignsOnlyState).toBe(false);
  });
});

describe('parseComponentFacts — security (security/raw-html/security/javascript-url)', () => {
  it('collects {@html} occurrences', () => {
    const f = parseComponentFacts('<div>{@html body}</div>', 'C.svelte');
    expect(f.htmlTags).toEqual([{ line: 1 }]);
  });
  it('flags a literal javascript: URL in href/src (case-insensitive)', () => {
    expect(parseComponentFacts('<a href="javascript:alert(1)">x</a>', 'C.svelte').javascriptUrls).toEqual([
      { line: 1 }
    ]);
    expect(parseComponentFacts('<iframe src="JavaScript:void(0)"></iframe>', 'C.svelte').javascriptUrls).toEqual([
      { line: 1 }
    ]);
  });
  it('does not flag a normal URL or a dynamic href', () => {
    expect(parseComponentFacts('<a href="https://example.com">x</a>', 'C.svelte').javascriptUrls).toEqual([]);
    expect(parseComponentFacts('<a href={url}>x</a>', 'C.svelte').javascriptUrls).toEqual([]);
  });
  it('flags a javascript: URL on a <svelte:element>', () => {
    const c = parseComponentFacts('<svelte:element this="a" href="javascript:alert(1)">x</svelte:element>', 'C.svelte');
    expect(c.javascriptUrls).toEqual([{ line: 1 }]);
  });
  it('does not flag a mixed value whose rendered URL is not statically known', () => {
    // Leading expression: the real URL is `{base}javascript:..`, not a javascript: URL.
    expect(parseComponentFacts('<a href="{base}javascript:foo">x</a>', 'C.svelte').javascriptUrls).toEqual([]);
    // `javascript:` followed by an expression: still dynamic, so we don't claim it statically.
    expect(parseComponentFacts('<a href="javascript:{evil}">x</a>', 'C.svelte').javascriptUrls).toEqual([]);
  });
  it('reports no security facts for a plain component', () => {
    const f = parseComponentFacts('<p>hi</p>', 'C.svelte');
    expect(f.htmlTags).toEqual([]);
    expect(f.javascriptUrls).toEqual([]);
  });
});

describe('parseComponentFacts — architecture (architecture/component-size/architecture/prop-count)', () => {
  it('counts source lines (loc), not over-counting a trailing newline', () => {
    expect(parseComponentFacts('<p>a</p>\n<p>b</p>\n<p>c</p>', 'C.svelte').loc).toBe(3);
    expect(parseComponentFacts('<p>a</p>\n<p>b</p>\n<p>c</p>\n', 'C.svelte').loc).toBe(3);
  });
  it('counts destructured props from $props()', () => {
    expect(parseComponentFacts('<script>let { a, b, c } = $props();</script>', 'C.svelte').propCount).toBe(3);
  });
  it('counts named props beside a rest element as a lower bound', () => {
    expect(parseComponentFacts('<script>let { a, b, c, ...rest } = $props();</script>', 'C.svelte').propCount).toBe(3);
    const eightNamed = 'let { a, b, c, d, e, f, g, h, ...rest } = $props();';
    expect(parseComponentFacts(`<script>${eightNamed}</script>`, 'C.svelte').propCount).toBe(8);
  });
  it('reports 0 props for a bare rest element or a non-destructured $props()', () => {
    expect(parseComponentFacts('<script>let { ...rest } = $props();</script>', 'C.svelte').propCount).toBe(0);
    expect(parseComponentFacts('<script>let props = $props();</script>', 'C.svelte').propCount).toBe(0);
  });
  it('returns 0 when any $props() shape is uncountable (mixed patterns)', () => {
    const src = '<script>let { a, b } = $props(); let other = $props();</script>';
    expect(parseComponentFacts(src, 'C.svelte').propCount).toBe(0);
  });
  it('returns 0 when more than one $props() is destructured (ambiguous)', () => {
    const src = '<script>let { a } = $props(); let { b, c } = $props();</script>';
    expect(parseComponentFacts(src, 'C.svelte').propCount).toBe(0);
  });
  it('reports 0 props when there is no $props()', () => {
    expect(parseComponentFacts('<p>hi</p>', 'C.svelte').propCount).toBe(0);
  });
});

describe('parseComponentFacts — imports (performance/heavy-import)', () => {
  it('collects import specifiers from the instance script', () => {
    const src = "<script>import _ from 'lodash'; import { onMount } from 'svelte';</script>";
    expect(parseComponentFacts(src, 'C.svelte').imports).toEqual(['lodash', 'svelte']);
  });
  it('collects imports from the module script too', () => {
    const src = "<script module>import x from 'a';</script><script>import y from 'b';</script>";
    expect(parseComponentFacts(src, 'C.svelte').imports.sort()).toEqual(['a', 'b']);
  });
  it('records subpath specifiers verbatim (not normalized)', () => {
    expect(parseComponentFacts("<script>import d from 'lodash/debounce';</script>", 'C.svelte').imports).toEqual([
      'lodash/debounce'
    ]);
  });
  it('reports no imports for a component without a script', () => {
    expect(parseComponentFacts('<p>hi</p>', 'C.svelte').imports).toEqual([]);
  });
});

describe('parseComponentFacts — namespace imports (performance/namespace-import)', () => {
  const ns = (script: string) => parseComponentFacts(`<script>${script}</script>`, 'C.svelte').namespaceImports;

  it('captures a bare value namespace import with its source', () => {
    expect(ns("import * as _ from 'lodash'; const f = _[key];").map((n) => n.source)).toEqual(['lodash']);
  });
  it('does not read an aliased named import of the same name as a use of the namespace', () => {
    expect(
      ns("import * as Dialog from 'ui-dialog'; import { Dialog as Primitive } from 'bits-ui'; const r = Dialog.Root;")
    ).toEqual([]);
    expect(ns("import * as A from '@/lib/a'; import * as B from '~/lib/b'; Object.keys(A); Object.keys(B);")).toEqual(
      []
    );
  });
  it('reports only a namespace used as a whole, not one read through static member access', () => {
    const facts = (src: string) => parseComponentFacts(src, 'C.svelte').namespaceImports.map((n) => n.source);
    // Static: script member access (dotted or string-keyed), template reads, and <X.Component />.
    expect(
      facts(
        `<script>import * as _ from 'lodash'; import * as Icons from 'icons'; const d = _.debounce(f); const m = _['merge'];</script>{_.upperFirst(t)}<Icons.Home />`
      )
    ).toEqual([]);
    // Dynamic: indexed by a variable, passed on, spread, enumerated — in script or markup.
    expect(facts(`<script>import * as a from 'a'; Object.keys(a);</script>`)).toEqual(['a']);
    expect(facts(`<script>import * as b from 'b'; const x = { ...b };</script>`)).toEqual(['b']);
    expect(facts(`<script>import * as c from 'c';</script>{fn(c)}`)).toEqual(['c']);
    expect(facts(`<script>import * as d from 'd';</script>{d[name]}`)).toEqual(['d']);
    // Type positions are erased before bundling.
    expect(
      facts(
        `<script lang="ts">import * as F from 'f'; let { p }: { p: F.F } = $props(); const t: typeof F | null = null; F.run();</script><F.Label />`
      )
    ).toEqual([]);
    // A property named like the namespace is not a use of it.
    expect(facts(`<script>import * as e from 'e'; const o = { e: 1 }; o.e; e.x();</script>`)).toEqual([]);
    expect(
      facts(
        `<script lang="ts">import * as toast from 'toast'; interface Props { toast: toast.Options; toast2(): void } let { toast: t }: Props = $props(); toast.connect(t);</script>`
      )
    ).toEqual([]);
  });
  it('does not count a same-named local that shadows the namespace as a use of it', () => {
    const facts = (markup: string) =>
      parseComponentFacts(`<script>import * as _ from 'lodash';</script>${markup}`, 'C.svelte').namespaceImports.map(
        (n) => n.source
      );
    expect(facts('{#each xs as _}{_}{/each}')).toEqual([]);
    expect(facts('{#each xs as x, _}{f(_)}{/each}')).toEqual([]);
    expect(facts('{#snippet row(_)}{f(_)}{/snippet}')).toEqual([]);
    expect(facts('{#if x}{@const _ = 1}{f(_)}{/if}')).toEqual([]);
    expect(facts('<List let:_>{f(_)}</List>')).toEqual([]);
    expect(facts('<List let:item={{ _ }}>{f(_)}</List>')).toEqual([]);
    expect(facts('<button onclick={(_) => f(_)}>x</button>')).toEqual([]);
    // Outside the shadowing scope the namespace is still the one used.
    expect(facts('{#each xs as x}{f(_)}{/each}')).toEqual(['lodash']);
    expect(facts('{#each xs as _}{_}{/each}{f(_)}')).toEqual(['lodash']);
    // The each source and a component's attributes are evaluated outside the binding they introduce.
    expect(facts('{#each Object.keys(_) as _}{_}{/each}')).toEqual(['lodash']);
    expect(facts('<List items={f(_)} let:_>{_}</List>')).toEqual(['lodash']);
  });
  it('captures namespace imports from a module script too', () => {
    const c = parseComponentFacts(
      `<script module>import * as a from 'apkg';</script><script>import * as b from 'bpkg'; use(a, b);</script>`,
      'C.svelte'
    );
    expect(c.namespaceImports.map((n) => n.source).sort()).toEqual(['apkg', 'bpkg']);
  });
  it('excludes type-only, named/default, and non-bare namespace imports', () => {
    expect(
      parseComponentFacts(`<script lang="ts">import type * as T from 'tpkg';</script>`, 'C.svelte').namespaceImports
    ).toEqual([]);
    expect(ns("import { debounce } from 'lodash';")).toEqual([]);
    expect(ns("import x from 'xpkg';")).toEqual([]);
    expect(ns("import * as u from './utils';")).toEqual([]);
    expect(ns("import * as e from '$lib/env';")).toEqual([]);
  });
  it('records a 1-based line', () => {
    const [only] = parseComponentFacts(
      `<script>\nimport * as _ from 'lodash';\nuse(_);\n</script>`,
      'C.svelte'
    ).namespaceImports;
    expect(only!.line).toBeGreaterThan(0);
  });
});

describe('parseComponentFacts — mount-only $effect (correctness/effect-as-onmount)', () => {
  const facts = (script: string) => parseComponentFacts(`<script>${script}</script>`, 'C.svelte').effects;

  it('marks an effect with only member-call side effects as mountOnly', () => {
    expect(facts('$effect(() => { document.title = "Home"; });')[0]!.mountOnly).toBe(true);
    expect(facts('$effect(() => { el.focus(); });')[0]!.mountOnly).toBe(true);
    expect(facts('$effect(() => analytics.pageView());')[0]!.mountOnly).toBe(true);
  });
  it('is not mountOnly when the body reads an alias of an imported binding', () => {
    expect(
      facts("import { presenter } from './p'; const p = presenter; $effect(() => { p.sync(); });")[0]!.mountOnly
    ).toBe(false);
    const ts = `<script lang="ts">import { presenter } from './p'; const q = p; const p = presenter as T & U; $effect(() => { q.open; });</script>`;
    expect(parseComponentFacts(ts, 'C.svelte').effects[0]!.mountOnly).toBe(false);
    expect(facts('const local = {}; const p = local; $effect(() => { p.sync(); });')[0]!.mountOnly).toBe(true);
    const nested =
      "import { x } from './x'; function f() { const id = x; } $effect(() => { const id = 1; el.id = id; });";
    expect(facts(nested)[0]!.mountOnly).toBe(true);
    expect(facts('let n = $state(0); const c = n; $effect(() => { el.textContent = c; });')[0]!.mountOnly).toBe(true);
  });
  it('is not mountOnly when the body reads reactive state/derived/props', () => {
    expect(facts('let count = $state(0); $effect(() => { console.log(count); });')[0]!.mountOnly).toBe(false);
    expect(facts('let d = $derived(1); $effect(() => { console.log(d); });')[0]!.mountOnly).toBe(false);
    expect(facts('let { title } = $props(); $effect(() => { document.title = title; });')[0]!.mountOnly).toBe(false);
  });
  it('captures reactive names through defaults and nested destructuring (no false positive)', () => {
    // `title` has a default → its binding is an AssignmentPattern, still a reactive prop.
    expect(facts("let { title = 'x' } = $props(); $effect(() => { document.title = title; });")[0]!.mountOnly).toBe(
      false
    );
    // nested destructuring binds `b`.
    expect(facts('let { a: { b } } = $props(); $effect(() => { el.textContent = b; });')[0]!.mountOnly).toBe(false);
  });
  it('is not mountOnly for a store subscription or a bare call', () => {
    expect(facts('$effect(() => { console.log($page); });')[0]!.mountOnly).toBe(false);
    expect(facts('$effect(() => helper());')[0]!.mountOnly).toBe(false);
  });
  it('is not mountOnly for an empty body', () => {
    expect(facts('$effect(() => {});')[0]!.mountOnly).toBe(false);
  });
  it('does not treat a non-computed property name matching a reactive binding as a read', () => {
    // `obj.count` accesses a property named `count`; it does not read the reactive `count`.
    expect(facts('let count = $state(0); $effect(() => { obj.count = 5; });')[0]!.mountOnly).toBe(true);
    // but a computed access `obj[count]` DOES read the reactive index.
    expect(facts('let count = $state(0); $effect(() => { obj[count] = 5; });')[0]!.mountOnly).toBe(false);
  });
  it('covers $effect.pre', () => {
    expect(facts('$effect.pre(() => { el.focus(); });')[0]!.mountOnly).toBe(true);
  });

  // 2026-08-09 v1.0 rule-validity review, Priority 1 #1: these four idioms are all officially
  // documented ways to hold reactive state, but `reactiveNames` (rune declarators only) couldn't
  // see any of them, so all four used to yield `mountOnly: true` — the rule's "use onMount"
  // advice would have frozen working reactive code. Confirmed pre-fix: every one of these
  // failed (mountOnly: true) before `collectImportedLocalNames`/`collectNewExprLocalNames` were
  // added and folded into `reactiveNames`.
  it('is not mountOnly for a class-instance member read ($state fields via `new`)', () => {
    expect(
      facts('class Counter { n = $state(0); } const c = new Counter(); $effect(() => { c.n; });')[0]!.mountOnly
    ).toBe(false);
  });
  it('is not mountOnly for a member read on an imported binding, whatever the module', () => {
    expect(
      facts("import { SvelteMap } from 'svelte/reactivity'; const m = new SvelteMap(); $effect(() => { m.size; });")[0]!
        .mountOnly
    ).toBe(false);
    expect(
      facts("import { counterState } from './state.svelte.js'; $effect(() => { counterState.count; });")[0]!.mountOnly
    ).toBe(false);
    expect(
      facts("import { innerWidth } from 'svelte/reactivity/window'; $effect(() => { innerWidth.current; });")[0]!
        .mountOnly
    ).toBe(false);
  });
  it('is still mountOnly for the true positive: a member call on a plain, non-reactive local', () => {
    expect(facts('let el; $effect(() => { el.focus(); });')[0]!.mountOnly).toBe(true);
  });
  it('is not mountOnly for a member read on a binding imported in <script module> only', () => {
    const src =
      "<script module>import { counterState } from './state.svelte.js';</script>" +
      '<script>$effect(() => { counterState.count; });</script>';
    expect(parseComponentFacts(src, 'C.svelte').effects[0]!.mountOnly).toBe(false);
  });
});

describe('parseComponentFacts — constable $state (correctness/unmutated-state)', () => {
  const names = (src: string) => parseComponentFacts(src, 'C.svelte').constableStates.map((s) => s.name);

  it('flags a $state that is only read', () => {
    expect(names('<script>let title = $state("Hi");</script><h1>{title}</h1>')).toEqual(['title']);
    expect(names('<script>let cfg = $state({ a: 1 });</script><p>{cfg.a}</p>')).toEqual(['cfg']);
  });
  it('does not flag a $state written in the script', () => {
    expect(names('<script>let n = $state(0); function inc() { n++; }</script>')).toEqual([]);
    expect(names('<script>let o = $state({}); o.x = 1;</script>')).toEqual([]);
    expect(names('<script>let a = $state([]); a.push(1);</script>')).toEqual([]);
    expect(names('<script>let x = $state(0); use(x);</script>')).toEqual([]);
  });
  it('does not flag a $state mutated through a var that a switch case declares again', () => {
    expect(
      names(
        '<script>let rows = $state([]); var list = rows; switch (0) { default: var list; list.push(1); }</script><p>{rows.length}</p>'
      )
    ).toEqual([]);
  });
  it('does not flag a $state mutated through a local holding part of it', () => {
    expect(
      names('<script>let days = $state([]); function f() { for (const day of days) day.blocks = []; }</script>')
    ).toEqual([]);
    expect(
      names('<script>let days = $state([]); function f(i) { const day = days[i]; day.blocks.push(1); }</script>')
    ).toEqual([]);
    expect(
      names(
        '<script>let o = $state({ a: { b: [] } }); function f() { const a = o.a; const b = a.b; b.push(1); }</script>'
      )
    ).toEqual([]);
    expect(
      names(
        '<script>let days = $state([]); function f() { let n = 0; for (const day of days) n += day.id; }</script><p>{days.length}</p>'
      )
    ).toEqual(['days']);
    expect(names('<script>let days = $state([]); function f() { let day = days[0]; day = null; }</script>')).toEqual([
      'days'
    ]);
    expect(
      names('<script>let days = $state([]); function f(o) { let day = days[0]; day = o; day.done = true; }</script>')
    ).toEqual(['days']);
  });
  it('sees writes to a $state declared inside a function', () => {
    const factory = (write: string) =>
      `<script>function create() { let current = $state.raw(0); return { get current() { return current; }, refresh() { ${write} } }; } const m = create();</script><p>{m.current}</p>`;
    expect(names(factory('current = 1;'))).toEqual([]);
    expect(names(factory('return 1;'))).toEqual(['current']);
    expect(names(factory('let current = 2; current = 3;'))).toEqual(['current']);
  });
  it('parses a local declared without an initializer under a $state name', () => {
    expect(names('<script>let err = $state(); function f() { let err; err = 1; }</script><p>{err}</p>')).toEqual([
      'err'
    ]);
  });
  it('does not flag an object $state a getter hands out', () => {
    expect(names('<script>let rows = $state([]); setContext("k", { get rows() { return rows; } });</script>')).toEqual(
      []
    );
    expect(names('<script>let o = $state({}); class Store { get o() { return o; } }</script>')).toEqual([]);
    expect(names('<script>let rows = $state([]); const api = { get first() { return rows[0]; } };</script>')).toEqual(
      []
    );
    expect(names('<script>let n = $state(0); const api = { get n() { return n; } };</script>')).toEqual(['n']);
    expect(
      names(
        '<script>let rows = $state([]); function f() { let rows = $state(0); return rows; } const api = { get rows() { return rows; } };</script>'
      )
    ).not.toContain('rows');
  });
  it('does not flag a $state known to hold an object when it is placed in an object or array', () => {
    expect(names('<script>let lang = $state({ code: "en" }); setContext("form", { lang });</script>')).toEqual([]);
    expect(names('<script>let ids = $state([]); const payload = { ids }; onSave(payload);</script>')).toEqual([]);
    expect(names('<script>let n = $state(0); setContext("form", { n });</script>')).toEqual(['n']);
    expect(names('<script lang="ts">let ids = $state<string[]>(load()); onSave({ ids });</script>')).toEqual([]);
    expect(names('<script>let v = $state(data.version); send({ v });</script>')).toEqual(['v']);
    expect(names('<script lang="ts">let lang = $state<Lang>("en"); setContext("form", { lang });</script>')).toEqual([
      'lang'
    ]);
    expect(names('<script lang="ts">let count = $state<Count>(load()); send({ count });</script>')).toEqual(['count']);
    expect(
      names('<script lang="ts">let byId = $state<Record<string, string>>(load()); send({ byId });</script>')
    ).toEqual([]);
    expect(names('<script>let snap = $state(initial?.snap ?? { items: [] }); onSave({ snap });</script>')).toEqual([]);
    expect(names("<script>let mode = $state('ready' || {}); send({ mode });</script>")).toEqual(['mode']);
    expect(names('<script>let s = $state({ count: 1 }); send({ count: s.count });</script>')).toEqual(['s']);
  });
  it('does not flag a $state bound through a non-null member', () => {
    expect(names('<script lang="ts">let q = $state({ limit: 10 });</script><Pager bind:limit={q.limit!} />')).toEqual(
      []
    );
  });
  it('does not flag a $state mutated in an inline handler', () => {
    expect(names('<script>let n = $state(0);</script><button onclick={() => n++}>+</button>')).toEqual([]);
  });
  it('does not flag a bound $state', () => {
    expect(names('<script>let name = $state("");</script><input bind:value={name} />')).toEqual([]);
  });
  it('does not flag a $state passed as a component prop', () => {
    expect(names('<script>let data = $state({});</script><Child d={data} />')).toEqual([]);
  });
  it('does not flag a $state written through an {#each} item', () => {
    expect(
      names('<script>let s = $state([]);</script>{#each s as it (it.id)}<input bind:checked={it.on} />{/each}')
    ).toEqual([]);
    expect(
      names(
        '<script>let r = $state([]);</script>{#each r as row}<button onclick={() => (row.role = 1)}>x</button>{/each}'
      )
    ).toEqual([]);
    expect(names('<script>let r = $state({ rows: [] });</script>{#each r.rows as { meta }}{meta.x++}{/each}')).toEqual(
      []
    );
  });
  it('still flags a $state whose {#each} items are only read or whose index is passed on', () => {
    expect(names('<script>let s = $state([]);</script>{#each s as it}<p>{it.id}</p>{/each}')).toEqual(['s']);
    expect(
      names('<script>let s = $state([]);</script>{#each s as it, i}<button onclick={() => pick(i)}>x</button>{/each}')
    ).toEqual(['s']);
  });
  it('still flags a $state only read in a slot child or DOM attribute', () => {
    expect(names('<script>let label = $state("x");</script><Card>{label}</Card>')).toEqual(['label']);
    expect(names('<script>let ph = $state("x");</script><input value={ph} />')).toEqual(['ph']);
  });
  it('does not flag a $state written via a destructuring assignment', () => {
    expect(names('<script>let count = $state(0); ({ count } = obj);</script>')).toEqual([]);
  });
  it('does not flag a $state property deleted with `delete`', () => {
    expect(names('<script>let m = $state({}); delete m.k;</script>')).toEqual([]);
  });
  it('does not flag a $state passed as a member-expression call argument', () => {
    expect(names('<script>let u = $state({}); save(u.profile);</script>')).toEqual([]);
  });
  it('does not flag a $state mutated via a member update expression', () => {
    expect(names('<script>let s = $state({ n: 0 }); function inc() { s.n++; }</script>')).toEqual([]);
  });
  it('does not flag a $state passed as a spread call argument', () => {
    expect(names('<script>let a = $state([]); send(...a);</script>')).toEqual([]);
    expect(names('<script>let o = $state({}); merge(...o.items);</script>')).toEqual([]);
  });
  it('does not flag a $state passed as a prop to a dynamic component', () => {
    expect(names('<script>let d = $state({});</script><svelte:component this={C} d={d} />')).toEqual([]);
  });
  it('still flags a $state when only a shadowing local of the same name is written (issue #140)', () => {
    expect(names('<script>let count = $state(0); function f() { let count = 0; count++; }</script>')).toEqual([
      'count'
    ]);
    expect(names('<script>let count = $state(0); function f(count) { count++; }</script>')).toEqual(['count']);
    expect(names('<script>let items = $state([]);</script>{#each other as items}{items.push(1)}{/each}')).toEqual([
      'items'
    ]);
    expect(names('<script>let i = $state(0); for (let i = 0; i < 3; i++) {}</script>')).toEqual(['i']);
    expect(
      names('<script>let count = $state(0); function f(c) { if (c) { var count = 1; } count++; }</script>')
    ).toEqual(['count']);
  });
});

describe('parseComponentFacts — mutated non-bindable props (correctness/prop-mutation)', () => {
  const names = (src: string) => parseComponentFacts(src, 'C.svelte').mutatedProps.map((m) => m.name);

  it('flags a member-expression write on a destructured prop', () => {
    expect(names('<script>let { user } = $props(); user.name = "x";</script>')).toEqual(['user']);
    expect(names('<script>let { count } = $props(); count.n += 1;</script>')).toEqual(['count']);
  });
  it('flags a member update expression on a destructured prop', () => {
    expect(names('<script>let { obj } = $props(); function inc() { obj.n++; }</script>')).toEqual(['obj']);
  });
  it('flags `delete` on a destructured prop property', () => {
    expect(names('<script>let { obj } = $props(); delete obj.k;</script>')).toEqual(['obj']);
  });
  it('flags a mutating method call on a destructured prop', () => {
    expect(names('<script>let { items } = $props(); items.push(1);</script>')).toEqual(['items']);
    expect(names('<script>let { items } = $props(); items.splice(0, 1);</script>')).toEqual(['items']);
    expect(names('<script>let { m } = $props(); m.set("k", 1);</script>')).toEqual(['m']);
  });
  it('does not flag plain reassignment of the prop itself (sanctioned ephemeral-state pattern)', () => {
    expect(names('<script>let { count } = $props(); count = 5;</script>')).toEqual([]);
    expect(names('<script>let { count } = $props(); count += 1;</script>')).toEqual([]);
  });
  it('does not flag mutation of a $bindable-declared prop', () => {
    expect(names('<script>let { value = $bindable() } = $props(); value.x = 1;</script>')).toEqual([]);
    expect(names('<script>let { value = $bindable("fallback") } = $props(); value += "!";</script>')).toEqual([]);
    expect(names('<script lang="ts">let { cell = $bindable() as Cell } = $props(); cell.x = 1;</script>')).toEqual([]);
  });
  it('flags mutation of a renamed (aliased) destructured prop by its local name', () => {
    expect(names('<script>let { super: trouper } = $props(); trouper.x = 1;</script>')).toEqual(['trouper']);
  });
  it('flags mutation via the rest-props binding (rest can never be individually bindable)', () => {
    expect(names('<script>let { a, ...rest } = $props(); rest.b = 1;</script>')).toEqual(['rest']);
  });
  it('flags mutation when $props() is not destructured at all (no field can be $bindable)', () => {
    expect(names('<script>let props = $props(); props.x = 1;</script>')).toEqual(['props']);
  });
  it('flags a prop mutated in an inline template handler', () => {
    expect(names('<script>let { items } = $props();</script><button onclick={() => items.push(1)}>+</button>')).toEqual(
      ['items']
    );
  });
  it('does not flag mutation of a plain non-prop variable', () => {
    expect(names('<script>let { user } = $props(); let other = {}; other.x = 1;</script>')).toEqual([]);
  });
  it('does not flag anything when there is no $props()', () => {
    expect(names('<script>let x = 1; x = 2;</script>')).toEqual([]);
  });
  it('does not flag a mutation of a same-named function parameter that shadows the prop (review)', () => {
    expect(names('<script>let { items } = $props(); function process(items) { items.push(1); }</script>')).toEqual([]);
  });
  it('still flags the real prop once outside the shadowing function (review)', () => {
    expect(
      names('<script>let { items } = $props(); function process(items) { items.push(1); } items.sort();</script>')
    ).toEqual(['items']);
  });
  it('does not flag a mutation of an {#each} loop variable that shadows the prop (review)', () => {
    expect(names('<script>let { items } = $props();</script>{#each other as items}{items.push(1)}{/each}')).toEqual([]);
  });
  it('does not flag a mutation of a block-scoped let/const that shadows the prop (issue #140)', () => {
    expect(names('<script>let { items } = $props(); if (true) { let items = []; items.push(1); }</script>')).toEqual(
      []
    );
  });
  it('does not flag a mutation of a var in a nested block, which shadows the prop for the whole function', () => {
    expect(
      names('<script>let { items } = $props(); function f(c) { if (c) { var items = []; } items.push(1); }</script>')
    ).toEqual([]);
    expect(
      names('<script>let { items } = $props(); function f(c) { if (c) { let items = []; } items.push(1); }</script>')
    ).toEqual(['items']);
    expect(
      names(
        '<script>let { items } = $props(); function f() { const g = () => { var items = []; }; items.push(1); }</script>'
      )
    ).toEqual(['items']);
  });
  it('does not flag a mutation of a for-loop variable that shadows the prop (issue #140)', () => {
    expect(
      names('<script>let { items } = $props(); for (let items = []; false; ) { items.push(1); }</script>')
    ).toEqual([]);
  });
  it('does not flag a mutation of a catch-clause parameter that shadows the prop (issue #140)', () => {
    expect(names('<script>let { items } = $props(); try {} catch (items) { items.push(1); }</script>')).toEqual([]);
  });
  it('still flags the real prop mutation alongside an unrelated shadowed block (issue #140)', () => {
    expect(
      names('<script>let { items } = $props(); if (true) { let items = []; items.push(1); } items.sort();</script>')
    ).toEqual(['items']);
  });

  it('flags a mutating method call on a legacy `export let` prop, marked legacy', () => {
    const facts = parseComponentFacts('<script>export let items; items.push(1);</script>', 'C.svelte');
    expect(facts.mutatedProps).toEqual([{ name: 'items', line: 1, legacy: true }]);
  });
  it('flags `delete` on a legacy `export let` prop with a default value', () => {
    const facts = parseComponentFacts('<script>export let user = {}; delete user.name;</script>', 'C.svelte');
    expect(facts.mutatedProps).toEqual([{ name: 'user', line: 1, legacy: true }]);
  });
  it('does not flag a member write or update on a legacy prop (compiled as an invalidating assignment)', () => {
    expect(names('<script>export let user = {}; user.name = "x";</script>')).toEqual([]);
    expect(names('<script>export let c; function add(x) { c.items = [...c.items, x]; }</script>')).toEqual([]);
    expect(names('<script>export let c;</script><button on:click={() => c.n++}>+</button>')).toEqual([]);
    expect(names('<script>export let c; c.n += 1;</script>')).toEqual([]);
  });
  it('does not flag plain reassignment of a legacy prop (the sanctioned pattern for re-triggering reactivity)', () => {
    expect(names('<script>export let items; items = items;</script>')).toEqual([]);
  });
  it('does not flag a legacy mutating call whose function also reassigns the prop', () => {
    expect(names('<script>export let items; function add(x) { items.push(x); items = items; }</script>')).toEqual([]);
    expect(
      names(
        '<script>export let files;</script><button on:click={() => { files.splice(0, 1); files = files; }}>x</button>'
      )
    ).toEqual([]);
  });
  it('still flags a legacy delete when only a shadowing parameter is reassigned', () => {
    expect(
      names(
        '<script>export let flags; function unpin() { delete flags.pinned; function helper(flags) { flags = {}; } }</script>'
      )
    ).toEqual(['flags']);
  });
  it('does not flag a legacy delete whose function (or an enclosing one) reassigns the prop', () => {
    expect(
      names(
        '<script>export let m; export let h; function a(k) { delete m[k]; m = { ...m }; } function b(ids) { ids.forEach((id) => { delete h.x[id]; }); h = h; }</script>'
      )
    ).toEqual([]);
  });
  it('does not flag a legacy mutating call its `$:` statement reassigns the prop with', () => {
    expect(names('<script>export let data; $: data = data.sort((a, b) => a - b);</script>')).toEqual([]);
    expect(names('<script>export let data; export let rows; $: rows = data.sort();</script>')).toEqual(['data']);
  });
  it('still flags a legacy mutating call when only another function reassigns the prop', () => {
    expect(
      names('<script>export let items; function add(x) { items.push(x); } function bump() { items = items; }</script>')
    ).toEqual(['items']);
  });
  it('still flags a runes-mode mutating call even when the prop is reassigned alongside', () => {
    expect(
      names('<script>let { items } = $props(); function add(x) { items.push(x); items = items; }</script>')
    ).toEqual(['items']);
  });
  it('does not flag a patch-object set() whose result is assigned straight back to the prop', () => {
    const src =
      '<script>let { value, items } = $props(); function f() { value = value.set({ hour: 15 }); items.push(1); }</script>';
    expect(parseComponentFacts(src, 'C.svelte').mutatedProps).toEqual([{ name: 'items', line: 1 }]);
  });
  it('does not flag a mutating method name awaited or chained with then — a client call, not a collection', () => {
    const src =
      '<script>let { db, items } = $props(); async function f(id) { await db.rows.clear(); db.rows.delete(id).then(() => {}); items.push(1); }</script>';
    expect(parseComponentFacts(src, 'C.svelte').mutatedProps).toEqual([{ name: 'items', line: 1 }]);
  });
  it('does not flag a method called on a prop typed as a non-collection', () => {
    const src = `<script lang="ts">
      import type { QueryClient } from '@tanstack/query-core';
      interface Roster { add(x: number): void }
      type Editor = { clear: (n: number) => void };
      let { client, roster, editor }: { client: QueryClient; roster: Roster; editor?: Editor | null } = $props();
      function f() { client.clear(); roster.add(1); editor?.clear(1); }
    </script>`;
    expect(parseComponentFacts(src, 'C.svelte').mutatedProps).toEqual([]);
  });
  it('still flags a typed prop that is a collection, has type arguments, has its result put back, or is written', () => {
    const src = `<script lang="ts">
      import type { Problem, Model } from 'x';
      type Items = string[];
      interface Props { a: Set<string>; b: Items; c: ReturnType<typeof make>; problem: Problem; m: Model }
      let { a, b, c, problem, m }: Props = $props();
      function f() { a.add('x'); b.push('y'); c.add(1); problem = problem?.clear('n') || null; m.items.push(1); m.x = 1; }
    </script>`;
    expect(parseComponentFacts(src, 'C.svelte').mutatedProps.map((m) => m.name)).toEqual([
      'a',
      'b',
      'c',
      'problem',
      'm',
      'm'
    ]);
  });
  it('still flags Map#set reassigned to itself — it mutates and returns the same map', () => {
    const src = "<script>let { map } = $props(); function f() { map = map.set('k', 1); }</script>";
    expect(parseComponentFacts(src, 'C.svelte').mutatedProps).toEqual([{ name: 'map', line: 1 }]);
  });
  it('treats an `export const` in a runes component as an instance export, not a legacy prop', () => {
    const src =
      '<script>let { sel } = $props(); export const reset = () => {}; function f() { sel.all = true; }</script>';
    expect(parseComponentFacts(src, 'C.svelte').mutatedProps).toEqual([{ name: 'sel', line: 1 }]);
  });
});

describe('parseComponentFacts — suppression directives (issue #92)', () => {
  it('accepts rule ids whose category contains digits (a11y/*)', () => {
    const src = '<!-- svelte-vitals-disable-next-line a11y/invalid-role -->\n<div role="bogus">x</div>';
    expect(parseComponentFacts(src, 'C.svelte').suppressions).toEqual([{ line: 2, ruleIds: ['a11y/invalid-role'] }]);
  });

  it('captures a script-side disable-next-line with a rule id', () => {
    const src =
      '<script>\n// svelte-vitals-disable-next-line correctness/effect-as-derived\n$effect(() => { x = 1; });\n</script>';
    expect(parseComponentFacts(src, 'C.svelte').suppressions).toEqual([
      { line: 3, ruleIds: ['correctness/effect-as-derived'] }
    ]);
  });
  it('captures multiple comma-separated rule ids', () => {
    const src =
      '<script>\n// svelte-vitals-disable-next-line correctness/effect-as-derived, security/raw-html\nx = 1;\n</script>';
    expect(parseComponentFacts(src, 'C.svelte').suppressions).toEqual([
      { line: 3, ruleIds: ['correctness/effect-as-derived', 'security/raw-html'] }
    ]);
  });
  it('captures a blanket disable-next-line with no rule id', () => {
    const src = '<script>\n// svelte-vitals-disable-next-line\nx = 1;\n</script>';
    expect(parseComponentFacts(src, 'C.svelte').suppressions).toEqual([{ line: 3, ruleIds: undefined }]);
  });
  it('captures a template-side HTML comment directive', () => {
    const src = '<!-- svelte-vitals-disable-next-line security/raw-html -->\n<div>{@html body}</div>';
    expect(parseComponentFacts(src, 'C.svelte').suppressions).toEqual([{ line: 2, ruleIds: ['security/raw-html'] }]);
  });
  it('does not match a same-line trailing comment', () => {
    const src = '<script>\nx = 1; // svelte-vitals-disable-next-line correctness/effect-as-derived\n</script>';
    expect(parseComponentFacts(src, 'C.svelte').suppressions).toEqual([]);
  });
  it('reports no suppressions for a component without any directive', () => {
    expect(parseComponentFacts('<p>hi</p>', 'C.svelte').suppressions).toEqual([]);
  });
});

describe('parseComponentFacts — orphan $effect in <script module> (correctness/orphan-effect)', () => {
  const orphans = (src: string) => parseComponentFacts(src, 'C.svelte').orphanEffects;

  it('flags a top-level $effect in <script module>', () => {
    const src = '<script module>\nlet c = $state(0);\n$effect(() => { console.log(c); });\n</script>\n<p>hi</p>';
    expect(orphans(src)).toEqual([{ line: 3, kind: 'top-level' }]);
  });
  it('does not flag $effect in the instance script (component init context)', () => {
    expect(orphans('<script>\n$effect(() => { console.log(1); });\n</script>')).toEqual([]);
  });
  it('flags $effect.pre inside a top-level if block', () => {
    const src = '<script module>\nif (globalThis.browser) {\n  $effect.pre(() => { console.log(1); });\n}\n</script>';
    expect(orphans(src)).toEqual([{ line: 3, kind: 'top-level' }]);
  });
  it('does not flag an effect inside an $effect.root callback', () => {
    const src = '<script module>\n$effect.root(() => {\n  $effect(() => { console.log(1); });\n});\n</script>';
    expect(orphans(src)).toEqual([]);
  });
  it('does not flag an effect inside a function declaration', () => {
    const src = '<script module>\nexport function setup() {\n  $effect(() => { console.log(1); });\n}\n</script>';
    expect(orphans(src)).toEqual([]);
  });
  it('flags a module-scope new of a same-file class with a bare constructor effect', () => {
    const src = [
      '<script module>',
      'class Store {',
      '  v = $state(0);',
      '  constructor() {',
      '    $effect(() => { console.log(this.v); });',
      '  }',
      '}',
      'export const store = new Store();',
      '</script>'
    ].join('\n');
    expect(orphans(src)).toEqual([{ line: 8, kind: 'constructor-instantiated', className: 'Store' }]);
  });
  it('does not flag the class when it is never instantiated at module scope', () => {
    const src = [
      '<script module>',
      'export class Store {',
      '  constructor() {',
      '    $effect(() => {});',
      '  }',
      '}',
      '</script>'
    ].join('\n');
    expect(orphans(src)).toEqual([]);
  });
  it('does not flag when the constructor effect is wrapped in $effect.root', () => {
    const src = [
      '<script module>',
      'class Store {',
      '  constructor() {',
      '    $effect.root(() => {',
      '      $effect(() => {});',
      '    });',
      '  }',
      '}',
      'export const store = new Store();',
      '</script>'
    ].join('\n');
    expect(orphans(src)).toEqual([]);
  });
});

describe('parseComponentFacts — orphan $effect in runes modules (.svelte.ts/.svelte.js)', () => {
  const orphans = (src: string, file = 'src/lib/store.svelte.ts') => parseComponentFacts(src, file).orphanEffects;

  it('flags a top-level $effect, with line numbers matching the unwrapped source', () => {
    expect(orphans('let c = $state(0);\n$effect(() => { console.log(c); });')).toEqual([
      { line: 2, kind: 'top-level' }
    ]);
  });
  it('flags the shared-state-class pattern: bare constructor effect + module-scope new', () => {
    const src = [
      'class QuizStateManager {',
      '  bookmarks = $state([]);',
      '  constructor() {',
      '    $effect(() => { save(this.bookmarks); });',
      '  }',
      '}',
      'export const quizState = new QuizStateManager();'
    ].join('\n');
    expect(orphans(src)).toEqual([{ line: 7, kind: 'constructor-instantiated', className: 'QuizStateManager' }]);
  });
  it('does not flag effects inside $effect.root, functions, or non-instantiated classes', () => {
    expect(orphans('$effect.root(() => {\n  $effect(() => {});\n});')).toEqual([]);
    expect(orphans('export function useThing() {\n  $effect(() => {});\n}')).toEqual([]);
    expect(orphans('export class S {\n  constructor() {\n    $effect(() => {});\n  }\n}')).toEqual([]);
  });
  it('flags an $effect evaluated as the argument of $effect.root', () => {
    expect(orphans('$effect.root($effect(() => {}));')).toEqual([{ line: 1, kind: 'top-level' }]);
  });
  it('flags an $effect in a static block of a module-scope class, named or not', () => {
    expect(orphans('class S {\n  static {\n    $effect(() => {});\n  }\n}')).toEqual([{ line: 3, kind: 'top-level' }]);
    expect(orphans('export const S = class {\n  static {\n    $effect(() => {});\n  }\n};')).toEqual([
      { line: 3, kind: 'top-level' }
    ]);
  });
  it('does not flag a static-block $effect inside $effect.root or in a class declared in a function', () => {
    expect(
      orphans('class S {\n  static {\n    $effect.root(() => {\n      $effect(() => {});\n    });\n  }\n}')
    ).toEqual([]);
    expect(
      orphans('export function f() {\n  class S {\n    static {\n      $effect(() => {});\n    }\n  }\n}')
    ).toEqual([]);
  });
  it('flags a module-scope class instantiated by a static field initializer, not by an instance field', () => {
    const src = [
      'class Store {',
      '  constructor() {',
      '    $effect(() => {});',
      '  }',
      '}',
      'export const A = class {',
      '  static s = new Store();',
      '};',
      'export const B = class {',
      '  s = new Store();',
      '};'
    ].join('\n');
    expect(orphans(src)).toEqual([{ line: 7, kind: 'constructor-instantiated', className: 'Store' }]);
  });
  it('flags a static-field new in a top-level class declaration, exported, default-exported or the class itself', () => {
    const src = [
      'class Store {',
      '  constructor() {',
      '    $effect(() => {});',
      '  }',
      '  static instance = new Store();',
      '}',
      'class Holder {',
      '  static s = new Store();',
      '  s2 = new Store();',
      '}',
      'export class Exported {',
      '  static s = new Store();',
      '}',
      'export default class {',
      '  static s = new Store();',
      '}'
    ].join('\n');
    expect(orphans(src)).toEqual([
      { line: 5, kind: 'constructor-instantiated', className: 'Store' },
      { line: 8, kind: 'constructor-instantiated', className: 'Store' },
      { line: 12, kind: 'constructor-instantiated', className: 'Store' },
      { line: 15, kind: 'constructor-instantiated', className: 'Store' }
    ]);
  });
  it('does not take a static-field new of a name the class body rebinds for the same-file class', () => {
    const src = [
      'class Store {',
      '  constructor() {',
      '    $effect(() => {});',
      '  }',
      '}',
      'export const A = class Store {',
      '  static s = new Store();',
      '};',
      'export const B = class {',
      '  static {',
      '    const Store = Object;',
      '    new Store();',
      '  }',
      '};'
    ].join('\n');
    expect(orphans(src)).toEqual([]);
  });
  it('does not flag a constructor effect wrapped in $effect.root, even when instantiated', () => {
    const src = [
      'class S {',
      '  constructor() {',
      '    $effect.root(() => {',
      '      $effect(() => {});',
      '    });',
      '  }',
      '}',
      'export const s = new S();'
    ].join('\n');
    expect(orphans(src)).toEqual([]);
  });
  it('parses TS module syntax (type-only imports, satisfies, top-level await)', () => {
    const src = [
      'import type { Foo } from "./types";',
      'const cfg = { a: 1 } satisfies Record<string, number>;',
      'export const x = await Promise.resolve(1);',
      '$effect(() => { console.log(x); });'
    ].join('\n');
    expect(orphans(src)).toEqual([{ line: 4, kind: 'top-level' }]);
  });
  it('handles .svelte.js too', () => {
    expect(orphans('$effect(() => {});', 'src/lib/store.svelte.js')).toEqual([{ line: 1, kind: 'top-level' }]);
  });
  it('collects suppression directives against unwrapped line numbers', () => {
    const facts = parseComponentFacts(
      '// svelte-vitals-disable-next-line correctness/orphan-effect\n$effect(() => {});',
      'src/lib/s.svelte.ts'
    );
    expect(facts.orphanEffects).toEqual([{ line: 2, kind: 'top-level' }]);
    expect(facts.suppressions).toEqual([{ line: 2, ruleIds: ['correctness/orphan-effect'] }]);
  });
  it('keeps component-only facts empty for a module file', () => {
    const facts = parseComponentFacts('let c = $state(0);\nexport function inc() { c += 1; }', 'src/lib/c.svelte.ts');
    expect(facts.effects).toEqual([]);
    expect(facts.eachBlocks).toEqual([]);
    expect(facts.constableStates).toEqual([]);
    expect(facts.loc).toBe(0);
  });

  it('does not flag a module-scope new of an imported class shadowed by a block-scoped class', () => {
    const src = [
      "import { Store } from './safe.js';",
      'export const s = new Store();',
      '{',
      '  class Store {',
      '    constructor() {',
      '      $effect(() => {});',
      '    }',
      '  }',
      '  register(() => new Store());',
      '}'
    ].join('\n');
    expect(orphans(src)).toEqual([]);
  });
  it('does not register a named class expression under its own (inner-only) name', () => {
    const src = [
      'const A = class Store {',
      '  constructor() {',
      '    $effect(() => {});',
      '  }',
      '};',
      'export const s = new Store();'
    ].join('\n');
    expect(orphans(src)).toEqual([]);
  });
  it('still flags an export-wrapped top-level class and an export-wrapped new', () => {
    const src = [
      'export class Store {',
      '  constructor() {',
      '    $effect(() => {});',
      '  }',
      '}',
      'export const s = new Store();'
    ].join('\n');
    expect(orphans(src)).toEqual([{ line: 6, kind: 'constructor-instantiated', className: 'Store' }]);
  });
  it('sees through TS constructor overload signatures to the implementation body', () => {
    const src = [
      'class S {',
      '  constructor(a: string);',
      '  constructor(a: number);',
      '  constructor(a: unknown) {',
      '    $effect(() => {});',
      '  }',
      '}',
      'export const s = new S(1);'
    ].join('\n');
    expect(orphans(src)).toEqual([{ line: 8, kind: 'constructor-instantiated', className: 'S' }]);
  });
  it('still flags a guarded constructor effect (guards are not evaluated statically)', () => {
    const src = [
      'class Store {',
      '  constructor(persist) {',
      '    if (persist) $effect(() => {});',
      '  }',
      '}',
      'export const s = new Store(false);'
    ].join('\n');
    expect(orphans(src)).toEqual([{ line: 6, kind: 'constructor-instantiated', className: 'Store' }]);
  });
  it('detects effects in a module containing a literal "</script>" string', () => {
    const src = 'const tpl = "</' + 'script>";\n$effect(() => {});';
    expect(orphans(src)).toEqual([{ line: 2, kind: 'top-level' }]);
  });
  it('flags an export-default new of an effectful class', () => {
    const src = [
      'class Store {',
      '  constructor() {',
      '    $effect(() => {});',
      '  }',
      '}',
      'export default new Store();'
    ].join('\n');
    expect(orphans(src)).toEqual([{ line: 6, kind: 'constructor-instantiated', className: 'Store' }]);
  });
});

describe('parseComponentFacts — module-scope $state declarations (security/shared-state-import)', () => {
  const decls = (src: string, file = 'src/lib/store.svelte.ts') => parseComponentFacts(src, file).moduleStateDecls;

  it('collects top-level $state and $state.raw variable declarations', () => {
    const src = 'export const user = $state({ name: "" });\nlet count = $state.raw(0);';
    expect(decls(src)).toEqual([
      { name: 'user', line: 1 },
      { name: 'count', line: 2 }
    ]);
  });
  it('collects a module-scope new of a same-file class with a $state field', () => {
    const src = [
      'class QuizStateManager {',
      '  bookmarks = $state([]);',
      '}',
      'export const quizState = new QuizStateManager();'
    ].join('\n');
    expect(decls(src)).toEqual([{ name: 'quizState', line: 4 }]);
  });
  it('collects such a new through a type assertion', () => {
    const src = [
      'class Counter {',
      '  count = $state(0);',
      '}',
      'export const counter = new Counter() as Counter;',
      'export const { count } = new Counter()!;'
    ].join('\n');
    expect(decls(src)).toEqual([
      { name: 'counter', line: 4 },
      { name: 'Counter', line: 5 }
    ]);
  });
  it('ignores $state inside functions and classes without a module-scope new', () => {
    const src = [
      'export function createStore() {',
      '  const s = $state({});',
      '  return s;',
      '}',
      'class Unused {',
      '  v = $state(0);',
      '}'
    ].join('\n');
    expect(decls(src)).toEqual([]);
  });
  it('stays empty for .svelte components (script module $state is out of scope)', () => {
    const facts = parseComponentFacts('<script module>\nexport const s = $state({});\n</script>', 'C.svelte');
    expect(facts.moduleStateDecls).toEqual([]);
  });
});

describe('parseComponentFacts — imports in runes modules (.svelte.ts/.svelte.js)', () => {
  const facts = (src: string, file = 'src/lib/store.svelte.ts') => parseComponentFacts(src, file);

  it('collects import specifiers with lines shifted back to the unwrapped source', () => {
    const src = "import moment from 'moment';\nlet c = $state(0);";
    const f = facts(src);
    expect(f.importSpans).toEqual([{ source: 'moment', line: 1 }]);
    expect(f.imports).toEqual(['moment']);
    expect(f.loc).toBe(0);
  });

  it('collects namespace imports with shifted lines too', () => {
    const src = "import * as _ from 'lodash';\nlet c = $state(0);\nexport const all = _;";
    expect(facts(src).namespaceImports).toEqual([{ source: 'lodash', line: 1 }]);
  });

  it('reports no imports for a module without any', () => {
    expect(facts('let c = $state(0);').imports).toEqual([]);
  });

  it('keeps loc at 0 even for a large module file, so architecture/component-size stays quiet', () => {
    const src = Array.from({ length: 300 }, (_, i) => `export const v${i} = ${i};`).join('\n');
    expect(facts(src).loc).toBe(0);
  });
});

describe('parseComponentFacts — orphan lifecycle calls (correctness/orphan-lifecycle)', () => {
  const calls = (src: string, file = 'src/lib/store.svelte.ts') => parseComponentFacts(src, file).orphanLifecycleCalls;

  it('flags top-level lifecycle/context calls imported from svelte', () => {
    const src = "import { onMount, getContext } from 'svelte';\nonMount(() => {});\nconst theme = getContext('theme');";
    expect(calls(src)).toEqual([
      { name: 'onMount', line: 2, kind: 'top-level' },
      { name: 'getContext', line: 3, kind: 'top-level' }
    ]);
  });
  it('flags every tracked callee at top level', () => {
    const names = [
      'onMount',
      'onDestroy',
      'beforeUpdate',
      'afterUpdate',
      'createEventDispatcher',
      'getContext',
      'setContext',
      'hasContext',
      'getAllContexts'
    ];
    for (const name of names) {
      expect(calls(`import { ${name} } from 'svelte';\n${name}();`)).toEqual([{ name, line: 2, kind: 'top-level' }]);
    }
  });
  it('records the canonical name for aliased imports and namespace member calls', () => {
    expect(calls("import { onMount as om } from 'svelte';\nom(() => {});")).toEqual([
      { name: 'onMount', line: 2, kind: 'top-level' }
    ]);
    expect(calls("import * as s from 'svelte';\ns.setContext('k', 1);")).toEqual([
      { name: 'setContext', line: 2, kind: 'top-level' }
    ]);
  });
  it('flags a module-scope new of a class whose constructor calls a tracked function', () => {
    const src = [
      "import { getContext } from 'svelte';",
      'class Store {',
      '  constructor() {',
      "    this.user = getContext('user');",
      '  }',
      '}',
      'export const store = new Store();'
    ].join('\n');
    expect(calls(src)).toEqual([{ name: 'getContext', line: 7, kind: 'constructor-instantiated', className: 'Store' }]);
  });
  it('does not flag calls inside functions, createContext, non-context svelte exports, or other packages', () => {
    expect(calls("import { onMount } from 'svelte';\nexport function setup() {\n  onMount(() => {});\n}")).toEqual([]);
    expect(calls("import { createContext } from 'svelte';\nconst ctx = createContext();")).toEqual([]);
    expect(calls("import { getContext } from './my-di.js';\nconst x = getContext('k');")).toEqual([]);
    expect(calls("import { tick } from 'svelte';\ntick();")).toEqual([]);
  });
  it('flags <script module> calls but not instance-script calls in .svelte files', () => {
    const mod = "<script module>\nimport { setContext } from 'svelte';\nsetContext('k', 1);\n</script>";
    expect(parseComponentFacts(mod, 'C.svelte').orphanLifecycleCalls).toEqual([
      { name: 'setContext', line: 3, kind: 'top-level' }
    ]);
    const inst = "<script>\nimport { onMount } from 'svelte';\nonMount(() => {});\n</script>";
    expect(parseComponentFacts(inst, 'C.svelte').orphanLifecycleCalls).toEqual([]);
  });
  it('keeps orphanEffects unchanged through the generalised collectors', () => {
    const f = parseComponentFacts('$effect(() => {});', 'src/lib/s.svelte.ts');
    expect(f.orphanEffects).toEqual([{ line: 1, kind: 'top-level' }]);
    expect(f.orphanLifecycleCalls).toEqual([]);
  });
  it('does not flag a constructor parameter shadowing an imported lifecycle name', () => {
    const src = [
      "import { setContext } from 'svelte';",
      'class Store {',
      '  constructor(setContext) {',
      "    setContext('k', 1);",
      '  }',
      '}',
      'export const s = new Store((k, v) => {});'
    ].join('\n');
    expect(calls(src)).toEqual([]);
  });
  it('does not flag a top-level block-local shadowing an imported lifecycle name', () => {
    const src = "import { onMount } from 'svelte';\n{\n  const onMount = (f) => f;\n  onMount(() => {});\n}";
    expect(calls(src)).toEqual([]);
  });
  it('does not track computed namespace member calls or type-only specifiers', () => {
    expect(calls("import * as s from 'svelte';\ns['setContext']('k', 1);")).toEqual([]);
    expect(calls("import { type onMount, tick } from 'svelte';\ntick();")).toEqual([]);
  });
  it('flags a call in a static block, static field initializer or computed key of a module-scope class', () => {
    const imp = "import { getContext } from 'svelte';\n";
    expect(calls(`${imp}class S {\n  static {\n    getContext('k');\n  }\n}`)).toEqual([
      { name: 'getContext', line: 4, kind: 'top-level' }
    ]);
    expect(calls(`${imp}class S {\n  static user = getContext('user');\n}`)).toEqual([
      { name: 'getContext', line: 3, kind: 'top-level' }
    ]);
    expect(calls(`${imp}export const S = class {\n  [getContext('k')] = 1;\n};`)).toEqual([
      { name: 'getContext', line: 3, kind: 'top-level' }
    ]);
  });
  it('does not flag a class member that runs later, a shadowing static-block local, or a class in a function', () => {
    const imp = "import { getContext, onMount } from 'svelte';\n";
    expect(calls(`${imp}export class S {\n  user = getContext('user');\n}`)).toEqual([]);
    expect(
      calls(
        `${imp}export class S {\n  static f = () => onMount(() => {});\n  static g() {\n    onMount(() => {});\n  }\n}`
      )
    ).toEqual([]);
    expect(
      calls(`${imp}class S {\n  static {\n    const getContext = (k) => k;\n    getContext('k');\n  }\n}`)
    ).toEqual([]);
    expect(
      calls(`${imp}export function f() {\n  class S {\n    static {\n      getContext('k');\n    }\n  }\n}`)
    ).toEqual([]);
  });
});

describe('parseComponentFacts — browser-global refs (correctness/server-browser-global/009)', () => {
  const refs = (src: string, file = 'src/lib/store.svelte.ts') => parseComponentFacts(src, file).browserGlobalRefs;

  it('reads the value a switch tests outside the scope of its cases', () => {
    expect(refs('switch (window.location) {\n  default: const window = 0;\n}')?.map((r) => r.name)).toEqual(['window']);
  });

  it('flags bare and member-object reads at module scope', () => {
    const src = 'const w = window.innerWidth;\nlocalStorage.setItem("k", "v");\ndocument.title = "x";';
    expect(refs(src)).toEqual([
      { name: 'window', line: 1, context: 'module' },
      { name: 'localStorage', line: 2, context: 'module' },
      { name: 'document', line: 3, context: 'module' }
    ]);
  });
  it('marks a module-scope read of a navigator member Node defines with the member', () => {
    expect(refs('export const isMac = navigator.platform.startsWith("Mac");')).toEqual([
      { name: 'navigator', line: 1, context: 'module', definedMember: 'platform' }
    ]);
  });
  it('marks a module-scope read of a navigator member Node lacks with the member, in a runes module and in <script module>', () => {
    expect(refs('export const offline = !navigator.onLine;')).toEqual([
      { name: 'navigator', line: 1, context: 'module', absentMember: 'onLine' }
    ]);
    expect(
      refs('<script module>\n  export const canShare = !!navigator.share;\n</script>', 'src/lib/Share.svelte')
    ).toEqual([{ name: 'navigator', line: 2, context: 'module', absentMember: 'share' }]);
  });
  it('does not flag typeof operands, property keys, or member property names', () => {
    const src =
      'const ok = typeof window;\nconst o = { window: 1, document: 2 };\nconst x = o.window;\napi.localStorage.get();';
    expect(refs(src)).toEqual([]);
  });
  it('does not flag names imported or declared at top level', () => {
    const src =
      "import { window } from 'happy-dom';\nconst document = makeDoc();\nwindow.open();\ndocument.write('x');";
    expect(refs(src)).toEqual([]);
  });
  it('does not flag class member names or an instance field initializer at module scope', () => {
    const src = [
      'export class Store {',
      '  history = [];',
      "  saved = localStorage.getItem('k');",
      '  static confirm = 1;',
      '  alert() {}',
      '}'
    ].join('\n');
    expect(refs(src)).toEqual([]);
  });
  it('skips browser-guarded clauses entirely (if / ternary / logical, alias included)', () => {
    const src = [
      "import { browser as isBrowser } from '$app/environment';",
      'if (isBrowser) {',
      '  window.scrollTo(0, 0);',
      '} else {',
      '  document.title;',
      '}',
      'const w = isBrowser ? window.innerWidth : 0;',
      'isBrowser && localStorage.clear();'
    ].join('\n');
    expect(refs(src)).toEqual([]);
  });
  it('skips typeof-guarded clauses', () => {
    const src =
      "if (typeof window !== 'undefined') {\n  window.addEventListener('x', f);\n}\nconst s = typeof localStorage === 'undefined' ? null : localStorage.getItem('k');";
    expect(refs(src)).toEqual([]);
  });
  it('skips a clause guarded by typeof against any type string', () => {
    const src = "const reduced = typeof matchMedia === 'function' && matchMedia('(x)').matches;";
    expect(refs(src)).toEqual([]);
    expect(parseComponentFacts(`<script>${src}</script>`, 'C.svelte').browserGlobalRefs).toEqual([]);
  });
  it('still flags a call behind a negated typeof against a non-undefined type', () => {
    const src = "const bad = typeof matchMedia !== 'function' && matchMedia('(x)').matches;";
    expect(refs(src).map((r) => r.name)).toEqual(['matchMedia']);
  });
  it('does not read a typeof test on navigator or sessionStorage as a browser guard', () => {
    const src = [
      "export const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';",
      "if (typeof sessionStorage === 'object') sessionStorage.getItem('k');",
      "const hasNav = typeof navigator !== 'undefined';",
      'if (hasNav) window.scrollTo(0, 0);',
      "const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('k') : null;"
    ].join('\n');
    expect(refs(src).map((r) => [r.name, r.line])).toEqual([
      ['navigator', 1],
      ['sessionStorage', 2],
      ['window', 4]
    ]);
    expect(
      parseComponentFacts(`<script>${src}</script>`, 'C.svelte').browserGlobalRefs?.map((r) => [r.name, r.context])
    ).toEqual([
      ['navigator', 'instance'],
      ['sessionStorage', 'instance'],
      ['window', 'instance']
    ]);
  });
  it('does not flag reads inside functions, onMount, or $effect', () => {
    const src = [
      "import { onMount } from 'svelte';",
      'export function width() {',
      '  return window.innerWidth;',
      '}',
      'onMount(() => document.title);',
      '$effect(() => {',
      '  localStorage.setItem("a", "b");',
      '});'
    ].join('\n');
    expect(refs(src)).toEqual([]);
  });
  it('splits module vs instance contexts in .svelte files', () => {
    const src = [
      '<script module>',
      'const w = window.innerWidth;',
      '</script>',
      '<script>',
      "  const stored = localStorage.getItem('k');",
      '</script>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').browserGlobalRefs).toEqual([
      { name: 'window', line: 2, context: 'module' },
      { name: 'localStorage', line: 5, context: 'instance' }
    ]);
  });
  it('treats instance-script imports as bound in the module script (the compiler hoists them)', () => {
    const src = [
      '<script module>',
      'const plugins = [alert()];',
      'const d = document.title;',
      '</script>',
      '<script>',
      "  import alert from 'some-lib/alert';",
      '  const document = {};',
      '</script>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').browserGlobalRefs).toEqual([
      { name: 'document', line: 3, context: 'module' }
    ]);
  });
  it("shares the module script's guard and bindings with the instance scan", () => {
    const src = [
      '<script module>',
      "import { browser } from '$app/environment';",
      'const document = makeDoc();',
      '</script>',
      '<script>',
      '  if (browser) {',
      '    window.scrollTo(0, 0);',
      '  }',
      "  document.write('x');",
      '</script>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').browserGlobalRefs).toEqual([]);
  });
  it("does not flag a name a legacy component's `$:` assignment declares", () => {
    const src =
      '<script>\n  export let state;\n  $: history = state.history;\n  $: last = history.at(-1);\n  $: title = document.title;\n</script>';
    expect(parseComponentFacts(src, 'C.svelte').browserGlobalRefs).toEqual([
      { name: 'document', line: 5, context: 'instance' }
    ]);
  });
  it('does not flag a name a top-level snippet declares, in either script', () => {
    const src = [
      '<script module>',
      '  const exported = history;',
      '</script>',
      '<script>',
      "  const parts = [{ label: 'past', body: history }];",
      '  const title = document.title;',
      '</script>',
      '{#snippet history()}<p>x</p>{/snippet}'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').browserGlobalRefs).toEqual([
      { name: 'document', line: 6, context: 'instance' }
    ]);
    const instanceOnly =
      '<script>\n  const parts = [{ body: history }];\n</script>\n{#snippet history()}<p>x</p>{/snippet}';
    expect(parseComponentFacts(instanceOnly, 'C.svelte').browserGlobalRefs).toEqual([]);
  });
  const withSnippets = (snippets: string) =>
    [
      '<script module lang="ts">',
      '  const exported = history;',
      '</script>',
      '<script lang="ts">',
      "  import { fmt, count } from './lib.js';",
      '  let value = $state(0);',
      '</script>',
      snippets
    ].join('\n');
  it('flags a module-script read of a top-level snippet that reads instance state, directly, through another snippet, or in an event handler', () => {
    const moduleRef = [{ name: 'history', line: 2, context: 'module' }];
    for (const snippets of [
      '{#snippet history()}{value}{/snippet}',
      '{#snippet history()}{@render inner()}{/snippet}\n{#snippet inner()}{value}{/snippet}',
      '{#snippet history()}{$count}{/snippet}',
      '{#snippet history(x = value)}{x}{/snippet}',
      '{#snippet history()}{(value as number)}{/snippet}',
      '{#snippet history()}{#snippet inner()}x{/snippet}<button onclick={() => value++}>{@render inner()}</button>{/snippet}',
      '{#snippet history()}<button onclick={() => value++}>x</button>{/snippet}',
      '{#snippet history()}{#if fmt}{#snippet value()}x{/snippet}{/if}{value}{/snippet}',
      '{#snippet history()}<button onclick={() => (<number>value)}>x</button>{/snippet}'
    ])
      expect(parseComponentFacts(withSnippets(snippets), 'C.svelte').browserGlobalRefs).toEqual(moduleRef);
  });
  it('reads a top-level snippet as a module binding when it reads only imports, its own parameters and snippets, member names, types, or runes', () => {
    for (const snippets of [
      '{#snippet history(value)}{fmt(value)}{/snippet}',
      '{#snippet history(o)}{o.value}{fmt({ value: 1 })}{/snippet}',
      '{#snippet inner()}<p>x</p>{/snippet}\n{#snippet history()}{@render inner()}{/snippet}',
      '{#snippet history(x: typeof value)}{1 as typeof value}{x}{/snippet}',
      '{#snippet history()}{#snippet value()}x{/snippet}{@render value()}{/snippet}',
      '{#snippet history()}<button onclick={() => { let n = $state(0); n += 1; }}>x</button>{/snippet}',
      '{#snippet history()}<button onclick={() => (<typeof value>1)}>x</button>{/snippet}'
    ])
      expect(parseComponentFacts(withSnippets(snippets), 'C.svelte').browserGlobalRefs).toEqual([]);
  });
  it('reads a rune-named $ reference in a top-level snippet as a store when a top-level binding of that name is not rune-initialized', () => {
    const component = (script: string, snippet: string) =>
      [
        '<script module lang="ts">',
        '  const exported = history;',
        '</script>',
        '<script lang="ts">',
        script,
        '</script>',
        snippet
      ].join('\n');
    const handler = (rune: string) =>
      `{#snippet history()}<button onclick={() => { const n = ${rune}; }}>x</button>{/snippet}`;
    const moduleRef = [{ name: 'history', line: 2, context: 'module' }];
    for (const [script, snippet] of [
      ["  import { state } from './store.js';", '{#snippet history()}{$state}{/snippet}'],
      ["  import { state } from './store.js';", handler('$state(0)')],
      ['  let { state } = $props();', handler('$state(0)')],
      ['  let { state } = $props() as { state: number };', handler('$state(0)')],
      ['  let state = 0 as number;', handler('$state(0)')],
      ["  import { derived } from './store.js';", handler('$derived(1)')],
      ["  import { writable } from 'svelte/store';\n  import { derived } from './store.js';", handler('$derived(1)')]
    ] as const)
      expect(parseComponentFacts(component(script, snippet), 'C.svelte').browserGlobalRefs).toEqual(moduleRef);
    const moduleImport = [
      '<script module>',
      "  import { state } from './store.js';",
      '  const exported = history;',
      '</script>',
      '{#snippet history()}{$state}{/snippet}'
    ].join('\n');
    expect(parseComponentFacts(moduleImport, 'C.svelte').browserGlobalRefs).toEqual([
      { name: 'history', line: 3, context: 'module' }
    ]);
    for (const [script, snippet] of [
      ['  let state = $state.raw(0);', handler('$state(0)')],
      ['  let state = $state.raw(0) as number;', handler('$state(0)')],
      ['  let state = $state.raw(0) as unknown as number;', handler('$state(0)')],
      ['  let state = $state.raw(0) satisfies number;', handler('$state(0)')],
      ['  let state = $state.raw(0)!;', handler('$state(0)')],
      ['  let state = <number>$state.raw(0);', handler('$state(0)')],
      ["  import { derived } from 'svelte/store';", handler('$derived(1)')]
    ] as const)
      expect(parseComponentFacts(component(script, snippet), 'C.svelte').browserGlobalRefs).toEqual([]);
  });
  it('still flags a name that no top-level snippet declares', () => {
    const src = [
      '<script>',
      '  const parts = [{ body: history }];',
      '</script>',
      '{history}',
      '{#if open}{#snippet history()}<p>x</p>{/snippet}{@render history()}{/if}'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').browserGlobalRefs).toEqual([
      { name: 'history', line: 2, context: 'instance' }
    ]);
  });
  it('does not flag a shadowed name in a top-level block', () => {
    const src = '{\n  const window = fake();\n  window.open();\n}';
    expect(refs(src)).toEqual([]);
  });
  it('never flags TS type-position typeof or type annotations', () => {
    expect(refs('type W = typeof window;\nexport type { W };')).toEqual([]);
    expect(refs('interface Foo {\n  d: typeof document;\n}\nexport const x: Foo | null = null;')).toEqual([]);
    expect(refs('const m = new Map<string, typeof localStorage>();')).toEqual([]);
  });
  it('still scans the runtime expression inside as/satisfies wrappers', () => {
    expect(refs('const w = window.innerWidth as number;')).toEqual([{ name: 'window', line: 1, context: 'module' }]);
    expect(refs('const x = foo as typeof window;')).toEqual([]);
  });
  it('recognises a derived guard binding (one level)', () => {
    const src = [
      "import { browser } from '$app/environment';",
      'const canUse = browser && !!window.matchMedia;',
      'if (canUse) {',
      '  window.scrollTo(0, 0);',
      '}'
    ].join('\n');
    expect(refs(src)).toEqual([]);
  });
  it('recognises a <script module>-derived guard used in the instance script', () => {
    const src = [
      '<script module>',
      "import { browser } from '$app/environment';",
      'export const canUse = browser;',
      '</script>',
      '<script>',
      '  if (canUse) {',
      '    window.scrollTo(0, 0);',
      '  }',
      '</script>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').browserGlobalRefs).toEqual([]);
  });
});

describe('constableStates — directive escapes', () => {
  const constable = (src: string) => parseComponentFacts(src, 'A.svelte').constableStates;

  it('does not report $state handed to a use: directive', () => {
    const src = `<script>\nlet obj = $state({});\n</script>\n<div use:draggable={obj}>x</div>`;
    expect(constable(src)).toEqual([]);
  });

  it('does not report $state handed to a transition: directive', () => {
    const src = `<script>\nlet params = $state({ duration: 200 });\n</script>\n<div transition:fly={params}>x</div>`;
    expect(constable(src)).toEqual([]);
  });

  it('still reports untouched $state, including next to unrelated directives', () => {
    const src = `<script>\nlet obj = $state({});\nlet other = $state({});\n</script>\n<div use:draggable={other}>x</div>`;
    expect(constable(src)).toEqual([{ name: 'obj', line: 2 }]);
  });
});

describe('constableStates — returned $state', () => {
  const constable = (src: string) => parseComponentFacts(src, 'A.svelte').constableStates;

  it('does not report $state a function returns to its caller', () => {
    const src = `<script>\nfunction make(row) {\n  const live = $state(row);\n  return live;\n}\nlet job = $derived(make(data));\n</script>\n<button onclick={() => (job.x = 1)}>x</button>`;
    expect(constable(src)).toEqual([]);
  });

  it('still reports $state an arrow body only reads', () => {
    const src = `<script>\nimport { untrack } from 'svelte';\nlet obj = $state({});\nconst snap = untrack(() => obj);\n</script>\n{snap}`;
    expect(constable(src)).toEqual([{ name: 'obj', line: 3 }]);
  });
});

describe('constableStates — {@const} shadowing', () => {
  const constable = (src: string) => parseComponentFacts(src, 'A.svelte').constableStates;

  it('does not attribute a write to an {@const} alias to a same-named untouched $state', () => {
    const src = `<script>\nlet obj = $state({});\n</script>\n{#each list as g}{@const obj = g.o}<button onclick={() => {\n  obj.x = 1;\n}}>x</button>{/each}`;
    expect(constable(src)).toEqual([{ name: 'obj', line: 2 }]);
  });

  it('does not attribute a reassignment of a {let} declaration tag to a same-named untouched $state', () => {
    const src = `<script>\nlet obj = $state({});\n</script>\n{#each list as g}{let obj = g.o}<button onclick={() => {\n  obj = g.p;\n}}>x</button>{/each}`;
    expect(constable(src)).toEqual([{ name: 'obj', line: 2 }]);
  });
});

describe('constableStates — template bindings handed out', () => {
  const constable = (src: string) => parseComponentFacts(src, 'A.svelte').constableStates;
  const doc = (body: string, markup: string) => `<script>\n${body}\n</script>\n${markup}`;

  it('reports a $state whose name is only handed out as an {#each} item, an {#await} value, a snippet parameter or an arrow function parameter', () => {
    const body = 'let s = $state([{ n: 0 }]);\nlet xs = [{ n: 0 }];';
    for (const markup of [
      '{#each xs as s}<Child item={s} />{/each}',
      '{#each xs as s}<input bind:value={s.n} />{/each}',
      '{#each xs as s}<div use:act={s}></div>{/each}',
      '{#snippet row(s)}<Child item={s} />{/snippet}{@render row(xs[0])}',
      '{#await p then s}<Child item={s} />{/await}',
      '{#await p}<i>x</i>{:catch s}<Child item={s} />{/await}',
      '<Child fn={(s) => s} />'
    ])
      expect(constable(doc(body, markup)), markup).toEqual([{ name: 's', line: 2 }]);
  });

  it('reports a $state whose script alias name is only handed out as an {#each} item', () => {
    const body = 'let s = $state([{ n: 0 }]);\nlet xs = [{ n: 0 }];\nconst d = s[0];';
    expect(constable(doc(body, '{#each xs as d}<Child item={d} />{/each}'))).toEqual([{ name: 's', line: 2 }]);
  });

  it('counts the $state handed out in an attribute of a component whose let: binds the same name', () => {
    expect(constable(doc('let s = $state({});', '<Child item={s} let:s>{s}</Child>'))).toEqual([]);
  });

  it("counts the $state handed out in a named slot, which a component's own let: does not reach", () => {
    for (const markup of [
      '<Slots let:s><div slot="other"><Child item={s} /></div></Slots>',
      '<Slots let:s><div slot="other" use:act={s}></div></Slots>',
      '<Slots let:s><input slot="other" bind:value={s.n} /></Slots>'
    ])
      expect(constable(doc('let s = $state({ n: 0 });', markup)), markup).toEqual([]);
  });

  it("counts a write to the $state in a named slot, which a component's own let: and {@const} do not reach", () => {
    for (const markup of [
      '<Slots let:s><button slot="other" onclick={() => s.n++}>{s.n}</button></Slots>',
      '<Slots let:s><svelte:fragment slot="other"><button onclick={() => (s.n = 1)}>x</button></svelte:fragment></Slots>',
      '<Slots>{@const s = { n: 1 }}{s.n}<button slot="other" onclick={() => s.n++}>x</button></Slots>',
      '<Slots>{@const s = { n: 1 }}{s.n}<div slot="other"><Child item={s} /></div></Slots>',
      '<Slots let:s item={s} />'
    ])
      expect(constable(doc('let s = $state({ n: 0 });', markup)), markup).toEqual([]);
  });

  it('reports a $state whose name is bound where it is written: in the default slot, by the let: of a component that is itself in a named slot, or on the slotted element', () => {
    for (const markup of [
      '<Slots let:s><button onclick={() => s.n++}>x</button></Slots>',
      '<Slots let:s><button slot="default" onclick={() => s.n++}>x</button></Slots>',
      '<Slots><button slot="a" let:s onclick={() => s.n++}>x</button></Slots>',
      '<Slots><Inner slot="a" let:s item={s} /></Slots>',
      '<Slots><Inner slot="a" let:s><button slot="b" onclick={() => s.n++}>x</button></Inner></Slots>'
    ])
      expect(constable(doc('let s = $state({ n: 0 });', markup)), markup).toEqual([{ name: 's', line: 2 }]);
  });

  it("reports a $state whose name a component's let:, a named slot's own let: or a component's {@const} binds where it is handed out", () => {
    for (const markup of [
      '<Slots let:s><Child item={s} /></Slots>',
      '<Slots><div slot="other" let:s><Child item={s} /></div></Slots>',
      '<Slots let:x>{@const s = x.s}<Child item={s} /></Slots>'
    ])
      expect(constable(doc('let s = $state({ n: 0 });', markup)), markup).toEqual([{ name: 's', line: 2 }]);
  });

  it('reports a $state whose {#each} item is handed only to a directive', () => {
    for (const markup of [
      '{#each s as s}<div use:act={s}></div>{/each}',
      '{#each s as item}<div use:act={item}></div>{/each}'
    ])
      expect(constable(doc('let s = $state([{ n: 0 }]);', markup)), markup).toEqual([{ name: 's', line: 2 }]);
  });

  it('counts the $state handed out in an {#each} fallback or an {#await} branch that does not bind its name', () => {
    const body = 'let s = $state({ n: 0 });\nlet xs = [];';
    for (const markup of [
      '{#each xs as s}<i>x</i>{:else}<Child item={s} />{/each}',
      '{#each xs as s}<i>x</i>{:else}<input bind:value={s.n} />{/each}',
      '{#each xs as s}<i>x</i>{:else}<div use:act={s}></div>{/each}',
      '{#await p}<Child item={s} />{:then s}<i>{s}</i>{/await}',
      '{#await p then s}<i>{s}</i>{:catch e}<Child item={s} />{/await}',
      '{#await p then v}<Child item={s} />{:catch s}<i>{s}</i>{/await}'
    ])
      expect(constable(doc(body, markup)), markup).toEqual([]);
  });

  it('reports a $state whose part only a nested {#each} over an item member hands out', () => {
    const body = 'let s = $state([{ kids: [{ n: 0 }] }]);';
    for (const markup of [
      '{#each s as item}{#each item.kids as item}<Child {item} />{/each}{/each}',
      '{#each s as item}{#each item.kids as kid}<Child {kid} />{/each}{/each}'
    ])
      expect(constable(doc(body, markup)), markup).toEqual([{ name: 's', line: 2 }]);
  });
});

describe('parseComponentFacts — runes behind TS casts (as/satisfies/!)', () => {
  it('recognizes $state behind an as-cast (constableStates)', () => {
    const src = '<script lang="ts">let count = $state(0) as number;</script><p>{count}</p>';
    expect(parseComponentFacts(src, 'C.svelte').constableStates).toEqual([{ name: 'count', line: 1 }]);
  });

  it('recognizes $derived behind a satisfies-cast as reactive (not mountOnly)', () => {
    const src =
      '<script lang="ts">let count = $state(0); let d = $derived(count * 2) satisfies number; $effect(() => { console.log(d); });</script>';
    const facts = parseComponentFacts(src, 'C.svelte');
    expect(facts.effects[0]!.mountOnly).toBe(false);
  });

  it('recognizes $props() behind an as-cast (propCount and prop names)', () => {
    const src =
      '<script lang="ts">let { a, b } = $props() as { a: string; b: string };</script>{a}{b}<button onclick={() => (a.x = 1)}>x</button>';
    const facts = parseComponentFacts(src, 'C.svelte');
    expect(facts.propCount).toBe(2);
    expect(facts.mutatedProps.map((m) => m.name)).toEqual(['a']);
  });

  it('recognizes a plain-$state as-cast as a rawable candidate, same as the uncast form', () => {
    const src =
      '<script lang="ts">let big = $state({ x: 1 }) as Record<string, number>;\nfunction refresh(next: Record<string, number>) {\n  big = next;\n}</script>';
    expect(parseComponentFacts(src, 'C.svelte').rawableStates).toEqual([{ name: 'big', line: 1 }]);
  });

  it('keeps a same-named local $state in an {#each} handler from tainting the iterated list', () => {
    const src =
      '<script>let items = $state([{ x: 0 }]);\nfunction reset() {\n  items = [];\n}</script>' +
      '{#each items as item}<button onclick={() => { let item = $state({ x: 0 }); item.x = 1; }}>{item.x}</button>{/each}';
    expect(parseComponentFacts(src, 'C.svelte').rawableStates).toEqual([{ name: 'items', line: 1 }]);
  });

  it('recognizes a non-null-asserted $state module declaration (moduleStateDecls)', () => {
    const src = 'export const user = $state({ name: "" })!;';
    expect(parseComponentFacts(src, 'src/lib/store.svelte.ts').moduleStateDecls).toEqual([{ name: 'user', line: 1 }]);
  });
});

describe('parseComponentFacts — argument-less $state() (issue #424)', () => {
  it('parses a component with a bind:this-only $state() alongside other state, yielding normal facts', () => {
    const src = [
      '<script>',
      '  let el = $state();',
      '  let count = $state(0);',
      '  let doubled = $state(0);',
      '  $effect(() => {',
      '    doubled = count * 2;',
      '  });',
      '</script>',
      '',
      '<div bind:this={el}>{doubled}</div>'
    ].join('\n');
    const facts = parseComponentFacts(src, 'C.svelte');
    expect(facts.loc).toBe(10);
    expect(facts.effects).toEqual([{ line: 5, assignsOnlyState: true, mountOnly: false }]);
    // `count` is read-only (correctness/unmutated-state); `el`/`doubled` are excluded
    // (bound via bind:this, written in the effect). rawableStates/nonreactiveBuiltinStates
    // pin the two scans that read a $state() call's argument.
    expect(facts.constableStates).toEqual([{ name: 'count', line: 3 }]);
    expect(facts.rawableStates).toEqual([]);
    expect(facts.nonreactiveBuiltinStates).toEqual([]);
  });

  it('parses a typed argument-less $state<T>() declaration, yielding normal facts', () => {
    const src = [
      '<script lang="ts">',
      '  let el: HTMLDialogElement | undefined = $state<HTMLDialogElement>();',
      '  let count = $state(0);',
      '</script>',
      '<dialog bind:this={el}>{count}</dialog>'
    ].join('\n');
    const facts = parseComponentFacts(src, 'C.svelte');
    expect(facts.loc).toBe(5);
    expect(facts.constableStates).toEqual([{ name: 'count', line: 3 }]);
  });

  it('parses a .svelte.ts runes module with an argument-less $state() (already worked before the fix)', () => {
    const src = 'export const el = $state();';
    expect(parseComponentFacts(src, 'src/lib/store.svelte.ts').moduleStateDecls).toEqual([{ name: 'el', line: 1 }]);
  });
});

describe('parseComponentFacts — type-only imports in importSpans', () => {
  const spans = (src: string) => parseComponentFacts(src, 'src/routes/a/+page.svelte').importSpans;

  it('marks a declaration-level type import', () => {
    expect(spans(`<script lang="ts">import type P from './+page.svelte';</script>`)).toEqual([
      { source: './+page.svelte', line: 1, type: true }
    ]);
  });

  it('marks a declaration whose every specifier is inline-typed', () => {
    expect(spans(`<script lang="ts">import { type A, type B } from './x.js';</script>`)).toEqual([
      { source: './x.js', line: 1, type: true }
    ]);
  });

  it('leaves a value import unmarked', () => {
    expect(spans(`<script>import X from './X.svelte';</script>`)).toEqual([{ source: './X.svelte', line: 1 }]);
  });

  it('leaves a mixed value/type declaration unmarked', () => {
    expect(spans(`<script lang="ts">import X, { type A } from './X.svelte';</script>`)).toEqual([
      { source: './X.svelte', line: 1 }
    ]);
  });

  it('marks a value import that binds only named exports', () => {
    expect(spans(`<script>import { a, b as c } from './+layout.svelte';</script>`)).toEqual([
      { source: './+layout.svelte', line: 1, named: true }
    ]);
  });

  it('leaves a default, `default as`, or namespace import unmarked as named', () => {
    for (const clause of ['L, { a }', '{ default as L }', "{ 'default' as L }", '* as L']) {
      expect(spans(`<script>import ${clause} from './+layout.svelte';</script>`), clause).toEqual([
        { source: './+layout.svelte', line: 1 }
      ]);
    }
  });

  it('leaves a side-effect import unmarked', () => {
    // No specifiers at all is NOT a type import — the module is loaded for its side effects.
    expect(spans(`<script>import './setup.js';</script>`)).toEqual([{ source: './setup.js', line: 1 }]);
  });
});

describe('parseComponentFacts — links inside comments', () => {
  const links = (src: string) => parseComponentFacts(src, 'src/lib/A/A.svelte').commentLinks;

  it('finds a link in a markup comment', () => {
    expect(links(`<!-- see [guide](https://x.test/a/b) -->\n<p>hi</p>`)).toEqual([
      { url: 'https://x.test/a/b', line: 1 }
    ]);
  });

  it('finds a link in a markup comment spanning lines', () => {
    const src = ['<!--', '  see [guide](https://x.test/a/b)', '-->'].join('\n');
    expect(links(src)).toEqual([{ url: 'https://x.test/a/b', line: 2 }]);
  });

  it('finds a link in a script line comment', () => {
    expect(links(`<script>\n  // see [guide](https://x.test/a/b)\n</script>`)).toEqual([
      { url: 'https://x.test/a/b', line: 2 }
    ]);
  });

  it('ignores a link in rendered markup', () => {
    // Not a reference to a repository path — it is content.
    expect(links(`<p>see [guide](https://x.test/a/b)</p>`)).toEqual([]);
  });

  it('is not fooled by the // inside a URL', () => {
    // A scan that treated `//` as a comment opener would read the rest of this line as a comment.
    expect(links(`<script>\n  const u = 'https://x.test/[a](b)';\n</script>`)).toEqual([]);
  });

  it('ignores a trailing // comment on a line of code', () => {
    // Documented as not reported: `//` opens a comment only at the start of a line, which is what keeps
    // the scan off the `//` in a URL.
    expect(links(`<script>\n  const x = 1; // see [guide](https://x.test/a/b)\n</script>`)).toEqual([]);
  });

  it('ignores a link inside a block or JSDoc comment', () => {
    // Documented as not reported: only the markup form and a line-leading `//` are scanned.
    expect(links(`<script>\n  /** see [guide](https://x.test/a/b) */\n</script>`)).toEqual([]);
    expect(links(`<script>\n  /* see [guide](https://x.test/a/b) */\n</script>`)).toEqual([]);
  });

  it('finds every link on one line', () => {
    expect(links(`<!-- [a](https://x.test/1) and [b](https://x.test/2) -->`)).toEqual([
      { url: 'https://x.test/1', line: 1 },
      { url: 'https://x.test/2', line: 1 }
    ]);
  });

  it('records nothing for a component with no comments', () => {
    expect(links(`<p>hi</p>`)).toEqual([]);
  });

  it('does not leak comment state from a <!-- inside a script string literal', () => {
    // Without script-block tracking, `open` stays true past `</script>` and the markup
    // link below is misread as comment text.
    const src = ['<script>', "  const s = '<!-- x';", '</script>', '<p>see [guide](https://x.test/a/b)</p>'].join('\n');
    expect(links(src)).toEqual([]);
  });

  it('does not treat a markup line beginning with // as a comment', () => {
    // `//` only opens a comment inside a <script> block; in markup it is content.
    const src = ['<p>', '// see [guide](https://x.test/a/b)', '</p>'].join('\n');
    expect(links(src)).toEqual([]);
  });

  it('does not open a script block from a commented-out <script> tag', () => {
    // The tag never gets a matching `</script>`, so opening a block there would stay open and skip
    // every comment in the rest of the file — the link on the tag's own line included.
    const src = ['<!-- <script> [a](https://x.test/1) -->', '<!-- [b](https://x.test/2) -->', '<p>hi</p>'].join('\n');
    expect(links(src)).toEqual([
      { url: 'https://x.test/1', line: 1 },
      { url: 'https://x.test/2', line: 2 }
    ]);
  });

  it('does not open a style block from a commented-out <style> tag', () => {
    const src = ['<!-- <style> [a](https://x.test/1) -->', '<!-- [b](https://x.test/2) -->'].join('\n');
    expect(links(src)).toEqual([
      { url: 'https://x.test/1', line: 1 },
      { url: 'https://x.test/2', line: 2 }
    ]);
  });

  it('still tracks a real script block opened on a line that also holds a comment', () => {
    // The tag sits in the markup outside the comment, so it opens the block as usual.
    const src = [
      '<!-- [a](https://x.test/1) --><script>',
      "  const s = '<!-- x';",
      '</script>',
      '<p>[b](https://x.test/2)</p>'
    ].join('\n');
    expect(links(src)).toEqual([{ url: 'https://x.test/1', line: 1 }]);
  });

  it('finds a link in a runes module (.svelte.ts) comment', () => {
    // Exercises the parseModuleFacts wiring, not parseComponentFacts's .svelte path.
    const facts = parseComponentFacts(
      '// see [guide](https://x.test/a/b)\nlet c = $state(0);',
      'src/lib/store.svelte.ts'
    );
    expect(facts.commentLinks).toEqual([{ url: 'https://x.test/a/b', line: 1 }]);
  });
});

describe('parseComponentFacts — ariaElements (a11y ARIA rules)', () => {
  it('records an input list attribute as hasList', () => {
    const c = parseComponentFacts('<input list="opts" role="combobox" /><input role="combobox" />', 'C.svelte');
    expect(c.ariaElements!.map((e) => e.hasList ?? false)).toEqual([true, false]);
  });

  it('records whether a <select> is a native combobox or listbox, and nothing when size is dynamic', () => {
    const src = [
      '<select role="combobox"></select>',
      '<select multiple role="combobox"></select>',
      '<select size="1" role="combobox"></select>',
      '<select size="4" role="combobox"></select>',
      '<select size={n} role="combobox"></select>'
    ].join('\n');
    const c = parseComponentFacts(src, 'C.svelte');
    expect(c.ariaElements!.map((e) => e.selectKind ?? null)).toEqual([
      'combobox',
      'listbox',
      'combobox',
      'listbox',
      null
    ]);
  });
  it('collects literal role and aria attributes with lines', () => {
    const c = parseComponentFacts('<div role="button" aria-label="Close"></div>', 'C.svelte');
    expect(c.ariaElements).toEqual([
      {
        tag: 'div',
        line: 1,
        role: { literal: 'button' },
        aria: [{ name: 'aria-label', literal: 'Close', line: 1 }]
      }
    ]);
  });
  it('marks expression values as expression, not literal', () => {
    const c = parseComponentFacts('<div role={r} aria-hidden={h}></div>', 'C.svelte');
    expect(c.ariaElements![0]!.role).toEqual({ expression: true });
    expect(c.ariaElements![0]!.aria[0]).toMatchObject({ name: 'aria-hidden', expression: true });
  });
  it('skips elements with neither role nor aria-*', () => {
    const c = parseComponentFacts('<div class="x"></div>', 'C.svelte');
    expect(c.ariaElements ?? []).toEqual([]);
  });
  it('captures a lowercased input type on <input>', () => {
    const c = parseComponentFacts('<input type="CHECKBOX" role="switch" />', 'C.svelte');
    expect(c.ariaElements![0]!.inputType).toBe('checkbox');
  });
  it('lowercases a mixed-case tag, including for the input/select special-casing', () => {
    // Svelte accepts `<dIv>`/`<inPUT>` as ordinary HTML elements; the tag must be normalized like
    // attribute names are, or spec lookups keyed by lowercase tag (role-candidates) and the
    // input/select branches below silently miss it.
    expect(parseComponentFacts('<dIv aria-label="x"></dIv>', 'C.svelte').ariaElements![0]!.tag).toBe('div');
    // A leading capital makes Svelte treat the tag as a component, not an element — the mixed case
    // has to start lowercase, and a void element without a closing tag needs the `/>` form.
    const input = parseComponentFacts('<inPUT aria-label="x" type="TEXT" />', 'C.svelte').ariaElements![0]!;
    expect(input.tag).toBe('input');
    expect(input.inputType).toBe('text');
    const select = parseComponentFacts('<sElect multiple aria-label="x"></sElect>', 'C.svelte').ariaElements![0]!;
    expect(select.tag).toBe('select');
    expect(select.selectKind).toBe('listbox');
  });
  it('marks hasSpread when the element carries a spread attribute, but still collects it', () => {
    const c = parseComponentFacts('<div role="checkbox" {...attrs}></div>', 'C.svelte');
    expect(c.ariaElements).toEqual([{ tag: 'div', line: 1, role: { literal: 'checkbox' }, hasSpread: true, aria: [] }]);
  });
});

describe('parseComponentFacts — interactiveNestings (a11y/interactive-nesting)', () => {
  it('does not treat a gridcell or an ARIA 1.1 combobox as a container', () => {
    // A gridcell holding a button is the documented grid pattern, and the 1.1 combobox wraps its
    // own input — neither suppresses its descendants, which is what a nesting container means.
    const src = ['<div role="gridcell"><button>Edit</button></div>', '<div role="combobox"><input /></div>'].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').interactiveNestings ?? []).toEqual([]);
  });
  it('carries the role that made an element a container', () => {
    // The role reported is the one a user agent resolves to, not the first token.
    expect(
      parseComponentFacts('<div role="future-role button"><button>x</button></div>', 'C.svelte').interactiveNestings
    ).toEqual([{ containerTag: 'div', containerRole: 'button', descendantTag: 'button', line: 1 }]);
    const c = parseComponentFacts('<div role="checkbox switch"><a href="/y">z</a></div>', 'C.svelte');
    expect(c.interactiveNestings).toEqual([
      { containerTag: 'div', containerRole: 'checkbox', descendantTag: 'a', line: 1 }
    ]);
    // A tag that is a container on its own carries no role — the message would read oddly.
    expect(parseComponentFacts('<a href="/x"><button>y</button></a>', 'C.svelte').interactiveNestings).toEqual([
      { containerTag: 'a', descendantTag: 'button', line: 1 }
    ]);
  });
  it('resolves a fallback list to its first concrete role', () => {
    // `future-role button` is a button: the unknown token is skipped, not applied.
    const c = parseComponentFacts('<div role="future-role button"><button>x</button></div>', 'C.svelte');
    expect(c.interactiveNestings).toHaveLength(1);
  });
  it('flags a button inside a link, at the descendant line', () => {
    const c = parseComponentFacts('<a href="/x">\n  <button>Go</button>\n</a>', 'C.svelte');
    expect(c.interactiveNestings).toEqual([{ containerTag: 'a', descendantTag: 'button', line: 2 }]);
  });
  it('ignores tabindex="-1" descendants and href-less <a>', () => {
    const c = parseComponentFacts('<a href="/x"><span tabindex="-1">x</span></a><a><button>y</button></a>', 'C.svelte');
    expect(c.interactiveNestings ?? []).toEqual([]);
  });
  it('still flags a natively interactive descendant carrying tabindex="-1" — it stays clickable', () => {
    const c = parseComponentFacts('<a href="/x"><button tabindex="-1">x</button></a>', 'C.svelte');
    expect(c.interactiveNestings).toEqual([{ containerTag: 'a', descendantTag: 'button', line: 1 }]);
  });
  it('ignores an expression-valued href — unknowable whether the anchor renders with one', () => {
    const c = parseComponentFacts('<a href={disabled ? undefined : url}><button>Go</button></a>', 'C.svelte');
    expect(c.interactiveNestings ?? []).toEqual([]);
  });
  it('ignores an expression-valued input type — unknowable whether it renders as hidden', () => {
    const c = parseComponentFacts('<button><input type={t} /></button>', 'C.svelte');
    expect(c.interactiveNestings ?? []).toEqual([]);
  });
  it('still flags an input with no type or a literal non-hidden type', () => {
    const c = parseComponentFacts('<button><input /></button>\n<button><input type="text" /></button>', 'C.svelte');
    expect(c.interactiveNestings).toEqual([
      { containerTag: 'button', descendantTag: 'input', line: 1 },
      { containerTag: 'button', descendantTag: 'input', line: 2 }
    ]);
  });
});

describe('parseComponentFacts — ariaHiddenFocusables (a11y/aria-hidden-focus)', () => {
  it('flags a focusable element inside an aria-hidden container, at the descendant line', () => {
    const c = parseComponentFacts('<div aria-hidden="true">\n  <button>Go</button>\n</div>', 'C.svelte');
    expect(c.ariaHiddenFocusables).toEqual([{ tag: 'button', containerTag: 'div', line: 2 }]);
  });
  it('flags an interactive element that itself carries aria-hidden="true"', () => {
    const c = parseComponentFacts('<button aria-hidden="true">x</button>', 'C.svelte');
    expect(c.ariaHiddenFocusables).toEqual([{ tag: 'button', line: 1 }]);
  });
  it('reaches focusables through intermediate non-interactive wrappers', () => {
    const c = parseComponentFacts('<div aria-hidden="true"><div><a href="/x">y</a></div></div>', 'C.svelte');
    expect(c.ariaHiddenFocusables).toEqual([{ tag: 'a', containerTag: 'div', line: 1 }]);
  });
  it('ignores an expression aria-hidden — a toggled value is unknowable', () => {
    const c = parseComponentFacts('<div aria-hidden={!open}><button>x</button></div>', 'C.svelte');
    expect(c.ariaHiddenFocusables ?? []).toEqual([]);
  });
  it('ignores aria-hidden="false" and non-focusable content', () => {
    const src = '<div aria-hidden="false"><button>x</button></div>\n<div aria-hidden="true"><span>y</span></div>';
    expect(parseComponentFacts(src, 'C.svelte').ariaHiddenFocusables ?? []).toEqual([]);
  });
  it('ignores a focusable removed from the tab order with tabindex="-1"', () => {
    const c = parseComponentFacts('<div aria-hidden="true"><button tabindex="-1">x</button></div>', 'C.svelte');
    expect(c.ariaHiddenFocusables ?? []).toEqual([]);
  });
  it('ignores an expression tabindex — it may resolve to -1', () => {
    const c = parseComponentFacts('<div aria-hidden="true"><button tabindex={i}>x</button></div>', 'C.svelte');
    expect(c.ariaHiddenFocusables ?? []).toEqual([]);
  });
  it('treats an invalid literal tabindex as absent — a native control stays focusable', () => {
    const src = '<div aria-hidden="true"><button tabindex="abc">x</button><div tabindex="abc">y</div></div>';
    expect(parseComponentFacts(src, 'C.svelte').ariaHiddenFocusables).toEqual([
      { tag: 'button', containerTag: 'div', line: 1 }
    ]);
  });
  it('ignores a disabled form control — it is not focusable', () => {
    const src = '<div aria-hidden="true"><button disabled>x</button><input disabled /></div>';
    expect(parseComponentFacts(src, 'C.svelte').ariaHiddenFocusables ?? []).toEqual([]);
  });
  it('ignores everything under inert — the subtree is unfocusable', () => {
    const src =
      '<div aria-hidden="true" inert><button>x</button></div>\n<div aria-hidden="true"><div inert><a href="/x">y</a></div></div>';
    expect(parseComponentFacts(src, 'C.svelte').ariaHiddenFocusables ?? []).toEqual([]);
  });
  it('ignores everything at or under hidden — the element does not render', () => {
    const src =
      '<button hidden aria-hidden="true">x</button>\n<div aria-hidden="true"><div hidden><button>y</button></div></div>';
    expect(parseComponentFacts(src, 'C.svelte').ariaHiddenFocusables ?? []).toEqual([]);
  });
  it('does not leak inert to siblings after the inert subtree closes', () => {
    const src = '<div><div inert></div><div aria-hidden="true"><button>x</button></div></div>';
    expect(parseComponentFacts(src, 'C.svelte').ariaHiddenFocusables).toEqual([
      { tag: 'button', containerTag: 'div', line: 1 }
    ]);
  });
  it('flags a tabindex-granted focusable and a case-insensitive literal', () => {
    const src = '<div aria-hidden="TRUE"><div tabindex="0">x</div></div>';
    expect(parseComponentFacts(src, 'C.svelte').ariaHiddenFocusables).toEqual([
      { tag: 'div', containerTag: 'div', line: 1 }
    ]);
  });
  it('attributes a nested container case to the nearest aria-hidden ancestor', () => {
    const src = '<section aria-hidden="true"><div aria-hidden="true"><button>x</button></div></section>';
    expect(parseComponentFacts(src, 'C.svelte').ariaHiddenFocusables).toEqual([
      { tag: 'button', containerTag: 'div', line: 1 }
    ]);
  });
  it('does not report a snippet declared inside an aria-hidden container', () => {
    const c = parseComponentFacts(
      '<div aria-hidden="true">{#snippet icon()}<button>i</button>{/snippet}</div>',
      'C.svelte'
    );
    expect(c.ariaHiddenFocusables ?? []).toEqual([]);
  });
});

describe('parseComponentFacts — {#snippet} bodies render at their {@render} site, not the declaration', () => {
  it('does not report a snippet declared inside an interactive container as nested', () => {
    const c = parseComponentFacts('<a href="/x">Go{#snippet icon()}<button>i</button>{/snippet}</a>', 'C.svelte');
    expect(c.interactiveNestings ?? []).toEqual([]);
  });
  it('does not let snippet text name the declaring button (the render site names its own host)', () => {
    const c = parseComponentFacts('<button>{#snippet label()}Save{/snippet}</button>', 'C.svelte');
    // The snippet's "Save" is not this button's content; with only the (unknowable-free)
    // snippet inside, the button is genuinely unnamed.
    expect(c.unnamedInteractive).toEqual([{ tag: 'button', line: 1 }]);
  });
  it('does not let a control declared in a snippet satisfy the wrapping label', () => {
    const c = parseComponentFacts('<label>Name{#snippet f()}<input />{/snippet}</label>', 'C.svelte');
    expect(c.unassociatedLabels).toEqual([{ line: 1 }]);
  });
});

describe('parseComponentFacts — a11y literal edge cases', () => {
  it('does not treat a blank tabindex as interactive', () => {
    const c = parseComponentFacts('<a href="/x"><div tabindex="">x</div></a>', 'C.svelte');
    expect(c.interactiveNestings ?? []).toEqual([]);
  });
  it("does not judge snippet bullet text against the declaration site's list context", () => {
    const c = parseComponentFacts('{#snippet s()}<p>- x</p>{/snippet}', 'C.svelte');
    expect(c.bulletTexts ?? []).toEqual([]);
  });
  it('flags a <time> whose text merely starts with P', () => {
    const c = parseComponentFacts('<time>Posted yesterday</time><time>P3D</time><time>PT5M</time>', 'C.svelte');
    expect(c.timesMissingDatetime).toEqual([{ line: 1, text: 'Posted yesterday' }]);
  });
});

describe('parseComponentFacts — unnamedInteractive (a11y/accessible-name)', () => {
  it('flags an empty button and an icon-only link without alt', () => {
    const c = parseComponentFacts('<button></button>\n<a href="/x"><img src="i.png" /></a>', 'C.svelte');
    expect(c.unnamedInteractive).toEqual([
      { tag: 'button', line: 1 },
      { tag: 'a', line: 2 }
    ]);
  });
  it('accepts text, aria-label (any form), title, img alt, input[type=image] alt, and skips unknowable content', () => {
    const src = [
      '<button>Save</button>',
      '<button aria-label={l}></button>',
      '<button title="t"></button>',
      '<a href="/x"><img src="i.png" alt="Home" /></a>',
      '<input type="image" alt="Search" />',
      '<button>{icon}</button>',
      '<button><Icon /></button>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').unnamedInteractive ?? []).toEqual([]);
  });
  it('accepts an expression alt, the two label routes, slots, custom elements, preprocessor tags and selectedcontent', () => {
    const src = [
      '<a href="/about"><img src="/l.png" alt={siteName} /></a>',
      '<input type="image" src="/s.png" alt={t} />',
      '<label>Delete <button></button></label>',
      '<label for="b">Save</label><button id="b"></button>',
      '<button><slot /></button>',
      '<a href="/x"><svelte:fragment /></a>',
      '<button><my-icon></my-icon></button>',
      '<a href="/s"><enhanced:img src="./s.png" alt="Survey" /></a>',
      '<select><button><selectedcontent></selectedcontent></button></select>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').unnamedInteractive ?? []).toEqual([]);
  });
  it('still flags a target that no label points at', () => {
    const c = parseComponentFacts('<label for="z">Z</label>\n<button id="b"></button>', 'C.svelte');
    expect(c.unnamedInteractive).toEqual([{ tag: 'button', line: 2 }]);
  });
  it('needs the label to contribute a name, and reaches only its first control', () => {
    // An empty label leaves the control unnamed, and an implicit association reaches one element.
    const src = [
      '<label for="b"></label><button id="b"></button>',
      '<label><button></button></label>',
      '<label>x<button></button><button></button></label>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').unnamedInteractive).toEqual([
      { tag: 'button', line: 1 },
      { tag: 'button', line: 2 },
      { tag: 'button', line: 3 }
    ]);
  });
});

describe('parseComponentFacts — unassociatedLabels (a11y/label-has-control)', () => {
  it('flags a label with neither for nor a labelable descendant', () => {
    expect(parseComponentFacts('<label>Name</label>', 'C.svelte').unassociatedLabels).toEqual([{ line: 1 }]);
  });
  it('accepts for=, a wrapped control, and skips unknowable children', () => {
    const src = ['<label for="n">Name</label>', '<label>Name <input /></label>', '<label><Field /></label>'].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').unassociatedLabels ?? []).toEqual([]);
  });
  it('skips a label with a spread attribute — it may supply for', () => {
    const c = parseComponentFacts('<label {...rest}>Email</label>', 'C.svelte');
    expect(c.unassociatedLabels ?? []).toEqual([]);
  });
  it('skips a label whose content is a slot or a custom element', () => {
    // A slot's content comes from the parent, and a hyphenated tag may be a form-associated
    // custom element — both are unknowable, not empty.
    const src = [
      '<label>Name<slot name="control" /></label>',
      '<label>Name<svelte:fragment /></label>',
      '<label>Name <my-input></my-input></label>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').unassociatedLabels ?? []).toEqual([]);
  });
});

describe('parseComponentFacts — ariaElements attribute casing', () => {
  it('applies the same normalisation to every collector that reads an element attribute', () => {
    // The fix is in the shared `findAttr`/`elementAttrs`, not in one collector: an uppercase
    // `ARIA-LABEL` used to produce a false `a11y/accessible-name` finding, and an uppercase `ROLE`
    // used to hide a nesting defect.
    expect(parseComponentFacts('<button ARIA-LABEL="Save"></button>', 'C.svelte').unnamedInteractive ?? []).toEqual([]);
    expect(parseComponentFacts('<div ROLE="button"><button>x</button></div>', 'C.svelte').interactiveNestings).toEqual([
      { containerTag: 'div', containerRole: 'button', descendantTag: 'button', line: 1 }
    ]);
    expect(
      parseComponentFacts('<time DATETIME="2026-08-14">last Tuesday</time>', 'C.svelte').timesMissingDatetime ?? []
    ).toEqual([]);
  });
  it('reads ARIA and ROLE case-insensitively and reports the lowercased name', () => {
    // HTML lowercases attribute names, and Svelte's compiler judges them lowercased — matching the
    // source casing let `ARIA-LABLE` past both this rule and the reader's eye.
    const c = parseComponentFacts('<div ARIA-LABLE="x" ROLE="bogus">y</div>', 'C.svelte');
    expect(c.ariaElements).toEqual([
      {
        tag: 'div',
        line: 1,
        role: { literal: 'bogus' },
        aria: [{ name: 'aria-lable', line: 1, literal: 'x' }]
      }
    ]);
  });
});

describe('parseComponentFacts — bulletTexts (a11y/use-list)', () => {
  it('skips text after an interpolation and text in verbatim elements', () => {
    // `{count} - results found` trims to `- results found`: a sentence tail, not a bullet.
    const src = [
      '<p>{count} - results found</p>',
      '<pre>- removed</pre>',
      '<code>* required</code>',
      '<kbd>- a</kbd>',
      '<samp>- b</samp>',
      '<textarea>- c</textarea>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').bulletTexts ?? []).toEqual([]);
  });
  it('keeps the br-separated bullets WCAG H48 names', () => {
    const c = parseComponentFacts('<p>Intro:<br />- one<br />- two</p>', 'C.svelte');
    expect(c.bulletTexts).toHaveLength(2);
  });
  it('flags text nodes starting with a bullet character', () => {
    const c = parseComponentFacts('<p>• one</p>\n<p>・ two</p>\n<p>- three</p>\n<p>* four</p>', 'C.svelte');
    expect(c.bulletTexts!.map((b) => b.char)).toEqual(['•', '・', '-', '*']);
  });
  it('ignores text inside li and bullet chars mid-text', () => {
    const c = parseComponentFacts('<ul><li>• fine</li></ul>\n<p>a - b</p>', 'C.svelte');
    expect(c.bulletTexts ?? []).toEqual([]);
  });
  it('needs two items — a lone bullet line is a dash, not a list (WCAG H48)', () => {
    expect(parseComponentFacts('<p>- note to self</p>', 'C.svelte').bulletTexts ?? []).toEqual([]);
    expect(parseComponentFacts('<div><p>- one</p><span>x</span></div>', 'C.svelte').bulletTexts ?? []).toEqual([]);
    // Two sibling paragraphs each opening with a bullet are a list; each item is reported once.
    expect(parseComponentFacts('<div><p>- one</p><p>- two</p></div>', 'C.svelte').bulletTexts).toHaveLength(2);
  });
  it('ends a sequence at meaningful content between items, but not at <br> or a comment', () => {
    expect(
      parseComponentFacts('<div><p>- one</p><span>x</span><p>- two</p></div>', 'C.svelte').bulletTexts ?? []
    ).toEqual([]);
    expect(parseComponentFacts('<div><p>- one</p>prose<p>- two</p></div>', 'C.svelte').bulletTexts ?? []).toEqual([]);
    expect(
      parseComponentFacts('<div><p>- one</p><!-- c --><br /><p>- two</p></div>', 'C.svelte').bulletTexts
    ).toHaveLength(2);
  });
  it('does not count an element that opens with a bullet right after an interpolation', () => {
    // `{count}` then `<p>- results</p>`: the paragraph is the tail of the sentence, as text would be.
    expect(
      parseComponentFacts('<div>{count}<p>- results</p><p>- more</p></div>', 'C.svelte').bulletTexts ?? []
    ).toEqual([]);
  });
});

describe('parseComponentFacts — selectsMissingPlaceholder (a11y/placeholder-label-option)', () => {
  it('flags <select required> whose first option is not a placeholder', () => {
    const c = parseComponentFacts('<select required><option value="a">A</option></select>', 'C.svelte');
    expect(c.selectsMissingPlaceholder).toEqual([{ line: 1 }]);
  });
  it('accepts a placeholder first option, and ignores multiple/size>1/non-required selects', () => {
    const src = [
      '<select required><option value="">Choose…</option><option value="a">A</option></select>',
      '<select required multiple><option value="a">A</option></select>',
      '<select required size="3"><option value="a">A</option></select>',
      '<select><option value="a">A</option></select>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').selectsMissingPlaceholder ?? []).toEqual([]);
  });
  it('reads the first option value from a literal expression', () => {
    const select = (value: string, required = 'required') =>
      parseComponentFacts(`<select ${required}><option value=${value}>Choose…</option></select>`, 'C.svelte')
        .selectsMissingPlaceholder ?? [];
    expect(select('{0}')).toEqual([{ line: 1 }]);
    expect(select("{'a'}")).toEqual([{ line: 1 }]);
    expect(select("{''}")).toEqual([]);
    expect(select('{v}')).toEqual([]);
    expect(select('{0}', 'required={0}')).toEqual([]);
    expect(select('{0}', "required={''}")).toEqual([]);
    expect(select('{0}', 'required={1}')).toEqual([{ line: 1 }]);
  });
  it('skips a select with a spread attribute — it may supply multiple/size', () => {
    const c = parseComponentFacts('<select required {...attrs}><option value="a">A</option></select>', 'C.svelte');
    expect(c.selectsMissingPlaceholder ?? []).toEqual([]);
  });
  it('skips a select whose first option carries a spread attribute — it may supply value', () => {
    const c = parseComponentFacts('<select required><option {...optAttrs}>A</option></select>', 'C.svelte');
    expect(c.selectsMissingPlaceholder ?? []).toEqual([]);
  });
});

describe('parseComponentFacts — timesMissingDatetime (a11y/require-datetime)', () => {
  it('rejects a machine-readable prefix followed by prose', () => {
    // The patterns are anchored: a value is machine-readable in full, or not at all.
    const src = ['<time>2026-08-14T14:30 invalid</time>', '<time>P3D invalid</time>'].join('\n');
    expect((parseComponentFacts(src, 'C.svelte').timesMissingDatetime ?? []).map((t) => t.line)).toEqual([1, 2]);
  });
  it('accepts a date-time with seconds and a time-zone offset', () => {
    const src = [
      '<time>2026-08-14T14:30:05.5</time>',
      '<time>2026-08-14T14:30Z</time>',
      '<time>2026-08-14T14:30+09:00</time>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').timesMissingDatetime ?? []).toEqual([]);
  });
  it('accepts the week, time-zone offset, alternative duration and 4+ digit year syntaxes', () => {
    const src = [
      '<time>2026-W33</time>',
      '<time>+09:00</time>',
      '<time>Z</time>',
      '<time>4h 18m 3s</time>',
      '<time>2w</time>',
      '<time>12026</time>'
    ].join('\n');
    expect(parseComponentFacts(src, 'C.svelte').timesMissingDatetime ?? []).toEqual([]);
  });
  it('flags <time> whose literal text is not machine-readable and lacks datetime', () => {
    const c = parseComponentFacts('<time>last Tuesday</time>', 'C.svelte');
    expect(c.timesMissingDatetime).toEqual([{ line: 1, text: 'last Tuesday' }]);
  });
  it('accepts a datetime attr, machine-readable text, or dynamic content', () => {
    const src = ['<time datetime="2026-08-14">last Tuesday</time>', '<time>2026-08-14</time>', '<time>{d}</time>'].join(
      '\n'
    );
    expect(parseComponentFacts(src, 'C.svelte').timesMissingDatetime ?? []).toEqual([]);
  });
  it('skips a <time> with a spread attribute — it may supply datetime', () => {
    const c = parseComponentFacts('<time {...attrs}>March 3</time>', 'C.svelte');
    expect(c.timesMissingDatetime ?? []).toEqual([]);
  });
});
