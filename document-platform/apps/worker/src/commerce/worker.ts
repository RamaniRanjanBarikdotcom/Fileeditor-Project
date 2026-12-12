import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { DelayedError, Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import type Redis from 'ioredis';
import { createCommerceCredentialVault, type CommerceResource } from '@docconv/storage';
import { observeJob, workerLogger as logger } from '@docconv/logging';
import { productDatabaseUrl, queueConfiguration, runTenantQueueJob } from '@docconv/shared-types';
import {
  marketplaceConnector, MarketplaceRateLimitError, pauseMarketplace, takeMarketplaceToken,
} from './marketplace';
import { saveSyncPage, type StoreConnection } from './sync';
import { CommerceStorage } from './storage';

export const commerceQueueIds = [
  'commerce:sync-products', 'commerce:sync-inventory', 'commerce:sync-orders', 'commerce:apply-change',
] as const;
type Delivery = { id: string; orgId: string; connectionId: string; rateLimits?: number };
type StoredWrite = { product_id: string; operation: 'price' | 'inventory';
  payload_json: { amountMinor: number; currency: string; quantity: number; location: string }; confirmed_at: Date; external_id: string };
const unlock = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";

export function startCommerceWorkers(redis: Redis, queueIds: readonly typeof commerceQueueIds[number][]) {
  const db = new PrismaClient({ datasourceUrl: productDatabaseUrl('commerce') });
  const vault = createCommerceCredentialVault();
  const storage = new CommerceStorage();
  const dead = queueConfiguration('commerce:dead-letter');
  const failures = new Queue(dead.name, { connection: redis, prefix: dead.prefix });
  const targets = queueIds.map((id) => {
    const spec = queueConfiguration(id);
    const write = id === 'commerce:apply-change';
    const table = write ? Prisma.sql`commerce.write_requests` : Prisma.sql`commerce.sync_jobs`;
    const resource = id.replace('commerce:sync-', '') as CommerceResource;
    const worker = new Worker<Delivery>(spec.name, async (job, lease) => {
      const { orgId, id: jobId, connectionId } = job.data;
      return observeJob(() => redis, 'commerce', jobId, orgId, () =>
        runTenantQueueJob(redis, spec.id, orgId, spec.timeoutMs, postpone, async () => {
          const lock = `commerce:connection-lock:${orgId}:${connectionId}`;
          const owner = randomUUID();
          if (!await redis.set(lock, owner, 'PX', spec.timeoutMs + 30_000, 'NX')) return postpone(Date.now() + 300);
          const signal = AbortSignal.timeout(spec.timeoutMs);
          async function dispatch() {
            const [jobRecord] = await db.$queryRaw<Array<{ id: string }>>`
              SELECT id FROM ${table} WHERE org_id = ${orgId} AND id = ${jobId} AND connection_id = ${connectionId}
                AND status IN ('queued', 'running', 'confirmed')
            `;
            if (!jobRecord) return;
            const [store] = await db.$queryRaw<StoreConnection[]>`
              SELECT id, org_id, marketplace, external_account_id, credentials_ref, connected_at FROM commerce.store_connections
              WHERE org_id = ${orgId} AND id = ${connectionId} AND status = 'active'
            `;
            if (!store?.credentials_ref) throw new UnrecoverableError('CONNECTION_UNAVAILABLE');
            const credentials = await vault.load(orgId, connectionId, store.credentials_ref);
            const connector = marketplaceConnector(store.marketplace, store.external_account_id, store.connected_at, credentials);

            async function spend() {
              signal.throwIfAborted();
              const wait = await takeMarketplaceToken(redis, connectionId, connector.rate);
              if (wait > 0) await postpone(Date.now() + wait);
              if (store?.marketplace === 'fixture' && process.env.COMMERCE_FAKE_RATE_LIMIT_ONCE === 'true' &&
                !(job.data.rateLimits ?? 0)) throw new MarketplaceRateLimitError(1000);
            }

            if (write) {
              const [change] = await db.$queryRaw<StoredWrite[]>`
                SELECT w.product_id, w.operation, w.payload_json, w.confirmed_at, p.external_id
                FROM commerce.write_requests w JOIN commerce.products p ON p.org_id = w.org_id AND p.id = w.product_id
                WHERE w.org_id = ${orgId} AND w.id = ${jobId} AND w.connection_id = ${connectionId}
                  AND w.status IN ('confirmed', 'running') AND w.confirmed_at IS NOT NULL
              `;
              if (!change) return;
              await spend();
              const payload = change.payload_json;
              if (change.operation === 'price') {
                await connector.updatePrice(change.external_id, payload.amountMinor, payload.currency, jobId, signal);
              } else {
                await connector.updateInventory(change.external_id, payload.location, payload.quantity, jobId, signal);
              }
              await db.$transaction(async (tx) => {
                if (change.operation === 'price') {
                  await tx.$executeRaw`
                    INSERT INTO commerce.price_history (org_id, product_id, price, currency, captured_at)
                    VALUES (${orgId}, ${change.product_id}, ${payload.amountMinor}::numeric / 100, ${payload.currency}, ${change.confirmed_at})
                    ON CONFLICT DO NOTHING
                  `;
                } else {
                  await tx.$executeRaw`
                    INSERT INTO commerce.inventory_levels (org_id, product_id, location, quantity, updated_at)
                    VALUES (${orgId}, ${change.product_id}, ${payload.location}, ${payload.quantity}::int, ${change.confirmed_at})
                    ON CONFLICT (org_id, product_id, location) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = EXCLUDED.updated_at
                    WHERE commerce.inventory_levels.updated_at <= EXCLUDED.updated_at
                  `;
                }
                await tx.$executeRaw`UPDATE commerce.write_requests SET status = 'complete', finished_at = now()
                  WHERE org_id = ${orgId} AND id = ${jobId} AND connection_id = ${connectionId} AND confirmed_at IS NOT NULL`;
              });
              return;
            }

            const active = await db.$executeRaw`
              UPDATE commerce.sync_jobs SET status = 'running', started_at = COALESCE(started_at, now())
              WHERE org_id = ${orgId} AND id = ${jobId} AND connection_id = ${connectionId}
                AND type = ${resource} AND status IN ('queued', 'running')
            `;
            if (!active) return;
            const [checkpoint] = await db.$queryRaw<Array<{ cursor: string | null; updated_at: Date }>>`
              SELECT cursor, updated_at FROM commerce.sync_cursors
              WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND resource = ${resource}
            `;
            let cursor = checkpoint?.cursor ?? null;
            const since = checkpoint?.updated_at ?? new Date(Date.now() - 30 * 86_400_000);
            for (let page = 0; page < 20; page++) {
              await spend();
              const request = { cursor, signal };
              const result = resource === 'orders' ? await connector.listOrders(since, request)
                : resource === 'inventory' ? await connector.getInventory(request) : await connector.listProducts(request);
              signal.throwIfAborted();
              if (result.more && result.cursor === cursor) throw new UnrecoverableError('MARKETPLACE_CURSOR_STALLED');
              if (result.items.length) await storage.storeRaw(orgId, connectionId, resource, result.items, new Date(), signal);
              signal.throwIfAborted();
              await saveSyncPage(db, store, jobId, resource, result.items, result.cursor);
              cursor = result.cursor;
              if (result.more) continue;
              await db.$transaction([
                db.$executeRaw`UPDATE commerce.sync_jobs SET status = 'complete', finished_at = now() WHERE org_id = ${orgId} AND id = ${jobId}`,
                db.$executeRaw`UPDATE commerce.store_connections SET last_sync_at = now() WHERE org_id = ${orgId} AND id = ${connectionId}`,
              ]);
              return;
            }
            return postpone(Date.now() + 250);
          }

          try {
            await dispatch();
          } catch (error) {
            if (error instanceof DelayedError) throw error;
            if (error instanceof MarketplaceRateLimitError) {
              const delay = await pauseMarketplace(redis, connectionId, error.retryAfterMs);
              const count = (job.data.rateLimits ?? 0) + 1;
              if (count < 5) {
                await job.updateData({ ...job.data, rateLimits: count });
                return postpone(Date.now() + delay);
              }
              await failed(db, job, table, failures, 'MARKETPLACE_RATE_LIMITED');
              throw new UnrecoverableError('MARKETPLACE_RATE_LIMITED');
            }
            const code = error instanceof UnrecoverableError ? error.message : signal.aborted ? 'MARKETPLACE_TIMEOUT' : 'MARKETPLACE_OPERATION_FAILED';
            if (error instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
              await failed(db, job, table, failures, code);
            }
            if (error instanceof UnrecoverableError) throw error;
            throw new Error(code);
          } finally {
            await redis.eval(unlock, 1, lock, owner).catch(() => undefined);
          }
        }));

      async function postpone(at: number): Promise<never> {
        await job.moveToDelayed(at, lease);
        throw new DelayedError();
      }
    }, { connection: redis, prefix: spec.prefix, concurrency: spec.concurrency });
    worker.on('error', () => logger.error({ queue: id }, 'Commerce worker connection failed'));
    const recoveryQueue = new Queue<Delivery>(spec.name, { connection: redis, prefix: spec.prefix });
    let sweep: Promise<void> | undefined;
    const recover = async () => {
      const stale = new Date(Date.now() - Math.max(20_000, spec.timeoutMs));
      const pending = await db.$queryRaw<Array<{ id: string; orgId: string; connectionId: string }>>`
        SELECT id, org_id AS "orgId", connection_id AS "connectionId" FROM ${table}
        WHERE ${write ? Prisma.sql`status = 'confirmed' AND confirmed_at < ${stale}`
          : Prisma.sql`type = ${resource} AND status IN ('queued', 'running') AND COALESCE(started_at, created_at) < ${stale}`}
        ORDER BY created_at LIMIT 50
      `;
      for (const record of pending) {
        if (await recoveryQueue.getJob(record.id)) continue;
        await recoveryQueue.add('commerce', record, {
          jobId: record.id, attempts: 3, backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 1000, removeOnFail: 1000,
        });
      }
    };
    const timer = setInterval(() => {
      sweep ??= recover().catch(() => logger.warn({ queue: id }, 'Commerce job recovery failed'))
        .finally(() => { sweep = undefined; });
    }, 30_000);
    timer.unref();
    return { worker, close: async () => {
      clearInterval(timer);
      await sweep;
      await worker.close();
      await recoveryQueue.close();
    } };
  });
  return { workers: targets.map(({ worker }) => worker), close: async () => {
    await Promise.all(targets.map((target) => target.close()));
    await failures.close();
    await db.$disconnect();
  } };
}

async function failed(db: PrismaClient, job: Job<Delivery>, table: Prisma.Sql, dead: Queue, code: string) {
  const { orgId, id, connectionId } = job.data;
  await db.$executeRaw`
    UPDATE ${table} SET status = 'failed', error_code = ${code}, finished_at = now()
    WHERE org_id = ${orgId} AND id = ${id} AND connection_id = ${connectionId}
      AND status IN ('confirmed', 'running', 'queued')
  `;
  await dead.add('failed', { orgId, id, connectionId, code }, { jobId: id });
  await dead.clean(7 * 86_400_000, 100, 'wait').catch(() => undefined);
}
