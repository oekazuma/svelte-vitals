import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { allRules } from '@svelte-vitals/core/internal';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(appDir, '..', '..', 'packages', 'cli', 'dist', 'bin.js');

// `renderedOnly` rules (seo/charset, seo/viewport) read src/app.html, which static analysis
// never resolves; the rendered-mode (build) e2e report is where their pass/fail is exercised.
// `inert` rules (correctness/base-path-navigation) never open their gate in this example at
// all (no kit.paths.base configured), so neither findings nor passes are expected anywhere.
const expected = JSON.parse(readFileSync(join(appDir, 'expected-findings.json'), 'utf8')) as Record<
  string,
  { findings?: number; passOnly?: string; renderedOnly?: string; inert?: string }
>;

interface JsonReport {
  rules: Record<string, { findings: number; passed: number }>;
  routes: Array<{
    route: string;
    issues: Array<{ id?: string; location?: string; severity?: string; title?: string }>;
  }>;
  siteIssues: Array<{ location?: string }>;
  skipped?: Record<
    string,
    Array<{ route: string; refs: number; causes: Array<{ kind: string; file: string; line: number; detail?: string }> }>
  >;
}

let report: JsonReport;
let exitCode = 0;
let stderr = '';

beforeAll(() => {
  try {
    // execFileSync's default 1MB maxBuffer caps the JSON report; raise it if the
    // gallery grows enough to hit ENOBUFS.
    const out = execFileSync(process.execPath, [bin, appDir, '--reporter', 'json'], { encoding: 'utf8' });
    report = JSON.parse(out);
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr?: string };
    exitCode = err.status;
    report = JSON.parse(err.stdout);
    stderr = (e as { stderr?: string }).stderr ?? '';
  }
});

describe('kitchen-sink e2e (static mode)', () => {
  it('covers every rule in the expectations file (meta-test)', () => {
    const ids = new Set(allRules.map((r) => r.id));
    expect(Object.keys(expected).sort()).toEqual([...ids].sort());
    for (const [id, entry] of Object.entries(expected)) {
      if (entry.passOnly) expect(entry.passOnly.length, `${id} passOnly reason`).toBeGreaterThan(0);
      else if (entry.renderedOnly) expect(entry.renderedOnly.length, `${id} renderedOnly reason`).toBeGreaterThan(0);
      else if (entry.inert) expect(entry.inert.length, `${id} inert reason`).toBeGreaterThan(0);
      else expect(entry.findings, `${id} findings declared`).toBeGreaterThanOrEqual(1);
    }
  });

  it('matches the expected finding count per rule; passOnly rules are exercised', () => {
    for (const [id, entry] of Object.entries(expected)) {
      const got = report.rules[id] ?? { findings: 0, passed: 0 };
      if (entry.passOnly) {
        expect(got.findings, `${id} must not fail (passOnly)`).toBe(0);
        expect(got.findings + got.passed, `${id} exercised`).toBeGreaterThanOrEqual(1);
      } else if (entry.renderedOnly) {
        expect(got.findings, `${id} emits nothing in static mode`).toBe(0);
      } else if (entry.inert) {
        expect(got.findings, `${id} inert: no findings`).toBe(0);
        expect(got.passed, `${id} inert: no passes`).toBe(0);
      } else {
        expect(got.findings, id).toBe(entry.findings);
      }
    }
  });

  it('splits a11y/permitted-contents severities: broken structure warns, the benign class informs', () => {
    // Component-scoped findings key their route by source file, not URL path.
    const aria = report.routes.find((r) => r.route === 'src/routes/gallery/a11y/aria/+page.svelte')!;
    const severities = aria.issues
      .filter((i) => i.id === 'a11y/permitted-contents')
      .map((i) => i.severity)
      .sort();
    expect(severities).toEqual(['info', 'warning']);
  });

  it('reports canonical and description as info on a route whose load sends visitors without a session away', () => {
    const signedIn = report.routes.find((r) => r.route === '/gallery/seo/signed-in')!;
    expect(
      signedIn.issues
        .filter((i) => i.id === 'seo/canonical-url' || i.id === 'seo/description-presence')
        .map((i) => i.severity)
    ).toEqual(['info', 'info']);
    const elsewhere = report.routes
      .filter((r) => r.route !== '/gallery/seo/signed-in')
      .flatMap((r) => r.issues.filter((i) => i.id === 'seo/canonical-url'));
    expect(elsewhere.length).toBeGreaterThan(0);
    expect(elsewhere.every((i) => i.severity === 'warning')).toBe(true);
  });

  it('keeps the clean canaries clean', () => {
    const locations = [
      ...report.routes.flatMap((r) => r.issues.map((i) => i.location)),
      ...report.siteIssues.map((i) => i.location)
    ].filter((location): location is string => location !== undefined);
    const offenders = locations.filter(
      (location) =>
        location.startsWith('src/routes/clean/') ||
        location.startsWith('src/lib/clean/') ||
        location.startsWith('src/lib/server/')
    );
    const cleanRoutes = report.routes.filter((r) => r.route.startsWith('/clean') && r.issues.length > 0);
    expect(offenders).toEqual([]);
    expect(cleanRoutes).toEqual([]);
  });

  it('analyzes the real-world canary, so its cleanliness is not vacuous', () => {
    for (const route of [
      '/clean/real-world',
      '/clean/subpath',
      '/clean/resolution',
      '/clean/alias',
      '/clean/arms',
      '/clean/branches',
      '/clean/boundary',
      '/clean/catalog',
      '/clean/wrapped',
      '/clean/snippets',
      '/clean/head-title',
      '/clean/prop-gated',
      '/clean/sibling-arms',
      '/clean/else-arms',
      '/clean/db-write',
      '/clean/csr-dev/feed',
      '/clean/nested-guards',
      '/clean/two-arm-layout',
      '/clean/url-arms/bare',
      '/clean/flag-arm',
      '/clean/session',
      '/clean/route-arms',
      '/clean/data-arms',
      '/clean/list-arms/bare',
      '/clean/bom-arms/inner',
      '/clean/page-alias/inner',
      '/clean/typed-arms/inner'
    ]) {
      const canary = report.routes.find((r) => r.route === route);
      expect(canary, route).toBeDefined();
      expect(canary!.issues, route).toEqual([]);
    }
  });

  it('reads a document.title the browser sets on a route that is never server-rendered', () => {
    for (const route of ['/gallery/seo/spa-document-title', '/gallery/seo/spa-module-title']) {
      const spa = report.routes.find((r) => r.route === route);
      expect(spa, route).toBeDefined();
      expect(spa!.issues, route).toEqual([]);
    }
  });

  it('reports a title only a component behind an onMount-set flag renders on a server-rendered route', () => {
    const route = report.routes.find((r) => r.route === '/gallery/seo/ready-title');
    expect(route).toBeDefined();
    expect(route!.issues.map((i) => i.id)).toEqual(['seo/title-presence']);
  });

  it('gives a page whose load, layout load or script always redirects or errors no route-level findings', () => {
    expect(report.routes.map((r) => r.route)).toContain('/clean');
    expect(report.routes.map((r) => r.route)).not.toContain('/clean/redirect');
    expect(report.routes.map((r) => r.route)).not.toContain('/clean/redirect-helper');
    expect(report.routes.map((r) => r.route)).not.toContain('/clean/redirect-factory');
    expect(report.routes.map((r) => r.route)).not.toContain('/clean/redirect-return');
    expect(report.routes.map((r) => r.route)).not.toContain('/clean/script-redirect');
    expect(report.routes.map((r) => r.route)).not.toContain('/clean/layout-error');
    expect(report.routes.map((r) => r.route)).not.toContain('/clean/layout-error/team');
    expect(report.routes.map((r) => r.route)).not.toContain('/clean/error-only');
    expect(report.routes.map((r) => r.route)).not.toContain('/clean/flag-gated');
  });

  it('--by-route adds the per-route breakdown to console output', () => {
    // The gallery exits 1, so read stdout off spawnSync rather than letting execFileSync throw.
    const console_ = (...args: string[]) =>
      spawnSync(process.execPath, [bin, appDir, '--reporter', 'console', '--no-color', ...args], {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, CI: '1', CLAUDECODE: '', CLAUDE_CODE: '' }
      }).stdout;
    expect(console_()).not.toContain('By route');
    expect(console_('--by-route')).toContain('By route');
  });

  it('reports the skipped route with its causes and warns on stderr', () => {
    const entries = report.skipped!['a11y/no-missing-id-ref']!;
    const entry = entries.find((e) => e.route === '/gallery/a11y/skipped')!;
    expect(entry.refs).toBeGreaterThanOrEqual(1);
    expect(entry.causes.map((c) => c.kind).sort()).toEqual(['dynamic-id', 'spread']);
    expect(entry.causes.every((c) => c.file === 'src/routes/gallery/a11y/skipped/+page.svelte' && c.line > 0)).toBe(
      true
    );
    expect(stderr).toContain('a11y/no-missing-id-ref skipped');
  });

  it('exits 1 on the gallery (critical present) and 0 on clean routes', () => {
    expect(exitCode).toBe(1);
    const clean = execFileSync(process.execPath, [bin, appDir, '--route', '/clean/**', '--reporter', 'json'], {
      encoding: 'utf8'
    });
    // Assert the scope both selected and filtered before asserting it is clean. A glob matching no
    // route produces zero findings, and a `--route` ignored entirely returns the whole gallery —
    // either way an unguarded canary passes while checking nothing it claims to.
    const report = JSON.parse(clean) as { routes: { route: string; issues: unknown[] }[] };
    expect(report.routes.length).toBeGreaterThan(1);
    expect(report.routes.map((r) => r.route).every((r) => r.startsWith('/clean'))).toBe(true);
    expect(report.routes.flatMap((r) => r.issues)).toEqual([]);
  });

  it('opt-in a11y/unverified-id-ref flags the skipped route open-world when force-enabled', () => {
    const res = spawnSync(process.execPath, [bin, appDir, '--rules', 'a11y/unverified-id-ref', '--reporter', 'json'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    });
    const scoped = JSON.parse(res.stdout) as JsonReport;
    const route = scoped.routes.find((r) => r.route === '/gallery/a11y/skipped')!;
    const finding = route.issues.find((i) => i.id === 'a11y/unverified-id-ref')!;
    expect(finding).toBeDefined();
    // The message must name at least one concrete blocking cause with file and line.
    expect((finding as { title?: string }).title).toMatch(/at src\/routes\/gallery\/a11y\/skipped\/\+page\.svelte:\d+/);
  });
});
