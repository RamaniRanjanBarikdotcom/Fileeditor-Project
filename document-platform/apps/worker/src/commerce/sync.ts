import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import {
  minimizeCommercePage, type CommerceResource, type CommerceProductRecord, type CommerceOrderRecord, type CommerceInventoryRecord,
} from '@docconv/storage';

export type StoreConnection = { id: string; org_id: string; marketplace: string; external_account_id: string;
  credentials_ref: string | null; connected_at: Date };

function stableId(org: string, store: string, ...fields: string[]) {
  return createHash('sha256').update(JSON.stringify([org, store, ...fields])).digest('hex');
}

async function ensureProduct(tx: Prisma.TransactionClient, store: StoreConnection, externalId: string) {
  const id = stableId(store.org_id, store.id, externalId);
  const [product] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO commerce.products (id, org_id, connection_id, external_id, title, updated_at)
    VALUES (${id}, ${store.org_id}, ${store.id}, ${externalId}, 'Pending listing', '1970-01-01T00:00:00Z')
    ON CONFLICT (org_id, connection_id, external_id) DO UPDATE SET external_id = EXCLUDED.external_id
    RETURNING id
  `;
  if (!product) throw new Error('PRODUCT_UPSERT_FAILED');
  return product.id;
}

async function saveProducts(tx: Prisma.TransactionClient, store: StoreConnection, products: CommerceProductRecord[]) {
  for (const row of products) {
    const id = stableId(store.org_id, store.id, row.externalId);
    await tx.$executeRaw`
      INSERT INTO commerce.products (id, org_id, connection_id, external_id, sku, title, updated_at)
      VALUES (${id}, ${store.org_id}, ${store.id}, ${row.externalId}, ${row.sku ?? null}, ${row.title}, ${new Date(row.updatedAt)})
      ON CONFLICT (org_id, connection_id, external_id) DO UPDATE
      SET sku = EXCLUDED.sku, title = EXCLUDED.title, updated_at = EXCLUDED.updated_at
      WHERE commerce.products.updated_at <= EXCLUDED.updated_at
    `;
  }
}

async function saveInventory(tx: Prisma.TransactionClient, store: StoreConnection, inventory: CommerceInventoryRecord[]) {
  for (const row of inventory) {
    const id = await ensureProduct(tx, store, row.externalProductId);
    const time = new Date(row.capturedAt);
    await tx.$executeRaw`
      INSERT INTO commerce.inventory_levels (org_id, product_id, location, quantity, updated_at)
      VALUES (${store.org_id}, ${id}, ${row.locationId}, ${row.quantity}::integer, ${time})
      ON CONFLICT (org_id, product_id, location) DO UPDATE
      SET quantity = EXCLUDED.quantity, updated_at = EXCLUDED.updated_at
      WHERE commerce.inventory_levels.updated_at <= EXCLUDED.updated_at
    `;
    await tx.$executeRaw`
      INSERT INTO commerce.inventory_snapshots (org_id, product_id, quantity, captured_at)
      SELECT ${store.org_id}, ${id}, SUM(quantity)::int, ${time} FROM commerce.inventory_levels
      WHERE org_id = ${store.org_id} AND product_id = ${id}
      ON CONFLICT (org_id, product_id, captured_at) DO UPDATE SET quantity = EXCLUDED.quantity
    `;
  }
}

async function saveOrders(tx: Prisma.TransactionClient, store: StoreConnection, orders: CommerceOrderRecord[]) {
  for (const row of orders) {
    const time = new Date(row.orderedAt);
    const id = stableId(store.org_id, store.id, row.externalId, row.orderedAt);
    const totals = JSON.stringify({ currency: row.currency, totalMinor: row.totalMinor });
    const [order] = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO commerce.orders (id, org_id, connection_id, external_order_id, status, totals_json, ordered_at)
      VALUES (${id}, ${store.org_id}, ${store.id}, ${row.externalId}, ${row.status}, ${totals}::jsonb, ${time})
      ON CONFLICT (org_id, connection_id, external_order_id, ordered_at) DO UPDATE
      SET status = EXCLUDED.status, totals_json = EXCLUDED.totals_json RETURNING id
    `;
    if (!order) throw new Error('ORDER_UPSERT_FAILED');
    for (const line of row.items) {
      const product = await ensureProduct(tx, store, line.externalProductId);
      await tx.$executeRaw`
        INSERT INTO commerce.order_items (org_id, order_id, order_date, product_id, qty, price, fees_json)
        VALUES (${store.org_id}, ${order.id}, ${time}, ${product}, ${line.qty}::integer, ${line.priceMinor}::numeric / 100,
          ${JSON.stringify({ feeMinor: line.feeMinor })}::jsonb)
        ON CONFLICT (org_id, order_date, order_id, product_id) DO UPDATE
        SET qty = EXCLUDED.qty, price = EXCLUDED.price, fees_json = EXCLUDED.fees_json
      `;
    }
  }
}

export async function saveSyncPage(
  db: PrismaClient, store: StoreConnection, jobId: string, resource: CommerceResource, items: unknown[], cursor: string,
) {
  if (!cursor || cursor.length > 2000) throw new Error('INVALID_MARKETPLACE_CURSOR');
  await db.$transaction(async (tx) => {
    if (resource === 'products') await saveProducts(tx, store, minimizeCommercePage(resource, items));
    if (resource === 'inventory') await saveInventory(tx, store, minimizeCommercePage(resource, items));
    if (resource === 'orders') await saveOrders(tx, store, minimizeCommercePage(resource, items));
    await tx.$executeRaw`
      INSERT INTO commerce.sync_cursors (org_id, connection_id, resource, cursor)
      VALUES (${store.org_id}, ${store.id}, ${resource}, ${cursor})
      ON CONFLICT (org_id, connection_id, resource)
      DO UPDATE SET cursor = EXCLUDED.cursor, updated_at = now()
    `;
    await tx.$executeRaw`UPDATE commerce.sync_jobs SET cursor = ${cursor} WHERE org_id = ${store.org_id} AND id = ${jobId}`;
  }, { timeout: 30_000 });
}
