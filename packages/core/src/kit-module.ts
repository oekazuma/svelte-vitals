import type { BasePathLinkFact, SuppressionDirective } from './component.js';
import type { RuleContext } from './rule.js';
import type { Project } from './types.js';

/**
 * Facts parsed from one SvelteKit route/hooks file for the SSR shared-state rules
 * (the security kit-module rules). Collected by `collectKitModuleFacts` (static/CLI + vite build mode).
 */
export interface KitModuleFacts {
  /** Repo-relative source file. */
  file: string;
  /** 'server' = runs only on the server (+*.server, +server, hooks.server, *.remote); 'universal' = +page.ts/+layout.ts (still runs on the server during SSR). */
  kind: 'server' | 'universal';
  /** Module-scope let/var reassigned from inside a function (security/server-module-state). */
  moduleStateReassignments: { name: string; line: number; inHandler: boolean }[];
  /** Writes to an imported binding from inside an exported handler (security/handler-state-write). */
  importedStateWrites: { name: string; line: number; via: 'assignment' | 'set-call' }[];
  /** Writes to an imported binding outside handlers — top level or helper functions (security/shared-state-import's write flavour). */
  importedStateWritesOutsideHandlers: { name: string; line: number }[];
  /**
   * `.set()`/`.update()` in a handler on an import resolving to a server-only location.
   * The call shape alone cannot tell a persistence client (`db.set(…)`) from a hand-rolled
   * in-memory store, so the decision needs the target module — which this pure parse cannot
   * read. `collectKitModuleFacts` resolves each one and promotes the in-memory ones into
   * `importedStateWrites`; a consumer that ignores this field sees the pre-arbitration
   * behaviour, i.e. every one of these exempt.
   */
  pendingServerStoreWrites: { name: string; imported: string; resolved: string; line: number }[];
  /** The targets of the `.set()`/`.update()` writes recorded in `importedStateWrites` from a handler, for the collector to drop those that reach a persistence client. */
  storeWriteTargets?: { name: string; imported: string; resolved: string; line: number }[];
  /** Value imports whose specifier resolves to a repo-local `.svelte.ts`/`.svelte.js` runes module (security/shared-state-import). */
  runesModuleImports: { source: string; resolved: string; names: string[]; line: number }[];
  /** Svelte lifecycle/context calls that run outside component initialisation — top level, handler bodies, or the `init` hook (correctness/orphan-lifecycle). */
  lifecycleCalls: {
    name: string;
    line: number;
    inHandler: boolean;
  }[];
  /** Browser-global reads in server-executed positions — top level, handler bodies, the `init` hook (correctness/server-browser-global). */
  browserGlobalRefs: {
    name: string;
    line: number;
    inHandler: boolean;
    inInit?: true;
    /** Set on a read of a `navigator` member Node defines whose value is used up where it is read, e.g. 'userAgent': it yields the server's value and leaves none of the server's string to throw on. */
    definedMember?: string;
    /** Set on a read of any other `navigator` member whose value is used up where it is read, e.g. 'onLine': it is `undefined` on Node, and nothing is left of it to throw on. */
    absentMember?: string;
  }[];
  /** `redirect()` / `error()` calls whose throw the `catch` around them takes and does not pass on (correctness/swallowed-throw). */
  swallowedThrows?: { name: 'redirect' | 'error'; line: number }[];
  /** `fail()` calls that never reach the form: dropped, thrown, or returned from `load`. `outsideAction` marks one where no form action runs (correctness/misused-fail). */
  misusedFails?: { use: 'dropped' | 'thrown' | 'returned'; outsideAction?: true; line: number }[];
  /** Root-relative `redirect()` literals in this Kit module (correctness/base-path-navigation). */
  basePathLinks: BasePathLinkFact[];
  /** Set when this file disables SSR via `export const ssr = false` or `= dev` (inline or same-file alias export) — the declaration's line (seo/ssr-disabled). */
  ssrDisabled?: { line: number };
  /** Set when this file exports `ssr` as the literal `false`; implies `ssrDisabled`. */
  ssrFalse?: true;
  /** Set when SvelteKit cannot read this file's page options from its source (see `readsOptionsStatically` in kit-module-parse.ts): it then imports this node's universal module on the server, and no node below inherits an option from here or above. */
  pageOptionsOpaque?: true;
  /** Set when this file exports `ssr` as anything but a literal `false` (`true`, a computed value, a re-export) — it may turn SSR back on under a layout's `ssr = false` (see `appSsrDisabled`, `routeNeverSsr`). */
  ssrEnabled?: true;
  /** Set when this file exports `ssr` as the literal `true` (inline or same-file alias export); implies `ssrEnabled`. */
  ssrTrue?: true;
  /** Set when this file disables client-side rendering via `export const csr = false` (inline or same-file alias export). With no client runtime, a universal load only runs during SSR — performance/load-waterfall's browser-waterfall premise doesn't hold. */
  csrDisabled?: { line: number };
  /** Set when this file exports `csr` as anything but `false` — it may turn CSR back on under a layout's `csr = false` (see `universalNeverCsr`). */
  csrEnabled?: true;
  /** Set when the exported `load` redirects or throws `error()` on every call — every path through its body reaches a `redirect()`/`error()` before any `return`, directly or through a same-file top-level function that always does (see `loadNeverRenders` in kit-module-parse.ts). A `+page` module carrying it means the route never renders its own page. */
  loadNeverRenders?: true;
  /** Set when the exported `load` redirects or errors on every call once `if (building)` (from `$app/environment` or `$app/env`) is read false, as on every request; the page renders only if its route is prerendered (see `prerenderExported`). */
  loadNeverRendersOutsideBuild?: true;
  /** The module exports `prerender`, in any form. */
  prerenderExported?: true;
  /** The request paths the exported `handle` of a hooks file answers before calling `resolve` (see `handleAnsweredPaths` in kit-module-parse.ts): a route they cover never renders. */
  answeredPaths?: { op: 'eq' | 'starts'; v: string }[];
  /** The string literals a `transformPageChunk` the exported `handle` passes to `resolve` replaces in the page HTML (`html.replace('<!--seo-head-->', …)`). */
  pageChunkTokens?: string[];
  /** The imported flag a load's leading guard reads (`if (!FLAG) redirect(…)`): `collectKitModuleFacts` sets `loadNeverRenders` when that export is the literal `false`. */
  pendingFlagGuard?: { resolved: string; name: string; member?: string };
  /** The imported factory `export const load = factory(…)` calls: `collectKitModuleFacts` sets `loadNeverRenders` when the function it returns redirects or errors on every call. */
  pendingLoadFactory?: { resolved: string; name: string };
  /** Set when the exported `load` sends a request without a session away before rendering (see `loadGatesOnLocals` in kit-module-parse.ts); every route under a `+layout` carrying it is behind a login. */
  loadGated?: true;
  /** Sequential-await analysis of the exported `load` function (performance/load-waterfall, performance/sequential-awaits): 1-based lines of await sites that depend on an earlier await's result, and of sites independent of all earlier awaits. Set only when at least one list is non-empty. */
  loadWaterfalls?: { dependentLines: number[]; independentLines: number[] };
  /** Set when this file takes form submissions: form `actions`, or a `POST`/`PUT`/`PATCH`/`DELETE`/`fallback` endpoint (security/csrf-disabled). */
  acceptsForms?: true;
  /** The names in a `+page.server` file's `actions`, empty when it exports none; absent when its source does not list them all (correctness/missing-form-action). */
  formActions?: string[];
  /** The keys this file passes to `depends()`, `${…}` standing for each part only known at run time (correctness/unmatched-invalidate). */
  dependsKeys?: string[];
  /** Set on a hooks file that reads the request's `Origin`, `Referer` or `Sec-Fetch-Site` header, imports something named after the origin, or names something after CSRF: the app checks cross-site requests itself (security/csrf-disabled). */
  checksRequestOrigin?: true;
  /** Inline `svelte-vitals-disable-next-line` directives in this file. */
  suppressions: SuppressionDirective[];
  /** Set when the file failed to read or parse and these facts are the empty fallback — the file was NOT analyzed. */
  parseFailed?: true;
  /** Set when the file could not be READ — an environment problem, not a malformed module. */
  readFailed?: true;
}

/** The root layout — its page options cover the whole app. */
export const ROOT_LAYOUT_RE = /^src\/routes\/\+layout(\.server)?\.(ts|js)$/;

/** Files whose `ssr` export is a page option — it has no effect in `+server` endpoints or hooks files. */
export const PAGE_OPTION_FILE_RE = /\+(page|layout)(\.server)?\.(ts|js)$/;

const appSsrCache = new WeakMap<readonly KitModuleFacts[], boolean>();

/**
 * Whether no page is ever server-rendered: the hash router, or a root layout exporting `ssr = false`
 * that no page-option file might turn back on. Universal loads and components then run only in the
 * browser; server files (`+page.server`, `+server`, hooks) still run on the server.
 */
export function appSsrDisabled(scope: SsrScope): boolean {
  if (scope.project?.kitHashRouter) return true;
  const kitModules = scope.kitModules;
  if (!kitModules) return false;
  let hit = appSsrCache.get(kitModules);
  if (hit === undefined) {
    hit =
      kitModules.some((m) => m.ssrDisabled && ROOT_LAYOUT_RE.test(m.file)) &&
      !kitModules.some((m) => PAGE_OPTION_FILE_RE.test(m.file) && (m.ssrEnabled || m.parseFailed));
    appSsrCache.set(kitModules, hit);
  }
  return hit;
}

/** The rule-context fields the per-route SSR resolution reads. */
export type SsrScope = Pick<RuleContext, 'kitModules' | 'components' | 'sourceFiles'> & {
  project?: Pick<Project, 'kitHashRouter'>;
};

const ROUTES_DIR = 'src/routes';
/** A `+page`/`+layout` file: its directory, kind, and the `@segment` layout reset (on `.svelte` names). */
const ROUTE_FILE_RE = /^(src\/routes(?:\/.+)?)\/\+(page|layout)(?:@([^/]*))?(?:\.server)?\.(?:svelte|ts|js)$/;

const parentDir = (dir: string): string | undefined =>
  dir === ROUTES_DIR ? undefined : dir.slice(0, dir.lastIndexOf('/'));

/** The nearest ancestor-or-self directory a `@segment` reset names (`''` is the root). */
function resetTarget(dir: string | undefined, segment: string): string | undefined {
  for (let d = dir; d !== undefined; d = parentDir(d)) {
    if (segment === '' ? d === ROUTES_DIR : d.slice(d.lastIndexOf('/') + 1) === segment) return d;
  }
  return undefined;
}

type RenderOption = 'ssr' | 'csr';
const routeOptionCache = {
  ssr: new WeakMap<SsrScope, Map<string, boolean>>(),
  csr: new WeakMap<SsrScope, Map<string, boolean>>()
};
const optionOn = (m: KitModuleFacts, option: RenderOption) =>
  m.parseFailed || (option === 'ssr' ? m.ssrEnabled : m.csrEnabled);
const optionOff = (m: KitModuleFacts, option: RenderOption) =>
  (option === 'ssr' ? m.ssrDisabled : m.csrDisabled) !== undefined;

/**
 * Per route directory, whether `ssr` or `csr` is off for its page (`page:<dir>`) or layout
 * (`layout:<dir>`). A page takes the nearest export of the option along its own files and then its
 * layout chain, following `+page@x`/`+layout@x` resets as SvelteKit does; an export other than
 * `false` (or `dev`), or an unparsed option file, counts as on. A layout is off only when every page
 * using it is — and the root layout also needs its own opt-out, since it wraps the 404 page.
 */
function routeOptionOff(scope: SsrScope, which: RenderOption): Map<string, boolean> {
  const kitModules = scope.kitModules ?? [];
  let hit = routeOptionCache[which].get(scope);
  if (hit) return hit;
  // At one node SvelteKit takes the universal module's export over the server module's.
  const own = { universal: new Map<string, 'on' | 'off'>(), server: new Map<string, 'on' | 'off'>() };
  for (const m of kitModules) {
    const match = ROUTE_FILE_RE.exec(m.file);
    if (!match) continue;
    const key = `${match[2]}:${match[1]}`;
    if (optionOn(m, which)) own[m.kind].set(key, 'on');
    else if (optionOff(m, which)) own[m.kind].set(key, 'off');
  }
  const option = new Map([...own.server, ...own.universal]);
  hit = new Map();
  for (const [dir, chain] of pageChains(scope)) {
    const nearest = [`page:${dir}`, ...chain.map((l) => `layout:${l}`)].map((k) => option.get(k)).find(Boolean);
    const off = nearest === 'off';
    hit.set(`page:${dir}`, off);
    for (const l of chain) hit.set(`layout:${l}`, (hit.get(`layout:${l}`) ?? true) && off);
  }
  if (option.get(`layout:${ROUTES_DIR}`) !== 'off') hit.delete(`layout:${ROUTES_DIR}`);
  routeOptionCache[which].set(scope, hit);
  return hit;
}

interface RouteTree {
  /** Page directory → the `@segment` reset of its `+page` file. */
  pages: Map<string, string | undefined>;
  /** Layout directory → the `@segment` reset of its `+layout` file. */
  layouts: Map<string, string | undefined>;
  /** `page:<dir>` / `layout:<dir>` → the node's modules, the universal one first: SvelteKit takes its export over the server one's. */
  modules: Map<string, KitModuleFacts[]>;
}

const treeCache = new WeakMap<SsrScope, RouteTree>();

function routeTree(scope: SsrScope): RouteTree {
  let hit = treeCache.get(scope);
  if (hit) return hit;
  hit = { pages: new Map(), layouts: new Map(), modules: new Map() };
  const files = [
    ...(scope.sourceFiles ?? []),
    ...(scope.components ?? []).map((c) => c.file),
    ...(scope.kitModules ?? []).map((m) => m.file)
  ];
  for (const file of files) {
    const match = ROUTE_FILE_RE.exec(file);
    if (!match) continue;
    const map = match[2] === 'page' ? hit.pages : hit.layouts;
    if (match[3] !== undefined || !map.has(match[1]!)) map.set(match[1]!, match[3]);
  }
  for (const m of scope.kitModules ?? []) {
    const match = ROUTE_FILE_RE.exec(m.file);
    if (!match) continue;
    const key = `${match[2]}:${match[1]}`;
    const others = hit.modules.get(key) ?? [];
    hit.modules.set(key, m.kind === 'universal' ? [m, ...others] : [...others, m]);
  }
  treeCache.set(scope, hit);
  return hit;
}

/** The layout directories from `from` up, nearest first, following `+layout@x` resets as SvelteKit does. */
function layoutsFrom(from: string | undefined, { layouts }: RouteTree): string[] {
  const chain: string[] = [];
  for (let d = from; d !== undefined;) {
    const layoutReset = layouts.get(d);
    if (layouts.has(d)) chain.push(d);
    d = layoutReset === undefined ? parentDir(d) : resetTarget(parentDir(d), layoutReset);
  }
  return chain;
}

const chainCache = new WeakMap<SsrScope, Map<string, string[]>>();

/** Per page directory, the layout directories that wrap it, nearest first, following its `+page@x` reset as SvelteKit does. */
function pageChains(scope: SsrScope): Map<string, string[]> {
  let hit = chainCache.get(scope);
  if (hit) return hit;
  const tree = routeTree(scope);
  hit = new Map();
  for (const [dir, reset] of tree.pages)
    hit.set(dir, layoutsFrom(reset === undefined ? dir : resetTarget(dir, reset), tree));
  chainCache.set(scope, hit);
  return hit;
}

/** Whether a `+page` file's route sends requests without a session away: its own load or a wrapping layout's does (`loadGated`). */
export function routeGated(file: string, scope: SsrScope): boolean {
  const match = ROUTE_FILE_RE.exec(file);
  if (!match || match[2] !== 'page') return false;
  const gated = new Set<string>();
  for (const m of scope.kitModules ?? []) {
    const g = m.loadGated && m.kind === 'server' ? ROUTE_FILE_RE.exec(m.file) : null;
    if (g) gated.add(`${g[2]}:${g[1]}`);
  }
  if (gated.size === 0) return false;
  const chain = pageChains(scope).get(match[1]!) ?? [];
  return gated.has(`page:${match[1]}`) || chain.some((l) => gated.has(`layout:${l}`));
}

/**
 * Whether a `+page` file's route never renders because a layout above it redirects or errors in its
 * `load` on every call (`loadNeverRenders`). Not the root layout: one that sent every request away
 * would leave the app nothing to serve, so that reading is more likely wrong than the app, and acting
 * on it would silence every route.
 */
export function layoutNeverRenders(file: string, scope: SsrScope): boolean {
  const match = ROUTE_FILE_RE.exec(file);
  if (!match || match[2] !== 'page') return false;
  const dead = new Set<string>();
  for (const m of scope.kitModules ?? []) {
    const layout = m.loadNeverRenders ? ROUTE_FILE_RE.exec(m.file) : null;
    if (layout?.[2] === 'layout' && layout[1] !== ROUTES_DIR) dead.add(layout[1]!);
  }
  return dead.size > 0 && (pageChains(scope).get(match[1]!) ?? []).some((dir) => dead.has(dir));
}

/**
 * Whether a `+page` file's route never renders because its own `load` redirects or errors on every
 * request, a build-time `if (building)` aside (`loadNeverRendersOutsideBuild`), and nothing on its chain
 * exports `prerender`, so the build never renders it either.
 */
export function pageRendersOnlyWhenBuilding(file: string, scope: SsrScope): boolean {
  const match = ROUTE_FILE_RE.exec(file);
  if (!match || match[2] !== 'page') return false;
  const at = (m: KitModuleFacts) => ROUTE_FILE_RE.exec(m.file);
  const modules = scope.kitModules ?? [];
  if (!modules.some((m) => m.loadNeverRendersOutsideBuild && at(m)?.[2] === 'page' && at(m)?.[1] === match[1]))
    return false;
  const layouts = new Set([match[1]!, ...(pageChains(scope).get(match[1]!) ?? [])]);
  return !modules.some((m) => {
    const where = m.prerenderExported ? at(m) : null;
    return !!where && (where[2] === 'page' ? where[1] === match[1] : layouts.has(where[1]!));
  });
}

/** Whether a `+page`/`+layout` file (module or component) belongs to a route that is never server-rendered. */
export function routeNeverSsr(file: string, scope: SsrScope): boolean {
  const match = ROUTE_FILE_RE.exec(file);
  return !!match && (appSsrDisabled(scope) || routeOptionOff(scope, 'ssr').get(`${match[2]}:${match[1]}`) === true);
}

/** Whether a universal `+page`/`+layout` module never runs in the browser: every page it serves has `csr` off, its own or inherited. */
export function universalNeverCsr(m: KitModuleFacts, scope: SsrScope): boolean {
  if (m.kind !== 'universal') return false;
  const match = ROUTE_FILE_RE.exec(m.file);
  return !!match && routeOptionOff(scope, 'csr').get(`${match[2]}:${match[1]}`) === true;
}

/**
 * Whether SvelteKit never imports a universal `+page`/`+layout` module on the server: going up from the
 * module's node, the first `ssr` export is a literal `false`, before any node whose options SvelteKit
 * cannot read from the source (nothing is inherited from that one or from above it). A page below that
 * turns `ssr` back on does not change it, since SvelteKit decides per node.
 */
export function universalOffServer(m: KitModuleFacts, scope: SsrScope): boolean {
  const match = m.kind === 'universal' ? ROUTE_FILE_RE.exec(m.file) : null;
  if (!match) return false;
  const tree = routeTree(scope);
  const dir = match[1]!;
  const page = match[2] === 'page';
  const layouts = page ? pageChains(scope).get(dir)! : layoutsFrom(dir, tree);
  const nodes = [...(page ? [`page:${dir}`] : []), ...layouts.map((l) => `layout:${l}`)];
  for (const node of nodes) {
    const files = tree.modules.get(node) ?? [];
    if (files.some((f) => f.pageOptionsOpaque || f.parseFailed)) return false;
    const own = files.find((f) => f.ssrFalse || f.ssrEnabled);
    if (own) return own.ssrFalse === true;
  }
  return false;
}

/**
 * Whether a universal `+page`/`+layout` module's `load` never runs on the server: SvelteKit never imports
 * the module there, `ssr` is off app-wide, or it is off for every page the module serves, its own or
 * inherited. A layout no page uses goes by its own export.
 */
export function universalNeverSsr(m: KitModuleFacts, scope: SsrScope): boolean {
  if (m.kind !== 'universal') return false;
  const match = ROUTE_FILE_RE.exec(m.file);
  const off = match ? routeOptionOff(scope, 'ssr').get(`${match[2]}:${match[1]}`) : undefined;
  return universalOffServer(m, scope) || appSsrDisabled(scope) || (off ?? m.ssrDisabled !== undefined);
}
