import { safeRequest, UrlSecurityError, type UrlSecurityCode } from '@docconv/url-security';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { crawlerName, responseLimitBytes, type CrawlResponse } from './crawl';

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
      let target = '';
      for await (const chunk of request) {
        target += String(chunk);
        if (target.length > 4096) throw new UrlSecurityError('INVALID_URL');
      }
      const upstream = await safeRequest(target, {
        headers: { 'user-agent': `${crawlerName}/1.0`, accept: 'text/html,text/plain' },
        followRedirects: false, method: 'GET', maxBytes: responseLimitBytes, timeoutMs: 8000,
        signal: controller.signal,
      });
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
