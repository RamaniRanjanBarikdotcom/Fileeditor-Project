import { getLogContext, runWithLogContext } from './context';

type Transaction = {
  hincrby(key: string, field: string, value: number): Transaction;
  expire(key: string, seconds: number): Transaction;
  exec(): Promise<unknown>;
};
type MetricsRedis = { multi(): Transaction };
const hourSeconds = 3600;
const boundaries = [5, 10, 25, 50, 100, 250, 500, 1000, 5000, 15000, 60000];

export function metricHour(now = new Date()) {
  return now.toISOString().slice(0, 13);
}

export async function recordMetric(
  redis: MetricsRedis, product: string, kind: 'request' | 'job', elapsedMs: number, failed: boolean,
) {
  const key = `metrics:${metricHour()}:${product}:${kind}`;
  const bucket = boundaries.find((boundary) => elapsedMs <= boundary) ?? 'overflow';
  await redis.multi().hincrby(key, 'count', 1).hincrby(key, 'failures', Number(failed))
    .hincrby(key, 'durationMs', Math.round(elapsedMs)).hincrby(key, `le:${bucket}`, 1)
    .expire(key, 2 * hourSeconds).exec();
}

export function summarizeMetric(raw: Record<string, string>) {
  const count = Number(raw.count || 0);
  const errors = Number(raw.failures || 0);
  let observations = 0;
  const p95 = count === 0 ? null : [...boundaries, 'overflow'].find((bucket) => {
    observations += Number(raw[`le:${bucket}`] || 0);
    return observations >= Math.ceil(count * 0.95);
  });
  return { count, errors, errorRate: count ? errors / count : 0,
    meanMs: count ? Number(raw.durationMs || 0) / count : 0, p95Ms: p95 ?? null };
}

let reported = 0;
let minute = 0;

export function reportOperationalError(event: string) {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT;
  if (!endpoint) return;
  const now = Date.now();
  if (now - minute > 60_000) {
    minute = now;
    reported = 0;
  }
  if (reported++ >= 30) return;
  const product = getLogContext()?.product ?? 'platform';
  const token = process.env.OTEL_LOGS_BEARER_TOKEN;
  void fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ resourceLogs: [{ scopeLogs: [{ logRecords: [{
      timeUnixNano: String(BigInt(now) * 1_000_000n), severityNumber: 17, severityText: 'ERROR',
      body: { stringValue: event },
      attributes: [{ key: 'product', value: { stringValue: product } }],
    }] }] }] }),
  }).catch(() => undefined);
}

export async function observeJob<T>(
  redis: () => MetricsRedis, product: string, jobId: string | undefined,
  orgId: string | undefined | null, operation: () => Promise<T>,
): Promise<T> {
  return runWithLogContext({ product, jobId, orgId }, async () => {
    const start = performance.now();
    let failed = false;
    let delayed = false;
    try {
      return await operation();
    } catch (error) {
      delayed = error instanceof Error && error.name === 'DelayedError';
      failed = !delayed;
      if (failed) reportOperationalError('job_failed');
      throw error;
    } finally {
      if (!delayed && process.env.FEATURE_PLATFORM_OBSERVABILITY === 'true') {
        void Promise.resolve().then(() => recordMetric(redis(), product, 'job', performance.now() - start, failed))
          .catch(() => undefined);
      }
    }
  });
}
