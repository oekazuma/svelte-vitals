import { describe, it, expect } from 'vitest';
import {
  correctnessEachKey,
  correctnessEffectAsDerived,
  correctnessEffectAsOnMount,
  correctnessUnmutatedState,
  correctnessPropMutation,
  correctnessOrphanEffect,
  correctnessOrphanLifecycle,
  correctnessServerBrowserGlobal,
  correctnessInstanceBrowserGlobal
} from '../src/internal.js';
import { defineConfig, defaultProject, type Result } from '../src/types.js';
import { emptyComponentFacts } from '../src/component.js';
import type { ComponentFacts } from '../src/component.js';
import type { KitModuleFacts } from '../src/kit-module.js';
import type { RuleContext } from '../src/rule.js';
import { parseComponentFacts } from '../src/component-parse.js';
import { parseKitModuleFacts } from '../src/kit-module-parse.js';

const config = defineConfig({});
const base = { heads: [], project: defaultProject, config };
const fails = (rs: Result[]) => rs.filter((r) => r.detection.presence === 'none' || r.detection.value === 'absent');
const ctx = (components: ComponentFacts[]): RuleContext => ({ components, ...base });
const comp = (over: Partial<ComponentFacts>): ComponentFacts => ({
  ...emptyComponentFacts('src/lib/C.svelte'),
  loc: 10,
  ...over
});

const kitFacts = (over: Partial<KitModuleFacts>): KitModuleFacts => ({
  file: 'src/routes/+page.ts',
  kind: 'universal',
  moduleStateReassignments: [],
  importedStateWrites: [],
  importedStateWritesOutsideHandlers: [],
  pendingServerStoreWrites: [],
  runesModuleImports: [],
  lifecycleCalls: [],
  browserGlobalRefs: [],
  basePathLinks: [],
  suppressions: [],
  ...over
});

describe('correctness/each-key keyed each block', () => {
  it('flags an unkeyed {#each}', async () => {
    const rs = await correctnessEachKey.check(ctx([comp({ eachBlocks: [{ hasKey: false, line: 3 }] })]));
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.category).toBe('correctness');
    expect(rs[0]!.route).toBe('src/lib/C.svelte');
    expect(rs[0]!.line).toBe(3);
  });
  it('passes a keyed {#each}', async () => {
    const rs = await correctnessEachKey.check(ctx([comp({ eachBlocks: [{ hasKey: true, line: 3 }] })]));
    expect(fails(rs)).toHaveLength(0);
    expect(rs).toHaveLength(1);
  });
  it('emits nothing for a component with no {#each}', async () => {
    expect(await correctnessEachKey.check(ctx([comp({})]))).toHaveLength(0);
  });
  it('emits nothing when the component channel is unset (rendered mode)', async () => {
    expect(await correctnessEachKey.check(base as RuleContext)).toHaveLength(0);
  });
});

describe('correctness/effect-as-derived effect used to derive state', () => {
  it('flags an $effect that only assigns state', async () => {
    const rs = await correctnessEffectAsDerived.check(
      ctx([comp({ effects: [{ line: 5, assignsOnlyState: true, mountOnly: false }] })])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.message).toContain('$derived');
  });
  it('passes an $effect that does real work', async () => {
    const rs = await correctnessEffectAsDerived.check(
      ctx([comp({ effects: [{ line: 5, assignsOnlyState: false, mountOnly: false }] })])
    );
    expect(fails(rs)).toHaveLength(0);
    expect(rs).toHaveLength(1);
  });
  it('emits nothing for a component with no $effect', async () => {
    expect(await correctnessEffectAsDerived.check(ctx([comp({})]))).toHaveLength(0);
  });
  it('passes the mount-signal pattern when suppressed via inline directive (issue #92)', async () => {
    const rs = await correctnessEffectAsDerived.check(
      ctx([
        comp({
          effects: [{ line: 5, assignsOnlyState: true, mountOnly: false }],
          suppressions: [{ line: 5, ruleIds: ['correctness/effect-as-derived'] }]
        })
      ])
    );
    expect(fails(rs)).toHaveLength(0);
  });
});

describe('correctness/effect-as-onmount effect used as onMount', () => {
  it('flags a mount-only $effect', async () => {
    const rs = await correctnessEffectAsOnMount.check(
      ctx([comp({ effects: [{ line: 4, assignsOnlyState: false, mountOnly: true }] })])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.category).toBe('correctness');
    expect(rs[0]!.message).toContain('onMount');
  });
  it('passes an $effect that reads reactive state', async () => {
    const rs = await correctnessEffectAsOnMount.check(
      ctx([comp({ effects: [{ line: 4, assignsOnlyState: false, mountOnly: false }] })])
    );
    expect(fails(rs)).toHaveLength(0);
    expect(rs).toHaveLength(1); // a passing seed (applies=true, no findings)
  });
  it('is no-signal when there are no effects', async () => {
    const rs = await correctnessEffectAsOnMount.check(ctx([comp({ effects: [] })]));
    expect(rs).toHaveLength(0);
  });
  it('end-to-end: a SvelteMap-reading effect is not flagged (2026-08-09 review — was a false positive)', async () => {
    const src = `<script>
      import { SvelteMap } from 'svelte/reactivity';
      const m = new SvelteMap();
      $effect(() => { m.size; });
    </script>`;
    const facts = parseComponentFacts(src, 'src/lib/C.svelte');
    const rs = await correctnessEffectAsOnMount.check(ctx([{ file: 'src/lib/C.svelte', ...facts }]));
    expect(fails(rs)).toHaveLength(0);
  });
});

describe('correctness/unmutated-state unmutated $state', () => {
  it('flags a constable $state (one finding per state, with line)', async () => {
    const rs = await correctnessUnmutatedState.check(ctx([comp({ constableStates: [{ name: 'title', line: 2 }] })]));
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.category).toBe('correctness');
    expect(rs[0]!.line).toBe(2);
    expect(rs[0]!.message).toContain('title');
  });
  it('reports one finding per distinct constable state', async () => {
    const rs = await correctnessUnmutatedState.check(
      ctx([
        comp({
          constableStates: [
            { name: 'a', line: 2 },
            { name: 'b', line: 3 }
          ]
        })
      ])
    );
    expect(fails(rs)).toHaveLength(2);
  });
  it('is no-signal when there are no constable states', async () => {
    const rs = await correctnessUnmutatedState.check(ctx([comp({ constableStates: [] })]));
    expect(rs).toHaveLength(0);
  });
  it('end-to-end: a $state hidden behind a TS as-cast still fires (was a silent miss)', async () => {
    const src = '<script lang="ts">let count = $state(0) as number;</script><p>{count}</p>';
    const facts = parseComponentFacts(src, 'src/lib/C.svelte');
    const rs = await correctnessUnmutatedState.check(ctx([{ file: 'src/lib/C.svelte', ...facts }]));
    expect(fails(rs)).toHaveLength(1);
    expect(fails(rs)[0]!.message).toContain('count');
  });
});

describe('correctness/prop-mutation mutated non-bindable prop', () => {
  it('flags a mutated prop (one finding per mutation, with line and name)', async () => {
    const rs = await correctnessPropMutation.check(ctx([comp({ mutatedProps: [{ name: 'user', line: 4 }] })]));
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.category).toBe('correctness');
    expect(rs[0]!.line).toBe(4);
    expect(rs[0]!.message).toContain('user');
    expect(rs[0]!.message).toContain('$bindable');
  });
  it('reports one finding per distinct mutation occurrence', async () => {
    const rs = await correctnessPropMutation.check(
      ctx([
        comp({
          mutatedProps: [
            { name: 'a', line: 2 },
            { name: 'b', line: 3 }
          ]
        })
      ])
    );
    expect(fails(rs)).toHaveLength(2);
  });
  it('is no-signal when there are no mutated props', async () => {
    const rs = await correctnessPropMutation.check(ctx([comp({ mutatedProps: [] })]));
    expect(rs).toHaveLength(0);
  });
  it('recommends reassignment (not $bindable) for a legacy-mode (export let) prop', async () => {
    const rs = await correctnessPropMutation.check(
      ctx([comp({ mutatedProps: [{ name: 'list', line: 4, legacy: true }] })])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.message).toBe(
      'Prop "list" is mutated directly — Svelte\'s legacy-mode reactivity is assignment-based, so this alone will not update the UI. Reassign it after mutating (e.g. "list = list").'
    );
  });
});

describe('correctness/orphan-effect orphan $effect', () => {
  it('flags a top-level module $effect as critical', async () => {
    const rs = await correctnessOrphanEffect.check(
      ctx([comp({ file: 'src/lib/store.svelte.ts', orphanEffects: [{ line: 2, kind: 'top-level' }] })])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.severity).toBe('critical');
    expect(rs[0]!.category).toBe('correctness');
    expect(rs[0]!.route).toBe('src/lib/store.svelte.ts');
    expect(rs[0]!.line).toBe(2);
    expect(rs[0]!.message).toContain('effect_orphan');
    expect(rs[0]!.message).not.toContain('constructor');
  });
  it('names the class in the constructor-instantiated message', async () => {
    const rs = await correctnessOrphanEffect.check(
      ctx([
        comp({
          orphanEffects: [{ line: 8, kind: 'constructor-instantiated', className: 'QuizStateManager' }]
        })
      ])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.message).toContain('QuizStateManager');
    expect(rs[0]!.message).toContain('constructor');
  });
  it('emits nothing for a component with no orphan effects', async () => {
    expect(await correctnessOrphanEffect.check(ctx([comp({})]))).toHaveLength(0);
  });
  it('emits nothing when the component channel is unset (rendered mode)', async () => {
    expect(await correctnessOrphanEffect.check(base as RuleContext)).toHaveLength(0);
  });
  it('end-to-end: real module source yields a critical finding; a suppression silences its line', async () => {
    const src =
      '// svelte-vitals-disable-next-line correctness/orphan-effect\n$effect(() => {});\n$effect.pre(() => {});';
    const facts = parseComponentFacts(src, 'src/lib/store.svelte.ts');
    const rs = await correctnessOrphanEffect.check(ctx([{ file: 'src/lib/store.svelte.ts', ...facts }]));
    expect(fails(rs)).toHaveLength(1);
    expect(fails(rs)[0]!.line).toBe(3);
  });
  it('tolerates facts built without orphanEffects (older external constructors)', async () => {
    const legacy = comp({}) as ComponentFacts & { orphanEffects?: undefined };
    delete (legacy as Record<string, unknown>).orphanEffects;
    expect(await correctnessOrphanEffect.check(ctx([legacy]))).toHaveLength(0);
  });
});

describe('correctness/orphan-lifecycle lifecycle call outside component initialisation', () => {
  it('flags a module top-level call as critical with the module message', async () => {
    const rs = await correctnessOrphanLifecycle.check(
      ctx([
        comp({ file: 'src/lib/s.svelte.ts', orphanLifecycleCalls: [{ name: 'onMount', line: 2, kind: 'top-level' }] })
      ])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.severity).toBe('critical');
    expect(rs[0]!.category).toBe('correctness');
    expect(rs[0]!.line).toBe(2);
    expect(rs[0]!.message).toContain('onMount()');
    expect(rs[0]!.message).toContain('lifecycle_outside_component');
    expect(rs[0]!.message).not.toContain('constructor');
  });
  it('names the class in the constructor-instantiated message', async () => {
    const rs = await correctnessOrphanLifecycle.check(
      ctx([
        comp({
          orphanLifecycleCalls: [{ name: 'getContext', line: 7, kind: 'constructor-instantiated', className: 'Store' }]
        })
      ])
    );
    expect(fails(rs)[0]!.message).toContain('"Store"');
    expect(fails(rs)[0]!.message).toContain('getContext()');
  });
  it('uses the load/handler message for kit inHandler calls and the module message otherwise', async () => {
    const rs = await correctnessOrphanLifecycle.check({
      ...ctx([]),
      kitModules: [
        kitFacts({ lifecycleCalls: [{ name: 'getContext', line: 3, inHandler: true }] }),
        kitFacts({
          file: 'src/hooks.server.ts',
          kind: 'server',
          lifecycleCalls: [{ name: 'onMount', line: 2, inHandler: false }]
        })
      ]
    });
    expect(fails(rs)).toHaveLength(2);
    expect(fails(rs)[0]!.message).toContain('load/handler');
    expect(fails(rs)[1]!.message).toContain('module evaluation');
  });
  it('splits the kit-module message by name for server-only files: context throws, the rest noop or TypeError', async () => {
    const rs = await correctnessOrphanLifecycle.check({
      ...ctx([]),
      kitModules: [
        kitFacts({
          file: 'src/routes/+page.server.ts',
          kind: 'server',
          lifecycleCalls: [
            { name: 'getContext', line: 2, inHandler: true },
            { name: 'onMount', line: 3, inHandler: true },
            { name: 'onDestroy', line: 4, inHandler: true }
          ]
        })
      ]
    });
    const [contextMsg, onMountMsg, onDestroyMsg] = fails(rs).map((r) => r.message);
    expect(contextMsg).toContain('lifecycle_outside_component');
    expect(onMountMsg).toContain('silent no-op');
    expect(onMountMsg).toContain('load/handler');
    expect(onDestroyMsg).toContain('TypeError');
  });
  it('leaves the universal-kind kit-module message unchanged for the same names', async () => {
    const rs = await correctnessOrphanLifecycle.check({
      ...ctx([]),
      kitModules: [
        kitFacts({
          lifecycleCalls: [
            { name: 'onMount', line: 2, inHandler: false },
            { name: 'onDestroy', line: 3, inHandler: false }
          ]
        })
      ]
    });
    for (const msg of fails(rs).map((r) => r.message)) {
      expect(msg).toContain('lifecycle_outside_component');
      expect(msg).toContain('module evaluation');
      expect(msg).not.toContain('on the server');
    }
  });
  it('reads both channels in one run and honours suppressions on each', async () => {
    const rs = await correctnessOrphanLifecycle.check({
      ...ctx([
        comp({
          orphanLifecycleCalls: [{ name: 'onMount', line: 2, kind: 'top-level' }],
          suppressions: [{ line: 2, ruleIds: ['correctness/orphan-lifecycle'] }]
        })
      ]),
      kitModules: [
        kitFacts({
          lifecycleCalls: [{ name: 'getContext', line: 3, inHandler: true }],
          suppressions: [{ line: 3, ruleIds: ['correctness/orphan-lifecycle'] }]
        })
      ]
    });
    expect(fails(rs)).toHaveLength(0);
    expect(rs).toHaveLength(2); // two PASS units (signal present, all findings suppressed)
  });
  it('emits nothing without signal or in rendered mode', async () => {
    expect(await correctnessOrphanLifecycle.check(ctx([comp({})]))).toHaveLength(0);
    expect(await correctnessOrphanLifecycle.check({ ...ctx([]), kitModules: [kitFacts({})] })).toHaveLength(0);
    expect(await correctnessOrphanLifecycle.check(base as RuleContext)).toHaveLength(0);
  });
});

describe('correctness/server-browser-global browser global in server module code', () => {
  it('flags a module-context read as critical with the module message', async () => {
    const rs = await correctnessServerBrowserGlobal.check(
      ctx([
        comp({
          file: 'src/lib/store.svelte.ts',
          browserGlobalRefs: [{ name: 'window', line: 1, context: 'module' }]
        })
      ])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.severity).toBe('critical');
    expect(rs[0]!.message).toBe(
      'window is accessed at module scope — it does not exist on the server, so importing this file crashes SSR with "window is not defined"'
    );
  });
  it('claims a crash only for window and document, since a server may define any other global', async () => {
    const rs = await correctnessServerBrowserGlobal.check(
      ctx([
        comp({
          file: 'src/lib/store.svelte.ts',
          browserGlobalRefs: [
            { name: 'document', line: 1, context: 'module' },
            { name: 'navigator', line: 2, context: 'module' },
            { name: 'sessionStorage', line: 3, context: 'module' }
          ]
        })
      ])
    );
    expect(fails(rs).map((r) => r.message)).toEqual([
      'document is accessed at module scope — it does not exist on the server, so importing this file crashes SSR with "document is not defined"',
      'navigator is accessed at module scope — importing this file during SSR runs it on the server, where navigator is missing or behaves differently',
      'sessionStorage is accessed at module scope — importing this file during SSR runs it on the server, where sessionStorage is missing or behaves differently'
    ]);
  });
  it('ignores instance-context refs (correctness/instance-browser-global territory) and reads the kit channel', async () => {
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([comp({ browserGlobalRefs: [{ name: 'window', line: 3, context: 'instance' }] })]),
      kitModules: [kitFacts({ browserGlobalRefs: [{ name: 'localStorage', line: 3, inHandler: true }] })]
    });
    expect(rs).toHaveLength(1);
    expect(fails(rs)).toHaveLength(1);
    expect(fails(rs)[0]!.route).toBe('src/routes/+page.ts');
    expect(fails(rs)[0]!.message).toContain('load/handler');
  });
  it('is silenced by suppressions and emits nothing in rendered mode', async () => {
    const rs = await correctnessServerBrowserGlobal.check(
      ctx([
        comp({
          browserGlobalRefs: [{ name: 'window', line: 2, context: 'module' }],
          suppressions: [{ line: 2, ruleIds: ['correctness/server-browser-global'] }]
        })
      ])
    );
    expect(fails(rs)).toHaveLength(0);
    expect(rs).toHaveLength(1); // one PASS unit: signal present, every finding suppressed
    expect(await correctnessServerBrowserGlobal.check(base as RuleContext)).toHaveLength(0);
  });
  it('skips universal files under a root-layout ssr = false, but not server files or runes modules', async () => {
    const refs = [{ name: 'localStorage', line: 3, inHandler: true }];
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([
        comp({ file: 'src/lib/store.svelte.ts', browserGlobalRefs: [{ name: 'window', line: 1, context: 'module' }] })
      ]),
      kitModules: [
        kitFacts({ file: 'src/routes/+layout.ts', ssrDisabled: { line: 1 } }),
        kitFacts({ file: 'src/routes/a/+page.ts', browserGlobalRefs: refs }),
        kitFacts({ file: 'src/routes/a/+page.server.ts', kind: 'server', browserGlobalRefs: refs })
      ]
    });
    expect(fails(rs).map((r) => r.route)).toEqual(['src/lib/store.svelte.ts', 'src/routes/a/+page.server.ts']);
  });
  it('skips universal files under the hash router, which never server-renders', async () => {
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([]),
      project: { ...base.project, kitHashRouter: true },
      kitModules: [
        kitFacts({ file: 'src/routes/+page.ts', browserGlobalRefs: [{ name: 'window', line: 12, inHandler: true }] })
      ]
    });
    expect(rs).toHaveLength(0);
  });
  it('says a server file handler always runs on the server, and a universal one during SSR', async () => {
    const refs = [
      { name: 'window', line: 3, inHandler: true },
      { name: 'localStorage', line: 4, inHandler: true }
    ];
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([]),
      kitModules: [
        kitFacts({ file: 'src/routes/+page.ts', browserGlobalRefs: refs }),
        kitFacts({ file: 'src/routes/+page.server.ts', kind: 'server', browserGlobalRefs: refs })
      ]
    });
    expect(fails(rs).map((r) => r.message)).toEqual([
      'window is accessed in a load/handler — it runs on the server during SSR, where window is not defined',
      'localStorage is accessed in a load/handler — it runs on the server during SSR, where localStorage is missing or behaves differently',
      'window is accessed in a load/handler — server files always run on the server, where window is not defined',
      'localStorage is accessed in a load/handler — server files always run on the server, where localStorage is missing or behaves differently'
    ]);
  });
  it('says a module-scope read runs wherever a server file does, and during SSR in a universal file', async () => {
    const refs = [
      { name: 'window', line: 1, inHandler: false },
      { name: 'navigator', line: 2, inHandler: false }
    ];
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([]),
      kitModules: [
        kitFacts({ file: 'src/routes/+page.ts', browserGlobalRefs: refs }),
        kitFacts({ file: 'src/routes/+page.server.ts', kind: 'server', browserGlobalRefs: refs }),
        kitFacts({ file: 'src/routes/api/+server.ts', kind: 'server', browserGlobalRefs: refs })
      ]
    });
    const server = [
      'window is accessed at module scope — server files always run on the server, where window is not defined',
      'navigator is accessed at module scope — server files always run on the server, where navigator is missing or behaves differently'
    ];
    expect(fails(rs).map((r) => r.message)).toEqual([
      'window is accessed at module scope — it does not exist on the server, so importing this file crashes SSR with "window is not defined"',
      'navigator is accessed at module scope — importing this file during SSR runs it on the server, where navigator is missing or behaves differently',
      ...server,
      ...server
    ]);
  });
  it.each(['src/hooks.server.ts', 'apps/web/src/hooks.server.js'])(
    'says a module-scope or init-hook read of %s runs on the server at startup',
    async (file) => {
      const rs = await correctnessServerBrowserGlobal.check({
        ...ctx([]),
        kitModules: [
          kitFacts({
            file,
            kind: 'server',
            browserGlobalRefs: [
              { name: 'window', line: 1, inHandler: false },
              { name: 'navigator', line: 2, inHandler: false },
              { name: 'document', line: 3, inHandler: false, inInit: true },
              { name: 'localStorage', line: 4, inHandler: false, inInit: true },
              { name: 'window', line: 5, inHandler: true }
            ]
          })
        ]
      });
      expect(fails(rs).map((r) => r.message)).toEqual([
        'window is accessed at module scope — it runs on the server at startup, where window is not defined',
        'navigator is accessed at module scope — it runs on the server at startup, where navigator is missing or behaves differently',
        'document is accessed in the init hook — it runs on the server at startup, where document is not defined',
        'localStorage is accessed in the init hook — it runs on the server at startup, where localStorage is missing or behaves differently',
        'window is accessed in a load/handler — server files always run on the server, where window is not defined'
      ]);
    }
  );
  it('still flags module scope of a universal file under a root-layout ssr = dev', async () => {
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([]),
      kitModules: [
        kitFacts({ file: 'src/routes/+layout.ts', ssrDisabled: { line: 1 }, pageOptionsOpaque: true }),
        kitFacts({
          file: 'src/routes/a/+page.ts',
          browserGlobalRefs: [
            { name: 'window', line: 2, inHandler: false },
            { name: 'localStorage', line: 5, inHandler: true }
          ]
        })
      ]
    });
    expect(fails(rs).map((r) => r.line)).toEqual([2]);
    expect(fails(rs)[0]!.message).not.toContain('load/handler');
  });
  it("reads a file's own ssr = false by whether the pages it serves render on the server", async () => {
    const universal = (src: string, file: string): KitModuleFacts => ({
      file,
      kind: 'universal',
      ...parseKitModuleFacts(src, file)
    });
    const load = 'export function load() {\n  return { w: window.innerWidth };\n}';
    const optedOut = `export const ssr = false;\n${load}`;
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([]),
      kitModules: [
        universal(optedOut, 'src/routes/app/+layout.ts'),
        universal('export const ssr = true;', 'src/routes/app/a/+page.ts'),
        universal(optedOut, 'src/routes/off/+layout.ts'),
        universal(optedOut, 'src/routes/lone/+layout.ts'),
        universal(`export const ssr = false;\nconst w = window.innerWidth;\n${load}`, 'src/routes/p/+page.ts'),
        universal(
          `import { dev } from '$app/environment';\nexport const ssr = dev;\nconst w = window.innerWidth;\n${load}`,
          'src/routes/d/+page.ts'
        )
      ],
      sourceFiles: [
        'src/routes/app/a/+page.svelte',
        'src/routes/app/b/+page.svelte',
        'src/routes/off/c/+page.svelte',
        'src/routes/p/+page.svelte',
        'src/routes/d/+page.svelte'
      ]
    });
    expect(fails(rs).map((r) => `${r.route}:${r.line}`)).toEqual(['src/routes/d/+page.ts:3']);
  });
  it('skips a universal file SvelteKit never imports on the server, and reports the others', async () => {
    const at = (file: string, src = ''): KitModuleFacts => ({
      file,
      kind: file.includes('.server.') ? 'server' : 'universal',
      ...parseKitModuleFacts(
        `${src}\nconst w = window.innerWidth;\nexport const load = () => ({ t: document.title });`,
        file
      )
    });
    const option = (file: string, src: string): KitModuleFacts => ({
      ...at(file),
      ...parseKitModuleFacts(src, file)
    });
    const off = 'export const ssr = false;';
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([]),
      kitModules: [
        at('src/routes/a/+layout.ts', off),
        at('src/routes/a/+page.ts', 'export const ssr = true;'),
        at('src/routes/b/+layout.ts', off),
        at('src/routes/b/p/+page.ts'),
        at('src/routes/c/+layout.ts', off),
        at('src/routes/c/p/+page.ts', 'export const config = { a: 1 };'),
        at('src/routes/c/m/+layout.ts', 'export const config = { a: 1 };'),
        at('src/routes/c/m/q/+page.ts'),
        at('src/routes/c/m/o/+page.ts', off),
        option('src/routes/d/+layout.server.ts', 'export const config = { a: 1 };'),
        at('src/routes/d/+layout.ts', off),
        at('src/routes/d/p/+page.ts'),
        at('src/routes/d/x/+page.ts', off),
        at('src/routes/d/m/+layout.ts', off),
        at('src/routes/d/m/q/+page.ts'),
        option('src/routes/e/+layout.server.ts', off),
        at('src/routes/e/p/+page.ts'),
        at('src/routes/g/+layout.ts', off),
        at('src/routes/g/r/+page.ts'),
        option('src/routes/h/+layout.server.ts', 'export const ssr = true;'),
        at('src/routes/h/+layout.ts', off),
        at('src/routes/h/p/+page.ts'),
        option('src/routes/i/+layout.server.ts', off),
        at('src/routes/i/+layout.ts', 'export const ssr = true;'),
        at('src/routes/i/p/+page.ts'),
        at('src/routes/j/+page.ts', 'export const ssr = false as const;'),
        option('src/routes/j/s/+page.server.ts', 'export const prerender = !1;'),
        at('src/routes/j/s/+page.ts', off),
        at('src/routes/k/+layout.ts', off),
        at('src/routes/k/m/+layout.ts'),
        at('src/routes/k/m/+page.ts', 'export const ssr = true;'),
        at('src/routes/l/+layout.ts', off),
        { ...at('src/routes/l/m/+layout.ts'), browserGlobalRefs: [], parseFailed: true },
        at('src/routes/l/m/+page.ts', off),
        at('src/routes/l/m/q/+page.ts'),
        at('src/routes/n/+layout.ts', off),
        at('src/routes/n/o/+layout.ts'),
        at('src/routes/n/o/q/+layout.ts')
      ],
      sourceFiles: [
        'src/routes/a/+page.svelte',
        'src/routes/b/p/+page.svelte',
        'src/routes/c/p/+page.svelte',
        'src/routes/c/m/q/+page.svelte',
        'src/routes/c/m/o/+page.svelte',
        'src/routes/d/p/+page.svelte',
        'src/routes/d/x/+page.svelte',
        'src/routes/d/m/q/+page.svelte',
        'src/routes/e/+layout.svelte',
        'src/routes/e/p/+page.svelte',
        'src/routes/g/r/+page@.svelte',
        'src/routes/h/p/+page.svelte',
        'src/routes/i/p/+page.svelte',
        'src/routes/j/+page.svelte',
        'src/routes/j/s/+page.svelte',
        'src/routes/k/m/+page.svelte',
        'src/routes/l/m/+page.svelte',
        'src/routes/l/m/q/+page.svelte',
        'src/routes/n/o/+layout@.svelte'
      ]
    });
    expect(fails(rs).map((r) => `${r.route}:${r.line}`)).toEqual([
      'src/routes/a/+page.ts:2',
      'src/routes/a/+page.ts:3',
      'src/routes/c/p/+page.ts:2',
      'src/routes/c/m/+layout.ts:2',
      'src/routes/c/m/q/+page.ts:2',
      'src/routes/d/+layout.ts:2',
      'src/routes/d/p/+page.ts:2',
      'src/routes/g/r/+page.ts:2',
      'src/routes/g/r/+page.ts:3',
      'src/routes/i/+layout.ts:2',
      'src/routes/i/+layout.ts:3',
      'src/routes/i/p/+page.ts:2',
      'src/routes/i/p/+page.ts:3',
      'src/routes/j/+page.ts:2',
      'src/routes/j/s/+page.ts:2',
      'src/routes/k/m/+page.ts:2',
      'src/routes/k/m/+page.ts:3',
      'src/routes/l/m/q/+page.ts:2',
      'src/routes/l/m/q/+page.ts:3',
      'src/routes/n/o/+layout.ts:2',
      'src/routes/n/o/+layout.ts:3',
      'src/routes/n/o/q/+layout.ts:2',
      'src/routes/n/o/q/+layout.ts:3'
    ]);
  });
  it('flags a server file that exports a literal ssr = false, which SvelteKit still imports and runs on the server', async () => {
    const server = (src: string, file: string): KitModuleFacts => ({
      file,
      kind: 'server',
      ...parseKitModuleFacts(src, file)
    });
    const src =
      'export const ssr = false;\nconst w = window.innerWidth;\nexport function load() {\n  return { t: localStorage.getItem("t") };\n}';
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([]),
      kitModules: [
        server(src, 'src/routes/a/+page.server.ts'),
        server(src, 'src/routes/b/+layout.server.ts'),
        server(
          'export const ssr = false;\nexport function GET() {\n  return new Response(document.title);\n}',
          'src/routes/c/+server.ts'
        )
      ],
      sourceFiles: ['src/routes/a/+page.svelte', 'src/routes/b/+page.svelte']
    });
    expect(fails(rs).map((r) => `${r.route}:${r.line}`)).toEqual([
      'src/routes/a/+page.server.ts:2',
      'src/routes/a/+page.server.ts:4',
      'src/routes/b/+layout.server.ts:2',
      'src/routes/b/+layout.server.ts:4',
      'src/routes/c/+server.ts:3'
    ]);
  });
  it("reports a read of a navigator member Node defines as a warning that names the server's value", async () => {
    const rs = await correctnessServerBrowserGlobal.check(
      ctx([
        comp({
          file: 'src/lib/store.svelte.ts',
          browserGlobalRefs: [
            { name: 'navigator', line: 1, context: 'module', definedMember: 'userAgent' },
            { name: 'window', line: 2, context: 'module' }
          ]
        })
      ])
    );
    expect(fails(rs).map((r) => [r.severity, r.message])).toEqual([
      [
        'warning',
        "navigator.userAgent is accessed at module scope — importing this file during SSR runs it on the server, where it reads the server's value, not the browser's"
      ],
      [
        'critical',
        'window is accessed at module scope — it does not exist on the server, so importing this file crashes SSR with "window is not defined"'
      ]
    ]);
  });
  it('reports such a read as a warning in a load, at module scope of a server file and in the init hook', async () => {
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([]),
      kitModules: [
        kitFacts({
          file: 'src/routes/+page.ts',
          browserGlobalRefs: [{ name: 'navigator', line: 3, inHandler: true, definedMember: 'language' }]
        }),
        kitFacts({
          file: 'src/routes/+page.server.ts',
          kind: 'server',
          browserGlobalRefs: [{ name: 'navigator', line: 1, inHandler: false, definedMember: 'language' }]
        }),
        kitFacts({
          file: 'src/hooks.server.ts',
          kind: 'server',
          browserGlobalRefs: [{ name: 'navigator', line: 2, inHandler: false, inInit: true, definedMember: 'platform' }]
        })
      ]
    });
    expect(fails(rs).map((r) => [r.severity, r.message])).toEqual([
      [
        'warning',
        "navigator.language is accessed in a load/handler — it runs on the server during SSR, where it reads the server's value, not the browser's"
      ],
      [
        'warning',
        "navigator.language is accessed at module scope — server files always run on the server, where it reads the server's value, not the browser's"
      ],
      [
        'warning',
        "navigator.platform is accessed in the init hook — it runs on the server at startup, where it reads the server's value, not the browser's"
      ]
    ]);
  });
  it('reports a used-up read of a navigator member Node lacks as a warning that says the member is undefined there', async () => {
    const rs = await correctnessServerBrowserGlobal.check({
      ...ctx([
        comp({
          file: 'src/lib/online.svelte.ts',
          browserGlobalRefs: [{ name: 'navigator', line: 1, context: 'module', absentMember: 'onLine' }]
        })
      ]),
      kitModules: [
        kitFacts({
          file: 'src/routes/+page.ts',
          browserGlobalRefs: [{ name: 'navigator', line: 3, inHandler: true, absentMember: 'onLine' }]
        }),
        kitFacts({
          file: 'src/hooks.server.ts',
          kind: 'server',
          browserGlobalRefs: [{ name: 'navigator', line: 2, inHandler: false, inInit: true, absentMember: 'share' }]
        })
      ]
    });
    expect(fails(rs).map((r) => [r.severity, r.message])).toEqual([
      [
        'warning',
        'navigator.onLine is accessed at module scope — importing this file during SSR runs it on the server, where navigator.onLine is undefined'
      ],
      [
        'warning',
        'navigator.onLine is accessed in a load/handler — it runs on the server during SSR, where navigator.onLine is undefined'
      ],
      [
        'warning',
        'navigator.share is accessed in the init hook — it runs on the server at startup, where navigator.share is undefined'
      ]
    ]);
  });
  it('keeps the passing result critical when the only read is a suppressed navigator member', async () => {
    const rs = await correctnessServerBrowserGlobal.check(
      ctx([
        comp({
          browserGlobalRefs: [{ name: 'navigator', line: 2, context: 'module', definedMember: 'userAgent' }],
          suppressions: [{ line: 2, ruleIds: ['correctness/server-browser-global'] }]
        })
      ])
    );
    expect(fails(rs)).toHaveLength(0);
    expect(rs.map((r) => r.severity)).toEqual(['critical']);
  });
});

describe('correctness/instance-browser-global browser global during component initialisation', () => {
  it('keeps its message for a read of a navigator member Node defines', async () => {
    const rs = await correctnessInstanceBrowserGlobal.check(
      ctx([
        comp({
          file: 'src/lib/Widget.svelte',
          browserGlobalRefs: [{ name: 'navigator', line: 4, context: 'instance', definedMember: 'userAgent' }]
        })
      ])
    );
    expect(fails(rs).map((r) => [r.severity, r.message])).toEqual([
      [
        'warning',
        'navigator is accessed during component initialisation — during SSR this runs on the server, where navigator is missing or behaves differently'
      ]
    ]);
  });
  it('flags an instance-context read as warning', async () => {
    const rs = await correctnessInstanceBrowserGlobal.check(
      ctx([
        comp({
          file: 'src/lib/Widget.svelte',
          browserGlobalRefs: [{ name: 'localStorage', line: 4, context: 'instance' }]
        })
      ])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.severity).toBe('warning');
    expect(rs[0]!.line).toBe(4);
    expect(rs[0]!.message).toContain('localStorage');
  });
  it('calls only window and document undefined on the server', async () => {
    const rs = await correctnessInstanceBrowserGlobal.check(
      ctx([
        comp({
          browserGlobalRefs: [
            { name: 'document', line: 2, context: 'instance' },
            { name: 'navigator', line: 3, context: 'instance' }
          ]
        })
      ])
    );
    expect(fails(rs).map((r) => r.message)).toEqual([
      'document is accessed during component initialisation — during SSR this runs on the server, where document is not defined',
      'navigator is accessed during component initialisation — during SSR this runs on the server, where navigator is missing or behaves differently'
    ]);
  });
  it('ignores module-context refs and files without instance refs', async () => {
    expect(
      await correctnessInstanceBrowserGlobal.check(
        ctx([comp({ browserGlobalRefs: [{ name: 'window', line: 1, context: 'module' }] })])
      )
    ).toHaveLength(0);
    expect(await correctnessInstanceBrowserGlobal.check(ctx([comp({})]))).toHaveLength(0);
  });
  it('reports only the instance-context refs of a component that also reads a global at module scope', async () => {
    const rs = await correctnessInstanceBrowserGlobal.check(
      ctx([
        comp({
          browserGlobalRefs: [
            { name: 'window', line: 1, context: 'module' },
            { name: 'localStorage', line: 4, context: 'instance' }
          ]
        })
      ])
    );
    expect(fails(rs).map((r) => r.line)).toEqual([4]);
  });
  it('is silent when a root-layout ssr = false makes every component client-only', async () => {
    const components = [comp({ browserGlobalRefs: [{ name: 'navigator', line: 2, context: 'instance' }] })];
    const rootOff = kitFacts({ file: 'src/routes/+layout.ts', ssrDisabled: { line: 1 } });
    expect(await correctnessInstanceBrowserGlobal.check({ ...ctx(components), kitModules: [rootOff] })).toHaveLength(0);
    const reEnabled = kitFacts({ file: 'src/routes/blog/+page.ts', ssrEnabled: true });
    expect(
      fails(await correctnessInstanceBrowserGlobal.check({ ...ctx(components), kitModules: [rootOff, reEnabled] }))
    ).toHaveLength(1);
  });
  it('is silent under the hash router, which never server-renders', async () => {
    const components = [comp({ browserGlobalRefs: [{ name: 'window', line: 2, context: 'instance' }] })];
    const project = { ...base.project, kitHashRouter: true as const };
    expect(await correctnessInstanceBrowserGlobal.check({ ...ctx(components), project })).toHaveLength(0);
  });
  it('is silent for a route component under a nested ssr = false layout, but not for a shared component', async () => {
    const refs: ComponentFacts['browserGlobalRefs'] = [{ name: 'navigator', line: 2, context: 'instance' }];
    const components = [
      comp({ file: 'src/routes/(app)/about/+page.svelte', browserGlobalRefs: refs }),
      comp({ file: 'src/routes/(app)/+layout.svelte', browserGlobalRefs: refs }),
      comp({ file: 'src/routes/(app)/+page@.svelte', browserGlobalRefs: refs }),
      comp({ file: 'src/routes/(app)/Widget.svelte', browserGlobalRefs: refs }),
      comp({ file: 'src/lib/Widget.svelte', browserGlobalRefs: refs })
    ];
    const groupOff = kitFacts({ file: 'src/routes/(app)/+layout.ts', ssrDisabled: { line: 1 } });
    const rs = await correctnessInstanceBrowserGlobal.check({ ...ctx(components), kitModules: [groupOff] });
    expect(fails(rs).map((r) => r.route)).toEqual([
      'src/routes/(app)/+page@.svelte',
      'src/routes/(app)/Widget.svelte',
      'src/lib/Widget.svelte'
    ]);
  });
  it('reads the layout chain per run when the same kit modules meet a different route inventory', async () => {
    const refs: ComponentFacts['browserGlobalRefs'] = [{ name: 'navigator', line: 2, context: 'instance' }];
    const kitModules = [kitFacts({ file: 'src/routes/(app)/+layout.ts', ssrDisabled: { line: 1 } })];
    const run = (file: string) =>
      correctnessInstanceBrowserGlobal.check({ ...ctx([comp({ file, browserGlobalRefs: refs })]), kitModules });
    expect(fails(await run('src/routes/(app)/about/+page.svelte'))).toHaveLength(0);
    expect(fails(await run('src/routes/(app)/about/+page@.svelte'))).toHaveLength(1);
  });
});
