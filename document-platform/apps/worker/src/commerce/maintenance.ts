import { Readable } from 'node:stream';
import { Prisma, PrismaClient } from '@prisma/client';
import { productDatabaseUrl } from '@docconv/shared-types';
import { workerLogger as logger, runWithLogContext } from '@docconv/logging';
import { CommerceStorage } from './storage';

const partitions = {
  orders: { time: Prisma.sql`ordered_at`, order: Prisma.sql`ordered_at, id`, table: Prisma.sql`commerce.orders` },
  inventory_snapshots: { time: Prisma.sql`captured_at`, order: Prisma.sql`captured_at, product_id`, table: Prisma.sql`commerce.inventory_snapshots` },
  price_history: { time: Prisma.sql`captured_at`, order: Prisma.sql`captured_at, product_id, currency`, table: Prisma.sql`commerce.price_history` },
} as const;

type Candidate = { org_id: string; resource: keyof typeof partitions; month_start: Date };

export async function maintainCommercePartitions(db: PrismaClient, storage: CommerceStorage) {
  const configured = Number(process.env.COMMERCE_RETENTION_MONTHS);
  const retention = Number.isInteger(configured) && configured >= 1 && configured <= 84 ? configured : 12;
  const [rotation] = await db.$queryRaw<Array<{ rotate_partitions: number }>>`SELECT commerce.rotate_partitions()`;
  const month = Prisma.sql`date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'UTC')`;
  const candidates = Object.entries(partitions).map(([resource, { table, time }]) => Prisma.sql`
    SELECT t.org_id, ${resource}::text AS resource, date_trunc('month', t.${time} AT TIME ZONE 'UTC')::date AS month_start
    FROM ${table} t LEFT JOIN platform.v_commerce_retention r ON r.org_id = t.org_id
    WHERE t.${time} < (${month} - make_interval(months => COALESCE(r.months, ${retention}::int))) AT TIME ZONE 'UTC'
    GROUP BY t.org_id, month_start
  `);
  const expired = await db.$queryRaw<Candidate[]>`
    SELECT c.org_id, c.resource, c.month_start FROM (${Prisma.join(candidates, ' UNION ALL ')}) AS c
    WHERE NOT EXISTS (SELECT 1 FROM commerce.archive_exports a
      WHERE a.org_id = c.org_id AND a.resource = c.resource AND a.month_start = c.month_start)
    ORDER BY c.month_start LIMIT 25
  `;
  let archived = 0;
  for (const { org_id: orgId, resource, month_start: start } of expired) {
    const { table, time, order } = partitions[resource];
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const stored = await db.$transaction(async (tx) => {
      const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${JSON.stringify([orgId, resource, start.toISOString()])}, 0)) AS locked
      `;
      if (!lock?.locked) return false;
      const existing = await tx.$queryRaw<Array<{ found: boolean }>>`
        SELECT EXISTS(SELECT 1 FROM commerce.archive_exports
          WHERE org_id = ${orgId} AND resource = ${resource} AND month_start = ${start}::date) AS found
      `;
      if (existing[0]?.found) return false;
      async function* lines() {
        for (let offset = 0; ; offset += 500) {
          const rows = await tx.$queryRaw<Array<{ line: string }>>`
            SELECT to_jsonb(t)::text AS line FROM ${table} t
            WHERE org_id = ${orgId} AND ${time} >= ${start} AND ${time} < ${end}
            ORDER BY ${order} OFFSET ${offset} LIMIT 500
          `;
          for (const { line } of rows) yield line + '\n';
          if (rows.length < 500) return;
        }
      }
      const key = await storage.archive(orgId, resource, start, Readable.from(lines()));
      await tx.$executeRaw`
        INSERT INTO commerce.archive_exports (org_id, resource, month_start, object_key)
        VALUES (${orgId}, ${resource}, ${start}::date, ${key}) ON CONFLICT DO NOTHING
      `;
      return true;
    }, { isolationLevel: 'RepeatableRead', timeout: 120_000 });
    archived += Number(stored);
  }
  return { created: rotation?.rotate_partitions ?? 0, archived };
}

if (require.main === module && process.env.FEATURE_COMMERCE === 'true') {
  runWithLogContext({ product: 'commerce' }, async () => {
    const db = new PrismaClient({ datasourceUrl: productDatabaseUrl('commerce') });
    try {
      logger.info(await maintainCommercePartitions(db, new CommerceStorage()), 'Commerce partition maintenance completed');
    } catch {
      logger.error('Commerce partition maintenance failed');
      process.exitCode = 1;
    } finally {
      await db.$disconnect();
    }
  });
}
