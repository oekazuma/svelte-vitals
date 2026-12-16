import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';

// resolveConfig is the only slow step of a config re-resolve; gating it lets a test finish two
// overlapping re-resolves in the order it chooses.
const { pending, startup } = vi.hoisted(() => ({
  startup: { done: false },
  pending: [] as { resolve: (weight: number) => void; reject: (err: Error) => void }[]
}));
vi.mock('../src/analyze.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/analyze.js')>();
  return {
    ...actual,
    resolveConfig: vi.fn(async (_cwd: string, options: Parameters<typeof actual.resolveConfig>[1]) => {
      if (!startup.done) {
        startup.done = true;
        return { config: actual.mergeConfig(options, undefined), warnings: [] };
      }
      return new Promise((resolve, reject) => {
        pending.push({
          resolve: (weight) =>
            resolve({ config: actual.mergeConfig({ ...options, weights: { seo: weight } }, undefined), warnings: [] }),
          reject
        });
      });
    })
  };
});
vi.mock('../src/ui/analysis.js', () => ({
  createAnalysisRunner: () => ({ start: vi.fn(), notifyChange: vi.fn(), stop: vi.fn() })
}));

import { svelteVitals } from '../src/index.js';

type MiddlewareHandler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.SVELTE_VITALS_UI;
  pending.length = 0;
  startup.done = false;
});

async function startServer() {
  const ui = (svelteVitals({ ui: true, cwd: '/tmp/does-not-exist-svelte-vitals-race' }) as Plugin[]).find(
    (p) => p.name === 'svelte-vitals:ui'
  )!;
  let handler: MiddlewareHandler = () => {};
  let watcherCb: (event: string, file: string) => void = () => {};
  const server = {
    config: { root: '/tmp/does-not-exist-svelte-vitals-race' },
    watcher: {
      on: (_event: string, cb: typeof watcherCb) => {
        watcherCb = cb;
      }
    },
    middlewares: { use: (_path: string, fn: MiddlewareHandler) => (handler = fn) }
  } as ViteDevServer;
  const hook = typeof ui.configureServer === 'function' ? ui.configureServer : ui.configureServer!.handler;
  await (hook as (s: ViteDevServer) => void | Promise<void>).call({}, server);

  const send = (method: string, url: string, payload?: unknown): string => {
    const chunks: string[] = [];
    const res = {
      statusCode: 200,
      setHeader: (_k: string, _v: string) => {},
      writeHead: (_c: number) => {},
      write: (c: string) => {
        chunks.push(c);
      },
      end: (c?: string) => {
        if (c) chunks.push(c);
      }
    } as ServerResponse;
    const request = Object.assign(new EventEmitter(), {
      method,
      url,
      headers: { host: 'localhost:5173' },
      resume: () => {}
    }) as IncomingMessage;
    handler(request, res, () => {});
    if (payload !== undefined) {
      request.emit('data', Buffer.from(JSON.stringify(payload)));
      request.emit('end');
    }
    return chunks.join('');
  };
  // computeHealth only reports a weight for a category that has results.
  send('POST', '/ingest', {
    route: '/a',
    results: [
      {
        id: 'seo/title-presence',
        message: 'Missing <title>',
        category: 'seo',
        detection: { presence: 'none', value: 'absent' },
        route: '/a',
        severity: 'critical'
      }
    ]
  });
  await vi.advanceTimersByTimeAsync(0);
  return { watcherCb, seoWeight: () => JSON.parse(send('GET', '/data.json')).report.weights.seo as number };
}

/** Fire two config-file edits far enough apart that both re-resolves are in flight at once. */
async function editTwice(watcherCb: (event: string, file: string) => void) {
  const file = '/tmp/does-not-exist-svelte-vitals-race/svelte-vitals.config.js';
  watcherCb('change', file);
  await vi.advanceTimersByTimeAsync(500);
  expect(pending).toHaveLength(1);
  watcherCb('change', file);
  await vi.advanceTimersByTimeAsync(500);
  expect(pending).toHaveLength(2);
}

describe('dashboard config re-resolve when edits overlap', () => {
  it('keeps the newer config when an older re-resolve finishes last', async () => {
    const { watcherCb, seoWeight } = await startServer();
    await editTwice(watcherCb);
    pending[1]!.resolve(3);
    await vi.advanceTimersByTimeAsync(0);
    expect(seoWeight()).toBe(3);
    pending[0]!.resolve(9);
    await vi.advanceTimersByTimeAsync(50);
    expect(seoWeight()).toBe(3);
  });

  it('stays silent about an older re-resolve that fails after a newer one finished', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { watcherCb, seoWeight } = await startServer();
      await editTwice(watcherCb);
      pending[1]!.resolve(3);
      await vi.advanceTimersByTimeAsync(0);
      expect(seoWeight()).toBe(3);
      pending[0]!.reject(new Error('half-written file'));
      await vi.advanceTimersByTimeAsync(50);
      expect(warnSpy).not.toHaveBeenCalled();
      expect(seoWeight()).toBe(3);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
