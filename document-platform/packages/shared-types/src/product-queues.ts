import { featureEnabled } from './feature-environment';

const QUEUES = [
  ['conversion-html', 'docs:convert-html', 1, 180_000],
  ['conversion-office', 'docs:convert-office', 1, 180_000],
  ['conversion-markdown', 'docs:convert-markdown', 1, 180_000],
  ['conversion-data', 'docs:convert-data', 1, 180_000],
  ['conversion-document', 'docs:convert-document', 1, 180_000],
  ['conversion-image', 'docs:convert-image', 1, 180_000],
  ['conversion-pdf', 'docs:convert-pdf', 1, 180_000],
  ['blog-studio-generation', 'blog:generate', 2, 600_000],
  ['blog-scrape', 'blog:scrape-storefront', 2, 45_000],
  ['ai-memory', 'memory:maintain', 1, 180_000],
  ['platform-billing-events', 'platform:billing-events', 1, 45_000],
  [null, 'scraper:crawl', 2, 120_000],
  [null, 'commerce:sync-orders', 2, 120_000],
  [null, 'commerce:sync-products', 2, 120_000],
  [null, 'commerce:sync-inventory', 2, 120_000],
  [null, 'commerce:apply-change', 2, 120_000],
  [null, 'commerce:dead-letter', 1, 30_000],
] as const;

export type ProductQueueId = typeof QUEUES[number][1];

export const PRODUCT_QUEUE_IDS = QUEUES.map(([, id]) => id);

function configuredInteger(raw: string | undefined, fallback: number, maximum: number) {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, maximum) : fallback;
}

export function queueConfiguration(key: string, env: NodeJS.ProcessEnv = process.env, fallbackTimeout?: number) {
  const spec = QUEUES.find(([legacy, id]) => legacy === key || id === key);
  if (!spec) throw new Error(`Unknown product queue: ${key}`);
  const [legacy, id, defaultConcurrency, defaultTimeout] = spec;
  const [product, job] = id.split(':') as [string, string];
  const settings = `QUEUE_${id.toUpperCase().replace(/[:-]/g, '_')}`;
  const namespaced = !legacy || featureEnabled(env.FEATURE_PRODUCT_QUEUES);
  const legacyConcurrency = key === 'blog-scrape'
    ? configuredInteger(env.BLOG_SCRAPER_MAX_BROWSERS, defaultConcurrency, 8)
    : defaultConcurrency;
  return {
    id,
    name: namespaced ? job : legacy,
    prefix: namespaced ? product : 'bull',
    concurrency: configuredInteger(env[`${settings}_CONCURRENCY`], legacyConcurrency, 64),
    timeoutMs: configuredInteger(env[`${settings}_TIMEOUT_MS`], fallbackTimeout ?? defaultTimeout, 3_600_000),
  };
}

export function selectWorkerQueues<T extends ProductQueueId>(queues: readonly T[], selectors?: string): T[] {
  if (!selectors?.trim()) return [...queues];
  const parsed = selectors.split(',').map((selector) => selector.trim());
  if (parsed.some((selector) => !/^[a-z][a-z0-9-]*:(?:[a-z][a-z0-9-]*|\*)$/.test(selector))) {
    throw new Error('WORKER_QUEUES must use product:job or product:* selectors.');
  }
  const matches = (id: string, selector: string) =>
    selector.endsWith(':*') ? id.startsWith(selector.slice(0, -1)) : id === selector;
  for (const selector of parsed) {
    if (!QUEUES.some(([, id]) => matches(id, selector))) throw new Error(`Unknown worker queue selector: ${selector}`);
  }
  return queues.filter((id) => parsed.some((selector) => matches(id, selector)));
}
