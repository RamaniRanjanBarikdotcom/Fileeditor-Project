import { safeRequest, UrlSecurityError, type UrlSecurityCode } from '@docconv/url-security';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { SAFE_RESPONSE_HEADERS } from '@docconv/scraper-core';
import { crawlerName, responseLimitBytes, type CrawlResponse } from './crawl';
import { EGRESS_V2_MAX_BYTES, type EgressPage } from './http-engine';

/** Destinations the policy refuses. Reported separately so the worker does not mistake them for outages. */
const POLICY_BLOCKS: ReadonlySet<UrlSecurityCode> = new Set([
  'INVALID_URL', 'UNSUPPORTED_PROTOCOL', 'FORBIDDEN_PORT', 'BLOCKED_PRIVATE_NETWORK', 'REDIRECT_BLOCKED',
]);

export function egressFailure(error: unknown): { status: number; code: string } {
  const code = error instanceof UrlSecurityError ? error.code : 'REQUEST_FAILED';
  if (error instanceof UrlSecurityError && POLICY_BLOCKS.has(error.code)) return { status: 422, code };
  if (code === 'RESPONSE_TOO_LARGE') return { status: 413, code };
  if (code === 'REQUEST_TIMEOUT') return { status: 504, code };
  return { status: 502, code };
}

/**
 * The request body: v1 is the bare URL as text (PLAN K, unchanged); v2 is JSON
 * {url, maxBytes} from the HTTP acquisition engine. maxBytes can only lower the cap.
 */
export function parseEgressRequest(body: string, contentType: string | undefined): { url: string; version: 1 | 2; maxBytes: number } {
  if (!/^application\/json\b/i.test(contentType ?? '')) return { url: body, version: 1, maxBytes: responseLimitBytes };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new UrlSecurityError('INVALID_URL');
  }
  const { url, maxBytes } = (parsed ?? {}) as { url?: unknown; maxBytes?: unknown };
  if (typeof url !== 'string' || url.length > 4096) throw new UrlSecurityError('INVALID_URL');
  const requested = typeof maxBytes === 'number' && Number.isSafeInteger(maxBytes) && maxBytes >= 1024 ? maxBytes : EGRESS_V2_MAX_BYTES;
  return { url, version: 2, maxBytes: Math.min(requested, EGRESS_V2_MAX_BYTES) };
}

/** Only allowlisted response headers leave the egress; never Set-Cookie or anything credential-like. */
export function safeHeaders(headers: Record<string, string | string[] | undefined>): EgressPage['headers'] {
  const result: EgressPage['headers'] = {};
  for (const name of SAFE_RESPONSE_HEADERS) {
    const value = headers[name];
    if (typeof value === 'string') result[name] = value.slice(0, 1000);
  }
  return result;
}

function authorized(header: string | undefined, token: string) {
  const expected = Buffer.from(`Bearer ${token}`);
  const received = Buffer.from(header ?? '');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function createScraperEgress(token: string) {
  if (token.length < 24) throw new Error('Configure a dedicated scraper egress token.');
  let active = 0;
  return createServer({ requestTimeout: 12_000, headersTimeout: 5_000 }, async (request, response) => {
    if (request.method === 'GET' && ['/health/live', '/health/ready'].includes(request.url ?? '')) {
      response.writeHead(200).end();
      return;
    }
    if (request.method !== 'POST' || request.url !== '/page' || !authorized(request.headers.authorization, token)) {
      response.writeHead(404).end();
      return;
    }
    if (active >= 4) {
      response.writeHead(503).end();
      return;
    }
    active++;
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    try {
      let raw = '';
      for await (const chunk of request) {
        raw += String(chunk);
        if (raw.length > 8192) throw new UrlSecurityError('INVALID_URL');
      }
      const { url: target, version, maxBytes } = parseEgressRequest(raw, request.headers['content-type']);
      if (version === 1 && target.length > 4096) throw new UrlSecurityError('INVALID_URL');
      const upstream = await safeRequest(target, {
        headers: { 'user-agent': `${crawlerName}/1.0`,
          accept: version === 1 ? 'text/html,text/plain' : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5' },
        followRedirects: false, method: 'GET', maxBytes, timeoutMs: 8000,
        signal: controller.signal,
      });
      if (version === 2) {
        const page: EgressPage = {
          status: upstream.status, bodyBase64: upstream.body.toString('base64'), byteLength: upstream.body.length,
          headers: safeHeaders(upstream.headers), location: upstream.headers.location,
          contentType: upstream.headers['content-type'],
          challenge: upstream.headers['cf-mitigated'] === 'challenge',
          ...((upstream.status === 429 || upstream.status === 503) && typeof upstream.headers['retry-after'] === 'string'
            && { retryAfter: upstream.headers['retry-after'].slice(0, 100) }),
        };
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(page));
        return;
      }
      const result: CrawlResponse = {
        status: upstream.status, body: upstream.body.toString('utf8'), location: upstream.headers.location,
        contentType: upstream.headers['content-type'],
        challenge: upstream.headers['cf-mitigated'] === 'challenge',
        ...(upstream.status === 429 && typeof upstream.headers['retry-after'] === 'string'
          && { retryAfter: upstream.headers['retry-after'].slice(0, 100) }),
      };
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    } catch (error) {
      const failure = egressFailure(error);
      response.writeHead(failure.status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: failure.code }));
    } finally {
      active--;
    }
  });
}

if (require.main === module) {
  createScraperEgress(process.env.SCRAPER_EGRESS_TOKEN ?? '').listen(4312, '0.0.0.0');
}
