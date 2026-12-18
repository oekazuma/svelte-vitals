import { describe, it, expect, beforeEach, vi } from 'vitest';

const registry = vi.hoisted(() => ({ rules: [] as { id: string }[] }));
vi.mock('@svelte-vitals/core/internal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@svelte-vitals/core/internal')>();
  return { ...actual, allRules: registry.rules };
});

import { buildSetupSkillMarkdown } from '../../src/install/setup-skill-content.js';

const CANDIDATES = [
  'permitted-contents',
  'required-element',
  'disallowed-element',
  'deprecated-element',
  'deprecated-attr',
  'id-duplication',
  'label-has-control',
  'use-list',
  'placeholder-label-option',
  'require-datetime',
  'doctype',
  'invalid-attr',
  'ineffective-attr',
  'no-empty-palpable-content',
  'no-orphaned-end-tag'
];

function withRules(names: string[]) {
  registry.rules.splice(0, registry.rules.length, ...names.map((n) => ({ id: `a11y/${n}` })));
  return buildSetupSkillMarkdown('<!-- h -->');
}

function fence(md: string) {
  return /These map that way today:\n\n```\n([\s\S]*?)\n```/.exec(md)![1]!;
}

function gaps(md: string) {
  return /than this table will be revisited([\s\S]*?)\n\n/.exec(md)![1]!;
}

beforeEach(() => {
  registry.rules.length = 0;
});

describe('the markuplint name-match lists', () => {
  it('lays the matching names out four to a line', () => {
    const md = withRules(CANDIDATES.slice(0, 12));
    expect(fence(md)).toBe(
      [
        'permitted-contents  required-element  disallowed-element  deprecated-element',
        'deprecated-attr  id-duplication  label-has-control  use-list',
        'placeholder-label-option  require-datetime  doctype  invalid-attr'
      ].join('\n')
    );
  });
  it('joins two unmapped names with "and"', () => {
    expect(gaps(withRules(CANDIDATES.slice(0, 13)))).toBe(
      ';\n`no-empty-palpable-content` and `no-orphaned-end-tag` are\nalready in that state.'
    );
  });
  it('joins several unmapped names with commas and a final "and"', () => {
    expect(gaps(withRules(CANDIDATES.slice(0, 12)))).toBe(
      ';\n`ineffective-attr`, `no-empty-palpable-content` and `no-orphaned-end-tag` are\nalready in that state.'
    );
  });
  it('names a single unmapped rule in the singular', () => {
    expect(gaps(withRules(CANDIDATES.slice(0, 14)))).toBe(';\n`no-orphaned-end-tag` is\nalready in that state.');
  });
  it('ends the sentence early when every name maps', () => {
    expect(gaps(withRules(CANDIDATES))).toBe('.');
  });
});
