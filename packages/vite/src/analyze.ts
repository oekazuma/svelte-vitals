import { defineConfig, type Config, type Result, type Summary, type Severity } from '@svelte-vitals/core';
import {
  allRules,
  selectRules,
  withIndexableOff,
  unknownDirectiveIds,
  addFactsDirectives,
  runAnalysis,
  formatFailedRuleWarning,
  skippedFileWarnings,
  computeScore,
  summarize,
  hasFailureAtOrAbove,
  formatConsoleReport,
  formatJsonReportChunks,
  routeNeverSsr,
  type KitModuleFacts,
  type Project,
  type SuppressionDirective
} from '@svelte-vitals/core/internal';
import { loadConfigFile, loadSuppressions, type SuppressionEntry } from 'svelte-vitals';
import type { BuildKitOptions } from './kit-options.js';
import type { SvelteVitalsOptions } from './plugin.js';
import { collectRenderedHeads } from './providers/rendered/collect.js';
import { collectRenderedProject } from './providers/rendered/project.js';
import {
  collectComponentFacts,
  collectKitModuleFacts,
  dropMentionedInvalidations,
  collectSourceFiles,
  dropConstantListEachBlocks
} from './providers/source/components.js';
import { applySourceSuppressions } from './suppressions.js';
import { readPackageVersion } from './version.js';

export interface AnalyzeResult {
  score: number;
  summary: Summary;
  results: Result[];
  consoleReport: string;
  /** Built on read; `jsonReportChunks` writes the same text without holding it in one string. */
  readonly jsonReport: string;
  jsonReportChunks: () => Iterable<string>;
  routeCount: number;
  failed: boolean;
  failOn: Severity;
  /** Non-fatal issues: config-file problems (unknown top-level keys, invalid enum values) and rules that crashed and were skipped. */
  warnings: string[];
}

/**
 * Merge plugin options over an optional loaded config file, per-field precedence (an
 * explicit `options` value wins, otherwise the file, otherwise the built-in default).
 * Extracted so the dev-server fallback (plugin.ts) can build an options-only config
 * without re-reading the config file.
 */
export function mergeConfig(options: SvelteVitalsOptions, fileConfig: Partial<Config> | undefined): Config {
  const weights = options.weights ?? fileConfig?.weights;
  const overrides = options.overrides ?? fileConfig?.overrides;
  const seo = options.seo ?? fileConfig?.seo;
  return defineConfig({
    treatDynamicAs: options.treatDynamicAs ?? fileConfig?.treatDynamicAs ?? 'pass',
    metaComponents: options.metaComponents ?? fileConfig?.metaComponents ?? [],
    rules: withIndexableOff(options.rules ?? fileConfig?.rules, seo) ?? {},
    failOn: options.failOn ?? fileConfig?.failOn ?? 'critical',
    ...(weights !== undefined ? { weights } : {}),
    ...(overrides !== undefined ? { overrides } : {}),
    ...(seo !== undefined ? { seo } : {})
  });
}

/**
 * Resolve the effective config the same way the CLI's `analyzeProject` does — per-field
 * precedence: an explicit `options` value wins, otherwise `svelte-vitals.config.*` in
 * `cwd`, otherwise the built-in default. Shared by build-mode `analyze()` and the dev
 * dashboard (plugin.ts). `warnings` are the config file's non-fatal issues. Throws if
 * the config file itself is invalid (unknown rule id, malformed `overrides`, …) —
 * callers decide whether that's fatal (build) or a fall-back-to-defaults warning (dev).
 */
export async function resolveConfig(
  cwd: string,
  options: SvelteVitalsOptions
): Promise<{ config: Config; warnings: string[] }> {
  const loaded = await loadConfigFile(cwd);
  const config = mergeConfig(options, loaded?.config);
  return { config, warnings: loaded?.warnings ?? [] };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** One route directory segment as a pattern over the rendered (concrete) route path, leading `/` included. */
function segmentPattern(segment: string): string {
  if (/^\[\.\.\.[^\]]+\]$/.test(segment)) return '(?:/.*)?';
  if (/^\[\[[^\]]+\]\]$/.test(segment)) return '(?:/[^/]+)?';
  // Split as SvelteKit's `parse_route_id` does: every odd part is the inside of a parameter's brackets.
  return `/${segment
    .split(/\[(.+?)\](?!\])/)
    .map((part, i) => {
      if (i % 2 === 0) return escapeRegExp(part);
      return part.startsWith('...') ? '.*' : part.startsWith('[') ? '[^/]*' : '[^/]+';
    })
    .join('')}`;
}

/** A route's page component, with an optional `@segment` layout reset. */
const PAGE_FILE_RE = /^src\/routes\/(.*?)\/?\+page(?:@[^/]*)?\.svelte$/;
/** A module that can set the `ssr` page option (same file set as core's `seo/ssr-disabled`). */
const PAGE_OPTION_FILE_RE = /^src\/routes\/(.*?)\/?\+(page|layout)(?:\.server)?\.[jt]s$/;

/** A route directory's URL segments, as SvelteKit's `affects_path` tells them from `(group)` directories: `(a)(b)` is one. */
function urlSegments(dir: string): string[] {
  return dir.split('/').filter((s) => s !== '' && !/^\([^)]+\)$/.test(s));
}

/** A route directory as a pattern over rendered paths. */
function routePattern(dir: string, subtree: boolean): RegExp {
  const path = urlSegments(dir).map(segmentPattern).join('');
  return new RegExp(subtree ? `^${path}(?:/.*)?$` : `^${path}$`);
}

/**
 * Routes whose prerendered HTML is the app shell rather than the page: SvelteKit still writes a
 * file for an `ssr = false` route, but its `<head>` and body only exist once the client renders,
 * so every rendered head/heading/landmark check would report the page as empty. Each page takes the
 * nearest `ssr` export along its own files and its layout chain, resets followed, as the CLI reads it
 * (`routeNeverSsr`), so a page that sets `ssr = true` under a disabled layout is read. Only a literal
 * `true` turns SSR back on here: an option file that did not parse, or an `ssr` export the analyzer
 * cannot read (an imported value), inherits instead, since analyzing a shell would report it empty,
 * and a route no page in `sourceFiles` can match is a shell when any `ssr = false` module's
 * route covers it. A page without brackets in its path wins over one with `[param]` or `[...rest]`,
 * but not always over one with `[[optional]]`: Kit sorts `/[[lang]]/about` as `/about`, before
 * `/en/about`. Kit's order is not modelled beyond that: a route is a shell when any page that may win
 * it is, so `/[...rest]` with `ssr = false` also claims a page of `/docs/[slug]` — the warning lists
 * the skipped routes so a wrong skip is visible.
 */
export function ssrDisabledRouteMatcher(
  kitModules: readonly KitModuleFacts[],
  sourceFiles: readonly string[]
): (route: string) => boolean {
  const scope = {
    kitModules: kitModules.map((m) =>
      m.parseFailed || (m.ssrEnabled && !m.ssrTrue) ? { ...m, parseFailed: undefined, ssrEnabled: undefined } : m
    ),
    sourceFiles: [...sourceFiles]
  };
  const pages: { path: string; pattern: RegExp; shell: boolean }[] = [];
  for (const file of sourceFiles) {
    const match = PAGE_FILE_RE.exec(file);
    if (match) {
      const dir = match[1]!;
      pages.push({
        path: urlSegments(dir).join('/'),
        pattern: routePattern(dir, false),
        shell: routeNeverSsr(file, scope)
      });
    }
  }
  const disabled: RegExp[] = [];
  for (const m of kitModules) {
    const match = m.ssrDisabled ? PAGE_OPTION_FILE_RE.exec(m.file) : null;
    if (match) disabled.push(routePattern(match[1]!, match[2] === 'layout'));
  }
  // The root route is '' here so every all-optional prefix (root, `[[lang]]`, `[...rest]`) accepts it.
  return (route) => {
    const r = route === '/' ? '' : route;
    const matched = pages.filter((p) => p.pattern.test(r));
    if (matched.length === 0) return disabled.some((p) => p.test(r));
    const fixed = matched.filter((p) => !p.path.includes('['));
    const canWin = fixed.length > 0 ? [...fixed, ...matched.filter((p) => p.path.includes('[['))] : matched;
    return canWin.some((p) => p.shell);
  };
}

/**
 * Collect prerendered heads + project facts + component facts, run the core pipeline, and
 * format reports. Config precedence: see `resolveConfig`. Pass `resolved` when the caller
 * already resolved config and loaded `svelte-vitals-suppressions.json` itself (build mode does
 * both outside `analyze`'s try/catch so a validation error fails the build instead of being
 * caught as an analysis error); `suppressions: undefined` means the file does not exist.
 */
export async function analyze(
  prerenderPagesDir: string,
  cwd: string,
  options: SvelteVitalsOptions,
  extraProjectFacts?: Partial<Project>,
  resolved?: { config: Config; warnings: string[]; suppressions: SuppressionEntry[] | undefined },
  viteConfigFile?: string | null,
  kitOptions?: BuildKitOptions
): Promise<AnalyzeResult> {
  const { config, warnings } = resolved ?? (await resolveConfig(cwd, options));
  const suppressions = resolved ? resolved.suppressions : loadSuppressions(cwd);

  // collectRenderedProject needs htmlLang out of the rendered-head parse pass, so it can't
  // join the Promise.all below; components/sourceFiles have no such dependency and do.
  const [rendered, componentFacts, sourceFiles] = await Promise.all([
    collectRenderedHeads(prerenderPagesDir),
    collectComponentFacts(cwd),
    collectSourceFiles(cwd)
  ]);
  const project = {
    ...(await collectRenderedProject(cwd, rendered.htmlLang, viteConfigFile, kitOptions)),
    ...extraProjectFacts
  };
  const [kitModules, listedFacts] = await Promise.all([
    collectKitModuleFacts(cwd, project.kitAliases),
    dropConstantListEachBlocks(cwd, componentFacts, project.componentAliases ?? project.kitAliases)
  ]);
  const components = await dropMentionedInvalidations(cwd, listedFacts, kitModules, sourceFiles);
  // The shell's `<html lang>` is still app.html's, so htmlLang above keeps reading every file.
  const isShell = project.kitHashRouter ? () => true : ssrDisabledRouteMatcher(kitModules, sourceFiles);
  const shellCause = project.kitHashRouter ? 'the hash router' : 'ssr = false';
  const keep = <T extends { route: string }>(items: T[]): T[] => items.filter((i) => !isShell(i.route));
  const heads = keep(rendered.heads);
  const headings = keep(rendered.headings);
  const images = keep(rendered.images);
  const a11y = keep(rendered.a11y);
  const shells = rendered.heads
    .filter((h) => isShell(h.route))
    .map((h) => h.route)
    .sort();
  // With no page read there is no rendered <html> to take `lang` from, so "missing" would be a guess.
  const selected = selectRules(allRules, config).filter((r) => rendered.heads.length > 0 || r.id !== 'seo/html-lang');
  if (shells.length > 0) {
    const shown = shells.slice(0, 10);
    const list =
      shells.length > shown.length
        ? `${shown.join(', ')}, … and ${shells.length - shown.length} more`
        : shown.join(', ');
    warnings.push(
      `skipped ${shells.length} prerendered route(s) with ${shellCause} — their HTML is the app shell, not the page; ` +
        `run \`npx svelte-vitals\` to check them from source: ${list}`
    );
  }
  // Rendered collection marks every route fully resolved, so the opt-in open-world rule can
  // never fire here — say so instead of holding a silent no-op lever (design 2026-08-21).
  if (selected.some((r) => r.id === 'a11y/unverified-id-ref')) {
    warnings.push(
      'a11y/unverified-id-ref has no effect in rendered mode — the prerendered document is always fully resolved.'
    );
  }
  // Rendered-mode route findings anchor to the prerendered HTML with `line: 0`, so directives reach
  // only what has a source line here: the component and Kit-module findings, plus
  // the project rules that point into a config file. The pass runs all the same, so a rule gaining a
  // line-anchored finding is covered in both pipelines without a second wiring step.
  const directives = new Map<string, readonly SuppressionDirective[]>();
  addFactsDirectives(directives, { ...project, components, kitModules });
  const analysis = await runAnalysis(
    selected,
    { heads, headings, images, a11y, project, components, config, kitModules, sourceFiles },
    directives
  );
  const { examined, failedRules, scoringConfig } = analysis;
  let results = analysis.results;
  if (suppressions !== undefined) {
    const applied = applySourceSuppressions(results, suppressions, config);
    results = applied.results;
    warnings.push(...applied.notices);
  }
  // Surfaced through the same `warnings` channel as config-file issues (plugin.ts logs each with
  // `console.warn`). A file the collectors could not read or parse contributes empty facts, so its
  // findings go missing rather than showing as fixed — the build has to say so, exactly as the CLI
  // does, and through the same formatter so the two never drift apart.
  warnings.push(...skippedFileWarnings([...components, ...kitModules]));
  warnings.push(...unknownDirectiveIds(directives, allRules));
  for (const f of failedRules) warnings.push(formatFailedRuleWarning(f));

  const { score } = computeScore(results, scoringConfig);
  const summary = summarize(results, scoringConfig);
  const failed = hasFailureAtOrAbove(summary, scoringConfig.failOn);

  const coverageNote =
    `Analyzed ${heads.length} prerendered route(s)${shells.length > 0 ? ` (skipped ${shells.length} with ${shellCause})` : ''}. ` +
    'SSR/dynamic routes are not covered — run `npx svelte-vitals` for those.\n' +
    `Scanned ${components.length} component(s) under src/ for Correctness/Security/Architecture/Accessibility/Bundle findings.`;
  const consoleReport =
    formatConsoleReport(results, scoringConfig, { mode: 'rendered / plugin' }) + '\n' + coverageNote + '\n';
  const jsonReportChunks = () =>
    formatJsonReportChunks(
      results,
      scoringConfig,
      { version: readPackageVersion() },
      selected.map((r) => r.id),
      examined
    );

  return {
    score,
    summary,
    results,
    consoleReport,
    get jsonReport() {
      return [...jsonReportChunks()].join('');
    },
    jsonReportChunks,
    // Prerendered files found, shells included: plugin.ts warns on 0 that route analysis was skipped,
    // which an all-shell SPA (whose pages were read, then skipped) must not trigger.
    routeCount: rendered.heads.length,
    failed,
    failOn: scoringConfig.failOn,
    warnings
  };
}
