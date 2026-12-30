import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ALIAS_SUFFIX, rewrite, rewrites } from './rewrites.js';
import { scratchCopy } from './scratch-copy.js';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(appDir, '..', '..', 'packages', 'cli', 'dist', 'bin.js');

interface Issue {
  id: string;
  severity: string;
}
interface JsonReport {
  routes: Array<{ route: string; issues: Issue[] }>;
  siteIssues: Issue[];
  skipped?: Record<string, Array<{ route: string }>>;
}

/** One line per finding and per route a rule skipped, with renamed imports read as their original name. */
function findings(dir: string): string[] {
  const res = spawnSync(process.execPath, [bin, dir, '--reporter', 'json'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  });
  if (res.status !== 0 && res.status !== 1) throw new Error(`svelte-vitals exited ${res.status}: ${res.stderr}`);
  expect(res.stderr).not.toContain('failed and was skipped');
  const report: JsonReport = JSON.parse(res.stdout);
  return [
    ...report.routes.flatMap(({ route, issues }) =>
      issues.map((issue) => `${issue.severity} ${issue.id} ${route} ${JSON.stringify(issue)}`)
    ),
    ...report.siteIssues.map((issue) => `${issue.severity} ${issue.id} (site) ${JSON.stringify(issue)}`),
    ...Object.entries(report.skipped ?? {}).flatMap(([id, routes]) =>
      routes.map((skip) => `skipped ${id} ${skip.route} ${JSON.stringify(skip)}`)
    )
  ].map((line) => line.replaceAll(ALIAS_SUFFIX, ''));
}

/** The findings of `a` that `b` lacks; one reported twice in `a` needs two in `b`. */
function missing(a: string[], b: string[]): string[] {
  const rest = [...b];
  return a.filter((finding) => {
    const at = rest.indexOf(finding);
    if (at >= 0) rest.splice(at, 1);
    return at < 0;
  });
}

// A heading inside `{#if}` may not render, so the levels around it can skip.
const expectedDifferences = new Map([['{#if true} wrapper', ['added info seo/heading-level-skip /clean/session ']]]);

let dir: string;
let original: string[];
const components = readdirSync(join(appDir, 'src'), { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.svelte'))
  .map((file) => join('src', file));

beforeAll(() => {
  dir = scratchCopy();
  original = findings(dir);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('kitchen-sink e2e (equivalent rewrites)', () => {
  it.each(Object.keys(rewrites) as Array<keyof typeof rewrites>)('reports the same findings after: %s', (kind) => {
    let rewritten = 0;
    for (const file of components) {
      const source = readFileSync(join(appDir, file), 'utf8');
      const result = rewrite(source, kind);
      if (result !== source) rewritten++;
      writeFileSync(join(dir, file), result);
    }
    expect(rewritten).toBeGreaterThan(10);

    const after = findings(dir);
    const differences = [
      ...missing(original, after).map((finding) => `removed ${finding}`),
      ...missing(after, original).map((finding) => `added ${finding}`)
    ];
    const expected = expectedDifferences.get(kind) ?? [];
    expect(differences).toEqual(expected.map((start) => expect.stringContaining(start)));
  });
});

describe('rewrite', () => {
  it('renames every use of an import and leaves other names alone', () => {
    const source = `<script>
  import { page as current, theme, Card, tip, size } from './lib';
  const url = current.url.page;
  const label = $theme.theme;
</script>
<Card title={label} {size}><p use:tip={theme}>{url}</p><Card /></Card>
`;
    expect(rewrite(source, 'import alias')).toBe(`<script>
  import { page as current_alias, theme as theme_alias, Card as Card_alias, tip as tip_alias, size } from './lib';
  const url = current_alias.url.page;
  const label = $theme_alias.theme;
</script>
<Card_alias title={label} {size}><p use:tip_alias={theme_alias}>{url}</p><Card_alias /></Card_alias>
`);
  });
});
