import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { svelteVitals } from '../src/index.js';

type CloseBundle = () => Promise<void>;
function closeBundleOf(p: Plugin): CloseBundle {
  const hook = typeof p.closeBundle === 'function' ? p.closeBundle : p.closeBundle?.handler;
  return (hook as CloseBundle).bind({});
}

describe('svelteVitals options', () => {
  let cwd: string;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'sv-opt-'));
    const pages = join(cwd, '.svelte-kit/output/prerendered/pages');
    await mkdir(pages, { recursive: true });
    // Page is missing <meta description> -> a critical finding on '/'.
    await writeFile(join(pages, 'index.html'), `<html lang="en"><head><title>Home</title></head><body></body></html>`);
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(async () => {
    logSpy.mockRestore();
    warnSpy.mockRestore();
    await rm(cwd, { recursive: true, force: true });
  });

  it('writes the JSON report to a relative outFile resolved against the project root', async () => {
    const p = svelteVitals({ cwd, ui: false, report: false, failOn: 'info', outFile: 'reports/seo.json' }) as Plugin;
    // failOn:'info' would normally throw on findings; swallow so we can assert the file.
    await closeBundleOf(p)().catch(() => {});
    const written = await readFile(join(cwd, 'reports/seo.json'), 'utf8');
    expect(() => JSON.parse(written)).not.toThrow();
    expect(JSON.parse(written)).toHaveProperty('version');
  });

  it("writes the JSON report to stdout when report is 'json'", async () => {
    // Default failOn:'critical' throws after logging; the log fires first.
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const p = svelteVitals({ cwd, ui: false, report: 'json' }) as Plugin;
      await closeBundleOf(p)().catch(() => {});
      const logged = writeSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('');
      expect(() => JSON.parse(logged)).not.toThrow();
      expect(logSpy).not.toHaveBeenCalled();
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('waits for stdout to drain when a JSON report write is buffered', async () => {
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      setImmediate(() => process.stdout.emit('drain'));
      return false;
    });
    try {
      const p = svelteVitals({ cwd, ui: false, report: 'json' }) as Plugin;
      await closeBundleOf(p)().catch(() => {});
      const logged = writeSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('');
      expect(() => JSON.parse(logged)).not.toThrow();
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('is a no-op (no report, no throw) when the prerendered dir is absent', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'sv-opt-empty-'));
    try {
      const p = svelteVitals({ cwd: empty, ui: false, failOn: 'critical' }) as Plugin;
      await expect(closeBundleOf(p)()).resolves.toBeUndefined();
      expect(logSpy).not.toHaveBeenCalled();
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });

  it('gates the source scan and says route analysis was skipped when the SSR build prerendered nothing', async () => {
    const spa = await mkdtemp(join(tmpdir(), 'sv-opt-spa-'));
    try {
      await mkdir(join(spa, 'src/routes'), { recursive: true });
      await writeFile(join(spa, 'src/routes/+page.svelte'), '<a href="javascript:void(0)">x</a>\n');
      await writeFile(
        join(spa, 'src/app.html'),
        '<!doctype html><html lang="en"><head>%sveltekit.head%</head><body>%sveltekit.body%</body></html>'
      );
      const p = svelteVitals({ cwd: spa, ui: false, rules: { 'security/javascript-url': 'critical' } }) as Plugin;
      const configResolved = typeof p.configResolved === 'function' ? p.configResolved : p.configResolved?.handler;
      (configResolved as (c: unknown) => void).call({}, { root: spa, build: { ssr: true } });
      await expect(closeBundleOf(p)()).rejects.toThrow(/svelte-vitals: build failed/);
      expect(warnSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('\n')).toMatch(
        /no prerendered pages found .* route analysis skipped/
      );
      const report = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('\n');
      expect(report).toContain('security/javascript-url');
      // No rendered page means no <html> to read; app.html's lang must not be reported missing.
      expect(report).not.toContain('seo/html-lang');
    } finally {
      await rm(spa, { recursive: true, force: true });
    }
  });

  it("reads prerendered pages under the kit.outDir SvelteKit's resolved build.outDir points to", async () => {
    const custom = await mkdtemp(join(tmpdir(), 'sv-opt-outdir-'));
    try {
      const pages = join(custom, '.svelte-kit/build/output/prerendered/pages');
      await mkdir(pages, { recursive: true });
      await writeFile(
        join(pages, 'index.html'),
        `<html lang="en"><head><title>Home</title></head><body></body></html>`
      );
      const routes = async (outDir?: string) => {
        const p = svelteVitals({ cwd: custom, ui: false, report: false, outFile: 'r.json' }) as Plugin;
        const configResolved = typeof p.configResolved === 'function' ? p.configResolved : p.configResolved?.handler;
        (configResolved as (c: unknown) => void).call({}, { root: custom, build: { ssr: true, outDir } });
        await closeBundleOf(p)().catch(() => {});
        return (
          JSON.parse(await readFile(join(custom, 'r.json'), 'utf8')) as { routes: { route: string }[] }
        ).routes.map((r) => r.route);
      };
      expect(await routes('.svelte-kit/build/output/server')).toEqual(['/']);
      warnSpy.mockClear();
      expect(await routes()).toEqual([]);
      expect(warnSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('\n')).toContain(
        'no prerendered pages found in .svelte-kit/output/prerendered/pages'
      );
    } finally {
      await rm(custom, { recursive: true, force: true });
    }
  });

  it('respects an absolute outFile path unchanged', async () => {
    const abs = join(cwd, 'absolute-report.json');
    const p = svelteVitals({ cwd, ui: false, report: false, failOn: 'info', outFile: abs }) as Plugin;
    await closeBundleOf(p)().catch(() => {});
    await expect(access(abs)).resolves.toBeUndefined();
  });

  it('reports performance/minify-disabled from the plugin instance that only ever saw the SSR build', async () => {
    // SvelteKit's client build is a separate `vite.build({ configFile })` with a fresh plugin
    // instance; the instance whose closeBundle sees the prerendered dir is the outer SSR one,
    // and its resolved SSR config carries no usable minify value.
    const configFile = join(cwd, 'vite.config.ts');
    await writeFile(configFile, `export default {\n  build: { minify: false }\n};\n`);
    const p = svelteVitals({ cwd, ui: false, report: false, outFile: 'report.json' }) as Plugin;
    const config = typeof p.config === 'function' ? p.config : p.config?.handler;
    (config as (c: unknown, env: unknown) => void).call({}, { build: { minify: false, ssr: true } }, {});
    const configResolved = typeof p.configResolved === 'function' ? p.configResolved : p.configResolved?.handler;
    (configResolved as (c: unknown) => void).call({}, { root: cwd, configFile, build: { ssr: true, minify: false } });
    await closeBundleOf(p)().catch(() => {});
    const report = JSON.parse(await readFile(join(cwd, 'report.json'), 'utf8'));
    expect(report.rules['performance/minify-disabled']).toEqual({ findings: 1, passed: 0 });
  });

  const resolve = (p: Plugin, config: unknown): void => {
    const hook = typeof p.configResolved === 'function' ? p.configResolved : p.configResolved?.handler;
    (hook as (c: unknown) => void).call({}, config);
  };
  const stdoutWrites = (writeSpy: ReturnType<typeof vi.spyOn>): string[] =>
    writeSpy.mock.calls.map((c: unknown[]) => String(c[0]));

  it('reads no conventional Vite config file in a build that loaded none', async () => {
    await mkdir(join(cwd, 'src/routes'), { recursive: true });
    await writeFile(join(cwd, 'src/routes/+page.server.js'), `export const actions = { default: () => {} };\n`);
    const off = '{ csrf: { checkOrigin: false } }';
    const configFile = join(cwd, 'vite.config.ts');
    await writeFile(
      configFile,
      `import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit(${off})] };\n`
    );
    const csrf = async (loaded?: string) => {
      const p = svelteVitals({ cwd, ui: false, report: false, outFile: 'report.json' }) as Plugin;
      resolve(p, { root: cwd, configFile: loaded, build: { ssr: true } });
      await closeBundleOf(p)().catch(() => {});
      return JSON.parse(await readFile(join(cwd, 'report.json'), 'utf8')).rules['security/csrf-disabled'].findings;
    };
    expect(await csrf(configFile)).toBe(1);
    expect(await csrf()).toBe(0);
    await writeFile(join(cwd, 'svelte.config.js'), `export default { kit: ${off} };\n`);
    expect(await csrf()).toBe(1);
  });

  it('keeps the default prerendered dir when the build outDir only contains output/server mid-path', async () => {
    const routesFor = async (outDir: string) => {
      const p = svelteVitals({ cwd, ui: false, report: false, outFile: 'r.json' }) as Plugin;
      resolve(p, { root: cwd, build: { ssr: true, outDir } });
      await closeBundleOf(p)().catch(() => {});
      return (JSON.parse(await readFile(join(cwd, 'r.json'), 'utf8')) as { routes: { route: string }[] }).routes.map(
        (r) => r.route
      );
    };
    expect(await routesFor('dist/output/server/nested')).toEqual(['/']);
  });

  it('does not fail a client build on an invalid config file before anything is prerendered', async () => {
    const early = await mkdtemp(join(tmpdir(), 'sv-opt-early-'));
    try {
      await writeFile(join(early, 'svelte-vitals.config.js'), `export default { rules: { 'nope/nope': 'off' } };\n`);
      const p = svelteVitals({ cwd: early, ui: false }) as Plugin;
      await expect(closeBundleOf(p)()).resolves.toBeUndefined();
    } finally {
      await rm(early, { recursive: true, force: true });
    }
  });

  it('prints a config-file warning with the svelte-vitals prefix', async () => {
    await writeFile(join(cwd, 'svelte-vitals.config.js'), `export default { failOn: 'nope' };\n`);
    const p = svelteVitals({ cwd, ui: false, report: false }) as Plugin;
    await closeBundleOf(p)().catch(() => {});
    const lines = warnSpy.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(lines.filter((l: string) => l.includes('failOn'))).toHaveLength(1);
    expect(lines.find((l: string) => l.includes('failOn'))).toMatch(/^svelte-vitals: .*failOn/);
  });

  it('stays silent when the client build finds an empty prerendered dir', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'sv-opt-emptydir-'));
    try {
      await mkdir(join(empty, '.svelte-kit/output/prerendered/pages'), { recursive: true });
      const p = svelteVitals({ cwd: empty, ui: false }) as Plugin;
      await expect(closeBundleOf(p)()).resolves.toBeUndefined();
      expect(logSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });

  it('names the project root as "." and explains the skipped route analysis when nothing was prerendered there', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'sv-opt-rootdir-'));
    try {
      const p = svelteVitals({ cwd: empty, ui: false, report: false, prerenderDir: empty }) as Plugin;
      resolve(p, { root: empty, build: { ssr: true } });
      await closeBundleOf(p)().catch(() => {});
      expect(warnSpy).toHaveBeenCalledWith(
        'svelte-vitals: no prerendered pages found in . — route analysis skipped; ' +
          'the source scan still ran. Prerender routes to check their HTML, or run `npx svelte-vitals` to check every route from source.'
      );
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });

  it('prints nothing when report is false', async () => {
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const p = svelteVitals({ cwd, ui: false, report: false, failOn: 'info' }) as Plugin;
      await closeBundleOf(p)().catch(() => {});
      expect(logSpy).not.toHaveBeenCalled();
      expect(writeSpy).not.toHaveBeenCalled();
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('prints the console report by default', async () => {
    const p = svelteVitals({ cwd, ui: false, failOn: 'info' }) as Plugin;
    await closeBundleOf(p)().catch(() => {});
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(String(logSpy.mock.calls[0]![0])).toContain('seo/description-presence');
  });

  it('ends the JSON report on stdout with a newline', async () => {
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const p = svelteVitals({ cwd, ui: false, report: 'json' }) as Plugin;
      await closeBundleOf(p)().catch(() => {});
      const writes = stdoutWrites(writeSpy);
      expect(writes.at(-1)).toBe('\n');
      expect(writes.length).toBeGreaterThan(2);
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('writes no JSON chunks once stdout is destroyed', async () => {
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    Object.defineProperty(process.stdout, 'destroyed', { value: true, configurable: true });
    try {
      const p = svelteVitals({ cwd, ui: false, report: 'json' }) as Plugin;
      await closeBundleOf(p)().catch(() => {});
      expect(stdoutWrites(writeSpy)).toEqual(['\n']);
    } finally {
      delete (process.stdout as { destroyed?: boolean }).destroyed;
      writeSpy.mockRestore();
    }
  });

  it('does not write the next JSON chunk before stdout has drained', async () => {
    let drainPending = false;
    let writesWhilePending = 0;
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      if (drainPending) writesWhilePending++;
      drainPending = true;
      setImmediate(() => {
        drainPending = false;
        process.stdout.emit('drain');
      });
      return false;
    });
    try {
      const p = svelteVitals({ cwd, ui: false, report: 'json' }) as Plugin;
      await closeBundleOf(p)().catch(() => {});
      expect(writeSpy.mock.calls.length).toBeGreaterThan(2);
      expect(writesWhilePending).toBe(0);
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('creates the nested directories of a relative outFile before writing it', async () => {
    const p = svelteVitals({
      cwd,
      ui: false,
      report: false,
      failOn: 'info',
      outFile: 'a/b/c/d/e/f/seo.json'
    }) as Plugin;
    await expect(closeBundleOf(p)()).rejects.toThrow(/build failed/);
    expect(JSON.parse(await readFile(join(cwd, 'a/b/c/d/e/f/seo.json'), 'utf8'))).toHaveProperty('version');
  });

  it('survives a user config without a build section', async () => {
    const p = svelteVitals({ cwd, ui: false, report: false, outFile: 'r.json' }) as Plugin;
    const config = typeof p.config === 'function' ? p.config : p.config?.handler;
    expect(() => (config as (c: unknown, env: unknown) => void).call({}, {}, {})).not.toThrow();
    expect(() => resolve(p, { root: cwd })).not.toThrow();
    await closeBundleOf(p)().catch(() => {});
    const report = JSON.parse(await readFile(join(cwd, 'r.json'), 'utf8'));
    expect(report.rules['performance/minify-disabled']).toEqual({ findings: 0, passed: 0 });
  });

  it('analyzes the cwd option even when Vite resolves a different root', async () => {
    const other = await mkdtemp(join(tmpdir(), 'sv-opt-other-'));
    try {
      const p = svelteVitals({ cwd, ui: false, report: false, outFile: 'r.json' }) as Plugin;
      resolve(p, { root: other, build: { ssr: true } });
      await closeBundleOf(p)().catch(() => {});
      expect(
        (JSON.parse(await readFile(join(cwd, 'r.json'), 'utf8')) as { routes: { route: string }[] }).routes.map(
          (r) => r.route
        )
      ).toEqual(['/']);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it("resolves SvelteKit's build.outDir against Vite's root, not the cwd option", async () => {
    const viteRoot = await mkdtemp(join(tmpdir(), 'sv-opt-viteroot-'));
    try {
      const pages = join(viteRoot, 'kit/output/prerendered/pages');
      await mkdir(pages, { recursive: true });
      await writeFile(
        join(pages, 'about.html'),
        `<html lang="en"><head><title>About</title></head><body></body></html>`
      );
      const p = svelteVitals({ cwd, ui: false, report: false, outFile: 'r.json' }) as Plugin;
      resolve(p, { root: viteRoot, build: { ssr: true, outDir: 'kit/output/server' } });
      await closeBundleOf(p)().catch(() => {});
      expect(
        (JSON.parse(await readFile(join(cwd, 'r.json'), 'utf8')) as { routes: { route: string }[] }).routes.map(
          (r) => r.route
        )
      ).toEqual(['/about']);
    } finally {
      await rm(viteRoot, { recursive: true, force: true });
    }
  });
});
