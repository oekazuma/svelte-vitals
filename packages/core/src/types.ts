/**
 * Core type definitions shared across modes. This module is pure: no I/O, no
 * `node:` imports, no runtime-specific globals (design §8).
 */

import type { SuppressionDirective } from './component.js';
import type { HeadTag } from './head.js';

export type Severity = 'critical' | 'warning' | 'info';

/** Where a head tag is set, relative to the route being evaluated (design §4). */
export type Presence = 'own' | 'inherited' | 'none';

/** How a tag's value is determined (design §4). */
export type Value = 'static' | 'dynamic' | 'absent';

/**
 * Two-axis detection result. Kept independent so combinations such as
 * "inherited + dynamic" remain expressible (design §4).
 */
export interface Detection {
  presence: Presence;
  value: Value;
}

/**
 * One compiled SvelteKit alias entry, in the order Kit builds them (`get_config_aliases` in
 * `@sveltejs/kit/src/exports/vite/utils.js`): `$lib` first, then `kit.alias` in declaration
 * order. Resolution takes the FIRST matching entry, exactly as Vite's alias plugin does, so
 * **position is precedence** — the list is never sorted and a longer `find` never wins on
 * length alone.
 */
export interface KitAlias {
  /** The alias key, with any trailing `/*` removed. */
  find: string;
  /**
   * The project-relative target: posixified, with any trailing `/*` and any trailing slashes
   * removed. `null` when the config's value is not a string literal — such an entry still
   * matches (holding its position and its mode) but resolves to undefined, so a specifier we
   * cannot resolve stays unresolved instead of falling through to a later entry.
   */
  replacement: string | null;
  /**
   * How `find` matches a specifier, mirroring Kit's three compiled entry shapes:
   * - `prefix` — `spec === find` or `spec.startsWith(find + '/')`; a plain key.
   * - `contents` — `spec.startsWith(find + '/')` only; from a `key/*` key, which Kit
   *   documents as matching "the contents of a directory, not the directory itself".
   * - `exact` — `spec === find` only; a plain key whose `key/*` form is ALSO declared, which
   *   is how Kit stops the plain key from swallowing the nested specifiers.
   */
  match: 'prefix' | 'contents' | 'exact';
  /** Appended after the matched rest of a `contents` specifier: the text after `*` in an exports pattern target (`./src/*.js`). */
  suffix?: string;
  /**
   * The directory the entry's targets belong to, when it is wider than `replacement`: a workspace
   * package's directory, so relative imports between its files resolve above the project root.
   */
  root?: string;
}

/** Project-wide facts precomputed by the runtime layer for project-scope rules (design §10). */
export interface Project {
  hasRobotsTxt: boolean;
  hasSitemap: boolean;
  /** <html lang> from app.html: presence 'own' when the attribute exists ('none' otherwise); value 'static' if non-empty, 'absent' if empty. */
  htmlLang: Detection;
  /** Whether the static static/robots.txt references a sitemap (`Sitemap:` line). Undefined for a +server endpoint / absent / unreadable. */
  robotsReferencesSitemap?: boolean;
  /**
   * Set when the Vite config disables minification for production builds (performance/minify-disabled).
   * `file` is the config path relative to the analyzed root (posix, may start with `../`
   * in monorepos); unset for inline programmatic configs. `line` is 1-based and set only
   * when the literal `minify: false` was located in that file; unset when the value was
   * resolved at build time (plugin/conditional config). `suppressions` carries the config file's
   * own inline directives, so a line-anchored finding in it can be silenced like any other.
   */
  viteMinifyDisabled?: { file?: string; line?: number; suppressions?: SuppressionDirective[] };
  /**
   * Set when the project turns off SvelteKit's cross-site form check (security/csrf-disabled) with
   * `csrf.checkOrigin: false` or a `'*'` in `csrf.trustedOrigins`, read as `kitPathsBase` is. `line` is
   * unset when only the build's options say so, and `file` too when they could come from two files.
   */
  csrfDisabled?: {
    file?: string;
    line?: number;
    option: 'checkOrigin' | 'trustedOrigins';
    suppressions?: SuppressionDirective[];
  };
  /**
   * Set when the project configures a non-empty `kit.paths.base` — read from the options a build runs
   * with, or from the source of the `sveltekit()` Vite plugin config, else `svelte.config.{js,ts}`
   * (correctness/base-path-navigation). `value` is the base when known, unset when the config computes
   * it (e.g. `dev ? '' : '/repo'`). `file` is the config path relative to the analyzed root (posix),
   * unset when only the build's options say so.
   * Absent means the app is served at the root — the rule stays silent.
   */
  kitPathsBase?: { value?: string; file?: string };
  /** The hash router, from `svelte.config.{js,ts}` or the `sveltekit()` plugin options: SvelteKit then never server-renders or prerenders a page. */
  kitHashRouter?: true;
  /**
   * The project's compiled SvelteKit alias entries, in Kit's own order (`$lib` first), read from
   * `svelte.config.{js,ts}` or the `sveltekit()` plugin options. Absent means no config was read —
   * resolution then falls back to `$lib` → `src/lib`. A collected list is never empty: it always
   * holds a `$lib` entry.
   */
  kitAliases?: KitAlias[];
  /**
   * `kitAliases` plus the workspace packages the app's package.json declares, which component
   * resolution (a route's composition, and each-key's imported lists) follows. Absent when the app
   * declares none. Rules that resolve imports read `kitAliases`.
   */
  componentAliases?: KitAlias[];
  /**
   * `componentAliases` (else `kitAliases`) plus the Svelte packages installed in `node_modules` that
   * the app declares. Only the `<head>`/heading walk reads it, so the a11y composition and each-key
   * stay on `componentAliases`. Absent when no such package is installed.
   */
  headAliases?: KitAlias[];
  /**
   * Whether `src/app.html` opens with `<!doctype html>` (a11y/doctype). Set from the same read
   * as `htmlLang`; absent when the file wasn't read (missing or unreadable) — the rule stays
   * silent then, like `viteMinifyDisabled`'s absent convention.
   */
  appHtmlDoctype?: boolean;
  /** Literal ids in src/app.html with the line each first appears on — shell content present on every rendered route. Absent when the file wasn't read. */
  appHtmlIds?: { id: string; line: number }[];
  /** Distinct lowercased tag names inside `app.html`'s `<body>` (a11y/required-element's presence set; static mode). */
  appHtmlBodyTags?: string[];
  /**
   * The shell's own literal `<title>`, `<meta name|property>` (except charset/viewport) and
   * `<link rel="canonical">`, rendered on every route beside `%sveltekit.head%` (static mode).
   */
  appHtmlHeadTags?: Omit<HeadTag, 'presence' | 'file'>[];
  /** HTML comments inside the shell's `<head>` (`<!--seo-head-->`), which a `transformPageChunk` hook may replace with tags. */
  appHtmlHeadComments?: string[];
}

export const defaultProject: Project = {
  hasRobotsTxt: false,
  hasSitemap: false,
  htmlLang: { presence: 'none', value: 'absent' }
};

/** A concrete, agent-actionable remediation for a finding (design §10, issue #18). */
export interface Fix {
  /** One-line imperative instruction, e.g. 'Add a <meta name="description"> inside <svelte:head>.' */
  description: string;
  /** Concrete code to insert or a file's contents to create. */
  snippet?: string;
  /** Markdown fenced-code language for `snippet` (default 'svelte'). */
  lang?: string;
}

/** A single rule finding for one route (or the whole project). */
export interface Result {
  /** Rule id, e.g. 'seo/title-presence'. */
  id: string;
  severity: Severity;
  detection: Detection;
  /** Route path, e.g. '/blog/[slug]'. Omitted for project-scoped rules. */
  route?: string;
  /** Source location, e.g. 'src/routes/blog/[slug]/+page.svelte'. */
  location?: string;
  message: string;
  recommendation?: string;
  docsUrl?: string;
  /** Agent-actionable remediation (issue #18). */
  fix?: Fix;
  /** Vitals category this finding belongs to (default 'seo' when absent). */
  category?: Category;
  /** 1-based source line for element-level findings (e.g. a specific <img>). */
  line?: number;
}

export type Scope = 'route' | 'project' | 'component';

export type Category = 'seo' | 'performance' | 'correctness' | 'security' | 'architecture' | 'a11y';

/**
 * Every category, as a runtime list — for validating a user-supplied category
 * name and naming the known ones in the error. One definition so a category
 * added to `Category` can't be accepted by one validator and rejected by
 * another. Not an ordering: reporters keep their own display order.
 */
export const CATEGORIES: readonly Category[] = [
  'seo',
  'performance',
  'correctness',
  'security',
  'architecture',
  'a11y'
];

/** How dynamic (`{data.title}`) values are treated by scoring (design §4, §12). */
export type TreatDynamicAs = 'pass' | 'warn' | 'fail';

/** Resolved option values handed to a rule at check time. */
export type RuleOptions = Record<string, unknown>;

/**
 * Object form of a rule setting. `severity` omitted keeps the rule's built-in
 * severity — the common case when only a threshold is being moved.
 * `{ severity: 'off', … }` disables the rule and any `options` beside it are
 * inert (equivalent to the bare `'off'` string, not an error).
 */
export interface RuleSettingObject {
  severity?: Severity | 'off';
  options?: RuleOptions;
}

/** Per-rule override: disable, change severity, and/or set options. */
export type RuleSetting = 'off' | Severity | RuleSettingObject;

/**
 * Scoped rule override (design 2026-07-18), applied to results after analysis.
 * An entry matches a finding when any `route` glob matches its route id or any
 * `files` glob matches its source location; at least one of the two must be
 * set. Glob syntax: `*` matches within a segment, `**` across segments, a
 * trailing `/**` also matches the bare prefix, and all other characters
 * (including SvelteKit's `(`, `)`, `[`, `]`) are literal.
 */
export interface RuleOverride {
  /**
   * Route-id glob(s), e.g. '/admin/**'. Note route ids drop `(group)` segments
   * (`src/routes/(app)/dashboard` reports as '/dashboard') — target a group
   * via `files` instead.
   */
  route?: string | string[];
  /** Source-path glob(s) matched against a finding's location, e.g. 'src/routes/(app)/**'. */
  files?: string | string[];
  /** Keys are rule ids ('seo/title-presence') or category names ('seo'). Rule id beats category within an entry. */
  rules: Record<string, RuleSetting>;
}

export interface Config {
  treatDynamicAs: TreatDynamicAs;
  /** Component names treated as meta sources of unknown content (design §11 layer 4). */
  metaComponents: string[];
  /** Per-rule overrides keyed by rule id (design §6). */
  rules: Record<string, RuleSetting>;
  /** Minimum severity that fails the run / CI (design §6). */
  failOn: Severity;
  /** Per-category weights for the combined Health score (default: equal, 1 each) (#10). */
  weights?: Partial<Record<Category, number>>;
  /** Route-/file-scoped rule overrides, applied to results after analysis (later entries win). */
  overrides?: RuleOverride[];
  /** SEO-wide switches. `indexable: false` turns off the search-result rules (`SEARCH_RESULT_RULES`). */
  seo?: { indexable?: boolean };
}

export const defaultConfig: Config = {
  treatDynamicAs: 'pass',
  metaComponents: [],
  rules: {},
  failOn: 'critical'
};

/** Merge user config over defaults. Identity helper for config files (design §6). */
export function defineConfig(config: Partial<Config> = {}): Config {
  return { ...defaultConfig, ...config };
}
