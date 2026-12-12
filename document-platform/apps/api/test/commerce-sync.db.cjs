const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID, randomBytes, createHmac } = require('node:crypto');
const { resolve } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const test = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { Queue } = require('bullmq');
const Redis = require('ioredis');
const { StorageClient, createStorageConfig } = require('@docconv/storage');
const { PlatformDataService } = require('../dist/core/platform-data/platform-data.service');

test('seller sync retries correctly, remains incremental and isolated, and requires audited write confirmation', { timeout: 45000 }, async () => {
  const local = (uri) => {
    const url = new URL(uri);
    assert.equal(url.hostname, '127.0.0.1');
    return url.href;
  };
  const dbUrl = local(process.env.PLATFORM_DATABASE_TEST_URL);
  const redisUrl = local(process.env.PLATFORM_REDIS_TEST_URL);
  const storageUrl = local(process.env.PLATFORM_STORAGE_TEST_URL);
  const db = new PrismaClient({ datasourceUrl: dbUrl });
  const access = new PlatformDataService({ forSchema: () => db }, { get: async () => null, set: async () => undefined });
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const dead = new Queue('dead-letter', { prefix: 'commerce', connection: redis });
  const secret = randomUUID();
  const root = resolve(__dirname, '../../..');
  const children = [];
  const orgs = [];
  const storeEnv = {
    STORAGE_ENDPOINT: storageUrl, STORAGE_PUBLIC_ENDPOINT: storageUrl, STORAGE_FORCE_PATH_STYLE: 'true',
    STORAGE_ACCESS_KEY: process.env.PLATFORM_STORAGE_TEST_ACCESS_KEY,
    STORAGE_SECRET_KEY: process.env.PLATFORM_STORAGE_TEST_SECRET_KEY,
    COMMERCE_CREDENTIALS_BUCKET: 'commerce-plan-credentials', COMMERCE_RAW_BUCKET: 'commerce-plan-raw',
  };
  const env = {
    ...process.env, ...storeEnv, DATABASE_URL: dbUrl, REDIS_URL: redisUrl, REDIS_ENABLED: 'true',
    JWT_SECRET: secret, LOG_LEVEL: 'warn', NODE_ENV: 'development', DEPLOYMENT_MODE: 'HOSTINGER',
    PORT: '4795', FEATURE_DOCS: 'false', FEATURE_BLOG_STUDIO: 'false', FEATURE_BLOG_STUDIO_SCRAPING: 'false',
    FEATURE_INVOICING: 'false', MEMORY_ENABLED: 'false', PROCESSING_NATIVE_ENABLED: 'false',
    FEATURE_PLATFORM_ENTITLEMENTS: 'true', FEATURE_COMMERCE: 'true', FEATURE_COMMERCE_FAKE: 'true',
    COMMERCE_FAKE_RATE_LIMIT_ONCE: 'true', WORKER_QUEUES: 'commerce:*',
    COMMERCE_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  };
  let output = '';

  async function waitFor(operation, success, label, count = 80) {
    for (let attempts = 0; attempts < count; attempts++) {
      const result = await operation();
      if (success(result)) return result;
      await sleep(125);
    }
    assert.fail(label + '\n' + output.slice(-1600));
  }

  try {
    for (const bucket of [storeEnv.COMMERCE_CREDENTIALS_BUCKET, storeEnv.COMMERCE_RAW_BUCKET]) {
      await new StorageClient(createStorageConfig({ ...storeEnv, STORAGE_BUCKET_OUTPUTS: bucket })).ensureBucket('outputs');
    }
    const users = await Promise.all([0, 1].map(() => db.user.create({
      data: { email: randomUUID() + '@fixture.invalid', status: 'ACTIVE', passwordHash: 'fixture', platformRole: 'CUSTOMER' },
    })));
    for (const user of users) {
      const org = await db.organization.create({ data: { slug: randomUUID(), name: 'Commerce test workspace',
        ownerUserId: user.id, members: { create: { userId: user.id, role: 'OWNER' } } } });
      orgs.push(org);
      for (const [entitlementKey, value] of [['commerce.access', true], ['commerce.stores.max', 2]]) {
        await access.setOverride({ orgId: org.id, entitlementKey, value, reason: 'Local fixture' });
      }
    }
    for (const entry of ['apps/api/dist/main.js', 'apps/worker/dist/index.js']) {
      const child = spawn(process.execPath, [entry], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child);
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output += chunk; });
    }
    const origin = 'http://127.0.0.1:4795/api/v1';
    await waitFor(() => fetch(origin + '/health/live').then((res) => res.ok).catch(() => false), Boolean, 'Commerce API did not start');
    function auth(index) {
      const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const payload = part({ alg: 'HS256', typ: 'JWT' }) + '.' +
        part({ sub: users[index].id, orgId: orgs[index].id, exp: Math.floor(Date.now() / 1000) + 60 });
      return 'Bearer ' + payload + '.' + createHmac('sha256', secret).update(payload).digest('base64url');
    }
    const request = (path, actor = 0, body) => fetch(origin + '/commerce' + path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: auth(actor), 'content-type': 'application/json', 'x-requested-with': 'AppToolkitLabApp' },
      body: body ? JSON.stringify(body) : undefined,
    });
    async function ok(path, actor, body) {
      const response = await request(path, actor, body);
      assert.ok(response.ok, await response.clone().text());
      return (await response.json()).data;
    }
    const store = await ok('/connections/fixture', 0, { externalId: 'fixture-' + randomUUID().slice(0, 16) });
    assert.equal(Object.hasOwn(store, 'credentials_ref'), false);
    const storePath = '/connections/' + store.id;
    assert.equal((await request(storePath + '/sync', 1, { resource: 'orders', requestId: randomUUID() })).status, 404);

    async function sync(resource) {
      const { id } = await ok(storePath + '/sync', 0, { resource, requestId: randomUUID() });
      return [id, await waitFor(async () => (await db.$queryRaw`SELECT status, started_at, finished_at, error_code
        FROM commerce.sync_jobs WHERE org_id = ${orgs[0].id} AND id = ${id}`)[0],
        (row) => ['complete', 'failed'].includes(row?.status), 'Sync did not settle')];
    }

    const [, first] = await sync('orders');
    assert.equal(first.status, 'complete', first.error_code);
    assert.ok(first.finished_at - first.started_at >= 900, 'First marketplace 429 postponed the worker.');
    const [, second] = await sync('orders');
    assert.equal(second.status, 'complete', second.error_code);
    assert.equal((await ok('/list/orders', 0)).length, 1);
    assert.deepEqual(await ok('/list/orders', 1), []);
    assert.equal((await sync('products'))[1].status, 'complete');
    assert.equal((await sync('inventory'))[1].status, 'complete');
    const products = await ok('/list/products', 0);
    const product = products.find((row) => row.external_id === 'p-1');
    const action = await ok(storePath + '/actions', 0, { productId: product.id, operation: 'price', amountMinor: 1999, currency: 'USD' });
    assert.equal((await request('/actions/' + action.id + '/confirm', 1, { confirmed: true })).status, 404);
    assert.equal((await request('/actions/' + action.id + '/confirm', 0, { confirmed: 'false' })).status, 400);
    assert.equal((await db.$queryRaw`SELECT COUNT(*) AS count FROM commerce.price_history WHERE org_id = ${orgs[0].id}`)[0].count, 0n);
    await ok('/actions/' + action.id + '/confirm', 0, { confirmed: true });
    await waitFor(async () => (await db.$queryRaw`SELECT status FROM commerce.write_requests WHERE org_id = ${orgs[0].id} AND id = ${action.id}`)[0],
      (row) => row?.status === 'complete', 'Confirmed write did not settle');
    assert.equal((await db.$queryRaw`SELECT COUNT(*) AS count FROM commerce.price_history WHERE org_id = ${orgs[0].id}`)[0].count, 1n);
    assert.equal(await db.auditLog.count({ where: { organizationId: orgs[0].id, userId: users[0].id,
      resourceId: action.id, action: 'commerce.price.confirmed' } }), 1);

    await db.$executeRaw`UPDATE commerce.store_connections SET credentials_ref = 'unavailable-fixture'
      WHERE org_id = ${orgs[0].id} AND id = ${store.id}`;
    const [failedId, failed] = await sync('products');
    assert.equal(failed.status, 'failed');
    assert.equal((await waitFor(() => dead.getJob(failedId), Boolean, 'Failed commerce job did not reach the dead-letter queue')).data.orgId, orgs[0].id);
  } finally {
    await Promise.all(children.map((child) => child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve() : new Promise((done) => { child.once('exit', done); child.kill('SIGTERM'); })));
    await dead.close();
    await redis.quit();
    await db.$disconnect();
  }
});
