// Phase 2a of the gunshi migration (docs/superpowers/specs/2026-08-10-gunshi-cli-migration-design.md):
// unit tests for the shared raw-argv pre-scan (gunshi/guard.ts), reproducing the Phase 1 spike's
// gate-(b) cells (spike-gunshi-parsing.test.ts) against the guard as actually shipped — driven by
// the real `VALUE_FLAGS` import from resolve-args.ts, not a second hardcoded flag list.
import { describe, it, expect } from 'vitest';
import {
  guardArgs,
  splitAtTerminator,
  stripAutoVersionLine,
  stripUnknownFlags,
  suggestClosest
} from '../src/gunshi/guard.js';
import { VALUE_FLAGS } from '../src/resolve-args.js';

describe('guardArgs: value-carrying flags (using the real analyzer VALUE_FLAGS list)', () => {
  it('--reporter= (empty, inline) is rejected with the current wording', () => {
    const { errors } = guardArgs(['--reporter='], VALUE_FLAGS, []);
    expect(errors).toEqual(['svelte-vitals: --reporter requires a value.']);
  });

  it("--reporter '' (empty, split token) is rejected", () => {
    const { errors } = guardArgs(['--reporter', ''], VALUE_FLAGS, []);
    expect(errors).toEqual(['svelte-vitals: --reporter requires a value.']);
  });

  it('--reporter --score (flag-like value) is rejected with the current wording, not invalid-type', () => {
    const { errors } = guardArgs(['--reporter', '--score'], VALUE_FLAGS, []);
    expect(errors).toEqual(['svelte-vitals: --reporter requires a value.']);
  });

  it('--out-file - and --out-file=- are exempted (the documented stdout marker)', () => {
    expect(guardArgs(['--out-file', '-'], VALUE_FLAGS, []).errors).toEqual([]);
    expect(guardArgs(['--out-file=-'], VALUE_FLAGS, []).errors).toEqual([]);
  });

  it('--diff is not in VALUE_FLAGS, so a bare/dash-shaped --diff is never flagged here (parseRunArgs owns its default-ref rewrite)', () => {
    expect(guardArgs(['--diff'], VALUE_FLAGS, []).errors).toEqual([]);
    expect(guardArgs(['--diff', '--staged'], VALUE_FLAGS, []).errors).toEqual([]);
  });

  it('a well-formed run produces no errors', () => {
    expect(guardArgs(['--reporter', 'json', '--min-health', '80'], VALUE_FLAGS, []).errors).toEqual([]);
  });

  it('an unrelated flag not in valueFlags is never checked', () => {
    expect(guardArgs(['--bogus='], [], []).errors).toEqual([]);
  });
});

describe('guardArgs: boolean --flag=false normalization', () => {
  it('drops a --<boolFlag>=false token from argv entirely (equivalent to "not passed")', () => {
    const { argv } = guardArgs(['--json=false', 'show', 'config'], [], ['json']);
    expect(argv).toEqual(['show', 'config']);
  });

  it('leaves --<boolFlag>=true untouched — only the literal false coercion is special-cased', () => {
    const { argv } = guardArgs(['--json=true'], [], ['json']);
    expect(argv).toEqual(['--json=true']);
  });

  it('only drops the token for flags named in booleanFlags, not every =false', () => {
    const { argv } = guardArgs(['--fail-on=false', '--json=false'], [], ['json']);
    expect(argv).toEqual(['--fail-on=false']);
  });

  it('a well-formed run is untouched', () => {
    const { argv } = guardArgs(['show', 'config'], [], ['json', 'help']);
    expect(argv).toEqual(['show', 'config']);
  });

  it('duplicate tokens are last-wins: a trailing =false turns the flag off entirely', () => {
    // Legacy parity: util.parseArgs overwrites on repetition, so `--json --json=false` is off.
    const { argv } = guardArgs(['--json', '--json=false'], [], ['json']);
    expect(argv).toEqual([]);
  });

  it('duplicate tokens are last-wins: a trailing bare flag stays on', () => {
    const { argv } = guardArgs(['--json=false', '--json'], [], ['json']);
    expect(argv).toEqual(['--json']);
  });

  it('a --<boolFlag>=true token counts as an occurrence too: a trailing =false still turns it off', () => {
    const { argv } = guardArgs(['--json=true', '--json=false'], [], ['json']);
    expect(argv).toEqual([]);
  });

  it('--<boolFlag>=false then =true: the trailing =true wins, flag stays on', () => {
    const { argv } = guardArgs(['--json=false', '--json=true'], [], ['json']);
    expect(argv).toEqual(['--json=true']);
  });
});

describe('splitAtTerminator', () => {
  it('splits at the first -- , excluding it from both halves', () => {
    expect(splitAtTerminator(['a', '--', 'b', 'c'])).toEqual({ head: ['a'], tail: ['b', 'c'] });
  });

  it('only the FIRST -- terminates; a second one is a literal tail token', () => {
    expect(splitAtTerminator(['a', '--', 'b', '--', 'c'])).toEqual({ head: ['a'], tail: ['b', '--', 'c'] });
  });
});

describe('stripUnknownFlags', () => {
  const long = new Set(['json', 'help']);
  const short = new Set(['h']);

  it('drops an unrecognized long flag, keeping its follower untouched', () => {
    expect(stripUnknownFlags(['--typo', 'config'], long, short)).toEqual(['config']);
  });

  it('keeps a known long flag and a plain value unchanged', () => {
    expect(stripUnknownFlags(['--json', 'config'], long, short)).toEqual(['--json', 'config']);
  });

  it('drops an unrecognized short flag entirely', () => {
    expect(stripUnknownFlags(['-x', 'config'], long, short)).toEqual(['config']);
  });

  it('a grouped short keeps known members, drops unknown ones', () => {
    expect(stripUnknownFlags(['-hx'], long, short)).toEqual(['-h']);
  });

  it('a digit-shaped short gets no exemption — dropped like any other unknown short', () => {
    expect(stripUnknownFlags(['-5', 'config'], long, short)).toEqual(['config']);
  });

  it('the bare -- token itself is left alone here (splitAtTerminator must run first, not this)', () => {
    // stripUnknownFlags has no `--` awareness — `--` matches `token.startsWith('--')` with an
    // empty flag name, which is never in `knownLong`, so it drops without splitAtTerminator's
    // protection. Pinned so a future edit can't quietly "fix" this function instead.
    expect(stripUnknownFlags(['a', '--', 'b'], long, short)).toEqual(['a', 'b']);
  });
});

// did-you-mean addendum (design doc): reuses @gunshi/plugin-suggestion's own exported matcher
// (defineSuggestNames/levenshtein) at its own default threshold (distance <= 2, one suggestion) —
// pinned directly here since none of the plugin's own error-hooking machinery ever runs in this
// CLI (fallbackToEntry:true never constructs a CommandNotFoundError; unknown flags are stripped
// before gunshi's parser ever sees them, so ArgsValidationError's unknownOption case is equally
// unreachable) — see suggestClosest's own doc comment in guard.ts.
describe('suggestClosest', () => {
  const subcommands = ['docs', 'explain', 'install', 'ci', 'complete'];

  it('a one-edit typo of a known name is suggested', () => {
    expect(suggestClosest('isntall', subcommands)).toBe('install');
  });

  it('unrelated input beyond the default distance threshold gets no suggestion', () => {
    expect(suggestClosest('xyzzyplugh', subcommands)).toBeUndefined();
  });
});

describe('guardArgs: the --out-file "-" exemption is narrow', () => {
  const requires = (flag: string) => [`svelte-vitals: --${flag} requires a value.`];

  it('rejects a lone "-" as the value of any other flag', () => {
    expect(guardArgs(['--config', '-'], ['config', 'out-file'], []).errors).toEqual(requires('config'));
    expect(guardArgs(['--config=-'], ['config', 'out-file'], []).errors).toEqual(requires('config'));
  });

  it('rejects a dash-leading value other than "-" for --out-file', () => {
    expect(guardArgs(['--out-file', '--x'], ['config', 'out-file'], []).errors).toEqual(requires('out-file'));
    expect(guardArgs(['--out-file=-x'], ['config', 'out-file'], []).errors).toEqual(requires('out-file'));
  });

  it('accepts "-" for --out-file in both spellings', () => {
    expect(guardArgs(['--out-file', '-'], ['config', 'out-file'], []).errors).toEqual([]);
    expect(guardArgs(['--out-file=-'], ['config', 'out-file'], []).errors).toEqual([]);
  });

  it('rejects a dash-leading inline value', () => {
    expect(guardArgs(['--config=-x'], ['config'], []).errors).toEqual(requires('config'));
  });
});

describe('guardArgs: last occurrence decides a boolean flag', () => {
  it('removes every spelling of a flag whose last occurrence is =false, even when other tokens follow', () => {
    const { argv } = guardArgs(['--json', '--json=false', 'target'], [], ['json']);
    expect(argv).toEqual(['target']);
  });

  it('keeps the winning occurrence when =false came first and other tokens follow', () => {
    const { argv } = guardArgs(['--json=false', '--json', 'target'], [], ['json']);
    expect(argv).toEqual(['--json', 'target']);
  });
});

describe('stripAutoVersionLine', () => {
  it('drops only the generated -v, --version line, not a line that merely mentions it', () => {
    const text = [
      'OPTIONS:',
      '  -h, --help     Show help',
      '  -v, --version  Show version',
      '  see -v, --version above'
    ].join('\n');
    expect(stripAutoVersionLine(text)).toBe(
      ['OPTIONS:', '  -h, --help     Show help', '  see -v, --version above'].join('\n')
    );
  });
});

describe('stripUnknownFlags: grouped shorts', () => {
  it('keeps several known members of a group as one token', () => {
    expect(stripUnknownFlags(['-hv'], new Set(), new Set(['h', 'v']))).toEqual(['-hv']);
  });

  it('drops only the unknown member of a group', () => {
    expect(stripUnknownFlags(['-hxv'], new Set(), new Set(['h', 'v']))).toEqual(['-hv']);
  });
});
