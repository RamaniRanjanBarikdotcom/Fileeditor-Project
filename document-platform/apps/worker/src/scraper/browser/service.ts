import { createServer, type Server } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { EgressPage } from '../http-engine';
import type { BrowserProvider } from './contract';
import { headedAllowed, launchConfig, resolveChromium } from './launch-options';
import { BrowserManager, DEFAULT_MANAGER } from './manager';
import { browserRenderTaskSchema } from '@docconv/scraper-core';
import { invalidSelector, renderPage } from './render';
import type { BrowserEgress } from './router';

/** Egress statuses (see egress.ts) as router codes. */
function egressCode(status: number): string {
  return ({ 422: 'UNSAFE_DESTINATION', 413: 'RESPONSE_TOO_LARGE', 504: 'UPSTREAM_TIMEOUT' } as Record<number, string>)[status] ?? 'EGRESS_UNAVAILABLE';
}

/**
 * The browser's only way out: egress v2, at most `concurrency` calls at a time (the
 * egress admits four). No cookies, credentials or request headers are forwarded.
 */
export function egressClient(baseUrl: string, token: string, concurrency = 2): BrowserEgress {
  const endpoint = new URL('/page', baseUrl);
  let active = 0;
  const queue: Array<() => void> = [];
  const acquire = () => new Promise<void>((resolve) => {
    if (active < concurrency) { active++; resolve(); } else queue.push(() => { active++; resolve(); });
  });
  const release = () => { active--; queue.shift()?.(); };
  return async (url, maxBytes, signal) => {
    await acquire();
    try {
      const response = await fetch(endpoint, {
        method: 'POST', body: JSON.stringify({ url, maxBytes }), signal, redirect: 'error',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      });
      if (!response.ok) return { error: egressCode(response.status) };
      return { page: await response.json() as EgressPage };
    } catch {
      return { error: 'EGRESS_UNAVAILABLE' };
    } finally {
      release();
    }
  };
}

function authorized(header: string | undefined, token: string) {
  const expected = Buffer.from(`Bearer ${token}`);
  const received = Buffer.from(header ?? '');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export interface BrowserServiceOptions {
  token: string;
  manager: BrowserManager;
  egress: BrowserEgress;
  headless: boolean;
  providerId: BrowserProvider['id'];
}

const MAX_BODY = 64 * 1024;

/**
 * POST /render (bearer token): one task, answered with the snapshot and diagnostics.
 * The task stops when the caller disconnects. GET /health/live and /health/ready.
 * Nothing else is served; there is no debugging endpoint.
 */
export function createBrowserService(options: BrowserServiceOptions): Server {
  if (options.token.length < 24) throw new Error('Configure a dedicated browser service token.');
  return createServer({ requestTimeout: 150_000, headersTimeout: 5_000 }, async (request, response) => {
    if (request.method === 'GET' && request.url === '/health/live') {
      response.writeHead(200).end();
      return;
    }
    if (request.method === 'GET' && request.url === '/health/ready') {
      const health = options.manager.health();
      response.writeHead(health.state === 'down' ? 503 : 200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ state: health.state, provider: health.provider, activeContexts: health.activeContexts }));
      return;
    }
    if (request.method !== 'POST' || request.url !== '/render' || !authorized(request.headers.authorization, options.token)) {
      response.writeHead(404).end();
      return;
    }
    const controller = new AbortController();
    response.once('close', () => { if (!response.writableFinished) controller.abort(new DOMException('The caller went away.', 'AbortError')); });
    let raw = '';
    try {
      for await (const chunk of request) {
        raw += String(chunk);
        if (raw.length > MAX_BODY) throw new Error('too large');
      }
    } catch {
      response.writeHead(413).end();
      return;
    }
    let task;
    try {
      task = browserRenderTaskSchema.parse(JSON.parse(raw));
    } catch {
      response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, code: 'INVALID_TASK' }));
      return;
    }
    if (invalidSelector(task)) {
      response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, code: 'INVALID_SELECTOR' }));
      return;
    }
    const result = await renderPage(options.manager, options.egress, task, controller.signal,
      { headless: options.headless, providerId: options.providerId });
    if (!response.destroyed) response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
}

async function main() {
  const token = process.env.SCRAPER_BROWSER_TOKEN ?? '';
  const egressUrl = process.env.SCRAPER_EGRESS_URL ?? '';
  const egressToken = process.env.SCRAPER_EGRESS_TOKEN ?? '';
  const executable = resolveChromium(process.env);
  if (!executable) throw new Error('No Chromium executable was found.');
  if (!egressUrl || egressToken.length < 24) throw new Error('Configure the scraper egress URL and token.');
  const provider = process.env.SCRAPER_BROWSER_PROVIDER === 'puppeteer'
    ? (await import('./puppeteer')).puppeteerProvider
    : (await import('./playwright')).playwrightProvider;
  const launch = launchConfig(process.env, executable);
  const manager = new BrowserManager({ provider, launch, ...DEFAULT_MANAGER });
  const server = createBrowserService({ token, manager, egress: egressClient(egressUrl, egressToken), headless: launch.headless,
    providerId: provider.id });
  const port = Number(process.env.SCRAPER_BROWSER_PORT ?? 4313);
  server.listen(port, process.env.SCRAPER_BROWSER_HOST ?? '0.0.0.0');
  const stop = () => {
    server.close();
    void manager.shutdown().finally(() => process.exit(0));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  if (headedAllowed(process.env)) process.stdout.write('Headed browser mode (local development only).\n');
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'Browser service failed to start.'}\n`);
    process.exit(1);
  });
}
