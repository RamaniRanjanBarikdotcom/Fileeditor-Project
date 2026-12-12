import { featureEnabled } from './feature-environment';

interface LeaseClient {
  eval(script: string, keys: number, ...args: Array<string | number>): Promise<unknown>;
}

interface Lease {
  key: string;
  id: string;
}

const ACQUIRE = `
  local time = redis.call('TIME')
  local now = time[1] * 1000 + math.floor(time[2] / 1000)
  redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
  if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
  redis.call('ZADD', KEYS[1], now + tonumber(ARGV[3]), ARGV[1])
  redis.call('PEXPIRE', KEYS[1], math.max(redis.call('PTTL', KEYS[1]), tonumber(ARGV[3])))
  return 1
`;

export function queuePriority(entitledPriority: number | 'unlimited'): number {
  if (entitledPriority === 'unlimited') return 1;
  if (!Number.isSafeInteger(entitledPriority) || entitledPriority <= 0) return 100;
  return Math.max(1, 100 - entitledPriority);
}

export function queueFairnessEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return featureEnabled(env.FEATURE_QUEUE_FAIRNESS);
}

export async function acquireQueueLease(
  redis: LeaseClient, queueId: string, orgId: string, maxSlots: number, leaseMs: number,
): Promise<Lease | undefined> {
  const key = `platform:queue-slots:${queueId}:${encodeURIComponent(orgId)}`;
  const id = crypto.randomUUID();
  const added = await redis.eval(ACQUIRE, 1, key, id, maxSlots, leaseMs);
  return added === 1 ? { key, id } : undefined;
}

export async function releaseQueueLease(redis: LeaseClient, lease: Lease): Promise<void> {
  await redis.eval("return redis.call('ZREM', KEYS[1], ARGV[1])", 1, lease.key, lease.id);
}

export async function runTenantQueueJob<T>(
  redis: LeaseClient, queueId: string, orgId: string | undefined, timeoutMs: number,
  postpone: (until: number) => Promise<never>, run: () => Promise<T>,
): Promise<T> {
  if (!orgId) return run();
  const configured = Number(process.env.QUEUE_MAX_TENANT_CONCURRENCY);
  const maxSlots = Number.isInteger(configured) && configured > 0 && configured <= 64 ? configured : 2;
  const lease = await acquireQueueLease(redis, queueId, orgId, maxSlots, timeoutMs + 30_000);
  if (!lease) return postpone(Date.now() + 100 + Math.floor(Math.random() * 100));
  try {
    return await run();
  } finally {
    await releaseQueueLease(redis, lease).catch(() => undefined);
  }
}
