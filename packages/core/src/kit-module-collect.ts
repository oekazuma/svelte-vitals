import {
  parseClientExports,
  parseExitFactoryExports,
  parseFalseExports,
  parseInMemoryExports,
  parseKitModuleFacts
} from './kit-module-parse.js';
import type { KitModuleFacts } from './kit-module.js';
import type { Runtime } from './runtime.js';
import type { KitAlias } from './types.js';

/** Fallback facts for a Kit file that fails to read or parse (dev tooling must never throw). */
export function emptyKitModuleFacts(file: string, kind: KitModuleFacts['kind']): KitModuleFacts {
  return {
    file,
    kind,
    moduleStateReassignments: [],
    importedStateWrites: [],
    importedStateWritesOutsideHandlers: [],
    pendingServerStoreWrites: [],
    runesModuleImports: [],
    lifecycleCalls: [],
    browserGlobalRefs: [],
    basePathLinks: [],
    suppressions: []
  };
}

/** 'server' when the file only ever runs on the server; 'universal' for +page.ts/+layout.ts. */
function kindOf(file: string): KitModuleFacts['kind'] {
  const base = file.split('/').pop() ?? file;
  return /\.(server|remote)\./.test(base) || base.startsWith('+server.') ? 'server' : 'universal';
}

/**
 * Scan SvelteKit route/hooks files for SSR shared-state facts (the security kit-module rules): route
 * `+page`/`+layout` server and universal modules, `+server` endpoints,
 * `src/hooks.server`, and `*.remote` files. `src/lib/server/**` is deliberately NOT scanned — legitimate
 * module singletons (DB connections, clients) live there (design). A file that
 * fails to read or parse contributes empty facts instead of aborting the scan.
 *
 * `aliases` is the project's compiled alias list (`Project.kitAliases`); omitted,
 * specifiers resolve through `$lib` → `src/lib` only.
 */
export async function collectKitModuleFacts(
  rt: Runtime,
  cwd: string,
  aliases?: readonly KitAlias[]
): Promise<KitModuleFacts[]> {
  const patterns = [
    'src/routes/**/+{page,layout}.server.{ts,js}',
    'src/routes/**/+{page,layout}.{ts,js}',
    'src/routes/**/+server.{ts,js}',
    'src/hooks.server.{ts,js}',
    'src/**/*.remote.{ts,js}'
  ];
  const lists = await Promise.all(patterns.map((p) => rt.glob(p, cwd)));
  const files = [...new Set(lists.flat())];
  const facts = await Promise.all(
    files.sort().map(async (rel): Promise<KitModuleFacts> => {
      const kind = kindOf(rel);
      // Read and parse caught separately, as in `collectComponentFacts`: an unreadable file is an
      // environment problem and a malformed one is the author's.
      let source: string;
      try {
        source = await rt.readFile(rt.join(cwd, rel));
      } catch {
        return { ...emptyKitModuleFacts(rel, kind), parseFailed: true, readFailed: true };
      }
      try {
        return { file: rel, kind, ...parseKitModuleFacts(source, rel, aliases) };
      } catch {
        return { ...emptyKitModuleFacts(rel, kind), parseFailed: true };
      }
    })
  );
  return decideLoadFactories(
    rt,
    cwd,
    await decideFlagGuards(
      rt,
      cwd,
      await dropClientWrites(rt, cwd, await arbitrateServerStoreWrites(rt, cwd, facts), aliases)
    )
  );
}

/**
 * The files a resolved specifier may name, in resolution order. An extensionless path takes an
 * extension or an index file; a path that already ends in `.js` is checked as written and then
 * remapped to `.ts`, which is how a NodeNext/ESM TypeScript project spells an import of its own
 * `.ts` source (`from '$lib/server/store.js'` -> `src/lib/server/store.ts`).
 */
function moduleCandidates(repoPath: string): string[] {
  if (repoPath.endsWith('.js')) return [repoPath, `${repoPath.slice(0, -3)}.ts`];
  if (repoPath.endsWith('.ts')) return [repoPath];
  return [`${repoPath}.ts`, `${repoPath}.js`, `${repoPath}/index.ts`, `${repoPath}/index.js`];
}

/** Read a module and parse it with `parse`; empty when it cannot be found or read. */
async function exportsOf(
  rt: Runtime,
  cwd: string,
  repoPath: string,
  parse: (source: string, file: string) => ReadonlySet<string>
): Promise<ReadonlySet<string>> {
  for (const rel of moduleCandidates(repoPath)) {
    try {
      if (!(await rt.exists(rt.join(cwd, rel)))) continue;
      return parse(await rt.readFile(rt.join(cwd, rel)), rel);
    } catch {
      return new Set();
    }
  }
  return new Set();
}

/** Drop the handler `.set()`/`.update()` writes whose target module exports a persistence client under that name. */
async function dropClientWrites(
  rt: Runtime,
  cwd: string,
  facts: KitModuleFacts[],
  aliases?: readonly KitAlias[]
): Promise<KitModuleFacts[]> {
  const targets = [...new Set(facts.flatMap((f) => (f.storeWriteTargets ?? []).map((w) => w.resolved)))];
  if (targets.length === 0) return facts;
  const byPath = new Map(
    await Promise.all(
      targets.map(
        async (t) => [t, await exportsOf(rt, cwd, t, (src, file) => parseClientExports(src, file, aliases))] as const
      )
    )
  );
  return facts.map((f) => {
    const clients = (f.storeWriteTargets ?? []).filter((w) => byPath.get(w.resolved)?.has(w.imported));
    if (clients.length === 0) return f;
    // One write goes per client: two members of a namespace on one line share a name and a line.
    const left = new Map<string, number>();
    for (const c of clients) left.set(`${c.name}:${c.line}`, (left.get(`${c.name}:${c.line}`) ?? 0) + 1);
    const drop = (w: { name: string; line: number; via: string }) => {
      const n = w.via === 'set-call' ? (left.get(`${w.name}:${w.line}`) ?? 0) : 0;
      if (n > 0) left.set(`${w.name}:${w.line}`, n - 1);
      return n > 0;
    };
    return { ...f, importedStateWrites: f.importedStateWrites.filter((w) => !drop(w)) };
  });
}

/** A `load` an imported factory builds never renders when the function the factory returns always exits. */
async function decideLoadFactories(rt: Runtime, cwd: string, facts: KitModuleFacts[]): Promise<KitModuleFacts[]> {
  const targets = [...new Set(facts.flatMap((f) => (f.pendingLoadFactory ? [f.pendingLoadFactory.resolved] : [])))];
  if (targets.length === 0) return facts;
  const byPath = new Map(
    await Promise.all(targets.map(async (t) => [t, await exportsOf(rt, cwd, t, parseExitFactoryExports)] as const))
  );
  return facts.map((f) => {
    const g = f.pendingLoadFactory;
    return g && byPath.get(g.resolved)?.has(g.name) ? { ...f, loadNeverRenders: true as const } : f;
  });
}

/** A load whose leading guard exits on an imported flag that is the literal `false` never renders. */
async function decideFlagGuards(rt: Runtime, cwd: string, facts: KitModuleFacts[]): Promise<KitModuleFacts[]> {
  const targets = [...new Set(facts.flatMap((f) => (f.pendingFlagGuard ? [f.pendingFlagGuard.resolved] : [])))];
  if (targets.length === 0) return facts;
  const byPath = new Map(
    await Promise.all(targets.map(async (t) => [t, await exportsOf(rt, cwd, t, parseFalseExports)] as const))
  );
  return facts.map((f) => {
    const g = f.pendingFlagGuard;
    const key = g && (g.member ? `${g.name}.${g.member}` : g.name);
    return g && byPath.get(g.resolved)?.has(key!) ? { ...f, loadNeverRenders: true as const } : f;
  });
}

/**
 * Decide the `.set()`/`.update()` calls the parse could not: a call on a binding exported from
 * a server-only location is shared module state when that binding is an in-memory
 * container, and persistence when it is anything else. Only the modules actually targeted are
 * read, so a project whose handlers never write to one pays nothing.
 */
async function arbitrateServerStoreWrites(
  rt: Runtime,
  cwd: string,
  facts: KitModuleFacts[]
): Promise<KitModuleFacts[]> {
  const targets = [...new Set(facts.flatMap((f) => f.pendingServerStoreWrites.map((w) => w.resolved)))];
  if (targets.length === 0) return facts;
  const byPath = new Map(
    await Promise.all(targets.map(async (t) => [t, await exportsOf(rt, cwd, t, parseInMemoryExports)] as const))
  );
  return facts.map((f) => {
    const promoted = f.pendingServerStoreWrites
      .filter((w) => byPath.get(w.resolved)?.has(w.imported))
      .map((w) => ({ name: w.name, line: w.line, via: 'set-call' as const }));
    if (promoted.length === 0) return f;
    return {
      ...f,
      importedStateWrites: [...f.importedStateWrites, ...promoted].sort((a, b) => a.line - b.line)
    };
  });
}
