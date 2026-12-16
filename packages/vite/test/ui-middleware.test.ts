import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ViteDevServer } from 'vite';
import { installUiMiddleware } from '../src/ui/middleware.js';
import { createStore, type FindingsStore } from '../src/ui/store.js';
import { defineConfig } from '@svelte-vitals/core';

type MiddlewareHandler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

// Capture the handler that installUiMiddleware registers on server.middlewares.use(path, fn).
function setup(
  coreVersion?: string,
  getStaticFailedRuleIds?: () => string[] | undefined,
  store: FindingsStore = createStore()
) {
  let handler: MiddlewareHandler = () => {};
  const httpServer = new EventEmitter();
  const server = {
    httpServer,
    middlewares: { use: (_path: string, fn: MiddlewareHandler) => (handler = fn) }
  } as ViteDevServer;
  installUiMiddleware(server, defineConfig({}), '9.9.9', store, coreVersion, getStaticFailedRuleIds);
  return {
    store,
    call: (req: IncomingMessage, res: ServerResponse) => handler(req, res, () => {}),
    closeServer: () => httpServer.emit('close')
  };
}
interface MockRes {
  statusCode: number;
  headers: Record<string, string>;
  chunks: string[];
  ended: boolean;
  setHeader(k: string, v: string): void;
  writeHead(c: number, h?: Record<string, string>): void;
  write(c: string): void;
  end(c?: string): void;
}
function res(): MockRes & ServerResponse {
  const r: MockRes = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    chunks: [] as string[],
    ended: false,
    setHeader(k: string, v: string) {
      r.headers[k] = v;
    },
    writeHead(c: number, h?: Record<string, string>) {
      r.statusCode = c;
      Object.assign(r.headers, h ?? {});
    },
    write(c: string) {
      r.chunks.push(c);
    },
    end(c?: string) {
      if (c) r.chunks.push(c);
      r.ended = true;
    }
  };
  return r as MockRes & ServerResponse;
}
// A real IncomingMessage always carries a headers object (the http parser initializes it),
// and HTTP/1.1 requires Host — default to a loopback Host to model real dev-server traffic.
// It is also a Readable, so resume() always exists (the middleware drains rejected bodies).
function postReq(url: string, headers: Record<string, string> = { host: 'localhost:5173' }): IncomingMessage {
  return Object.assign(new EventEmitter(), {
    method: 'POST',
    url,
    headers,
    resume: () => {},
    destroy: () => {}
  }) as IncomingMessage;
}
function getReq(url: string, headers: Record<string, string> = { host: 'localhost:5173' }): IncomingMessage {
  return Object.assign(new EventEmitter(), {
    method: 'GET',
    url,
    headers,
    resume: () => {},
    destroy: () => {}
  }) as IncomingMessage;
}

const ingestBody = JSON.stringify({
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

describe('installUiMiddleware', () => {
  it('serves the dashboard at / reflecting ingested findings', async () => {
    const { call } = setup();
    const ir = res();
    const ireq = postReq('/ingest');
    call(ireq, ir);
    ireq.emit('data', Buffer.from(ingestBody));
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));
    const gr = res();
    call(getReq('/'), gr);
    const html = gr.chunks.join('');
    expect(html).toContain('seo/title-presence');
    expect(gr.headers['Content-Type']).toContain('text/html');
  });

  it('streams an SSE update when findings are ingested', async () => {
    const { call } = setup();
    const sse = res();
    call(getReq('/events'), sse);
    expect(sse.headers['Content-Type']).toContain('text/event-stream');
    const ireq = postReq('/ingest');
    call(ireq, res());
    ireq.emit('data', Buffer.from(ingestBody));
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));
    expect(sse.chunks.join('')).toContain('event: update');
  });

  it('drops malformed finding objects so the dashboard still renders', async () => {
    const { call } = setup();
    const ireq = postReq('/ingest');
    call(ireq, res());
    ireq.emit(
      'data',
      Buffer.from(
        JSON.stringify({
          route: '/x',
          results: [
            {}, // not an object-shaped finding
            { id: 'seo/description-presence', detection: { presence: 'none', value: 'absent' } }, // missing message/severity
            {
              id: 'seo/canonical-url',
              message: 'm',
              severity: 'bogus',
              detection: { presence: 'none', value: 'absent' }
            }, // invalid severity
            {
              id: 'seo/html-lang',
              message: 'm',
              category: 123, // would pass `?? 'seo'` and throw inside escapeHtml
              detection: { presence: 'none', value: 'absent' },
              severity: 'critical'
            },
            {
              id: 'seo/indexability',
              message: 'm',
              category: 'seo',
              detection: { presence: 'none', value: 'absent' },
              severity: 'critical',
              fix: { description: 5 } // non-string description would throw inside escapeHtml
            },
            {
              id: 'seo/title-presence',
              detection: { presence: 'none', value: 'absent' },
              message: 'm',
              category: 'seo',
              severity: 'critical'
            }
          ]
        })
      )
    );
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));
    const gr = res();
    call(getReq('/'), gr);
    const html = gr.chunks.join('');
    expect(gr.statusCode).not.toBe(500); // did not crash on the malformed entries
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('seo/title-presence'); // the valid finding survived
    expect(html).not.toContain('seo/description-presence'); // missing message/severity → dropped
    expect(html).not.toContain('seo/canonical-url'); // invalid severity → dropped
    expect(html).not.toContain('seo/html-lang'); // non-string category → dropped
    expect(html).not.toContain('seo/indexability'); // malformed fix → dropped
  });

  it('decodes a multibyte ingest body split across chunk boundaries', async () => {
    const { call } = setup();
    // A finding message with a multibyte char; split the JSON bytes mid-character.
    const payload = Buffer.from(
      JSON.stringify({
        route: '/x',
        results: [
          {
            id: 'seo/title-presence',
            message: '日本語タイトルがありません',
            category: 'seo',
            detection: { presence: 'none', value: 'absent' },
            severity: 'critical'
          }
        ]
      }),
      'utf8'
    );
    const split = payload.indexOf(Buffer.from('日', 'utf8')) + 1; // mid first multibyte char
    const ireq = postReq('/ingest');
    call(ireq, res());
    ireq.emit('data', payload.subarray(0, split));
    ireq.emit('data', payload.subarray(split));
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));
    const gr = res();
    call(getReq('/'), gr);
    const html = gr.chunks.join('');
    expect(html).toContain('seo/title-presence'); // body parsed despite the split → finding survived
  });

  it('ends open SSE connections when the dev server closes', () => {
    const { call, closeServer } = setup();
    const sse = res();
    call(getReq('/events'), sse);
    expect(sse.ended).toBe(false);
    closeServer();
    expect(sse.ended).toBe(true); // connection released so httpServer.close() can finish
  });

  it('rejects a cross-site ingest POST carrying a non-loopback Origin', async () => {
    const { call } = setup();
    const ir = res();
    const ireq = postReq('/ingest', { host: 'localhost:5173', origin: 'https://evil.example' });
    call(ireq, ir);
    expect(ir.statusCode).toBe(403); // rejected before the body is even read
    // even if the body still arrives, no listener consumes it — the store must not change
    ireq.emit('data', Buffer.from(ingestBody));
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));
    const gr = res();
    call(getReq('/'), gr);
    expect(gr.statusCode).not.toBe(403);
    expect(gr.chunks.join('')).not.toContain('seo/title-presence');
  });

  it('rejects an ingest POST from another loopback port', async () => {
    const { call } = setup();
    const ir = res();
    const ireq = postReq('/ingest', { host: 'localhost:5173', origin: 'http://localhost:3000' });
    call(ireq, ir);
    expect(ir.statusCode).toBe(403);
    ireq.emit('data', Buffer.from(ingestBody));
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));
    const gr = res();
    call(getReq('/'), gr);
    expect(gr.chunks.join('')).not.toContain('seo/title-presence');
  });

  it("accepts an ingest POST from the dashboard's own origin", async () => {
    const { call } = setup();
    const ir = res();
    const ireq = postReq('/ingest', { host: 'localhost:5173', origin: 'http://localhost:5173' });
    call(ireq, ir);
    ireq.emit('data', Buffer.from(ingestBody));
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));
    expect(ir.statusCode).toBe(204);
    const gr = res();
    call(getReq('/'), gr);
    expect(gr.chunks.join('')).toContain('seo/title-presence');
  });

  it('rejects an ingest body over the size cap and stores nothing', async () => {
    const { call } = setup();
    const ir = res();
    const ireq = postReq('/ingest', { host: 'localhost:5173' });
    call(ireq, ir);
    ireq.emit('data', Buffer.alloc(4 * 1024 * 1024 + 1, 0x20));
    expect(ir.statusCode).toBe(413); // answered as soon as the cap is crossed, not at 'end'
    ireq.emit('end');
    expect(ir.statusCode).toBe(413); // 'end' must not overwrite it with 204
    await new Promise((r) => setTimeout(r, 0));
    const gr = res();
    call(getReq('/'), gr);
    expect(gr.chunks.join('')).not.toContain('seo/title-presence');
  });

  it('accepts an ingest POST without an Origin header (server-side postIngest behavior)', async () => {
    const { call } = setup();
    const ir = res();
    const ireq = postReq('/ingest', { host: 'localhost:5173' }); // node fetch sends no Origin
    call(ireq, ir);
    ireq.emit('data', Buffer.from(ingestBody));
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));
    expect(ir.statusCode).toBe(204);
    const gr = res();
    call(getReq('/'), gr);
    expect(gr.chunks.join('')).toContain('seo/title-presence'); // stored and rendered
  });

  it('rejects a dashboard GET with a non-loopback Host (DNS rebinding)', () => {
    const { call } = setup();
    const gr = res();
    call(getReq('/', { host: 'evil.example' }), gr);
    expect(gr.statusCode).toBe(403);
    expect(gr.chunks.join('')).not.toContain('<!doctype html>');
  });

  it('surfaces the resolved @svelte-vitals/core version in the embedded snapshot when passed', () => {
    const { call } = setup('0.21.0');
    const gr = res();
    call(getReq('/'), gr);
    const html = gr.chunks.join('');
    const start = html.indexOf('<script type="application/json" id="svelte-vitals-data">');
    const contentStart = html.indexOf('>', start) + 1;
    const end = html.indexOf('</script>', contentStart);
    const embedded = JSON.parse(html.slice(contentStart, end));
    expect(embedded.meta.coreVersion).toBe('0.21.0');
  });

  it('GET /data.json returns the same snapshot the dashboard embeds', async () => {
    const { call } = setup();
    const ir = res();
    const ireq = postReq('/ingest');
    call(ireq, ir);
    ireq.emit('data', Buffer.from(ingestBody));
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));

    const jr = res();
    call(getReq('/data.json'), jr);
    expect(jr.headers['Content-Type']).toContain('application/json');
    const data = JSON.parse(jr.chunks.join(''));
    expect(data.report.routes.some((r: { route: string }) => r.route === '/a')).toBe(true);
    expect(typeof data.sequence).toBe('number');
  });

  it('rejects a /data.json request with a non-loopback Host', () => {
    const { call } = setup();
    const jr = res();
    call(getReq('/data.json', { host: 'evil.example' }), jr);
    expect(jr.statusCode).toBe(403);
  });

  it('an ingested failedRuleIds list lowers the score vs. the same payload without it', async () => {
    // 'warning', not 'critical' — so the critical-cap doesn't mask the denominator shift.
    const body = (failedRuleIds?: string[]) =>
      JSON.stringify({
        route: '/a',
        results: [
          {
            id: 'seo/canonical-url',
            message: 'm',
            category: 'seo',
            detection: { presence: 'none', value: 'absent' },
            route: '/a',
            severity: 'warning'
          }
        ],
        ...(failedRuleIds ? { failedRuleIds } : {})
      });

    const { call } = setup();
    const scoreAfterIngest = async (payload: string) => {
      const ireq = postReq('/ingest');
      call(ireq, res());
      ireq.emit('data', Buffer.from(payload));
      ireq.emit('end');
      await new Promise((r) => setTimeout(r, 0));
      const jr = res();
      call(getReq('/data.json'), jr);
      return JSON.parse(jr.chunks.join('')).report.score;
    };

    const control = await scoreAfterIngest(body());
    expect(await scoreAfterIngest(body(['seo/title-presence']))).not.toBe(control);
  });

  it('tolerates a non-array failedRuleIds field (treated as no failures)', async () => {
    const { call } = setup();
    const ireq = postReq('/ingest');
    call(ireq, res());
    ireq.emit(
      'data',
      Buffer.from(
        JSON.stringify({
          route: '/a',
          results: [
            {
              id: 'seo/title-presence',
              message: 'm',
              category: 'seo',
              detection: { presence: 'none', value: 'absent' },
              route: '/a',
              severity: 'critical'
            }
          ],
          failedRuleIds: 'nonsense'
        })
      )
    );
    ireq.emit('end');
    await new Promise((r) => setTimeout(r, 0));
    const gr = res();
    call(getReq('/'), gr);
    expect(gr.statusCode).not.toBe(500); // did not crash on the malformed field
    expect(gr.chunks.join('')).toContain('seo/title-presence'); // finding still stored
  });

  it('reads getStaticFailedRuleIds per request so a later re-analysis is reflected without re-mounting', () => {
    // The getter closes over this variable and reads it at request time, so a later
    // reassignment is visible without re-mounting the middleware.
    let currentFailedIds: string[] | undefined = undefined;
    const store = createStore();
    store.setStatic([
      {
        id: 'seo/canonical-url',
        message: 'm',
        category: 'seo',
        detection: { presence: 'none', value: 'absent' },
        route: '/a',
        severity: 'warning'
      }
    ]);
    const { call } = setup(undefined, () => currentFailedIds, store);

    const before = res();
    call(getReq('/data.json'), before);
    const beforeScore = JSON.parse(before.chunks.join('')).report.score;

    // A later whole-project run reports seo/canonical-url as failed — the getter reads the
    // CURRENT value at request time, not a snapshot taken when installUiMiddleware was called.
    currentFailedIds = ['seo/canonical-url'];
    const after = res();
    call(getReq('/data.json'), after);
    const afterScore = JSON.parse(after.chunks.join('')).report.score;

    expect(afterScore).not.toBe(beforeScore);
  });
});

const tick = () => new Promise((r) => setTimeout(r, 0));

const validResult = (extra: Record<string, unknown> = {}) => ({
  id: 'seo/title-presence',
  message: 'Missing <title>',
  severity: 'critical',
  detection: { presence: 'none', value: 'absent' },
  ...extra
});

async function ingest(call: (req: IncomingMessage, res: ServerResponse) => void, payload: unknown) {
  const ireq = postReq('/ingest');
  const ir = res();
  call(ireq, ir);
  ireq.emit('data', Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)));
  ireq.emit('end');
  await tick();
  return ir;
}

describe('ingest validation', () => {
  const malformed: [string, unknown][] = [
    ['null', null],
    ['a string', 'seo/title-presence'],
    ['a non-string id', validResult({ id: 5 })],
    ['a non-string message', validResult({ message: 5 })],
    ['a non-string severity', validResult({ severity: 5 })],
    ['an unknown severity', validResult({ severity: 'bogus' })],
    ['no detection', validResult({ detection: undefined })],
    ['a null detection', validResult({ detection: null })],
    ['a non-string detection.presence', validResult({ detection: { presence: 1, value: 'absent' } })],
    ['a non-string detection.value', validResult({ detection: { presence: 'none', value: 1 } })],
    ['a non-string category', validResult({ category: 5 })],
    ['an unknown category', validResult({ category: 'bogus' })],
    ['a non-string location', validResult({ location: 5 })],
    ['a non-string recommendation', validResult({ recommendation: 5 })],
    ['a non-string docsUrl', validResult({ docsUrl: 5 })],
    ['a null fix', validResult({ fix: null })],
    ['a string fix', validResult({ fix: 'do it' })],
    ['a fix without description', validResult({ fix: { snippet: 'x' } })],
    ['a non-string fix.snippet', validResult({ fix: { description: 'd', snippet: 5 } })],
    ['a non-string fix.lang', validResult({ fix: { description: 'd', lang: 5 } })],
    ['a non-number line', validResult({ line: '3' })],
    ['a non-string route', validResult({ route: 5 })]
  ];

  it.each(malformed)('drops a finding with %s', async (_name, bad) => {
    const { call, store } = setup();
    await ingest(call, { route: '/x', results: [bad, validResult({ id: 'seo/canonical-url' })] });
    expect(store.snapshot().map((r) => r.id)).toEqual(['seo/canonical-url']);
  });

  it('keeps a fully populated finding and every severity', async () => {
    const { call, store } = setup();
    const full = validResult({
      category: 'seo',
      location: 'src/a.svelte',
      recommendation: 'add one',
      docsUrl: 'https://example.test/docs',
      fix: { description: 'd', snippet: '<title>x</title>', lang: 'html' },
      line: 3,
      route: '/x'
    });
    const warning = validResult({ id: 'seo/w', severity: 'warning' });
    const info = validResult({ id: 'seo/i', severity: 'info' });
    await ingest(call, { route: '/x', results: [full, warning, info] });
    expect(store.snapshot()).toEqual([full, { ...warning, route: '/x' }, { ...info, route: '/x' }]);
  });

  it('stores nothing when the route is not a string', async () => {
    const { call, store } = setup();
    await ingest(call, { route: 5, results: [validResult()] });
    expect(store.snapshot()).toEqual([]);
    expect(store.badges()).toEqual({});
  });

  it('stores nothing when results is not an array', async () => {
    const { call, store } = setup();
    await ingest(call, { route: '/x', results: 'nope' });
    expect(store.badges()).toEqual({});
  });

  it('keeps only string ids from failedRuleIds', async () => {
    const { call, store } = setup();
    await ingest(call, { route: '/x', results: [], failedRuleIds: ['seo/title-presence', 5, null] });
    expect(store.failedRuleIds()).toEqual(['seo/title-presence']);
  });

  it('treats a non-array failedRuleIds as no failures', async () => {
    const { call, store } = setup();
    await ingest(call, { route: '/x', results: [validResult()], failedRuleIds: 'nonsense' });
    expect(store.failedRuleIds()).toEqual([]);
  });

  it('answers 204 and ends the response after an ingest', async () => {
    const { call } = setup();
    const ir = await ingest(call, { route: '/x', results: [validResult()] });
    expect(ir.statusCode).toBe(204);
    expect(ir.ended).toBe(true);
  });

  it('answers 204 for an unparseable ingest body', async () => {
    const { call, store } = setup();
    const ir = await ingest(call, '{not json');
    expect(ir.statusCode).toBe(204);
    expect(ir.ended).toBe(true);
    expect(store.snapshot()).toEqual([]);
  });

  it('accepts a body of exactly the size cap', async () => {
    const { call, store } = setup();
    const json = JSON.stringify({ route: '/x', results: [validResult()] });
    const padded = json + ' '.repeat(4 * 1024 * 1024 - Buffer.byteLength(json));
    const ir = await ingest(call, padded);
    expect(ir.statusCode).toBe(204);
    expect(store.snapshot()).toHaveLength(1);
  });

  it('ends and destroys the request once when the body crosses the cap', () => {
    const { call } = setup();
    const ireq = postReq('/ingest');
    let destroyed = 0;
    ireq.destroy = (() => {
      destroyed += 1;
    }) as IncomingMessage['destroy'];
    const ir = res();
    call(ireq, ir);
    ireq.emit('data', Buffer.alloc(4 * 1024 * 1024 + 1, 0x20));
    ireq.emit('data', Buffer.alloc(10, 0x20));
    expect(ir.statusCode).toBe(413);
    expect(ir.ended).toBe(true);
    expect(destroyed).toBe(1);
  });
});

describe('request routing', () => {
  it('serves the dashboard when the request has no url', () => {
    const { call } = setup();
    const gr = res();
    const req = getReq('/');
    req.url = undefined;
    call(req, gr);
    expect(gr.chunks.join('').startsWith('<!doctype html>')).toBe(true);
  });

  it('serves the dashboard for a GET to /ingest', () => {
    const { call } = setup();
    const gr = res();
    call(getReq('/ingest'), gr);
    expect(gr.ended).toBe(true);
    expect(gr.chunks.join('').startsWith('<!doctype html>')).toBe(true);
  });

  it('serves the dashboard for a POST to /', () => {
    const { call } = setup();
    const gr = res();
    call(postReq('/'), gr);
    expect(gr.ended).toBe(true);
    expect(gr.chunks.join('').startsWith('<!doctype html>')).toBe(true);
  });

  it('ingests a POST to /ingest with a query string', async () => {
    const { call, store } = setup();
    const ireq = postReq('/ingest?t=1');
    call(ireq, res());
    ireq.emit('data', Buffer.from(ingestBody));
    ireq.emit('end');
    await tick();
    expect(store.snapshot()).toHaveLength(1);
  });

  it('serves /data.json with a query string', () => {
    const { call } = setup();
    const jr = res();
    call(getReq('/data.json?t=1'), jr);
    expect(jr.headers['Content-Type']).toBe('application/json');
  });

  it.each(['127.0.0.1:5173', '[::1]:5173', 'localhost:5173'])('serves the dashboard on Host %s', (host) => {
    const { call } = setup();
    const gr = res();
    call(getReq('/', { host }), gr);
    expect(gr.statusCode).not.toBe(403);
    expect(gr.chunks.join('').startsWith('<!doctype html>')).toBe(true);
  });

  it('rejects a request without a Host header', () => {
    const { call } = setup();
    const gr = res();
    call(getReq('/', {}), gr);
    expect(gr.statusCode).toBe(403);
  });

  it('answers a rejected request with an explanation, drains its body and ends it', () => {
    const { call } = setup();
    const req = getReq('/', { host: 'evil.example' });
    let drained = false;
    req.resume = (() => {
      drained = true;
      return req;
    }) as IncomingMessage['resume'];
    const gr = res();
    call(req, gr);
    expect(drained).toBe(true);
    expect(gr.ended).toBe(true);
    expect(gr.chunks.join('')).toBe('svelte-vitals dev UI is only available from localhost');
  });
});

describe('SSE stream and error responses', () => {
  const failingStore = (what: 'snapshot'): FindingsStore => ({
    ...createStore(),
    [what]() {
      throw new Error('boom');
    }
  });

  it('opens with the event-stream headers and an initial blank line, for a query-string URL too', () => {
    const { call } = setup();
    const sse = res();
    call(getReq('/events?x=1'), sse);
    expect(sse.statusCode).toBe(200);
    expect(sse.headers).toEqual({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    expect(sse.chunks).toEqual(['\n']);
  });

  it('stops writing to a client once its request closes', () => {
    const { call, store } = setup();
    const sse = res();
    const req = getReq('/events');
    call(req, sse);
    req.emit('close');
    store.set('/a', []);
    expect(sse.chunks).toEqual(['\n']);
  });

  it('keeps notifying other clients when one client socket throws, and drops the dead one', () => {
    const { call, store } = setup();
    const dead = res();
    let attempts = 0;
    dead.write = (() => {
      attempts += 1;
      if (attempts > 1) throw new Error('socket closed');
      return true;
    }) as ServerResponse['write'];
    const live = res();
    call(getReq('/events'), dead);
    call(getReq('/events'), live);
    store.set('/a', []);
    store.set('/b', []);
    expect(live.chunks.filter((c) => c.startsWith('event: update'))).toHaveLength(2);
    expect(attempts).toBe(2);
  });

  it('stops notifying clients after the dev server closes', () => {
    const { call, closeServer, store } = setup();
    const sse = res();
    call(getReq('/events'), sse);
    closeServer();
    store.set('/a', []);
    expect(sse.chunks).toEqual(['\n']);
  });

  it('answers /data.json with a 500 and an empty object when the snapshot cannot be built', () => {
    const { call } = setup(undefined, undefined, failingStore('snapshot'));
    const jr = res();
    call(getReq('/data.json'), jr);
    expect(jr.statusCode).toBe(500);
    expect(jr.chunks.join('')).toBe('{}');
    expect(jr.ended).toBe(true);
  });

  it('answers the dashboard with a plain-text 500 when rendering fails', () => {
    const { call } = setup(undefined, undefined, failingStore('snapshot'));
    const gr = res();
    call(getReq('/'), gr);
    expect(gr.statusCode).toBe(500);
    expect(gr.chunks.join('')).toBe('svelte-vitals dashboard failed to render');
    expect(gr.ended).toBe(true);
  });
});
