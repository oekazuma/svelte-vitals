import type { ResolvedA11y } from '@svelte-vitals/core/internal';
import { describe, it, expect } from 'vitest';
import { buildIdRefSkips, idRefSkipWarning, type SkippedRouteEntry } from '../src/a11y-skips.js';

const cause = (kind: string) => ({ kind, file: 'src/routes/+page.svelte', line: 1 });
const docs = 'https://oekazuma.github.io/svelte-vitals/rules/a11y/no-missing-id-ref';

describe('idRefSkipWarning', () => {
  it('names the causes without counts when a single route is skipped', () => {
    const entries: SkippedRouteEntry[] = [{ route: '/a', refs: 2, causes: [cause('spread'), cause('dynamic-id')] }];
    expect(idRefSkipWarning(entries, 6)).toBe(
      'a11y/no-missing-id-ref skipped 1 of 6 analyzed route(s) — it only checks routes it can fully resolve, so this is not a failure. ' +
        `Causes: spread, dynamic id. Per-route detail: --reporter json → "skipped". Why, and how to widen: ${docs}`
    );
  });

  it('counts the routes carrying each cause, in fixed order, when several are skipped', () => {
    const entries: SkippedRouteEntry[] = [
      { route: '/a', refs: 0, causes: [cause('spread'), cause('component')] },
      { route: '/b', refs: 1, causes: [cause('dynamic-id'), cause('spread')] }
    ];
    expect(idRefSkipWarning(entries, 3)).toContain(
      'skipped 2 of 3 analyzed route(s) — it only checks routes it can fully resolve, so this is not a failure. ' +
        'Causes: unresolved component (1), spread (2), dynamic id (1). '
    );
  });
});

describe('buildIdRefSkips', () => {
  const base: ResolvedA11y = {
    route: '',
    landmarks: {},
    nestedLandmarks: [],
    ids: {},
    idRefs: [],
    idCandidates: [],
    fullyResolved: true
  };
  const idRef = { id: 'x', attr: 'for', file: 'f.svelte', line: 1 };
  const route = (
    r: string,
    fullyResolved: boolean,
    refs: number,
    causes?: ResolvedA11y['unresolvedCauses']
  ): ResolvedA11y => ({
    ...base,
    route: r,
    fullyResolved,
    idRefs: Array.from({ length: refs }, () => idRef),
    ...(causes ? { unresolvedCauses: causes } : {})
  });

  it('lists only unresolved routes, sorted by route, with their ref count and causes', () => {
    const out = buildIdRefSkips([
      route('/b', false, 2, [{ kind: 'spread', file: 'f.svelte', line: 1 }]),
      route('/ok', true, 1),
      route('/a', false, 0)
    ]);
    expect(out).toEqual([
      { route: '/a', refs: 0, causes: [] },
      { route: '/b', refs: 2, causes: [{ kind: 'spread', file: 'f.svelte', line: 1 }] }
    ]);
  });
});

describe('idRefSkipWarning causes', () => {
  it('names {@html} and counts it per route when several are skipped', () => {
    const entries: SkippedRouteEntry[] = [
      { route: '/a', refs: 0, causes: [cause('html')] },
      { route: '/b', refs: 0, causes: [cause('html')] }
    ];
    expect(idRefSkipWarning(entries, 2)).toContain('Causes: {@html} (2). ');
  });

  it('names {@html} without a count for a single skipped route', () => {
    const entries: SkippedRouteEntry[] = [{ route: '/a', refs: 0, causes: [cause('html')] }];
    expect(idRefSkipWarning(entries, 2)).toContain('Causes: {@html}. ');
  });
});
