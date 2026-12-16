import { describe, it, expect } from 'vitest';
import { svelteVitals } from '../src/index.js';

// Finding 4 (2026-07-26 rule-options review): the Vite plugin took `options.rules`
// straight into the Config with no validation, so `resolveRuleOptions` silently
// dropped an unknown option key (e.g. a typo) instead of failing loudly the way
// the CLI's config-file loader does for the same input.
describe('svelteVitals rules option validation', () => {
  it('throws synchronously on an unknown option key', () => {
    expect(() => svelteVitals({ ui: false, rules: { 'architecture/prop-count': { options: { maxx: 10 } } } })).toThrow(
      /unknown option 'maxx'/
    );
  });

  // 2026-07-26 second review, Finding D: an unknown rule id with options used to
  // report the misleading "takes no options" (ruleOptionsSpec returns undefined
  // for an unknown id), instead of pointing at the actual problem — the typo'd id.
  it('throws "unknown rule id" (not "takes no options") for a typo\'d id carrying options', () => {
    expect(() => svelteVitals({ ui: false, rules: { 'seo/titel-length': { options: { max: 10 } } } })).toThrowError(
      /unknown rule id\(s\): seo\/titel-length/
    );
  });

  it('throws "unknown rule id" for a typo\'d id with no options at all (pre-existing silent gap, now closed)', () => {
    expect(() => svelteVitals({ ui: false, rules: { 'seo/titel-length': 'off' } })).toThrowError(
      /unknown rule id\(s\): seo\/titel-length/
    );
  });

  // The setting shape itself is now checked too, through the same
  // `validateRuleSetting` the CLI's config-file loader uses. TypeScript catches
  // these for a `vite.config.ts`, but a `vite.config.js` got no help at all and
  // the typo'd field silently left the rule at its built-in severity — the exact
  // failure mode this validation exists to prevent.
  it('throws on an invalid severity in the object form', () => {
    expect(() =>
      svelteVitals({ ui: false, rules: { 'architecture/prop-count': { severity: 'error' as never } } })
    ).toThrow(/rules\.architecture\/prop-count\.severity: invalid setting 'error'/);
  });
});

// 2026-07-26 second review, Finding C: only `options.rules` was validated, so a
// typo inside `options.overrides[].rules[id].options` was silently dropped by
// `resolveRuleOptions` instead of failing loudly — the exact failure mode the
// per-rule-options feature exists to prevent, in the field the changeset
// advertises as the per-path home for options.
describe('svelteVitals overrides option validation', () => {
  it('throws synchronously on an unknown rule id inside an override', () => {
    expect(() =>
      svelteVitals({ ui: false, overrides: [{ route: '/x', rules: { 'seo/titel-length': { options: { max: 10 } } } }] })
    ).toThrow(/unknown rule id\(s\) or categories: seo\/titel-length/);
  });

  it('throws synchronously on options under a category key inside an override', () => {
    expect(() =>
      svelteVitals({ ui: false, overrides: [{ route: '/x', rules: { seo: { options: { max: 10 } } } }] })
    ).toThrow(/options are not allowed on a category key/);
  });

  it('accepts an override that only narrows one side of an otherwise-valid global range (Finding A)', () => {
    expect(() =>
      svelteVitals({
        ui: false,
        rules: { 'seo/title-length': { options: { min: 100, max: 200 } } },
        overrides: [{ route: '/x', rules: { 'seo/title-length': { options: { min: 150 } } } }]
      })
    ).not.toThrow();
  });

  it('rejects an override whose resolved range is inverted even though neither layer is inverted alone (Finding A)', () => {
    expect(() =>
      svelteVitals({
        ui: false,
        rules: { 'seo/title-length': { options: { min: 40 } } },
        overrides: [{ route: '/x', rules: { 'seo/title-length': { options: { max: 35 } } } }]
      })
    ).toThrow(/min \(40\) must be <= max \(35\)/);
  });

  it('accepts two override entries that jointly widen a range, when validating one against the built-in default alone would falsely invert it (Finding A, third pass)', () => {
    expect(() =>
      svelteVitals({
        ui: false,
        overrides: [
          { files: 'src/routes/**', rules: { 'seo/title-length': { options: { max: 200 } } } },
          { route: '/landing', rules: { 'seo/title-length': { options: { min: 100 } } } }
        ]
      })
    ).not.toThrow();
  });

  // With no `rules` option, `analyze()` resolves the global layer from
  // svelte-vitals.config.* instead — a file this synchronous construction-time
  // check cannot read. A config file widening `max` while this override narrows
  // `min` is a valid combination, so judging the override against the built-in
  // default alone would hard-fail `vite build` over a correct config.
  it('does not range-check an override when no rules option is given (the config file may widen the range)', () => {
    expect(() =>
      svelteVitals({
        ui: false,
        overrides: [{ route: '/x', rules: { 'seo/title-length': { options: { min: 100 } } } }]
      })
    ).not.toThrow();
  });

  it('still range-checks an override that inverts on its own once a rules option is given', () => {
    expect(() =>
      svelteVitals({
        ui: false,
        rules: {},
        overrides: [{ route: '/x', rules: { 'seo/title-length': { options: { min: 100 } } } }]
      })
    ).toThrow(/min \(100\) must be <= max \(60\)/);
  });

  it('validates the setting shape inside an override (severity and unknown keys)', () => {
    expect(() =>
      svelteVitals({ ui: false, overrides: [{ route: '/x', rules: { 'seo/title-length': 'error' as never } }] })
    ).toThrow(/invalid setting 'error'/);
    expect(() =>
      svelteVitals({ ui: false, overrides: [{ route: '/x', rules: { seo: { severity: 'error' as never } } }] })
    ).toThrow(/overrides\[0\]\.rules\.seo\.severity: invalid setting 'error'/);
  });

  it('validates the seo option, which TypeScript cannot check in a vite.config.js (issue #702)', () => {
    expect(() => svelteVitals({ ui: false, seo: { indexable: false } })).not.toThrow();
    expect(() => svelteVitals({ ui: false, seo: { indexable: 'no' as never } })).toThrow(
      /seo\.indexable must be a boolean/
    );
    expect(() => svelteVitals({ ui: false, seo: { indexible: false } as never })).toThrow(
      /unknown key\(s\): indexible/
    );
  });
});

describe('svelteVitals option error messages', () => {
  const message = (options: Parameters<typeof svelteVitals>[0]): string => {
    try {
      svelteVitals(options);
    } catch (err) {
      return (err as Error).message;
    }
    throw new Error('expected svelteVitals to throw');
  };

  it('lists every unknown rule id, then the known ids, comma-separated', () => {
    expect(message({ ui: false, rules: { 'seo/a-typo': 'off', 'seo/b-typo': 'off' } })).toMatch(
      /^svelte-vitals: invalid `rules` option — unknown rule id\(s\): seo\/a-typo, seo\/b-typo\. Known rule ids \([^)]+\): a11y\/[\w-]+, [\w-]+\/[\w-]+/
    );
  });

  it('joins several invalid rule settings into one message separated by a space', () => {
    expect(
      message({
        ui: false,
        rules: { 'seo/title-length': 'error' as never, 'seo/title-presence': 'fatal' as never }
      })
    ).toBe(
      "svelte-vitals: invalid `rules` option — rules.seo/title-length: invalid setting 'error'; expected off|critical|warning|info. " +
        "rules.seo/title-presence: invalid setting 'fatal'; expected off|critical|warning|info."
    );
  });

  it('lists every unknown override id, the known categories and the known ids', () => {
    expect(
      message({ ui: false, overrides: [{ route: '/x', rules: { 'seo/a-typo': 'off', 'seo/b-typo': 'off' } }] })
    ).toMatch(
      /^svelte-vitals: invalid `overrides` option — overrides\[0\]: unknown rule id\(s\) or categories: seo\/a-typo, seo\/b-typo\. Known categories: seo, performance, correctness, security, architecture, a11y\. Known rule ids \([^)]+\): a11y\/[\w-]+, [\w-]+\/[\w-]+/
    );
  });

  it('joins several invalid override settings into one message separated by a space', () => {
    expect(
      message({
        ui: false,
        overrides: [
          { route: '/x', rules: { 'seo/title-length': 'error' as never } },
          { route: '/y', rules: { seo: 'fatal' as never } }
        ]
      })
    ).toBe(
      "svelte-vitals: invalid `overrides` option — overrides[0].rules.seo/title-length: invalid setting 'error'; expected off|critical|warning|info. " +
        "overrides[1].rules.seo: invalid setting 'fatal'; expected off|critical|warning|info."
    );
  });

  it('rejects a seo option that is not an object', () => {
    for (const seo of ['no', null, ['indexable'], 1]) {
      expect(message({ ui: false, seo: seo as never })).toBe(
        'svelte-vitals: invalid `seo` option — must be an object, e.g. { indexable: false }.'
      );
    }
  });

  it('lists every unknown seo key and the known keys', () => {
    expect(message({ ui: false, seo: { a: 1, b: 2 } as never })).toBe(
      'svelte-vitals: invalid `seo` option — unknown key(s): a, b. Known keys: indexable.'
    );
  });

  it('accepts a seo object that leaves indexable unset', () => {
    expect(() => svelteVitals({ ui: false, seo: {} })).not.toThrow();
    expect(() => svelteVitals({ ui: false, seo: { indexable: undefined } })).not.toThrow();
  });
});
