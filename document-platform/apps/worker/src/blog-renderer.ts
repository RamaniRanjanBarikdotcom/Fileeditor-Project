import { createServer, type IncomingMessage } from 'node:http';
import { runWithLogContext, workerLogger as logger } from '@docconv/logging';
import { UrlSecurityError } from '@docconv/url-security';
import { renderStorefront } from './storefront-renderer';

async function parseRenderRequest(request: IncomingMessage): Promise<{ url: string; jobId?: string }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 8_192) throw new Error('Invalid render request.');
    chunks.push(chunk);
  }
  const { url, jobId } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof url !== 'string' || url.length > 4_096) throw new Error('Invalid render URL.');
  return { url, jobId: typeof jobId === 'string' ? jobId.slice(0, 128) : undefined };
}

const limit = Number(process.env.BLOG_SCRAPER_MAX_BROWSERS || 2);
const maxBrowsers = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 8) : 2;
let active = 0;
createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, async (request, response) => {
  if (request.method === 'GET' && (request.url === '/health/live' || request.url === '/health/ready')) {
    response.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
    return;
  }
  if (request.method !== 'POST' || request.url !== '/render') {
    response.writeHead(404).end();
    return;
  }
  if (active >= maxBrowsers) {
    response.writeHead(503).end();
    return;
  }
  active++;
  const disconnect = new AbortController();
  response.once('close', () => disconnect.abort());
  try {
    const { url, jobId } = await parseRenderRequest(request);
    const signal = AbortSignal.any([AbortSignal.timeout(25_000), disconnect.signal]);
    const result = await runWithLogContext({ product: 'blog', jobId }, () => renderStorefront(url, signal, (details) => {
      logger.warn(details, 'Blocked storefront destination');
    }));
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  } catch (error) {
    if (error instanceof UrlSecurityError) {
      response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ code: error.code }));
    } else {
      response.writeHead(502).end();
    }
  } finally {
    active--;
  }
}).listen(4311, '0.0.0.0');
