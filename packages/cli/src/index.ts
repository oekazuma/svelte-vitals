import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  defineConfig,
  type Severity,
  type RuleSetting,
  type RuleOverride,
  type Result,
  type Config,
  type Category,
  type JsonReport
} from '@svelte-vitals/core';
import {
  skippedFileWarnings,
  allRules,
  runAnalysis,
  formatConsoleReport,
  formatJsonReport,
  formatAgentReport,
  formatSarifReport,
  formatGithubReport,
  formatGithubNotice,
  formatGithubWarning,
  formatHtmlReport,
  formatMarkdownReport,
  summarize,
  hasFailureAtOrAbove,
  computeHealth,
  selectRules,
  withIndexableOff,
  unknownDirectiveIds,
  settingSeverity,
  formatFailedRuleWarning,
  terminalSafe
} from '@svelte-vitals/core/internal';
import { buildIdRefSkips, idRefSkipWarning, ID_REF_RULE } from './a11y-skips.js';
import { createNodeRuntime } from './runtime/node.js';
import type { ParseCache } from './providers/source/resolve.js';
import { detectProject, ProjectError, checkVersionFloor } from './providers/source/project.js';
import { collectAll } from './collect-all.js';
import { discoverApps } from './discover-apps.js';
import { readPackageVersion, readCoreVersion } from './version.js';
import {
  resolveReporter,
  isAutoDetectedAgent,
  isAutoDetectedGithub,
  isGithubActionsEnv,
  type ReporterName
} from './reporter-resolve.js';
import { getChangedFiles, filterToChangedFiles } from './changed-files.js';
import { checkoutBaseline, filterToNewFindings } from './baseline.js';
import { loadSuppressions, writeSuppressions, applySuppressions, SUPPRESSIONS_FILE } from './suppressions.js';
import { colorEnabled, paletteFor } from './color.js';
import { startMascotSpinner, mascotFitsWidth } from './mascot.js';
import { playMascotGreeting, bubbleFitsWidth } from './speech-bubble.js';
import { loadConfigFile, loadConfigFromPath, type LoadedConfigFile } from './config-file.js';
import { playScoreAnimation, scoreAnimationEnabled } from './pulse-animation.js';
import { resolveRuleSelection } from './rule-selection.js';
import { RETIRED_ACTION, isRetiredActionCaller, workspaceLocationMapper } from './github-actions.js';

export interface RunOptions {
  cwd?: string;
  log?: (line: string) => void;
  errorLog?: (line: string) => void;
  metaComponents?: string[];
  treatDynamicAs?: 'pass' | 'warn' | 'fail';
  /** Restrict analysis to routes whose path matches this glob (matched against the route path without leading slash). */
  route?: string;
  reporter?: ReporterName;
  byRoute?: boolean;
  failOn?: Severity;
  /**
   * A complete replacement for the config file's `rules` map — what the Vite plugin and
   * programmatic callers pass. Whole-field, per the per-field precedence every other config
   * field follows.
   */
  rules?: Record<string, RuleSetting>;
  /**
   * Rule ids to silence on top of `rules`/the config file (--ignore). Unlike `rules`, this
   * never replaces anything — it only ever adds `'off'` entries for the ids listed, so a
   * rule not named here keeps whatever `rules`/the file said for it (design:
   * rules-flag-clobbers-config-options).
   */
  ignoreRules?: string[];
  /** `--rules`: run only these rule ids. Selection; the config file still supplies their options. */
  allowRules?: string[];
  /**
   * `--config`: load this config file instead of discovering one in the analyzed directory.
   * Absolute, or relative to `process.cwd()` — never to `cwd`, so the analyzed directory is
   * not the base.
   */
  configPath?: string;
  /** Per-category weights for the combined Health score (flag > config file > default 1 each). */
  weights?: Partial<Record<Category, number>>;
  /** Restrict analysis to rules in these categories (applied after rules/ignore selection). */
  categories?: Category[];
  /**
   * Override process.env for reporter auto-detection and the GitHub Actions summary, annotation
   * paths and retired-action check (mainly useful in tests).
   */
  env?: NodeJS.ProcessEnv;
  /** Fail (exit 1) when the combined Health score is below this value (0–100). */
  minHealth?: number;
  /** Print only the combined Health score (integer) to stdout. */
  score?: boolean;
  /** Output path for --reporter html (default 'svelte-vitals-report.html'; '-' = stdout). */
  outFile?: string;
  /** Injected file writer for --reporter html (defaults to node:fs writeFileSync). Mainly for tests. */
  writeFile?: (path: string, content: string) => void;
  /** Injected appender for the GitHub Actions job summary (defaults to node:fs appendFileSync). Mainly for tests. */
  appendFile?: (path: string, content: string) => void;
  /** Report only findings in files changed vs the merge-base with this ref ('HEAD' = uncommitted). Undefined = no gating. */
  diffBase?: string;
  /** Report only findings in files staged for commit. Takes precedence over `diffBase`. */
  staged?: boolean;
  /** Report only findings not present when analyzing this git ref (e.g. the PR base). */
  baseline?: string;
  /** Disable applying svelte-vitals-suppressions.json for this run. */
  noSuppressions?: boolean;
  /** Analyze, then (re)write svelte-vitals-suppressions.json with all currently penalized findings and exit 0. */
  updateSuppressions?: boolean;
  /** Disable ANSI color in console output. */
  noColor?: boolean;
  /** Override stdout TTY detection (tests). */
  stdoutIsTTY?: boolean;
  /** Override stderr TTY detection (tests). */
  stderrIsTTY?: boolean;
  /** Override stdin TTY detection (tests). */
  stdinIsTTY?: boolean;
  /** True when the user passed a path argument — discovery must not run (design: never reinterpret an explicit target). */
  explicitPath?: boolean;
  /** Injected picker for the monorepo app selector (bin.ts wires a clack implementation; null = cancelled). */
  selectApp?: (apps: string[]) => Promise<string | null>;
  /** Show every finding uncapped and ungrouped in console output (default false — capped, grouped by rule). */
  verbose?: boolean;
  /** Disable the Health-score reveal animation even on an interactive stdout. */
  noAnimation?: boolean;
  /** Override the stream the score animation writes to (tests). Defaults to process.stdout. */
  stdoutStream?: NodeJS.WriteStream;
  /** Override the stream the analysis-phase progress indicator writes to (tests). Defaults to process.stderr. */
  stderrStream?: NodeJS.WriteStream;
  /** Override the animation's per-frame delay in ms (tests — 0 runs the real frame loop near-instantly). Defaults to the animation module's own constant. */
  animationFrameDelayMs?: number;
}

/**
 * Whether the "Analyzing…" spinner should run. Unlike color, the spinner animates
 * with carriage returns and escape codes, so it needs a real interactive stderr —
 * `FORCE_COLOR` must NOT force it on in a non-TTY stderr (e.g. CI), where `\r` would
 * clutter the log. So gate on `stderrIsTTY` unconditionally, then reuse the color
 * gating (NO_COLOR / --no-color / agent env) with that same TTY value.
 */
export function spinnerEnabled(opts: {
  reporter: ReporterName;
  rawReporter: ReporterName | undefined;
  stderrIsTTY: boolean;
  env: NodeJS.ProcessEnv;
  noColorFlag?: boolean;
}): boolean {
  return (
    opts.reporter === 'console' &&
    opts.stderrIsTTY &&
    !isAutoDetectedAgent(opts.rawReporter, opts.env) &&
    colorEnabled({ reporter: opts.reporter, isTTY: opts.stderrIsTTY, env: opts.env, noColorFlag: opts.noColorFlag })
  );
}

export interface AnalyzeOptions {
  cwd?: string;
  metaComponents?: string[];
  treatDynamicAs?: 'pass' | 'warn' | 'fail';
  /** Restrict analysis to routes whose path matches this glob (matched against the route path without leading slash). */
  route?: string;
  failOn?: Severity;
  /**
   * A complete replacement for the config file's `rules` map — what the Vite plugin and
   * programmatic callers pass. Whole-field, per the per-field precedence every other config
   * field follows.
   */
  rules?: Record<string, RuleSetting>;
  /**
   * Rule ids to silence on top of `rules`/the config file (--ignore). Unlike `rules`, this
   * never replaces anything — it only ever adds `'off'` entries for the ids listed, so a
   * rule not named here keeps whatever `rules`/the file said for it (design:
   * rules-flag-clobbers-config-options).
   */
  ignoreRules?: string[];
  /** `--rules`: run only these rule ids. Selection; the config file still supplies their options. */
  allowRules?: string[];
  /** Per-category weights for the combined Health score (flag > config file > default 1 each). */
  weights?: Partial<Record<Category, number>>;
  /** SEO-wide switches (config-file field; no CLI flag). `indexable: false` turns off the search-result rules. */
  seo?: Config['seo'];
  /** Restrict analysis to rules in these categories (applied after rules/ignore selection). */
  categories?: Category[];
  /**
   * Reuse this parse cache across multiple `analyzeProject` calls instead of
   * starting fresh each time — the vite dev dashboard passes a long-lived cache
   * and invalidates only the changed file's entry between re-analyses, so
   * unchanged routes/layouts are never re-read or re-parsed. This only covers
   * the route/layout (head-resolution) parse path via `collectRoutes` —
   * `collectComponentFacts` (Correctness facts) is unaffected and still scans
   * every component on each call. Callers that don't need cross-call reuse
   * (the CLI's `run()`, the Action — each analyzes once per process) can
   * omit this; a fresh cache is created automatically.
   */
  parseCache?: ParseCache;
  /**
   * `--config`: load this config file instead of discovering one in the analyzed directory.
   * Absolute, or relative to `process.cwd()` — never to `cwd`, so the analyzed directory is
   * not the base. Ignored (not even read) when `loadedConfig` is set, including `null`.
   */
  configPath?: string;
  /**
   * Result of a `loadConfigFile()` call to reuse instead of loading from `cwd`.
   * Pass the value loaded from the real project so a secondary analysis (the
   * `--baseline` worktree) runs under the same config file; `null` means "the
   * project has no config file — do not look for one". Any value here, `null`
   * included, takes precedence over `configPath`.
   */
  loadedConfig?: LoadedConfigFile | null;
}

export interface AnalyzeResult {
  results: Result[];
  config: Config;
  version: string;
  /** Ids of the rules that ran, after `--category` narrowing. The JSON report lists these so a rule that found nothing stays distinguishable from one that was never selected. */
  ruleIds: string[];
  /** Per-rule, per-declaration counts of places examined, unfiltered by `--diff`/`--baseline`/suppressions. */
  examined: Record<string, Record<string, number>>;
  /** Routes a closed-world rule skipped, keyed by rule id — the analysis-side companion to `examined`; unfiltered by `--diff`/`--baseline`/suppressions. Absent when no analyzed route was skipped or the rule was not selected. */
  skipped?: JsonReport['skipped'];
  /** Ids of rules `runAnalysis` caught throwing — already folded into `config` via `withFailedRulesOff`; exposed separately so a caller with its own base config (the vite dev dashboard) can apply the same correction without adopting this call's `config`. */
  failedRuleIds: string[];
  /** Non-fatal issues surfaced during analysis: config-file problems (unknown top-level keys, invalid enum values), version-floor notices, `--rules`/overrides conflicts, closed-world skip notices (`a11y/no-missing-id-ref`), and skipped-file notices. Empty when none apply. */
  warnings: string[];
  /** The entries of `warnings` that need no action, so the github reporter does not raise them as warnings. */
  notices: string[];
  /**
   * This analysis's config-file load result (`undefined` when no config file exists at its
   * `cwd`). A caller running a second `analyzeProject` against a different cwd for the same
   * logical project (e.g. `applyScope`'s `--baseline` worktree) should pass this back in via
   * `AnalyzeOptions.loadedConfig` (`?? null`) so both sides run under the same config.
   */
  loadedConfig?: LoadedConfigFile;
}

function formatGlob(glob: string | string[]): string {
  return Array.isArray(glob) ? `[${glob.map((g) => `'${g}'`).join(', ')}]` : `'${glob}'`;
}

/**
 * `--rules` force-enables a rule through the top-level `rules` map (design
 * 2026-08-06-rule-selection-design.md), but `overrides` is a separate field applied to results
 * after analysis and `--rules` has never reached into it — so a rule named in `--rules` that an
 * overrides entry scopes `'off'` for some paths still reports nothing there, silently (issue
 * #385). This only breaks the silence with a warning per (rule, entry) pair; the run proceeds
 * unchanged and the semantics stay exactly as recorded in that design doc's "Deliberately not
 * solved" section.
 */
function overridesOffWarnings(allowRules: string[] | undefined, overrides: RuleOverride[] | undefined): string[] {
  if (!allowRules || allowRules.length === 0 || !overrides || overrides.length === 0) return [];
  const warnings: string[] = [];
  for (const ruleId of allowRules) {
    const category = ruleId.split('/')[0] ?? ruleId;
    for (const entry of overrides) {
      // Same precedence as `applyOverrides`: a rule-id key beats a category key, but only when
      // it carries a severity of its own (an options-only rule-id key falls through).
      const severity = settingSeverity(entry.rules[ruleId]) ?? settingSeverity(entry.rules[category]);
      if (severity !== 'off') continue;
      const scope = [
        entry.route !== undefined ? `route: ${formatGlob(entry.route)}` : undefined,
        entry.files !== undefined ? `files: ${formatGlob(entry.files)}` : undefined
      ]
        .filter((s): s is string => s !== undefined)
        .join(', ');
      warnings.push(
        `--rules '${ruleId}' is scoped 'off' by overrides entry { ${scope} } — findings there will not be reported. ` +
          `--rules overrides a global 'off' but not a scoped one; edit that entry to check it there (see \`svelte-vitals docs show config\`).`
      );
    }
  }
  return warnings;
}

/**
 * Warn about rules `runAnalysis` caught throwing (dev tooling must never throw): the run completes
 * without them, so any findings they would have produced are simply missing rather than reported
 * as clean. Message capped to its first line so a multi-line stack trace can't flood the terminal.
 */
function failedRuleWarnings(failedRules: { id: string; message: string }[]): string[] {
  return failedRules.map(formatFailedRuleWarning);
}

/**
 * Run static-mode analysis and return the structured findings + resolved config.
 * Throws ProjectError when `cwd` is not a SvelteKit project. Also throws when a
 * `svelte-vitals.config.{js,ts}` file in `cwd` fails to load or fails
 * validation (unknown rule ids in `rules`, invalid `weights` entries) — see
 * `loadConfigFile`. Shared by the CLI's run() and by embedding callers (issue #24).
 *
 * Config precedence is per field: an explicit option here wins, otherwise the
 * config file's value is used, otherwise the built-in default (design doc
 * 2026-07-05-config-file-design.md §3).
 */
export async function analyzeProject(opts: AnalyzeOptions = {}): Promise<AnalyzeResult> {
  const cwd = opts.cwd ?? process.cwd();
  const rt = createNodeRuntime();

  const loaded =
    opts.loadedConfig !== undefined
      ? (opts.loadedConfig ?? undefined)
      : opts.configPath !== undefined
        ? await loadConfigFromPath(resolve(opts.configPath))
        : await loadConfigFile(cwd);
  const file = loaded?.config;

  const weights = opts.weights ?? file?.weights;
  const seo = opts.seo ?? file?.seo;
  const config = defineConfig({
    treatDynamicAs: opts.treatDynamicAs ?? file?.treatDynamicAs ?? 'pass',
    metaComponents: opts.metaComponents ?? file?.metaComponents ?? [],
    // The `seo.indexable` expansion goes in as the base map, so `--rules`/`--ignore` still
    // layer on top — `--rules seo/og-title` force-enables one the switch turned off.
    rules: resolveRuleSelection({
      rules: withIndexableOff(opts.rules ?? file?.rules, seo),
      allowRules: opts.allowRules,
      ignoreRules: opts.ignoreRules
    }),
    failOn: opts.failOn ?? file?.failOn ?? 'critical',
    ...(weights !== undefined ? { weights } : {}),
    ...(file?.overrides !== undefined ? { overrides: file.overrides } : {}),
    ...(seo !== undefined ? { seo } : {})
  });

  await detectProject(rt, cwd); // throws ProjectError if not a SvelteKit project
  const warnings = [
    ...(loaded?.warnings ?? []),
    ...(await checkVersionFloor(rt, cwd)),
    ...overridesOffWarnings(opts.allowRules, config.overrides)
  ];

  const { heads, images, headings, a11y, project, components, kitModules, sourceFiles, directives, emptySelections } =
    await collectAll(rt, cwd, config, {
      route: opts.route,
      parseCache: opts.parseCache
    });
  warnings.push(...emptySelections);
  // Full runs only, like the stale-suppression report: `collectAll` parses every route before
  // `--route` filters, so a scoped run would otherwise warn about files it never analysed.
  if (opts.route === undefined) warnings.push(...unknownDirectiveIds(directives, allRules));
  const selected = selectRules(allRules, config);
  const rules = opts.categories ? selected.filter((r) => opts.categories!.includes(r.category)) : selected;
  const idRefSkips = rules.some((r) => r.id === ID_REF_RULE) ? buildIdRefSkips(a11y) : [];
  const notices = idRefSkips.length > 0 ? [idRefSkipWarning(idRefSkips, a11y.length)] : [];
  warnings.push(...notices);
  // `--route` skips the component/Kit-module/source-file collectors, so a component-scoped rule the
  // user named by id runs against nothing and reports a clean 100 (project-scoped rules read only
  // project facts, which every run collects, except the one that needs the Kit modules too). Only
  // named rules are worth saying this about: the default set always contains rules a scoped run cannot feed.
  if (opts.route !== undefined && opts.allowRules?.length) {
    const starved = rules
      .filter((r) => opts.allowRules!.includes(r.id) && (r.scope === 'component' || r.id === 'security/csrf-disabled'))
      .map((r) => r.id);
    if (starved.length > 0) {
      const [reads, it] = starved.length === 1 ? ['that rule reads', 'it'] : ['those rules read', 'them'];
      warnings.push(
        `--rules ${starved.map((id) => `'${id}'`).join(', ')} examined nothing: --route analyzes routes only, and ${reads} component/config files — run without --route to check ${it}.`
      );
    }
  }
  const { results, examined, failedRules, failedRuleIds, scoringConfig } = await runAnalysis(
    rules,
    { heads, images, headings, a11y, components, project, config, kitModules, sourceFiles },
    directives
  );
  return {
    results,
    config: scoringConfig,
    version: readPackageVersion(),
    ruleIds: rules.map((r) => r.id),
    examined,
    ...(idRefSkips.length > 0 ? { skipped: { [ID_REF_RULE]: idRefSkips } } : {}),
    failedRuleIds,
    warnings: [...warnings, ...skippedFileWarnings([...components, ...kitModules]), ...failedRuleWarnings(failedRules)],
    notices,
    loadedConfig: loaded
  };
}

export interface ApplyScopeOptions {
  cwd: string;
  staged?: boolean;
  diffBase?: string;
  baseline?: string;
  /**
   * Resolved config, needed to decide which findings count as "penalized" when
   * applying svelte-vitals-suppressions.json (`isPenalized`). Suppression
   * application is skipped entirely when omitted.
   */
  config?: Config;
  /** Disable applying svelte-vitals-suppressions.json for this run. */
  noSuppressions?: boolean;
  errorLog?: (line: string) => void;
  /**
   * Also doubles as this call's route-scoping signal: `analyzeOpts.route !== undefined`
   * tells the suppressions block that `results` (this function's first argument) was
   * itself collected route-scoped, not just project-wide-then-narrowed — see the comment
   * at that check.
   */
  analyzeOpts?: AnalyzeOptions;
}

/**
 * Narrow `results` to what a PR gate cares about: `--staged`/`--diff` restrict to
 * changed files, `--baseline` drops findings that already existed at that ref,
 * and (last) svelte-vitals-suppressions.json drops findings that were explicitly
 * accepted via `--update-suppressions`.
 */
export async function applyScope(results: Result[], opts: ApplyScopeOptions): Promise<Result[]> {
  const rawErrorLog = opts.errorLog ?? ((line: string) => console.error(line));
  const errorLog = (line: string) => rawErrorLog(terminalSafe(line));
  let scoped = results;

  if (opts.staged || opts.diffBase !== undefined) {
    const changed = opts.staged
      ? getChangedFiles(opts.cwd, { staged: true })
      : getChangedFiles(opts.cwd, { base: opts.diffBase });
    if (changed === undefined) {
      errorLog(
        'svelte-vitals: could not determine changed files (not a git repo, git unavailable, or bad ref); analyzing all.'
      );
    } else {
      scoped = filterToChangedFiles(scoped, changed, opts.config);
    }
  }

  if (opts.baseline !== undefined) {
    const checkout = checkoutBaseline(opts.cwd, opts.baseline);
    if (checkout === undefined) {
      errorLog(
        `svelte-vitals: could not analyze baseline '${opts.baseline}' (not a git repo, git unavailable, or bad ref); reporting all findings.`
      );
    } else {
      try {
        const base = await analyzeProject({ ...opts.analyzeOpts, cwd: checkout.analyzeCwd });
        scoped = filterToNewFindings(scoped, base.results, opts.config);
      } catch {
        errorLog(`svelte-vitals: baseline analysis of '${opts.baseline}' failed; reporting all findings.`);
      } finally {
        checkout.cleanup();
      }
    }
  }

  if (!opts.noSuppressions && opts.config) {
    const entries = loadSuppressions(opts.cwd);
    if (entries !== undefined) {
      // `results` (this function's own pre-narrow argument, before the --diff/--staged/--baseline
      // filtering above) is project-wide and is what staleness should be judged against — otherwise
      // a scoped run would call every entry outside its scope "stale" and steer --update-suppressions
      // toward pruning entries that are still needed project-wide. `--route`, however, narrows at
      // collection time (collectAll), before `results` ever reaches this function, so `results` is
      // itself only route-scoped; in that case staleness is unknowable and the clause is omitted
      // below rather than reporting a misleading count.
      const {
        results: afterSuppressions,
        suppressed,
        stale
      } = applySuppressions(scoped, entries, opts.config, results);
      scoped = afterSuppressions;
      const routeScoped = opts.analyzeOpts?.route !== undefined;
      if (suppressed > 0 || (stale > 0 && !routeScoped)) {
        errorLog(
          `svelte-vitals: ${suppressed} finding(s) suppressed by ${SUPPRESSIONS_FILE}` +
            (stale > 0 && !routeScoped
              ? ` (${stale} stale entr${stale === 1 ? 'y' : 'ies'} — re-run --update-suppressions to prune)`
              : '') +
            '.'
        );
      }
    }
  }

  return scoped;
}

/**
 * The analyze options every `analyzeProject` call in `run()` shares, including `applyScope`'s
 * baseline re-analysis — an option reaching one of those paths and not another is silent: a
 * baseline analyzed under different rules reports every pre-existing finding as new.
 */
function runAnalyzeOptions(opts: RunOptions): AnalyzeOptions {
  return {
    metaComponents: opts.metaComponents,
    treatDynamicAs: opts.treatDynamicAs,
    route: opts.route,
    failOn: opts.failOn,
    rules: opts.rules,
    ignoreRules: opts.ignoreRules,
    allowRules: opts.allowRules,
    configPath: opts.configPath,
    weights: opts.weights,
    categories: opts.categories
  };
}

/**
 * Run static-mode analysis once and return the process exit code (design §6):
 *   0 = no failing findings, 1 = critical finding present, 2 = execution error.
 */
export async function run(opts: RunOptions = {}): Promise<number> {
  const log = opts.log ?? ((line: string) => console.log(line));
  // Analyzed-repo strings (paths, rule exception text) reach stderr through here —
  // same threat model as reporter/sanitize.ts.
  const rawErrorLog = opts.errorLog ?? ((line: string) => console.error(line));
  const errorLog = (line: string) => rawErrorLog(terminalSafe(line));

  if (opts.minHealth != null && (!Number.isFinite(opts.minHealth) || opts.minHealth < 0 || opts.minHealth > 100)) {
    errorLog(`svelte-vitals: invalid minHealth '${opts.minHealth}'; expected a number 0-100.`);
    return 2;
  }

  const env = opts.env ?? process.env;
  const reporter = resolveReporter(opts.reporter, env);
  const stderrStream = opts.stderrStream ?? process.stderr;
  const spinnerBaseEnabled =
    !opts.score &&
    spinnerEnabled({
      reporter,
      rawReporter: opts.reporter,
      stderrIsTTY: opts.stderrIsTTY ?? !!process.stderr.isTTY,
      env,
      noColorFlag: opts.noColor
    });
  const useMascotSpinner = spinnerBaseEnabled && !opts.noAnimation && mascotFitsWidth(stderrStream.columns);
  if (useMascotSpinner && bubbleFitsWidth(stderrStream.columns)) {
    // A wordless greeting isn't worth a dedicated hold before the idle loop, so this
    // only plays when there's room for the speech bubble too — not just the fox alone.
    await playMascotGreeting({ enabled: true, stream: stderrStream, holdMs: opts.animationFrameDelayMs });
  }
  const spinner = startMascotSpinner('Analyzing…', {
    enabled: spinnerBaseEnabled,
    stream: stderrStream,
    mascot: useMascotSpinner
  });

  let cwd = opts.cwd ?? process.cwd();

  let analysis: AnalyzeResult;
  try {
    analysis = await analyzeProject({ ...runAnalyzeOptions(opts), cwd });
  } catch (err) {
    spinner.stop();
    if (err instanceof ProjectError) {
      // Monorepo app auto-detection + picker (design doc 2026-07-08-monorepo-app-picker-design.md):
      // only kicks in when the user didn't name a target — an explicit path's failure is never
      // silently reinterpreted.
      if (opts.explicitPath) {
        errorLog(err.message);
        return 2;
      }
      const apps = await discoverApps(cwd);
      if (apps.length === 0) {
        errorLog(err.message);
        return 2;
      }
      let chosen: string;
      if (apps.length === 1) {
        errorLog(`svelte-vitals: detected SvelteKit app at ${apps[0]}; analyzing it.`);
        chosen = apps[0]!;
      } else if (
        // clack reads from stdin and renders to stdout, so both must be interactive —
        // a piped/redirected stdin would leave the prompt hanging for input that never comes.
        (opts.stdinIsTTY ?? !!process.stdin.isTTY) &&
        (opts.stdoutIsTTY ?? !!process.stdout.isTTY) &&
        opts.selectApp
      ) {
        const selection = await opts.selectApp(apps);
        if (selection === null) {
          log('Cancelled.');
          return 0;
        }
        chosen = selection;
      } else {
        errorLog(`svelte-vitals: multiple SvelteKit apps found: ${apps.join(', ')}.`);
        errorLog(`svelte-vitals: pass one as a path, e.g. \`npx svelte-vitals ${apps[0]}\`.`);
        return 2;
      }
      cwd = join(cwd, chosen);
      try {
        analysis = await analyzeProject({ ...runAnalyzeOptions(opts), cwd });
      } catch (err2) {
        if (err2 instanceof ProjectError) {
          errorLog(err2.message);
          return 2;
        }
        errorLog(`svelte-vitals: ${err2 instanceof Error ? err2.message : String(err2)}`);
        return 2;
      }
    } else {
      errorLog(`svelte-vitals: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }
  spinner.stop();

  for (const w of analysis.warnings) errorLog(`svelte-vitals: ${w}`);
  // The retired action turns the stderr of its `--reporter md` run into warning annotations.
  const retiredAction = isRetiredActionCaller(env);
  if (retiredAction) {
    errorLog(
      `svelte-vitals: ${RETIRED_ACTION} is retired. Run \`npx svelte-vitals@latest ci install --force\` to switch this workflow to the CLI.`
    );
  }

  try {
    const { config, version } = analysis;

    if (opts.updateSuppressions) {
      // Unlike --diff/--staged/--baseline (applied only inside applyScope, never touching
      // analysis.results — deliberately ignored here, design doc
      // 2026-07-13-suppressions-file-design.md decision 2), --route narrows analysis.results
      // itself at collection time (collectAll). Writing from a route-narrowed result set would
      // silently prune every suppression entry outside that route as if fixed — refuse loudly
      // instead, matching this file's "a silently-ignored typo would un-gate CI" philosophy.
      if (opts.route !== undefined) {
        errorLog(
          `svelte-vitals: --update-suppressions cannot be combined with --route ('${opts.route}') — it would prune every suppression entry outside that route from ${SUPPRESSIONS_FILE}. Re-run --update-suppressions without --route.`
        );
        return 2;
      }
      // Scoping flags (--diff/--staged/--baseline) are deliberately ignored here —
      // the suppressions file is meant to record the whole project's current state,
      // not a diff (design doc 2026-07-13-suppressions-file-design.md, decision 2).
      const count = writeSuppressions(cwd, analysis.results, config);
      errorLog(`svelte-vitals: wrote ${count} suppression(s) to ${SUPPRESSIONS_FILE}.`);
      return 0;
    }

    const results = await applyScope(analysis.results, {
      cwd,
      config,
      staged: opts.staged,
      diffBase: opts.diffBase,
      baseline: opts.baseline,
      noSuppressions: opts.noSuppressions,
      errorLog,
      // No `cwd` — applyScope analyzes the baseline in its own checkout. `loadedConfig` reuses
      // this run's config-file load so the baseline side doesn't re-load svelte-vitals.config.*
      // from inside the worktree, which has no node_modules in its ancestry.
      analyzeOpts: { ...runAnalyzeOptions(opts), loadedConfig: analysis.loadedConfig ?? null }
    });
    const summary = summarize(results, config);

    if (opts.score) {
      log(String(computeHealth(results, config).health));
    } else {
      if (reporter === 'agent' && isAutoDetectedAgent(opts.reporter, env)) {
        errorLog(
          'svelte-vitals: agent reporter auto-selected (AI-agent env detected); override with --reporter console|json. ' +
            'Run `svelte-vitals docs list` for the bundled guides.'
        );
      }
      if (reporter === 'github' && isAutoDetectedGithub(opts.reporter, env)) {
        errorLog(
          'svelte-vitals: github reporter auto-selected (GitHub Actions detected); override with --reporter console|json|sarif.'
        );
      }
      if (reporter === 'json') {
        log(formatJsonReport(results, config, { version }, analysis.ruleIds, analysis.examined, analysis.skipped));
      } else if (reporter === 'agent') {
        log(formatAgentReport(results, config));
      } else if (reporter === 'sarif') {
        log(formatSarifReport(results, config, { version }));
      } else if (reporter === 'github') {
        // The retired action writes its own summary and path prefix on top of this output.
        const inActions = isGithubActionsEnv(env) && !retiredAction;
        if (inActions) {
          for (const w of analysis.warnings) {
            const format = analysis.notices.includes(w) ? formatGithubNotice : formatGithubWarning;
            log(format(terminalSafe(`svelte-vitals: ${w}`)));
          }
        }
        const output = formatGithubReport(
          results,
          config,
          inActions ? { mapLocation: workspaceLocationMapper(env, resolve(cwd)) } : {}
        );
        // The github reporter returns '' when there are no findings; skip logging so
        // a clean run emits no stray blank line into the Actions log.
        if (output) log(output);
        const summaryPath = env.GITHUB_STEP_SUMMARY;
        if (inActions && summaryPath) {
          try {
            (opts.appendFile ?? appendFileSync)(summaryPath, formatMarkdownReport(results, config, { version }) + '\n');
          } catch (err) {
            errorLog(
              `svelte-vitals: could not write the job summary: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      } else if (reporter === 'html') {
        const html = formatHtmlReport(results, config, { version, coreVersion: readCoreVersion() });
        if (opts.outFile === '-') {
          log(html);
        } else {
          // `||` (not `??`) so an empty outFile from a programmatic caller falls back
          // to the default instead of writing to an empty path.
          const path = opts.outFile || 'svelte-vitals-report.html';
          const write =
            opts.writeFile ??
            ((p: string, c: string) => {
              mkdirSync(dirname(p), { recursive: true });
              writeFileSync(p, c);
            });
          write(path, html);
          errorLog(`svelte-vitals: wrote report to ${path}`);
        }
      } else if (reporter === 'md') {
        log(formatMarkdownReport(results, config, { version }));
      } else {
        const stdoutIsTTY = opts.stdoutIsTTY ?? !!process.stdout.isTTY;
        const colorOn = colorEnabled({
          reporter,
          isTTY: stdoutIsTTY,
          env,
          noColorFlag: opts.noColor
        });
        const palette = paletteFor(colorOn);
        const animate = scoreAnimationEnabled({
          reporter,
          stdoutIsTTY,
          env,
          noColorFlag: opts.noColor,
          noAnimationFlag: opts.noAnimation
        });
        if (animate) {
          await playScoreAnimation({
            score: computeHealth(results, config).health,
            palette,
            stream: opts.stdoutStream ?? process.stdout,
            frameDelayMs: opts.animationFrameDelayMs
          });
        }
        log(
          formatConsoleReport(results, config, {
            byRoute: opts.byRoute ?? false,
            verbose: opts.verbose ?? false,
            palette,
            omitHeader: animate
          })
        );
      }
    }
    const failBySeverity = hasFailureAtOrAbove(summary, config.failOn);
    const failByHealth = opts.minHealth != null && computeHealth(results, config).health < opts.minHealth;
    return failBySeverity || failByHealth ? 1 : 0;
  } catch (err) {
    errorLog(`svelte-vitals: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }
}

export { ProjectError } from './providers/source/project.js';
export { routeMatcher } from './route-matcher.js';
export { createNodeRuntime } from './runtime/node.js';
export { dropConstantListEachBlocks, type ParseCache } from './providers/source/resolve.js';
export { findWorkspacePackages } from './providers/source/workspace.js';
export { findUnknownRuleIds, knownRuleIds, registryTag, ruleOptionsSpec } from './rules-config.js';
export { loadConfigFile, CONFIG_FILENAMES } from './config-file.js';
export { loadSuppressions, applySuppressions, SUPPRESSIONS_FILE } from './suppressions.js';
export type { SuppressionEntry } from './suppressions.js';
export type { LoadedConfigFile } from './config-file.js';
// Re-exported so user config files can `import { defineConfig } from 'svelte-vitals'`
// (the package they actually installed) instead of the transitive `@svelte-vitals/core`
// (design doc 2026-07-05-config-file-design.md §5).
export { defineConfig } from '@svelte-vitals/core';
