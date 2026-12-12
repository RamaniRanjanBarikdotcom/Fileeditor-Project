const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID, createHmac } = require('node:crypto');
const { createServer } = require('node:http');
const { resolve } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const test = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { StorageClient, createStorageConfig } = require('@docconv/storage');
const { PlatformDataService } = require('../dist/core/platform-data/platform-data.service');

const fixtureHost = 'authorized.example';
const expectedHost = '127.0.0.1';

test('Scraper boot, policy, atomic budget, tenant isolation, exports and signed download', async () => {
  const local = (uri) => {
    const url = new URL(uri);
    assert.equal(url.hostname, expectedHost);
    return url.href;
  };
  const dbUrl = local(process.env.PLATFORM_DATABASE_TEST_URL);
  const redisUrl = local(process.env.PLATFORM_REDIS_TEST_URL);
  const storageUrl = local(process.env.PLATFORM_STORAGE_TEST_URL);
  const db = new PrismaClient({ datasourceUrl: dbUrl });
  const jwtSecret = randomUUID();
  const egressToken = randomUUID();
  const storageEnv = { STORAGE_ENDPOINT: storageUrl, STORAGE_PUBLIC_ENDPOINT: storageUrl,
    STORAGE_FORCE_PATH_STYLE: 'true', STORAGE_ACCESS_KEY: process.env.PLATFORM_STORAGE_TEST_ACCESS_KEY,
    STORAGE_SECRET_KEY: process.env.PLATFORM_STORAGE_TEST_SECRET_KEY, STORAGE_BUCKET_OUTPUTS: 'scraper-plan-fixture' };
  const storage = new StorageClient(createStorageConfig(storageEnv));
  const access = new PlatformDataService({ forSchema: () => db }, { get: async () => null, set: async () => undefined });
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, 'Bearer ' + egressToken);
    let body = '';
    for await (const chunk of request) body += chunk;
    const url = new URL(body);
    assert.equal(url.hostname, fixtureHost);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(url.pathname === '/robots.txt' ? { status: 404, body: '' } : {
      status: 200, contentType: 'text/html', body: '<title>Synthetic page</title><a href="/next">Next</a>',
    }));
  });
  const children = [];
  const stop = (child) => child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve() : new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGTERM'); });
  const root = resolve(__dirname, '../../..');
  let output = '';
  const orgs = [];
  try {
    await new Promise((done) => server.listen(0, expectedHost, done));
    const env = {
      ...process.env, ...storageEnv, DATABASE_URL: dbUrl, REDIS_URL: redisUrl, REDIS_ENABLED: 'true',
      JWT_SECRET: jwtSecret, LOG_LEVEL: 'warn', NODE_ENV: 'development', DEPLOYMENT_MODE: 'HOSTINGER',
      PORT: '4794', FEATURE_DOCS: 'false', FEATURE_BLOG_STUDIO: 'false', FEATURE_BLOG_STUDIO_SCRAPING: 'false',
      FEATURE_INVOICING: 'false', MEMORY_ENABLED: 'false', PROCESSING_NATIVE_ENABLED: 'false',
      FEATURE_SCRAPER: 'true', FEATURE_PLATFORM_ENTITLEMENTS: 'true', FEATURE_COST_GUARDS: 'true',
      SCRAPER_APPROVED_POLICY_VERSION: 'public-crawl-v1', SCRAPER_EGRESS_URL: `http://${expectedHost}:${server.address().port}`,
      SCRAPER_EGRESS_TOKEN: egressToken, WORKER_QUEUES: 'scraper:*', SCRAPER_EXPORT_BUCKET: storageEnv.STORAGE_BUCKET_OUTPUTS,
      SCRAPER_ORG_MONTHLY_BANDWIDTH_BYTES: '3000000',
    };
    await storage.ensureBucket('outputs');
    const users = await Promise.all([0, 1].map(() => db.user.create({
      data: { email: randomUUID() + '@fixture.invalid', status: 'ACTIVE', passwordHash: 'fixture', platformRole: 'CUSTOMER' },
    })));
    for (const user of users) {
      const org = await db.organization.create({ data: { slug: randomUUID(), name: 'Scraper test workspace',
        ownerUserId: user.id, members: { create: { userId: user.id, role: 'OWNER' } } } });
      orgs.push(org);
      for (const [entitlementKey, value] of [['scraper.access', true], ['scraper.pages.monthly', 5]]) {
        await access.setOverride({ orgId: org.id, entitlementKey, value, reason: 'Local fixture' });
      }
    }
    await access.changeCredits(orgs[0].id, 5, 'Local fixture', randomUUID());
    const badReservation = { key: 'scraper.pages.monthly', units: 1, credits: 1, reason: 'scraper.page', requestId: randomUUID() };
    await assert.rejects(access.reserveMeteredCredits(orgs[1].id, badReservation), { name: 'InsufficientCreditsError' });
    assert.equal((await access.current(orgs[1].id, 'scraper.pages.monthly')).used, 0);

    for (const file of ['apps/api/dist/main.js', 'apps/worker/dist/index.js']) {
      const child = spawn(process.execPath, [file], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child);
      for (const channel of [child.stdout, child.stderr]) channel.on('data', (chunk) => { output += chunk; });
    }
    const origin = `http://${expectedHost}:4794/api/v1`;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (await fetch(origin + '/health/live').then((response) => response.ok).catch(() => false)) break;
      await sleep(100);
    }
    function auth(index) {
      const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const payload = part({ alg: 'HS256', typ: 'JWT' }) + '.' +
        part({ sub: users[index].id, orgId: orgs[index].id, exp: Math.floor(Date.now() / 1000) + 60 });
      return 'Bearer ' + payload + '.' + createHmac('sha256', jwtSecret).update(payload).digest('base64url');
    }
    const call = (path, buyer, body) => fetch(origin + '/scraper' + path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: auth(buyer), 'content-type': 'application/json', 'x-requested-with': 'AppToolkitLabApp' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const input = { url: `https://${fixtureHost}/`, maxPages: 2, requestId: randomUUID() };
    assert.equal((await call('/jobs', 0, input)).status, 403);
    assert.equal((await call('/policy', 0, { version: 'public-crawl-v1' })).status, 201);
    const started = await call('/jobs', 0, input);
    assert.equal(started.status, 201, await started.clone().text());
    const { id } = (await started.json()).data;
    assert.equal((await call('/jobs', 0, input)).status, 201);
    assert.equal(await access.balance(orgs[0].id), 3);
    assert.equal((await access.current(orgs[0].id, 'scraper.pages.monthly')).used, 2);
    let job;
    for (let attempt = 0; attempt < 60; attempt++) {
      job = await db.scraperJob.findUnique({ where: { id } });
      if (['complete', 'failed'].includes(job.status)) break;
      await sleep(125);
    }
    assert.equal(job.status, 'complete', output.slice(-2000));
    assert.equal(job.pageCount, 2);
    assert.deepEqual((await (await call('/jobs', 1)).json()).data, []);
    assert.equal((await call(`/jobs/${id}/export/json`, 1)).status, 404);
    const result = await call(`/jobs/${id}/export/json`, 0);
    assert.equal(result.status, 200);
    const data = (await result.json()).data;
    assert.ok(data.expiresInSeconds <= 300);
    assert.equal((await (await fetch(local(data.url))).json()).length, 2);
  } finally {
    await Promise.all(children.map(stop));
    await new Promise((done) => server.close(done));
    await db.$disconnect();
  }
});
