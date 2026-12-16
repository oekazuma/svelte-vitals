import { describe, it, expect } from 'vitest';
import { findingSignature } from '../src/hooks/handle.js';
import { defineConfig, type Result } from '@svelte-vitals/core';

const config = defineConfig({});

const failing: Result[] = [
  {
    id: 'seo/canonical-url',
    severity: 'warning',
    detection: { presence: 'none', value: 'absent' },
    route: '/p',
    message: 'Missing <link rel="canonical">'
  },
  {
    id: 'seo/title-presence',
    severity: 'critical',
    detection: { presence: 'none', value: 'absent' },
    route: '/p',
    message: 'Missing <title>'
  }
];

const passing: Result[] = [
  {
    id: 'seo/title-presence',
    severity: 'critical',
    detection: { presence: 'own', value: 'static' },
    route: '/p',
    message: '<title>'
  }
];

describe('findingSignature', () => {
  it('is stable regardless of input order', () => {
    const reversed = [...failing].reverse();
    expect(findingSignature(failing, config)).toBe(findingSignature(reversed, config));
  });

  it('ignores passing findings and changes when penalized findings change', () => {
    expect(findingSignature(passing, config)).toBe('');
    const sigA = findingSignature(failing, config);
    const sigB = findingSignature([failing[0]!], config);
    expect(sigA).not.toBe(sigB);
  });

  it('distinguishes a missing tag from an empty one (same id and severity)', () => {
    const missing: Result[] = [
      {
        id: 'seo/title-presence',
        severity: 'critical',
        detection: { presence: 'none', value: 'absent' },
        route: '/p',
        message: 'Missing <title>'
      }
    ];
    const empty: Result[] = [
      {
        id: 'seo/title-presence',
        severity: 'critical',
        detection: { presence: 'own', value: 'absent' },
        route: '/p',
        message: 'Empty <title>'
      }
    ];
    expect(findingSignature(missing, config)).not.toBe(findingSignature(empty, config));
  });

  it('tells one finding apart from several whose fields run together into the same characters', () => {
    const finding = (id: string): Result => ({
      id,
      severity: 'critical',
      detection: { presence: 'none', value: 'absent' },
      route: '/p',
      message: 'm'
    });
    const two = [finding('a'), finding('b')];
    const one = [finding('a:critical:none:absentb')];
    expect(findingSignature(one, config)).not.toBe(findingSignature(two, config));
  });

  it('gives equal signatures to identical sets and different ones when any single field differs', () => {
    const base = (over: Partial<Result>): Result[] => [
      {
        id: 'seo/title-presence',
        severity: 'critical',
        detection: { presence: 'none', value: 'absent' },
        route: '/p',
        message: 'm',
        ...over
      }
    ];
    expect(findingSignature(base({}), config)).toBe(findingSignature(base({ message: 'other' }), config));
    const variants = [
      base({ id: 'seo/canonical-url' }),
      base({ severity: 'warning' }),
      base({ detection: { presence: 'own', value: 'absent' } }),
      base({ detection: { presence: 'none', value: 'dynamic' } })
    ];
    const sigs = new Set([base({}), ...variants].map((r) => findingSignature(r, config)));
    expect(sigs.size).toBe(5);
  });
});
