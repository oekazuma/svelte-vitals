import { describe, it, expect, afterEach, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';

type MiddlewareHandler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

// Stub out the whole-project analysis runner so the watcher-callback test below can
// assert on `notifyChange` calls directly, without a real analysis run in the loop.
// `vi.hoisted` gives the mock factory a safe reference to a variable declared here,
// since `vi.mock` factories are hoisted above regular imports/consts.
const { mockNotifyChange, mockStart, mockStop, runner } = vi.hoisted(() => {
  const runner: import('../src/ui/analysis.js').AnalysisRunnerOptions[] = [];
  return { mockNotifyChange: vi.fn(), mockStart: vi.fn(), mockStop: vi.fn(), runner };
});
vi.mock('../src/ui/analysis.js', () => ({
  createAnalysisRunner: (options: import('../src/ui/analysis.js').AnalysisRunnerOptions) => {
    runner.push(options);
    return { start: mockStart, notifyChange: mockNotifyChange, stop: mockStop };
  }
}));

import { svelteVitals } from '../src/index.js';

/** Resolve a plugin's `apply` the way Vite does, under a chosen `process.env.VITEST`. */
function applies(
  plugin: Plugin,
  env: { command: 'serve' | 'build'; mode: string },
  procEnv?: { VITEST?: string }
): boolean {
  const restore = process.env.VITEST;
  if (procEnv) {
    if (procEnv.VITEST === undefined) delete process.env.VITEST;
    else process.env.VITEST = procEnv.VITEST;
  }
  try {
    const apply = plugin.apply;
    if (typeof apply === 'function') return apply({}, { ...env, isPreview: false, isSsrBuild: false });
    return apply === undefined || apply === env.command;
  } finally {
    if (restore === undefined) delete process.env.VITEST;
    else process.env.VITEST = restore;
  }
}

afterEach(() => {
  delete process.env.SVELTE_VITALS_UI;
  mockNotifyChange.mockClear();
  mockStart.mockClear();
  mockStop.mockClear();
});

describe('svelteVitals({ ui })', () => {
  it('defaults ui to true: returns both plugins when ui is not set, the UI one dev-only', () => {
    const plugins = svelteVitals({}) as Plugin[];
    expect(Array.isArray(plugins)).toBe(true);
    expect(plugins.map((p) => p.name).sort()).toEqual(['svelte-vitals', 'svelte-vitals:ui']);
    expect(
      applies(
        plugins.find((p) => p.name === 'svelte-vitals:ui')!,
        { command: 'serve', mode: 'development' },
        {}
      )
    ).toBe(true);
  });

  it('stays out of a vitest run: the UI plugin does not apply while VITEST is set', () => {
    const ui = (svelteVitals({}) as Plugin[]).find((p) => p.name === 'svelte-vitals:ui')!;
    // Vitest runs tests through a dev server, so `command` is 'serve' here too — VITEST
    // is what separates it from a real `vite dev`.
    const env = { command: 'serve' as const, mode: 'test' };
    expect(applies(ui, env, { VITEST: 'true' })).toBe(false);
    expect(applies(ui, env, {})).toBe(true);
  });

  it('configureServer installs middleware and sets the UI env flag', async () => {
    const plugins = svelteVitals({ ui: true }) as Plugin[];
    const ui = plugins.find((p) => p.name === 'svelte-vitals:ui')!;
    const used: string[] = [];
    const server = {
      config: { root: '/tmp/does-not-exist-svelte-vitals-ui-plugin-test' },
      watcher: { on: (_event: string, _cb: (...args: unknown[]) => void) => {} },
      middlewares: {
        use: (path: string, _fn: MiddlewareHandler) => {
          used.push(path);
        }
      }
    } as ViteDevServer;
    const hook = typeof ui.configureServer === 'function' ? ui.configureServer : ui.configureServer!.handler;
    await (hook as (s: ViteDevServer) => void | Promise<void>).call({}, server);
    expect(process.env.SVELTE_VITALS_UI).toBe('1');
    expect(used).toContain('/__svelte-vitals');
  });

  it('the watcher callback triggers re-analysis for a relevant file and skips an irrelevant one', async () => {
    const plugins = svelteVitals({ ui: true }) as Plugin[];
    const ui = plugins.find((p) => p.name === 'svelte-vitals:ui')!;
    let watcherCallback: ((event: string, file: string) => void) | undefined;
    const root = '/tmp/does-not-exist-svelte-vitals-ui-plugin-test';
    const server = {
      config: { root },
      watcher: {
        on: (_event: string, cb: (event: string, file: string) => void) => {
          watcherCallback = cb;
        }
      },
      middlewares: { use: (_path: string, _fn: MiddlewareHandler) => {} }
    } as ViteDevServer;
    const hook = typeof ui.configureServer === 'function' ? ui.configureServer : ui.configureServer!.handler;
    await (hook as (s: ViteDevServer) => void | Promise<void>).call({}, server);
    expect(watcherCallback).toBeDefined();

    // A relevant file (under src/) triggers a re-analysis via runner.notifyChange.
    const relevantFile = `${root}/src/routes/+page.svelte`;
    watcherCallback!('change', relevantFile);
    expect(mockNotifyChange).toHaveBeenCalledWith(relevantFile);

    // An irrelevant file (under node_modules/) must not trigger a re-analysis.
    mockNotifyChange.mockClear();
    const irrelevantFile = `${root}/node_modules/foo/index.js`;
    watcherCallback!('change', irrelevantFile);
    expect(mockNotifyChange).not.toHaveBeenCalled();
  });

  it('notifies the runner of a config-file change only after the config has been re-resolved', async () => {
    const plugins = svelteVitals({ ui: true }) as Plugin[];
    const ui = plugins.find((p) => p.name === 'svelte-vitals:ui')!;
    let watcherCallback: ((event: string, file: string) => void) | undefined;
    const root = '/tmp/does-not-exist-svelte-vitals-ui-plugin-test';
    const server = {
      config: { root },
      watcher: {
        on: (_event: string, cb: (event: string, file: string) => void) => {
          watcherCallback = cb;
        }
      },
      middlewares: { use: (_path: string, _fn: MiddlewareHandler) => {} }
    } as ViteDevServer;
    const hook = typeof ui.configureServer === 'function' ? ui.configureServer : ui.configureServer!.handler;
    await (hook as (s: ViteDevServer) => void | Promise<void>).call({}, server);

    // A config-file edit must wait for applyConfig's re-resolve (debounced 500ms) before
    // notifying the runner — otherwise the runner's onWarnings dedup can race applyConfig.
    const configFile = join(root, 'svelte-vitals.config.js');
    watcherCallback!('change', configFile);
    expect(mockNotifyChange).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mockNotifyChange).toHaveBeenCalledWith(configFile), { timeout: 2000 });
  });

  it('configureServer wraps printUrls to also announce the dashboard URL', async () => {
    const plugins = svelteVitals({ ui: true }) as Plugin[];
    const ui = plugins.find((p) => p.name === 'svelte-vitals:ui')!;
    const originalPrintUrls = vi.fn();
    const server = {
      config: { root: '/tmp/does-not-exist-svelte-vitals-ui-plugin-test' },
      watcher: { on: (_event: string, _cb: (...args: unknown[]) => void) => {} },
      middlewares: { use: (_path: string, _fn: MiddlewareHandler) => {} },
      printUrls: originalPrintUrls as ViteDevServer['printUrls'],
      resolvedUrls: { local: ['http://localhost:5173/'], network: [] as string[] }
    } as ViteDevServer;
    const hook = typeof ui.configureServer === 'function' ? ui.configureServer : ui.configureServer!.handler;
    await (hook as (s: ViteDevServer) => void | Promise<void>).call({}, server);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      server.printUrls();
      expect(originalPrintUrls).toHaveBeenCalledTimes(1);
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('http://localhost:5173/__svelte-vitals/'));
    } finally {
      logSpy.mockRestore();
    }
  });

  it('announces the dashboard at the server root even when Vite prints a URL with a configured base path', async () => {
    const plugins = svelteVitals({ ui: true }) as Plugin[];
    const ui = plugins.find((p) => p.name === 'svelte-vitals:ui')!;
    const originalPrintUrls = vi.fn();
    const server = {
      config: { root: '/tmp/does-not-exist-svelte-vitals-ui-plugin-test' },
      watcher: { on: (_event: string, _cb: (...args: unknown[]) => void) => {} },
      middlewares: { use: (_path: string, _fn: MiddlewareHandler) => {} },
      printUrls: originalPrintUrls as ViteDevServer['printUrls'],
      // A non-root `base` in vite.config makes Vite print a URL with a path
      // segment (e.g. /my-app/), but installUiMiddleware always mounts at
      // the server root — the announced URL must not inherit that path.
      resolvedUrls: { local: ['http://localhost:5173/my-app/'], network: [] as string[] }
    } as ViteDevServer;
    const hook = typeof ui.configureServer === 'function' ? ui.configureServer : ui.configureServer!.handler;
    await (hook as (s: ViteDevServer) => void | Promise<void>).call({}, server);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      server.printUrls();
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('http://localhost:5173/__svelte-vitals/'));
      expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('/my-app/__svelte-vitals/'));
    } finally {
      logSpy.mockRestore();
    }
  });

  it('printUrls wrapper still calls the original and does not throw when resolvedUrls is unavailable', async () => {
    const plugins = svelteVitals({ ui: true }) as Plugin[];
    const ui = plugins.find((p) => p.name === 'svelte-vitals:ui')!;
    const originalPrintUrls = vi.fn();
    const server = {
      config: { root: '/tmp/does-not-exist-svelte-vitals-ui-plugin-test' },
      watcher: { on: (_event: string, _cb: (...args: unknown[]) => void) => {} },
      middlewares: { use: (_path: string, _fn: MiddlewareHandler) => {} },
      printUrls: originalPrintUrls as ViteDevServer['printUrls'],
      resolvedUrls: null
    } as ViteDevServer;
    const hook = typeof ui.configureServer === 'function' ? ui.configureServer : ui.configureServer!.handler;
    await (hook as (s: ViteDevServer) => void | Promise<void>).call({}, server);

    expect(() => server.printUrls()).not.toThrow();
    expect(originalPrintUrls).toHaveBeenCalledTimes(1);
  });

  it('configureServer works without a watcher or httpServer on the mock server (defensive)', async () => {
    const plugins = svelteVitals({ ui: true }) as Plugin[];
    const ui = plugins.find((p) => p.name === 'svelte-vitals:ui')!;
    const server = {
      config: { root: '/tmp/does-not-exist-svelte-vitals-ui-plugin-test' },
      middlewares: { use: (_path: string, _fn: MiddlewareHandler) => {} }
    } as ViteDevServer;
    const hook = typeof ui.configureServer === 'function' ? ui.configureServer : ui.configureServer!.handler;
    // Rejecting here would fail the test the same way `.not.toThrow()` would for sync code.
    await (hook as (s: ViteDevServer) => void | Promise<void>).call({}, server);
  });

  it('does not apply to a build, even outside vitest', () => {
    const ui = (svelteVitals({}) as Plugin[]).find((p) => p.name === 'svelte-vitals:ui')!;
    expect(applies(ui, { command: 'build', mode: 'production' }, {})).toBe(false);
  });
});

describe('svelteVitals dev dashboard wiring', () => {
  const root = '/tmp/does-not-exist-svelte-vitals-ui-plugin-test';

  function fakeRes() {
    const chunks: string[] = [];
    const r = {
      statusCode: 200,
      setHeader: (_k: string, _v: string) => {},
      writeHead: (c: number) => {
        r.statusCode = c;
      },
      write: (c: string) => {
        chunks.push(c);
      },
      end: (c?: string) => {
        if (c) chunks.push(c);
      }
    };
    return { res: r as ServerResponse, body: () => chunks.join('') };
  }

  async function start(options: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, serverRoot = root) {
    const ui = (svelteVitals({ ui: true, ...options }) as Plugin[]).find((p) => p.name === 'svelte-vitals:ui')!;
    let handler: MiddlewareHandler = () => {};
    let watchedEvent: string | undefined;
    let watcherCb: ((event: string, file: string) => void) | undefined;
    const server = {
      config: { root: serverRoot },
      watcher: {
        on: (event: string, cb: (event: string, file: string) => void) => {
          watchedEvent = event;
          watcherCb = cb;
        }
      },
      middlewares: { use: (_path: string, fn: MiddlewareHandler) => (handler = fn) },
      ...extra
    } as ViteDevServer;
    const hook = typeof ui.configureServer === 'function' ? ui.configureServer : ui.configureServer!.handler;
    await (hook as (s: ViteDevServer) => void | Promise<void>).call({}, server);
    const data = (): { report: { rules: Record<string, unknown>; score: number }; analyzing: boolean } => {
      const { res, body } = fakeRes();
      handler(
        Object.assign(new EventEmitter(), {
          method: 'GET',
          url: '/data.json',
          headers: { host: 'localhost:5173' },
          resume: () => {}
        }) as IncomingMessage,
        res,
        () => {}
      );
      return JSON.parse(body());
    };
    return { server, watcher: { event: watchedEvent, cb: watcherCb }, data };
  }

  const finding = {
    id: 'seo/title-presence',
    message: 'Missing <title>',
    category: 'seo',
    detection: { presence: 'none', value: 'absent' },
    route: '/a',
    severity: 'critical'
  };

  it('subscribes to every watcher event', async () => {
    const { watcher } = await start();
    expect(watcher.event).toBe('all');
  });

  it('starts the whole-project runner once', async () => {
    await start();
    expect(mockStart).toHaveBeenCalledTimes(1);
  });

  it('scores a rule the runner reports as crashed as not run', async () => {
    const { data } = await start();
    // 'warning' so the critical cap does not mask the denominator shift.
    const warning = { ...finding, id: 'seo/canonical-url', severity: 'warning' } as never;
    runner.at(-1)!.onResults([warning]);
    const control = data().report.score;
    runner.at(-1)!.onResults([warning], ['seo/title-presence']);
    expect(data().report.score).not.toBe(control);
    runner.at(-1)!.onResults([warning], undefined);
    expect(data().report.score).toBe(control);
  });

  it('shows the dashboard as analyzing while the runner reports it is', async () => {
    const { data } = await start();
    expect(data().analyzing).toBe(false);
    runner.at(-1)!.onStatusChange!(true);
    expect(data().analyzing).toBe(true);
    runner.at(-1)!.onStatusChange!(false);
    expect(data().analyzing).toBe(false);
  });

  it('warns with the svelte-vitals prefix when the dev analysis fails', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await start();
      runner.at(-1)!.onError!(new Error('boom'));
      runner.at(-1)!.onError!('plain failure');
      expect(warnSpy.mock.calls.map((c: unknown[]) => c[0])).toEqual([
        'svelte-vitals: dev analysis failed: boom',
        'svelte-vitals: dev analysis failed: plain failure'
      ]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('prints runner warnings except those already printed for the config file', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'sv-ui-warn-'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await writeFile(join(cwd, 'svelte-vitals.config.js'), `export default { failOn: 'nope' };\n`);
      await start({ cwd }, {}, cwd);
      const printed = warnSpy.mock.calls.map((c: unknown[]) => String(c[0]));
      expect(printed).toHaveLength(1);
      expect(printed[0]).toMatch(/^svelte-vitals: .*failOn/);
      warnSpy.mockClear();
      runner.at(-1)!.onWarnings!([printed[0]!.replace(/^svelte-vitals: /, ''), 'another warning']);
      expect(warnSpy.mock.calls.map((c: unknown[]) => c[0])).toEqual(['svelte-vitals: another warning']);
    } finally {
      warnSpy.mockRestore();
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('notifies the runner once for a burst of config-file events', async () => {
    vi.useFakeTimers();
    try {
      const { watcher } = await start();
      const configFile = join(root, 'svelte-vitals.config.js');
      watcher.cb!('change', configFile);
      await vi.advanceTimersByTimeAsync(200);
      watcher.cb!('change', configFile);
      await vi.advanceTimersByTimeAsync(499);
      expect(mockNotifyChange).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(mockNotifyChange).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(1000);
      expect(mockNotifyChange).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops the runner, clears the UI flag and drops a pending config re-resolve when the dev server closes', async () => {
    const closers: (() => void)[] = [];
    const { watcher } = await start(
      {},
      { httpServer: { once: (event: string, cb: () => void) => event === 'close' && closers.push(cb) } }
    );
    expect(process.env.SVELTE_VITALS_UI).toBe('1');
    vi.useFakeTimers();
    try {
      watcher.cb!('change', join(root, 'svelte-vitals.config.js'));
      for (const cb of closers) cb();
      expect(process.env.SVELTE_VITALS_UI).toBeUndefined();
      expect(mockStop).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(800);
      expect(mockNotifyChange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('announces the network URL when there is no local one', async () => {
    const { server } = await start(
      {},
      { printUrls: vi.fn(), resolvedUrls: { local: [], network: ['http://192.168.0.2:5173/'] } }
    );
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      server.printUrls();
      expect(logSpy).toHaveBeenCalledWith('  ➜  svelte-vitals: http://192.168.0.2:5173/__svelte-vitals/');
    } finally {
      logSpy.mockRestore();
    }
  });

  const printed = async (resolvedUrls: Record<string, string[]>) => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const { server } = await start({}, { printUrls: vi.fn(), resolvedUrls });
      server.printUrls();
      return logSpy.mock.calls.map((c: unknown[]) => c[0]);
    } finally {
      logSpy.mockRestore();
    }
  };

  it('announces nothing when Vite resolved empty local and network lists', async () => {
    expect(await printed({ local: [], network: [] })).toEqual([]);
  });

  it('announces nothing when the local list is empty and there is no network list', async () => {
    expect(await printed({ local: [] })).toEqual([]);
  });

  it('announces the network URL when there is no local list at all', async () => {
    expect(await printed({ network: ['http://192.168.0.2:5173/'] })).toEqual([
      '  ➜  svelte-vitals: http://192.168.0.2:5173/__svelte-vitals/'
    ]);
  });
});
