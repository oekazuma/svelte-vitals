import { type Detection } from '@svelte-vitals/core';
import {
  ROBOTS_SOURCE_PATHS,
  ROOT_FILE_ENDPOINT_GLOB,
  SITEMAP_SOURCE_PATHS,
  SVELTE_CONFIG_FILES,
  VITE_CONFIG_FILES,
  collectSuppressions,
  findMinifyDisabled,
  lineOf,
  resolveKitAliases,
  withInstalledPackages,
  withPackageImports,
  withWorkspacePackages,
  resolveKitPathsBase,
  resolveKitCsrfDisabled,
  resolveKitHashRouter,
  hasRel,
  servesRootFile,
  type Project,
  type Runtime
} from '@svelte-vitals/core/internal';
import { parseHeadTags, type ParsedTag } from './parse.js';
import { findInstalledPackages, findWorkspacePackages } from './workspace.js';

/** Thrown when the target directory is not a SvelteKit project (CLI maps to exit 2). */
export class ProjectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectError';
  }
}

const ROUTES_DIR = 'src/routes';

/**
 * Minimum Svelte/SvelteKit major versions this tool's rules assume (Svelte 5 runes —
 * `$props()`/`$state()`/`$derived()` — and SvelteKit 2 APIs). Advisory only: an older
 * project still gets analyzed normally, but rules that key off runes syntax (e.g.
 * correctness/stale-prop-derivation, correctness/prop-mutation) can't recognize the
 * legacy (`export let`, `$:`) equivalent of the same bugs, so findings may be incomplete.
 */
const MIN_SVELTE_MAJOR = 5;
const MIN_KIT_MAJOR = 2;

/**
 * The leading integer in a semver range specifier (`^5.56.6` → 5, `>=4.0.0` → 4); undefined
 * for an empty/unparsable string (`*`, `latest`, `workspace:*`, …) — never guessed. Anchored
 * to the start of the (optionally operator-prefixed) string, not a bare digit search — a
 * `file:../svelte-4` path or a `github:sveltejs/svelte#v4` git specifier contains a `4` too,
 * but isn't a version declaration at all, so it must not be read as "major 4".
 */
function leadingMajor(range: string | undefined): number | undefined {
  const m = range ? /^(?:[\^~]|>=|<=|>|<|=)?\s*(\d+)/.exec(range.trim()) : null;
  return m ? Number(m[1]) : undefined;
}

/**
 * Warn (never block) when the analyzed project declares a Svelte or SvelteKit version
 * below the floor rules assume — read from package.json's declared range, same source
 * `detectProject` already uses for the `@sveltejs/kit` presence check. A missing/
 * unparsable package.json or an unparsable version range yields no warning (silent,
 * consistent with `detectProject`'s own conservative fallbacks) rather than guessing.
 */
export async function checkVersionFloor(rt: Runtime, cwd: string): Promise<string[]> {
  const pkgPath = rt.join(cwd, 'package.json');
  if (!(await rt.exists(pkgPath))) return [];
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(await rt.readFile(pkgPath));
  } catch {
    return [];
  }

  const warnings: string[] = [];
  const svelteRange = pkg.dependencies?.svelte ?? pkg.devDependencies?.svelte;
  const svelteMajor = leadingMajor(svelteRange);
  if (svelteMajor !== undefined && svelteMajor < MIN_SVELTE_MAJOR) {
    warnings.push(
      `this project declares svelte "${svelteRange}", but rules assume Svelte ${MIN_SVELTE_MAJOR}+ (runes) — ` +
        `findings may miss the legacy (export let / $:) equivalent of runes-only checks.`
    );
  }
  const kitRange = pkg.dependencies?.['@sveltejs/kit'] ?? pkg.devDependencies?.['@sveltejs/kit'];
  const kitMajor = leadingMajor(kitRange);
  if (kitMajor !== undefined && kitMajor < MIN_KIT_MAJOR) {
    warnings.push(
      `this project declares @sveltejs/kit "${kitRange}", but rules assume SvelteKit ${MIN_KIT_MAJOR}+ — some checks may not apply.`
    );
  }
  return warnings;
}

/**
 * Verify the cwd is a SvelteKit project (design §17): either `@sveltejs/kit`
 * appears in package.json, or a svelte.config.js exists alongside src/routes/.
 * Throws ProjectError with a friendly message otherwise.
 */
export async function detectProject(rt: Runtime, cwd: string): Promise<void> {
  const pkgPath = rt.join(cwd, 'package.json');
  let hasKitDep = false;
  if (await rt.exists(pkgPath)) {
    try {
      const pkg = JSON.parse(await rt.readFile(pkgPath)) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      hasKitDep = Boolean(pkg.dependencies?.['@sveltejs/kit'] ?? pkg.devDependencies?.['@sveltejs/kit']);
    } catch {
      // Malformed package.json — fall through to the config-based check.
    }
  }

  const hasConfig =
    (await rt.exists(rt.join(cwd, 'svelte.config.js'))) || (await rt.exists(rt.join(cwd, 'svelte.config.ts')));
  const hasRoutes = await rt.exists(rt.join(cwd, ROUTES_DIR));

  if (hasKitDep || (hasConfig && hasRoutes)) return;

  throw new ProjectError(
    'No SvelteKit project found in the current directory. ' +
      'Run this inside a SvelteKit app, or pass a path (e.g. npx svelte-vitals apps/web). ' +
      'See `svelte-vitals docs show monorepo` for how the app is resolved.'
  );
}

/** Enumerate route page files relative to the project root (design §5, #12: incl. +page@ breakouts). */
export async function enumerateRoutePages(rt: Runtime, cwd: string): Promise<string[]> {
  const [plain, breakout] = await Promise.all([
    rt.glob(`${ROUTES_DIR}/**/+page.svelte`, cwd),
    rt.glob(`${ROUTES_DIR}/**/+page@*.svelte`, cwd)
  ]);
  return [...new Set([...plain, ...breakout])].sort();
}

async function existsAny(rt: Runtime, cwd: string, paths: readonly string[]): Promise<boolean> {
  const found = await Promise.all(paths.map((p) => rt.exists(rt.join(cwd, p))));
  return found.some(Boolean);
}

function detectHtmlLang(html: string): Detection {
  // Match double-quoted, single-quoted, or unquoted lang values (e.g. <html lang=en>).
  const match = /<html[^>]*\slang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(html);
  if (!match) return { presence: 'none', value: 'absent' };
  const value = match[1] ?? match[2] ?? match[3] ?? '';
  return { presence: 'own', value: value.trim().length > 0 ? 'static' : 'absent' };
}

/**
 * Literal ids in the shell. `data-id="…"` and the like are excluded by the lookbehind.
 * Comments and script/style bodies are stripped first — an `id="…"` in them is not an
 * element id, and counting one would silently satisfy a genuinely dangling reference.
 * Attribute names are ASCII case-insensitive (`ID="app"`) and values may be unquoted (`id=app`) — both are valid HTML.
 */
/**
 * Tag names inside `<body>` — the part of the shell that is body content on every route
 * (`<main>%sveltekit.body%</main>` is real, and must count as present). A whole-file scan would
 * count `<html>`/`<head>`/`<meta>`, which are not. Comments and script/style bodies are stripped as
 * for ids; a shell with no `<body>` tag contributes nothing.
 */
function detectAppHtmlBodyTags(html: string): string[] {
  let markup = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style[\s\S]*?<\/style\s*>/gi, '');
  // <template> children are inert until instantiated — the same reading both a11y walks take.
  // Innermost-first, so nested templates empty out without a parser: each pass replaces every
  // template whose body holds no template of its own with a placeholder that no later pass can
  // match, until none is left; the placeholder then becomes an empty <template>, whose own name
  // still counts, as it does in the component walk.
  const innermost = /<template\b[^>]*>(?:(?!<template\b)[\s\S])*?<\/template\s*>/gi;
  for (let prev = ''; prev !== markup;) {
    prev = markup;
    markup = markup.replace(innermost, '\u0000');
  }
  markup = markup.replaceAll('\u0000', '<template></template>');
  // HTML lets </body> be omitted; the body then runs to the end of the document.
  const body = /<body\b[^>]*>([\s\S]*?)(?:<\/body\s*>|$)/i.exec(markup)?.[1];
  if (body === undefined) return [];
  return [...new Set([...body.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)\b/g)].map((m) => m[1]!.toLowerCase()))];
}

function detectAppHtmlIds(html: string): { id: string; line: number }[] {
  // Newline-preserving strip: offsets on the stripped string must still yield correct
  // lines for ids below multi-line comments/scripts/styles.
  const keepNewlines = (m: string) => m.replace(/[^\n]/g, '');
  const markup = html
    .replace(/<!--[\s\S]*?-->/g, keepNewlines)
    .replace(/<script[\s\S]*?<\/script\s*>/gi, keepNewlines)
    .replace(/<style[\s\S]*?<\/style\s*>/gi, keepNewlines);
  // The unquoted alternative rejects a leading '{' so templating placeholders (id={x}) stay out.
  const found = markup.matchAll(/(?<![\w-])id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>{][^\s"'>]*))/gi);
  const out = new Map<string, number>();
  for (const m of found) {
    const id = m[1] ?? m[2] ?? m[3] ?? '';
    if (id && !out.has(id)) out.set(id, lineOf(markup, m.index));
  }
  return [...out].map(([id, line]) => ({ id, line }));
}

const SCRIPT_OR_TAG =
  /<script\b((?:"[^"]*"|'[^']*'|[^"'>])*>[\s\S]*?)<\/script(?:[\s/][^>]*)?>|<\/?[a-z][\w-]*(?:"[^"]*"|'[^']*'|[^"'>])*>/gi;

/**
 * The shell `<head>`'s literal title, meta, canonical, JSON-LD and connection hints, read as a
 * `<svelte:head>` so they parse exactly as a layout's would. A `%…%` placeholder (SvelteKit's own, or
 * one a `transformPageChunk` hook replaces) becomes an expression, so a tag carrying one is present
 * with a dynamic value. A shell the Svelte parser rejects yields nothing. Charset and viewport stay
 * out: their rules are rendered-mode only.
 */
function detectAppHtmlHeadTags(html: string): ParsedTag[] {
  const markup = html
    .replace(/<!--[\s\S]*?-->/g, '')
    // Svelte knows elements by their lowercase name, and ends a script only at a literal `</script>`.
    // Whole tags and scripts are matched, so a `<Name>` in an attribute value or a script body stays as written.
    .replace(SCRIPT_OR_TAG, (tag: string, script?: string) =>
      script === undefined ? tag.replace(/^<\/?[\w-]+/, (name) => name.toLowerCase()) : `<script${script}</script>`
    )
    .replace(/<script\b(?![^>]*\btype\s*=\s*["']?application\/ld\+json)[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style[\s\S]*?<\/style\s*>/gi, '');
  const head = /<head\b[^>]*>([\s\S]*?)(?:<\/head\s*>|<body\b|$)/i.exec(markup)?.[1];
  if (head === undefined) return [];
  let tags: ParsedTag[];
  try {
    // Not inside a JSON-LD body, where `%E2%80%99` is percent-encoding, not a placeholder.
    const expr = head.replace(/(<script\b[\s\S]*?<\/script\s*>)|%[A-Za-z_][\w.-]*%/gi, (m, script) => script ?? '{0}');
    tags = parseHeadTags(`<svelte:head>${expr}</svelte:head>`, 'src/app.html');
  } catch {
    return [];
  }
  return tags
    .filter(
      (t) =>
        t.kind === 'title' ||
        t.kind === 'jsonld' ||
        (t.kind === 'meta' && t.name !== 'charset' && t.name !== 'viewport') ||
        (t.kind === 'link' && ['canonical', 'preconnect', 'dns-prefetch'].some((r) => hasRel(t, r)))
    )
    .map((t) =>
      // A placeholder in a JSON-LD body (a script's text, so never an expression) makes its content unknown;
      // `%E2%` followed by two more hex digits is percent-encoding, not one.
      t.kind === 'jsonld' && t.jsonld !== undefined && /%(?![0-9a-f]{2}%)[a-z_][\w.-]*%/i.test(t.jsonld)
        ? { kind: 'jsonld', value: 'dynamic' }
        : t
    );
}

/** app.html-derived facts sharing one read (io-budget): <html lang>, the leading doctype, shell ids and head tags. */
async function detectAppHtmlFacts(
  rt: Runtime,
  cwd: string
): Promise<
  Pick<
    Project,
    'htmlLang' | 'appHtmlDoctype' | 'appHtmlIds' | 'appHtmlBodyTags' | 'appHtmlHeadTags' | 'appHtmlHeadComments'
  >
> {
  const appHtmlPath = rt.join(cwd, 'src/app.html');
  if (!(await rt.exists(appHtmlPath))) return { htmlLang: { presence: 'none', value: 'absent' } };
  let content: string;
  try {
    content = await rt.readFile(appHtmlPath);
  } catch {
    return { htmlLang: { presence: 'none', value: 'absent' } }; // unreadable — don't guess
  }
  return {
    htmlLang: detectHtmlLang(content),
    // Comments are stripped first, then a simple anchored match — a starred group over a lazy
    // [\s\S]*? is ambiguous across iterations and backtracks exponentially on a comment run
    // with no doctype (measured: ~45 leading comments hang the process).
    appHtmlDoctype: /^\s*<!doctype\s+html/i.test(content.replace(/<!--[\s\S]*?-->/g, '')),
    appHtmlIds: detectAppHtmlIds(content),
    appHtmlBodyTags: detectAppHtmlBodyTags(content),
    appHtmlHeadTags: detectAppHtmlHeadTags(content),
    appHtmlHeadComments:
      /<head\b[^>]*>([\s\S]*?)(?:<\/head\s*>|<body\b|$)/i.exec(content)?.[1]?.match(/<!--[\s\S]*?-->/g) ?? []
  };
}

async function robotsRefsSitemap(rt: Runtime, cwd: string): Promise<boolean | undefined> {
  // Only the static file is statically inspectable; a +server endpoint generates
  // its output at runtime, so we must not guess (no false positives).
  const p = rt.join(cwd, 'static/robots.txt');
  if (!(await rt.exists(p))) return undefined;
  try {
    return /^\s*sitemap:/im.test(await rt.readFile(p));
  } catch {
    return undefined;
  }
}

async function detectViteMinifyDisabled(rt: Runtime, cwd: string): Promise<Project['viteMinifyDisabled']> {
  const exists = await Promise.all(VITE_CONFIG_FILES.map((f) => rt.exists(rt.join(cwd, f))));
  const file = VITE_CONFIG_FILES[exists.indexOf(true)];
  if (!file) return undefined;
  try {
    const source = await rt.readFile(rt.join(cwd, file));
    const hit = findMinifyDisabled(source);
    return hit ? { file, line: hit.line, suppressions: collectSuppressions(source) } : undefined;
  } catch {
    return undefined; // unreadable config — don't guess
  }
}

/**
 * The first config file that exists, with its source. Only the FIRST existing candidate is
 * considered — that is the one the tool would load — so an unreadable first candidate yields
 * null rather than silently falling through to a file that is never loaded.
 */
async function readFirstConfig(
  rt: Runtime,
  cwd: string,
  files: readonly string[]
): Promise<{ file: string; source: string } | null | undefined> {
  for (const file of files) {
    const path = rt.join(cwd, file);
    if (!(await rt.exists(path))) continue;
    try {
      return { file, source: await rt.readFile(path) };
    } catch {
      return null; // unreadable config — don't guess
    }
  }
  return undefined;
}

/**
 * The facts that come out of the Kit config, from ONE pair of reads. Split into two
 * detectors, each reading the configs itself, this would double the collection phase's config
 * reads and move `packages/cli/test/io-budget.test.ts`'s numbers — which is a design decision,
 * not a number edit (AGENTS.md).
 */
async function detectKitConfigFacts(
  rt: Runtime,
  cwd: string
): Promise<
  Pick<Project, 'kitPathsBase' | 'kitHashRouter' | 'csrfDisabled' | 'kitAliases' | 'componentAliases' | 'headAliases'>
> {
  const [vite, svelte, packageJson] = await Promise.all([
    readFirstConfig(rt, cwd, VITE_CONFIG_FILES),
    readFirstConfig(rt, cwd, SVELTE_CONFIG_FILES),
    readFirstConfig(rt, cwd, ['package.json'])
  ]);
  const viteConfig = vite ?? undefined;
  // The `sveltekit()` options of a Vite config this read missed would outrank svelte.config.
  const svelteConfig = vite === null ? undefined : (svelte ?? undefined);
  const kitPathsBase = resolveKitPathsBase(viteConfig, svelteConfig);
  const csrfDisabled = resolveKitCsrfDisabled(viteConfig, svelteConfig);
  const kitAliases = withPackageImports(resolveKitAliases(viteConfig, svelteConfig), packageJson?.source);
  const [workspacePackages, installedPackages] = await Promise.all([
    findWorkspacePackages(rt, cwd, packageJson?.source),
    findInstalledPackages(rt, cwd, packageJson?.source)
  ]);
  const componentAliases = withWorkspacePackages(kitAliases, workspacePackages);
  const headAliases = withInstalledPackages(componentAliases, installedPackages);
  return {
    ...(kitPathsBase ? { kitPathsBase } : {}),
    ...(resolveKitHashRouter(viteConfig, svelteConfig) ? { kitHashRouter: true as const } : {}),
    ...(csrfDisabled ? { csrfDisabled } : {}),
    ...(kitAliases ? { kitAliases } : {}),
    ...(componentAliases !== kitAliases ? { componentAliases } : {}),
    ...(headAliases !== componentAliases ? { headAliases } : {})
  };
}

/** Precompute project-wide facts for project-scope rules (design §10, §11, §17). */
export async function collectProjectFacts(rt: Runtime, cwd: string): Promise<Project> {
  const [hasRobotsFile, hasSitemapFile, endpoints, appHtmlFacts, viteMinifyDisabled, kitConfig] = await Promise.all([
    existsAny(rt, cwd, ROBOTS_SOURCE_PATHS),
    existsAny(rt, cwd, SITEMAP_SOURCE_PATHS),
    rt.glob(ROOT_FILE_ENDPOINT_GLOB, cwd),
    detectAppHtmlFacts(rt, cwd),
    detectViteMinifyDisabled(rt, cwd),
    detectKitConfigFacts(rt, cwd)
  ]);
  const robotsReferencesSitemap = await robotsRefsSitemap(rt, cwd);
  return {
    hasRobotsTxt: hasRobotsFile || endpoints.some((p) => servesRootFile(p, 'robots.txt')),
    hasSitemap: hasSitemapFile || endpoints.some((p) => servesRootFile(p, 'sitemap.xml')),
    ...appHtmlFacts,
    ...(robotsReferencesSitemap !== undefined ? { robotsReferencesSitemap } : {}),
    ...(viteMinifyDisabled ? { viteMinifyDisabled } : {}),
    ...kitConfig
  };
}
