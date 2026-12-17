import { describe, it, expect } from 'vitest';
import { VALUE_FLAGS, parseRunArgs, resolveArgs } from '../src/resolve-args.js';

/** Parse CLI args the same way `main` does, then normalize them. */
function resolve(...args: string[]) {
  return resolveArgs(parseRunArgs(args));
}

describe('resolveArgs', () => {
  it('accepts a valid --treat-dynamic-as without warning', () => {
    const { options, warnings } = resolve('--treat-dynamic-as', 'fail');
    expect(options?.treatDynamicAs).toBe('fail');
    expect(warnings).toEqual([]);
  });

  it('warns and defaults to pass on an unknown --treat-dynamic-as', () => {
    const { options, warnings } = resolve('--treat-dynamic-as', 'warning');
    expect(options?.treatDynamicAs).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("unknown --treat-dynamic-as 'warning'");
  });

  it('accepts a valid --fail-on without warning', () => {
    const { options, warnings } = resolve('--fail-on', 'warning');
    expect(options?.failOn).toBe('warning');
    expect(warnings).toEqual([]);
  });

  it('warns and applies no threshold on an unknown --fail-on', () => {
    const { options, warnings } = resolve('--fail-on', 'warn');
    expect(options?.failOn).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("unknown --fail-on 'warn'");
  });

  it('reports an unknown reporter as a fatal error (no options)', () => {
    const { options, errors } = resolve('--reporter', 'xml');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes("unknown reporter 'xml'"))).toBe(true);
  });

  it('reports unknown rule ids as a fatal error (no options)', () => {
    const { options, errors } = resolve('--rules', 'not-a-rule');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('unknown rule id(s)'))).toBe(true);
  });

  // A --rules id that names a real rule but whose category isn't in --category was
  // silently dropped by analyzeProject's post-selection category filter (issue #384) —
  // exit 0, zero rules ran, nothing on stderr. This must be fatal like the unknown-id case.
  it('reports a --rules id excluded by --category as a fatal error (no options)', () => {
    const { options, errors } = resolve('--rules', 'seo/title-presence', '--category', 'performance');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('seo/title-presence') && e.includes('performance'))).toBe(true);
  });

  it('allows a --rules id whose category is included in --category', () => {
    const { options, errors } = resolve('--rules', 'seo/title-presence', '--category', 'seo,performance');
    expect(errors).toEqual([]);
    expect(options?.allowRules).toEqual(['seo/title-presence']);
    expect(options?.categories).toEqual(['seo', 'performance']);
  });

  it('does not check --rules against --category when --category is absent', () => {
    const { options, errors } = resolve('--rules', 'seo/title-presence');
    expect(errors).toEqual([]);
    expect(options?.allowRules).toEqual(['seo/title-presence']);
  });

  it('does not check --category against --rules when --rules is absent', () => {
    const { options, errors } = resolve('--category', 'performance');
    expect(errors).toEqual([]);
    expect(options?.categories).toEqual(['performance']);
  });

  it('does not flag a --ignore id excluded by --category (ignoring an excluded rule is harmless)', () => {
    const { options, errors } = resolve('--ignore', 'seo/title-presence', '--category', 'performance');
    expect(errors).toEqual([]);
    expect(options?.ignoreRules).toEqual(['seo/title-presence']);
    expect(options?.categories).toEqual(['performance']);
  });

  it('reports only the --rules id(s) excluded by --category, not ones whose category is included', () => {
    const { options, errors } = resolve(
      '--rules',
      'seo/title-presence,performance/heavy-import',
      '--category',
      'performance'
    );
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('seo/title-presence'))).toBe(true);
    expect(errors.some((e) => e.includes('performance/heavy-import'))).toBe(false);
  });

  it('parses --meta-components into a trimmed, non-empty list', () => {
    const { options } = resolve('--meta-components', 'MetaTags, Seo ,');
    expect(options?.metaComponents).toEqual(['MetaTags', 'Seo']);
  });

  it('maps --staged and --diff to changed-file options', () => {
    expect(resolve('--staged').options?.staged).toBe(true);
    expect(resolve('--diff').options?.diffBase).toBe('HEAD'); // bare --diff → default base
    expect(resolve('--diff', 'main').options?.diffBase).toBe('main');
  });

  it('leaves every optional option unset when no flag is passed', () => {
    const { options } = resolve();
    for (const key of ['allowRules', 'ignoreRules', 'weights', 'categories', 'diffBase', 'baseline']) {
      expect(options).not.toHaveProperty(key);
    }
    for (const key of [
      'diffBase',
      'staged',
      'updateSuppressions',
      'noSuppressions',
      'rules',
      'allowRules',
      'ignoreRules',
      'categories',
      'score',
      'verbose',
      'noColor',
      'noAnimation',
      'metaComponents',
      'weights',
      'baseline'
    ]) {
      expect((options as Record<string, unknown>)[key]).toBeUndefined();
    }
  });

  it('maps --baseline <ref> to options.baseline', () => {
    const { options, errors } = resolve('--baseline', 'origin/main');
    expect(options?.baseline).toBe('origin/main');
    expect(errors).toEqual([]);
  });

  it('reports a bare --baseline (no ref) as a fatal error (no options)', () => {
    const { options, errors } = resolve('--baseline');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('--baseline requires a git ref'))).toBe(true);
  });

  it('reports --baseline followed by a flag as a fatal error instead of consuming the flag as the ref', () => {
    for (const args of [['--baseline', '--force'], ['--baseline', '--staged'], ['--baseline=--force']]) {
      const { options, errors } = resolve(...args);
      expect(options).toBeNull();
      expect(errors.some((e) => e.includes('--baseline requires a git ref'))).toBe(true);
    }
  });

  it('treats --staged=false as off, not on', () => {
    expect(resolve('--staged=false').options?.staged).toBeUndefined();
    expect(resolve('--staged=true').options?.staged).toBe(true);
  });

  it('maps --update-suppressions to options.updateSuppressions', () => {
    const { options, errors } = resolve('--update-suppressions');
    expect(options?.updateSuppressions).toBe(true);
    expect(errors).toEqual([]);
  });

  it('maps --no-suppressions to options.noSuppressions', () => {
    const { options, errors } = resolve('--no-suppressions');
    expect(options?.noSuppressions).toBe(true);
    expect(errors).toEqual([]);
  });

  it('reports --update-suppressions with --no-suppressions as a fatal error (no options)', () => {
    const { options, errors } = resolve('--update-suppressions', '--no-suppressions');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('--update-suppressions and --no-suppressions cannot be used together'))).toBe(
      true
    );
  });

  // `--rules`/`--ignore` travel as id lists (`allowRules`/`ignoreRules`); `rules` is reserved for
  // a caller's whole-field replacement (the config file or a programmatic caller), which the CLI
  // never synthesizes (design 2026-08-06).
  it('carries --rules as an id list and leaves rules unset', () => {
    const options = resolve('--rules', 'seo/title-presence').options;
    expect(options?.allowRules).toEqual(['seo/title-presence']);
    expect(options?.rules).toBeUndefined();
  });

  it('carries --ignore as an id list, independent of --rules', () => {
    const options = resolve('--ignore', 'seo/canonical-url').options;
    expect(options?.ignoreRules).toEqual(['seo/canonical-url']);
    expect(options?.allowRules).toBeUndefined();
  });

  it('carries both id lists when both flags are passed', () => {
    const options = resolve('--rules', 'seo/title-presence', '--ignore', 'seo/canonical-url').options;
    expect(options?.allowRules).toEqual(['seo/title-presence']);
    expect(options?.ignoreRules).toEqual(['seo/canonical-url']);
  });

  it('parses --weights into a per-category map, normalizing case', () => {
    const { options, errors } = resolve('--weights', 'SEO=2,performance=1.5');
    expect(errors).toEqual([]);
    expect(options?.weights).toEqual({ seo: 2, performance: 1.5 });
  });

  it('omits weights when --weights is not passed', () => {
    const { options } = resolve('--reporter', 'json');
    expect(options?.weights).toBeUndefined();
  });

  it('reports an unknown category in --weights as a fatal error', () => {
    const { options, errors } = resolve('--weights', 'bogus=2');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('unknown category(ies) in --weights'))).toBe(true);
    expect(errors.some((e) => e.includes('Known categories'))).toBe(true);
  });

  it('reports a negative --weights value as a fatal error', () => {
    const { options, errors } = resolve('--weights', 'seo=-1');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('invalid --weights entry'))).toBe(true);
  });

  it('reports a non-numeric --weights value as a fatal error', () => {
    const { options, errors } = resolve('--weights', 'seo=nope');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('invalid --weights entry'))).toBe(true);
  });

  it('reports an empty --weights value as a fatal error (Number("") must not coerce to 0)', () => {
    const { options, errors } = resolve('--weights', 'seo=');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('invalid --weights entry'))).toBe(true);
  });

  it('reports --weights with no category=number pairs as a fatal error (must not silently clobber config weights)', () => {
    const { options, errors } = resolve('--weights', ',');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('--weights was passed but contains no category=number pairs'))).toBe(true);
  });

  it('parses --category into a normalized, de-duplicated list, mixing case', () => {
    const { options, errors } = resolve('--category', 'seo,SECURITY,seo');
    expect(errors).toEqual([]);
    expect(options?.categories).toEqual(['seo', 'security']);
  });

  it('reports an unknown category in --category as a fatal error', () => {
    const { options, errors } = resolve('--category', 'bogus');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('unknown category(ies) in --category'))).toBe(true);
    expect(errors.some((e) => e.includes('Known categories'))).toBe(true);
  });

  it('reports --category with no categories (e.g. a bare comma) as a fatal error', () => {
    const { options, errors } = resolve('--category', ',');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('--category was passed but contains no categories'))).toBe(true);
  });

  it('sets score:true when --score is passed', () => {
    const { options, warnings } = resolve('--score');
    expect(options?.score).toBe(true);
    expect(warnings).toEqual([]);
  });

  it('warns when --score is combined with --reporter', () => {
    const { options, warnings } = resolve('--score', '--reporter', 'md');
    expect(options?.score).toBe(true);
    expect(warnings.some((w) => w.includes('--score overrides --reporter'))).toBe(true);
  });

  it('sets explicitPath:true when a positional path is passed', () => {
    const { options } = resolve('apps/web');
    expect(options?.explicitPath).toBe(true);
    expect(options?.cwd).toBe('apps/web');
  });

  it('sets explicitPath:false when no positional path is passed', () => {
    const { options } = resolve('--reporter', 'json');
    expect(options?.explicitPath).toBe(false);
  });

  it('threads --verbose into options.verbose', () => {
    const { options } = resolve('--verbose');
    expect(options?.verbose).toBe(true);
  });

  it('threads --no-color into options.noColor', () => {
    const { options } = resolve('--no-color');
    expect(options?.noColor).toBe(true);
  });

  it('threads --no-animation into options.noAnimation', () => {
    const { options } = resolve('--no-animation');
    expect(options?.noAnimation).toBe(true);
  });

  // parseArgs (strict:false) lets a declared string flag consume a following flag token
  // instead of erroring, so a misconfigured value silently becomes another flag's name.
  const VALUE_FLAGS = [
    'meta-components',
    'treat-dynamic-as',
    'route',
    'fail-on',
    'reporter',
    'rules',
    'ignore',
    'min-health',
    'out-file',
    'weights',
    'category'
  ];

  it.each(VALUE_FLAGS)('reports --%s followed by a flag as a fatal error instead of consuming it', (flag) => {
    const { options, errors } = resolve(`--${flag}`, '--staged');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes(`--${flag} requires a value`))).toBe(true);
  });

  it.each(['min-health', 'reporter', 'meta-components'])('reports --%s= (empty value) as a fatal error', (flag) => {
    const { options, errors } = resolve(`--${flag}=`);
    expect(options).toBeNull();
    expect(errors.length).toBeGreaterThan(0);
  });

  describe('--min-health', () => {
    it('reports a non-numeric value as a fatal error', () => {
      const { options, errors } = resolve('--min-health=abc');
      expect(options).toBeNull();
      expect(errors.some((e) => e.includes('invalid --min-health'))).toBe(true);
    });

    it('reports an out-of-range value (150) as a fatal error', () => {
      const { options, errors } = resolve('--min-health=150');
      expect(options).toBeNull();
      expect(errors.length).toBeGreaterThan(0);
    });

    it('reports a negative value (-1) as a fatal error', () => {
      const { options, errors } = resolve('--min-health=-1');
      expect(options).toBeNull();
      expect(errors.length).toBeGreaterThan(0);
    });

    it('accepts 0, 100, and a mid-range value', () => {
      expect(resolve('--min-health=0').minHealth).toBe(0);
      expect(resolve('--min-health=100').minHealth).toBe(100);
      expect(resolve('--min-health=85').minHealth).toBe(85);
    });
  });

  it('exempts --diff from the value guard: bare and flag-followed both default to HEAD', () => {
    expect(resolve('--diff').options?.diffBase).toBe('HEAD');
    expect(resolve('--diff', '--staged').options?.diffBase).toBe('HEAD');
  });

  it('exempts --out-file "-" (space-separated) from the value guard: outFile is "-"', () => {
    const { options, errors } = resolve('--out-file', '-');
    expect(errors).toEqual([]);
    expect(options?.outFile).toBe('-');
  });

  it('exempts --out-file=- from the value guard: outFile is "-"', () => {
    const { options, errors } = resolve('--out-file=-');
    expect(errors).toEqual([]);
    expect(options?.outFile).toBe('-');
  });

  it('keeps a trailing positional after --out-file -', () => {
    const { options, errors } = resolve('--out-file', '-', 'someproj');
    expect(errors).toEqual([]);
    expect(options?.outFile).toBe('-');
    expect(options?.cwd).toBe('someproj');
    expect(options?.explicitPath).toBe(true);
  });

  it('still reports --out-file followed by a flag as a fatal error (not weakened by the "-" exemption)', () => {
    const { options, errors } = resolve('--out-file', '--staged');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('--out-file requires a value'))).toBe(true);
  });

  it('still reports a dash-prefixed --out-file value other than "-" as a fatal error', () => {
    const { options, errors } = resolve('--out-file=-x');
    expect(options).toBeNull();
    expect(errors.some((e) => e.includes('--out-file requires a value'))).toBe(true);
  });
});

describe('resolveArgs diagnostics and option shape', () => {
  const KNOWN_CATEGORIES = 'Known categories: seo, performance, correctness, security, architecture, a11y';

  it('reports a whitespace-only --weights as a missing value and nothing else', () => {
    expect(resolveArgs({ _: [], weights: '  ' }).errors).toEqual(['svelte-vitals: --weights requires a value.']);
  });

  it('reports a whitespace-only --category as a missing value and nothing else', () => {
    expect(resolveArgs({ _: [], category: '  ' }).errors).toEqual(['svelte-vitals: --category requires a value.']);
  });

  it('lists every unknown --weights category, comma-separated, with the known categories', () => {
    expect(resolve('--weights', 'foo=1,bar=2').errors).toEqual([
      'svelte-vitals: unknown category(ies) in --weights: foo, bar',
      KNOWN_CATEGORIES
    ]);
  });

  it('lists every invalid --weights entry, comma-separated, and nothing else', () => {
    expect(resolve('--weights', 'seo=x,performance=-1,security').errors).toEqual([
      'svelte-vitals: invalid --weights entry(ies): seo=x, performance=-1, security; expected category=number with a finite number >= 0.'
    ]);
  });

  it('tolerates spaces around the category, the equals sign and the value in --weights', () => {
    expect(resolve('--weights', ' SEO = 2 , performance=0').options?.weights).toEqual({ seo: 2, performance: 0 });
  });

  it('lists every unknown --category entry, comma-separated, with the known categories', () => {
    expect(resolve('--category', 'foo,bar').errors).toEqual([
      'svelte-vitals: unknown category(ies) in --category: foo, bar',
      KNOWN_CATEGORIES
    ]);
  });

  it('lists every unknown rule id, comma-separated, followed by the known ids', () => {
    const { errors } = resolve('--rules', 'nope,nada');
    expect(errors).toHaveLength(2);
    expect(errors[0]).toBe('svelte-vitals: unknown rule id(s) in --rules/--ignore: nope, nada');
    expect(errors[1]).toMatch(/^Known rule ids: [\w/-]+(, [\w/-]+){5,}$/);
  });

  it('does not add a category conflict when --category itself is empty', () => {
    expect(resolve('--rules', 'seo/title-presence', '--category', ',').errors).toEqual([
      'svelte-vitals: --category was passed but contains no categories.'
    ]);
  });

  it('does not report an unknown --rules id as excluded by --category', () => {
    expect(resolve('--rules', 'nope', '--category', 'performance').errors.join('\n')).not.toContain('excluded by');
  });

  it('lists every --rules id excluded by --category and says how to fix it', () => {
    expect(
      resolve('--rules', 'seo/title-presence,seo/canonical-url', '--category', 'performance,security').errors
    ).toEqual([
      'svelte-vitals: --rules id(s) excluded by --category performance, security: seo/title-presence, seo/canonical-url',
      "Add the rule's category to --category, or drop the rule from --rules."
    ]);
  });

  it.each(VALUE_FLAGS.filter((flag) => flag !== 'out-file'))('rejects "-" as the value of --%s', (flag) => {
    expect(resolveArgs({ _: [], [flag]: '-' }).errors).toContain(`svelte-vitals: --${flag} requires a value.`);
  });

  it('rejects a whitespace-only value for a value flag', () => {
    expect(resolveArgs({ _: [], config: '  ' }).errors).toEqual(['svelte-vitals: --config requires a value.']);
  });

  it('reports a negative --min-health as out of range', () => {
    expect(resolveArgs({ _: [], 'min-health': '-5' }).errors).toContain(
      "svelte-vitals: invalid --min-health '-5'; expected a number 0-100."
    );
  });

  it('falls back to HEAD for an explicit empty --diff=', () => {
    expect(resolve('--diff=').options?.diffBase).toBe('HEAD');
  });

  it.each(['  ', ''])('reports a blank --baseline (%j) as missing its git ref', (value) => {
    expect(resolveArgs({ _: [], baseline: value }).errors).toEqual([
      'svelte-vitals: --baseline requires a git ref (e.g. --baseline origin/main).'
    ]);
  });

  it('carries --by-route into options.byRoute', () => {
    expect(resolve('--by-route').options?.byRoute).toBe(true);
    expect(resolve().options?.byRoute).toBe(false);
  });
});

describe('parseRunArgs flag table', () => {
  it.each([
    'by-route',
    'staged',
    'score',
    'verbose',
    'update-suppressions',
    'no-suppressions',
    'no-color',
    'no-animation'
  ])('treats --%s=false as off, not as a string', (flag) => {
    expect(parseRunArgs([`--${flag}=false`])[flag]).toBe(false);
  });

  it.each(['meta-components', 'route', 'min-health', 'fail-on', 'treat-dynamic-as', 'config', 'weights'])(
    'consumes the next token as the value of --%s',
    (flag) => {
      const parsed = parseRunArgs([`--${flag}`, 'val', 'target']);
      expect(parsed[flag]).toBe('val');
      expect(parsed._).toEqual(['target']);
    }
  );
});
