const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

test('commerce role creates bounded monthly partitions and retains schema isolation', async () => {
  const url = new URL(process.env.PLATFORM_DATABASE_TEST_URL);
  assert.equal(url.hostname, '127.0.0.1');
  const db = new PrismaClient({ datasourceUrl: url.href });
  const org = randomUUID();
  const connection = randomUUID();
  const product = randomUUID();
  try {
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE commerce_app');
      const next = new Date();
      next.setUTCDate(1);
      next.setUTCMonth(next.getUTCMonth() + 4);
      const [{ rotate_partitions }] = await tx.$queryRaw`SELECT commerce.rotate_partitions(${next}::date)`;
      assert.ok(rotate_partitions >= 0);
      await tx.$executeRaw`INSERT INTO commerce.store_connections (id,org_id,marketplace,external_account_id) VALUES (${connection},${org},'fixture',${connection})`;
      await tx.$executeRaw`INSERT INTO commerce.products (id,org_id,connection_id,external_id,title) VALUES (${product},${org},${connection},'sku','Synthetic title')`;
      const rows = await tx.$queryRaw`INSERT INTO commerce.inventory_snapshots (org_id, product_id, quantity, captured_at)
        VALUES (${org},${product},5,${next}) RETURNING tableoid::regclass::text AS partition`;
      assert.equal(rows[0].partition, 'commerce.inventory_snapshots_' + next.toISOString().slice(0, 7).replace('-', ''));
    });
    await assert.rejects(db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE commerce_app');
      await tx.$executeRaw`UPDATE platform.subscriptions SET status='active' WHERE org_id=${org}`;
    }), /permission denied/);
  } finally {
    await db.$executeRaw`DELETE FROM commerce.inventory_snapshots WHERE org_id=${org}`;
    await db.$executeRaw`DELETE FROM commerce.products WHERE org_id=${org}`;
    await db.$executeRaw`DELETE FROM commerce.store_connections WHERE org_id=${org}`;
    await db.$disconnect();
  }
});

test('maintenance archives only a workspace month past its plan retention', async () => {
  const url = new URL(process.env.PLATFORM_DATABASE_TEST_URL);
  assert.equal(url.hostname, '127.0.0.1');
  const db = new PrismaClient({ datasourceUrl: url.href });
  const { maintainCommercePartitions } = require('../../worker/dist/commerce/maintenance');
  const orgs = [randomUUID(), randomUUID()];
  const connections = [randomUUID(), randomUUID()];
  const orders = [randomUUID(), randomUUID()];
  const from = new Date();
  const date = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - 2, 5));
  const received = [];
  const storage = { async archive(orgId, resource, _month, rows) {
    let content = '';
    for await (const row of rows) content += row;
    received.push({ orgId, resource, data: content.trim().split('\n').map(JSON.parse) });
    return 'archive-fixture/' + orgId;
  } };
  try {
    for (let i = 0; i < orgs.length; i++) {
      const org = orgs[i];
      const connection = connections[i];
      await db.$executeRaw`INSERT INTO commerce.store_connections (id, org_id, marketplace, external_account_id)
        VALUES (${connection}, ${org}, 'fixture', ${connection})`;
      await db.$executeRaw`INSERT INTO commerce.orders (id, org_id, connection_id, external_order_id, status, totals_json, ordered_at)
        VALUES (${orders[i]}, ${org}, ${connection}, ${orders[i]}, 'complete', '{}'::jsonb, ${date})`;
      await db.$executeRaw`INSERT INTO platform.org_entitlements (org_id, entitlement_key, value, source)
        VALUES (${org}, 'commerce.retention.months', ${JSON.stringify(i ? 12 : 1)}::jsonb, 'fixture')`;
    }
    await maintainCommercePartitions(db, storage);
    assert.deepEqual(received.filter(({ orgId }) => orgs.includes(orgId)).map(({ orgId, resource }) => [orgId, resource]), [[orgs[0], 'orders']]);
    assert.equal(received.find(({ orgId }) => orgId === orgs[0]).data[0].id, orders[0]);
    await maintainCommercePartitions(db, storage);
    assert.equal(received.filter(({ orgId }) => orgId === orgs[0]).length, 1);
  } finally {
    await db.$executeRaw`DELETE FROM commerce.archive_exports WHERE org_id = ANY(${orgs}::text[])`;
    await db.$executeRaw`DELETE FROM commerce.orders WHERE org_id = ANY(${orgs}::text[])`;
    await db.$executeRaw`DELETE FROM commerce.store_connections WHERE org_id = ANY(${orgs}::text[])`;
    await db.$executeRaw`DELETE FROM platform.org_entitlements WHERE org_id = ANY(${orgs}::text[])`;
    await db.$disconnect();
  }
});
