import { safeRequest } from '@docconv/url-security';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { crawlerName, responseLimitBytes, type CrawlResponse } from './crawl';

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
        if (target.length > 4096) throw new Error('Invalid target.');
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
      };
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    } catch {
      response.writeHead(502).end();
    } finally {
      active--;
    }
  });
}

if (require.main === module) {
  createScraperEgress(process.env.SCRAPER_EGRESS_TOKEN ?? '').listen(4312, '0.0.0.0');
}
