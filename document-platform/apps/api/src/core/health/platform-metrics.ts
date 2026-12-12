import { timingSafeEqual } from 'node:crypto';
import type { Redis } from 'ioredis';
import { metricHour, summarizeMetric } from '@docconv/logging';
import { PRODUCT_QUEUE_IDS, queueConfiguration } from '@docconv/shared-types';

export function metricTokenMatches(expected: string | undefined, header: string | undefined) {
  if (!expected || !header) return false;
  const expectedHeader = Buffer.from(`Bearer ${expected}`);
  const received = Buffer.from(header);
  return expectedHeader.length === received.length && timingSafeEqual(expectedHeader, received);
}

export function requestProduct(path: string) {
  const root = path.split('/').filter(Boolean).filter((segment, index) => index !== 0 || segment !== 'api');
  if (root[0] === 'v1') root.shift();
  const segment = root[0] ?? '';
  if (segment === 'blog-studio') return 'blog';
  if (segment === 'ai-memory') return 'memory';
  if (['files', 'conversions', 'tools', 'templates', 'presets'].includes(segment)) return 'docs';
  if (['invoicing', 'inventory', 'invoice'].includes(segment)) return 'invoice';
  if (segment === 'commerce' || segment === 'scraper') return segment;
  return 'platform';
}

export async function productQueueDepth(redis: Redis) {
  return Promise.all(PRODUCT_QUEUE_IDS.map(async (id) => {
    const { name, prefix } = queueConfiguration(id);
    const base = `${prefix}:${name}`;
    const [waiting, paused, active, delayed, prioritized, failed] = await Promise.all([
      redis.llen(`${base}:wait`), redis.llen(`${base}:paused`), redis.llen(`${base}:active`),
      redis.zcard(`${base}:delayed`), redis.zcard(`${base}:prioritized`), redis.zcard(`${base}:failed`),
    ]);
    return { id, depth: waiting + paused + active + delayed + prioritized, active, failed };
  }));
}

export async function productMetrics(redis: Redis, now = new Date()) {
  const hour = metricHour(now);
  const products = ['platform', 'docs', 'blog', 'memory', 'invoice', 'scraper', 'commerce'];
  return Promise.all(products.map(async (product) => ({
    product,
    requests: summarizeMetric(await redis.hgetall(`metrics:${hour}:${product}:request`)),
    jobs: summarizeMetric(await redis.hgetall(`metrics:${hour}:${product}:job`)),
  })));
}
