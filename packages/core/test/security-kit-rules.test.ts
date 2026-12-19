import { describe, it, expect } from 'vitest';
import {
  securityHandlerStateWrite,
  securityServerModuleState,
  securitySharedStateImport,
  seoSsrDisabled
} from '../src/internal.js';
import { defineConfig, defaultProject } from '../src/types.js';
import { emptyComponentFacts } from '../src/component.js';
import type { ComponentFacts } from '../src/component.js';
import type { KitModuleFacts } from '../src/kit-module.js';
import type { RuleContext } from '../src/rule.js';
import type { Result } from '../src/types.js';

const config = defineConfig({});
const base = { heads: [], project: defaultProject, config };
const fails = (rs: Result[]) => rs.filter((r) => r.detection.presence === 'none' || r.detection.value === 'absent');
const ctx = (kitModules: KitModuleFacts[], over: Partial<RuleContext> = {}): RuleContext => ({
  kitModules,
  ...base,
  ...over
});
const kit = (over: Partial<KitModuleFacts>): KitModuleFacts => ({
  file: 'src/routes/+page.server.ts',
  kind: 'server',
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

describe('security/handler-state-write handler writes imported state', () => {
  it('flags a handler write as critical', async () => {
    const rs = await securityHandlerStateWrite.check(
      ctx([kit({ importedStateWrites: [{ name: 'user', line: 3, via: 'set-call' }] })])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.severity).toBe('critical');
    expect(rs[0]!.category).toBe('security');
    expect(rs[0]!.route).toBe('src/routes/+page.server.ts');
    expect(rs[0]!.line).toBe(3);
    expect(rs[0]!.message).toContain('"user"');
  });
  it('emits nothing without signal and in rendered mode', async () => {
    expect(await securityHandlerStateWrite.check(ctx([kit({})]))).toHaveLength(0);
    expect(await securityHandlerStateWrite.check(base as RuleContext)).toHaveLength(0);
  });
  it('is silenced by an inline suppression', async () => {
    const rs = await securityHandlerStateWrite.check(
      ctx([
        kit({
          importedStateWrites: [{ name: 'user', line: 3, via: 'assignment' }],
          suppressions: [{ line: 3, ruleIds: ['security/handler-state-write'] }]
        })
      ])
    );
    expect(fails(rs)).toHaveLength(0);
  });
  it('honours the ssr=false opt-out only on a universal file', async () => {
    const writes: KitModuleFacts['importedStateWrites'] = [{ name: 'user', line: 3, via: 'set-call' }];
    const optedOut = await securityHandlerStateWrite.check(
      ctx([
        kit({ file: 'src/routes/+page.ts', kind: 'universal', importedStateWrites: writes, ssrDisabled: { line: 1 } })
      ])
    );
    expect(optedOut).toHaveLength(0);
    const universal = await securityHandlerStateWrite.check(
      ctx([kit({ file: 'src/routes/+page.ts', kind: 'universal', importedStateWrites: writes })])
    );
    expect(fails(universal)).toHaveLength(1);
    const server = await securityHandlerStateWrite.check(
      ctx([
        kit({
          file: 'src/routes/+page.server.ts',
          kind: 'server',
          importedStateWrites: writes,
          ssrDisabled: { line: 1 }
        })
      ])
    );
    expect(fails(server)).toHaveLength(1);
  });
  it('checks an ssr = dev layout, but not an ssr = false one, when a page under it turns ssr back on', async () => {
    const writes: KitModuleFacts['importedStateWrites'] = [{ name: 'user', line: 3, via: 'set-call' }];
    const rs = await securityHandlerStateWrite.check(
      ctx(
        [
          kit({
            file: 'src/routes/app/+layout.ts',
            kind: 'universal',
            importedStateWrites: writes,
            ssrDisabled: { line: 1 },
            pageOptionsOpaque: true
          }),
          kit({ file: 'src/routes/app/a/+page.ts', kind: 'universal', ssrEnabled: true }),
          kit({
            file: 'src/routes/off/+layout.ts',
            kind: 'universal',
            importedStateWrites: writes,
            ssrDisabled: { line: 1 },
            ssrFalse: true
          }),
          kit({ file: 'src/routes/off/a/+page.ts', kind: 'universal', ssrEnabled: true })
        ],
        { sourceFiles: ['src/routes/app/b/+page.svelte'] }
      )
    );
    expect(fails(rs).map((r) => r.route)).toEqual(['src/routes/app/+layout.ts']);
  });
  it('treats a root-layout ssr = false as app-wide, for universal files only', async () => {
    const writes: KitModuleFacts['importedStateWrites'] = [{ name: 'user', line: 3, via: 'set-call' }];
    const rootOff = kit({ file: 'src/routes/+layout.ts', kind: 'universal', ssrDisabled: { line: 1 } });
    const files = [
      rootOff,
      kit({ file: 'src/routes/a/+page.ts', kind: 'universal', importedStateWrites: writes }),
      kit({ file: 'src/routes/a/+page.server.ts', kind: 'server', importedStateWrites: writes }),
      kit({ file: 'src/hooks.server.ts', kind: 'server', importedStateWrites: writes })
    ];
    const rs = await securityHandlerStateWrite.check(ctx(files));
    expect(fails(rs).map((r) => r.route)).toEqual(['src/routes/a/+page.server.ts', 'src/hooks.server.ts']);
    const reEnabled = await securityHandlerStateWrite.check(
      ctx([...files, kit({ file: 'src/routes/a/+layout.ts', kind: 'universal', ssrEnabled: true })])
    );
    expect(fails(reEnabled)).toHaveLength(3);
    const reEnabledElsewhere = await securityHandlerStateWrite.check(
      ctx([...files, kit({ file: 'src/routes/b/+page.server.ts', kind: 'server', ssrEnabled: true })])
    );
    expect(fails(reEnabledElsewhere)).toHaveLength(2);
    const nestedOff = await securityHandlerStateWrite.check(
      ctx([{ ...rootOff, file: 'src/routes/(app)/+layout.ts' }, ...files.slice(1)])
    );
    expect(fails(nestedOff)).toHaveLength(3);
  });
  it('follows a nested layout ssr = false down the layout chain, for universal files only', async () => {
    const writes: KitModuleFacts['importedStateWrites'] = [{ name: 'user', line: 3, via: 'set-call' }];
    const u = (file: string, over: Partial<KitModuleFacts> = {}) =>
      kit({ file, kind: 'universal', importedStateWrites: writes, ...over });
    const flagged = async (kitModules: KitModuleFacts[], sourceFiles: string[] = []) =>
      fails(await securityHandlerStateWrite.check(ctx(kitModules, { sourceFiles })))
        .map((r) => r.route)
        .sort();
    const groupOff = kit({ file: 'src/routes/(app)/+layout.ts', kind: 'universal', ssrDisabled: { line: 1 } });
    const files = [
      groupOff,
      u('src/routes/(app)/x/+page.ts'),
      u('src/routes/(app)/x/+layout.ts'),
      u('src/routes/(app)/(inner)/y/+page.js'),
      kit({ file: 'src/routes/(app)/x/+page.server.ts', importedStateWrites: writes }),
      u('src/routes/other/+page.ts'),
      u('src/routes/+layout.ts')
    ];
    expect(await flagged(files)).toEqual([
      'src/routes/(app)/x/+page.server.ts',
      'src/routes/+layout.ts',
      'src/routes/other/+page.ts'
    ]);

    // A child that exports ssr as anything but false turns it back on for itself and the layouts it uses.
    const reEnabled = [...files, kit({ file: 'src/routes/(app)/x/z/+page.ts', kind: 'universal', ssrEnabled: true })];
    expect(await flagged(reEnabled)).toContain('src/routes/(app)/x/+layout.ts');
    expect(await flagged(reEnabled)).not.toContain('src/routes/(app)/x/+page.ts');

    // A layout reset skips the ssr = false layout, so that page (and its load) is server-rendered.
    const reset = await flagged(
      [groupOff, u('src/routes/(app)/+page.ts'), u('src/routes/(app)/x/+page.ts')],
      ['src/routes/(app)/+page@.svelte', 'src/routes/(app)/x/+page.svelte']
    );
    expect(reset).toEqual(['src/routes/(app)/+page.ts']);
    const resetToGroup = await flagged(
      [groupOff, u('src/routes/(app)/x/y/+page.ts')],
      ['src/routes/(app)/x/y/+page@(app).svelte']
    );
    expect(resetToGroup).toEqual([]);
  });
});

describe('security/server-module-state server module-scope state', () => {
  it('flags a handler reassignment as warning with the handler message', async () => {
    const rs = await securityServerModuleState.check(
      ctx([kit({ moduleStateReassignments: [{ name: 'user', line: 8, inHandler: true }] })])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.severity).toBe('warning');
    expect(rs[0]!.message).toContain('request handler');
  });
  it('uses the softer message for helper-function reassignment', async () => {
    const rs = await securityServerModuleState.check(
      ctx([kit({ moduleStateReassignments: [{ name: 'last', line: 3, inHandler: false }] })])
    );
    expect(fails(rs)[0]!.message).toContain('from a function');
  });
  it('skips a universal file that is never server-rendered, but not a server file', async () => {
    const reassigned: KitModuleFacts['moduleStateReassignments'] = [{ name: 'memo', line: 5, inHandler: true }];
    const rs = await securityServerModuleState.check(
      ctx([
        kit({ file: 'src/routes/(app)/+layout.ts', kind: 'universal', ssrDisabled: { line: 1 } }),
        kit({ file: 'src/routes/(app)/x/+page.ts', kind: 'universal', moduleStateReassignments: reassigned }),
        kit({ file: 'src/routes/(app)/x/+page.server.ts', moduleStateReassignments: reassigned }),
        kit({ file: 'src/routes/y/+page.ts', kind: 'universal', moduleStateReassignments: reassigned })
      ])
    );
    expect(fails(rs).map((r) => r.route)).toEqual(['src/routes/(app)/x/+page.server.ts', 'src/routes/y/+page.ts']);
  });
});

const stateModule = (file: string): ComponentFacts => ({
  ...emptyComponentFacts(file),
  moduleStateDecls: [{ name: 'user', line: 1 }]
});

describe('security/shared-state-import shared runes-state import on the server', () => {
  const imp = { source: '$lib/quiz.svelte.js', resolved: 'src/lib/quiz.svelte.js', names: ['quizState'], line: 1 };

  it('flags a read-only import of a module-scope $state module (stale/boot-time message)', async () => {
    const rs = await securitySharedStateImport.check(
      ctx([kit({ runesModuleImports: [imp] })], { components: [stateModule('src/lib/quiz.svelte.js')] })
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.severity).toBe('warning');
    expect(rs[0]!.line).toBe(1);
    expect(rs[0]!.message).toContain('boot-time');
  });
  it('uses the mutation message when the binding is written outside handlers', async () => {
    const rs = await securitySharedStateImport.check(
      ctx(
        [
          kit({
            runesModuleImports: [imp],
            importedStateWritesOutsideHandlers: [{ name: 'quizState', line: 5 }]
          })
        ],
        { components: [stateModule('src/lib/quiz.svelte.js')] }
      )
    );
    expect(fails(rs)[0]!.message).toContain('mutates');
  });
  it('leaves out an import of nothing but exports that never reach the state', async () => {
    const components = [{ ...stateModule('src/lib/quiz.svelte.js'), statelessExports: ['format', 'LABELS'] }];
    const flagged = async (over: Partial<KitModuleFacts['runesModuleImports'][number]>) =>
      fails(
        await securitySharedStateImport.check(ctx([kit({ runesModuleImports: [{ ...imp, ...over }] })], { components }))
      ).length;
    expect(await flagged({ names: ['format', 'LABELS'] })).toBe(0);
    expect(await flagged({ names: ['f'], exportedAs: { f: 'format' } })).toBe(0);
    expect(await flagged({ names: ['format', 'quizState'] })).toBe(1);
    expect(await flagged({ names: ['format'], exportedAs: { format: 'quizState' } })).toBe(1);
    expect(await flagged({ names: ['format'], exportedAs: { format: '*' } })).toBe(1);
  });
  it('keeps an import the server code writes to, even when the export never reaches the state', async () => {
    const components = [{ ...stateModule('src/lib/quiz.svelte.js'), statelessExports: ['quizState'] }];
    const rs = await securitySharedStateImport.check(
      ctx(
        [
          kit({
            runesModuleImports: [imp],
            importedStateWritesOutsideHandlers: [{ name: 'quizState', line: 5 }]
          })
        ],
        { components }
      )
    );
    expect(fails(rs)[0]!.message).toContain('mutates');
  });
  it('matches the .svelte.ts sibling of a .js-resolved import', async () => {
    const rs = await securitySharedStateImport.check(
      ctx([kit({ runesModuleImports: [imp] })], { components: [stateModule('src/lib/quiz.svelte.ts')] })
    );
    expect(fails(rs)).toHaveLength(1);
  });
  it('matches the .svelte.js sibling of a .ts-resolved import', async () => {
    const tsImp = { ...imp, resolved: 'src/lib/quiz.svelte.ts' };
    const rs = await securitySharedStateImport.check(
      ctx([kit({ runesModuleImports: [tsImp] })], { components: [stateModule('src/lib/quiz.svelte.js')] })
    );
    expect(fails(rs)).toHaveLength(1);
  });
  it('uses the mutation message when any one of several imported bindings is written', async () => {
    const rs = await securitySharedStateImport.check(
      ctx(
        [
          kit({
            runesModuleImports: [{ ...imp, names: ['quizState', 'settings'] }],
            importedStateWritesOutsideHandlers: [{ name: 'settings', line: 5 }]
          })
        ],
        { components: [stateModule('src/lib/quiz.svelte.js')] }
      )
    );
    expect(fails(rs)[0]!.message).toContain('mutates');
  });
  it('does not double-report a binding already flagged by security/handler-state-write, and skips non-state modules', async () => {
    const covered = await securitySharedStateImport.check(
      ctx(
        [
          kit({
            runesModuleImports: [imp],
            importedStateWrites: [{ name: 'quizState', line: 5, via: 'set-call' }]
          })
        ],
        { components: [stateModule('src/lib/quiz.svelte.js')] }
      )
    );
    expect(fails(covered)).toHaveLength(0);
    const noState = await securitySharedStateImport.check(
      ctx([kit({ runesModuleImports: [imp] })], {
        components: [{ ...stateModule('src/lib/quiz.svelte.js'), moduleStateDecls: [] }]
      })
    );
    expect(fails(noState)).toHaveLength(0);
  });
  it('honours the ssr=false opt-out only on a universal file', async () => {
    const components = [stateModule('src/lib/quiz.svelte.js')];
    const optedOut = await securitySharedStateImport.check(
      ctx(
        [kit({ file: 'src/routes/+page.ts', kind: 'universal', runesModuleImports: [imp], ssrDisabled: { line: 1 } })],
        { components }
      )
    );
    expect(optedOut).toHaveLength(0);
    const universal = await securitySharedStateImport.check(
      ctx([kit({ file: 'src/routes/+page.ts', kind: 'universal', runesModuleImports: [imp] })], { components })
    );
    expect(fails(universal)).toHaveLength(1);
    const server = await securitySharedStateImport.check(
      ctx(
        [
          kit({
            file: 'src/routes/+page.server.ts',
            kind: 'server',
            runesModuleImports: [imp],
            ssrDisabled: { line: 1 }
          })
        ],
        { components }
      )
    );
    expect(fails(server)).toHaveLength(1);
  });
  it('treats a root +layout.server ssr = false as app-wide unless a page file may re-enable it', async () => {
    const components = [stateModule('src/lib/quiz.svelte.js')];
    const files = [
      kit({ file: 'src/routes/+layout.server.ts', kind: 'server', ssrDisabled: { line: 1 } }),
      kit({ file: 'src/routes/+page.ts', kind: 'universal', runesModuleImports: [imp] })
    ];
    expect(fails(await securitySharedStateImport.check(ctx(files, { components })))).toHaveLength(0);
    const unparsed = kit({ file: 'src/routes/+page.server.ts', kind: 'server', parseFailed: true });
    expect(fails(await securitySharedStateImport.check(ctx([...files, unparsed], { components })))).toHaveLength(1);
  });
});

describe('seo/ssr-disabled SSR disabled', () => {
  it('flags a leaf route with the per-route message as an seo warning', async () => {
    const rs = await seoSsrDisabled.check(
      ctx([kit({ file: 'src/routes/dash/+page.ts', kind: 'universal', ssrDisabled: { line: 1 } })])
    );
    expect(fails(rs)).toHaveLength(1);
    expect(rs[0]!.severity).toBe('warning');
    expect(rs[0]!.category).toBe('seo');
    expect(rs[0]!.line).toBe(1);
    expect(rs[0]!.message).toContain('this route');
  });
  it('uses the app-wide message for the root layout', async () => {
    const rs = await seoSsrDisabled.check(
      ctx([kit({ file: 'src/routes/+layout.ts', kind: 'universal', ssrDisabled: { line: 2 } })])
    );
    expect(fails(rs)[0]!.message).toContain('whole app');
  });
  it('does not fire for hooks.server or +server files (ssr is a page option)', async () => {
    const rs = await seoSsrDisabled.check(
      ctx([
        kit({ file: 'src/hooks.server.ts', kind: 'server', ssrDisabled: { line: 1 } }),
        kit({ file: 'src/routes/api/+server.ts', kind: 'server', ssrDisabled: { line: 1 } })
      ])
    );
    expect(rs).toHaveLength(0);
  });
  it('emits nothing without the flag, honours suppression, and no-ops in rendered mode', async () => {
    expect(await seoSsrDisabled.check(ctx([kit({})]))).toHaveLength(0);
    const suppressed = await seoSsrDisabled.check(
      ctx([kit({ ssrDisabled: { line: 3 }, suppressions: [{ line: 3, ruleIds: ['seo/ssr-disabled'] }] })])
    );
    expect(fails(suppressed)).toHaveLength(0);
    expect(await seoSsrDisabled.check(base as RuleContext)).toHaveLength(0);
  });
});
