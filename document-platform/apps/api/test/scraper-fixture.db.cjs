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
  const egressRequests = [];
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, 'Bearer ' + egressToken);
    let body = '';
    for await (const chunk of request) body += chunk;
    const url = new URL(body);
    assert.equal(url.hostname, fixtureHost);
    egressRequests.push(url.pathname);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(url.pathname === '/robots.txt' ? { status: 404, body: '' }
      : url.pathname === '/members-only' ? { status: 401, body: '' } : {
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
      JWT_SECRET: jwtSecret, LOG_LEVEL: 'info', NODE_ENV: 'development', DEPLOYMENT_MODE: 'HOSTINGER',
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
    // Phase 01: connector-only platforms are refused before anything is stored or charged.
    const social = await call('/jobs', 0, { url: 'https://www.linkedin.com/in/someone', maxPages: 1, requestId: randomUUID() });
    assert.equal(social.status, 422, await social.clone().text());
    const refusal = await social.json();
    assert.equal(refusal.code, 'CONNECTOR_UNAVAILABLE');
    assert.match(refusal.message, /approved connector/);
    assert.deepEqual(refusal.error, { code: 'CONNECTOR_UNAVAILABLE', message: refusal.message }, 'the web client shows error.message');
    assert.equal(refusal.success, false);
    assert.equal((await call('/jobs', 0, { url: `https://${fixtureHost}:25/`, maxPages: 1, requestId: randomUUID() })).status, 400);
    assert.equal((await call('/jobs', 0, { url: `https://${fixtureHost}/`, maxPages: 51, requestId: randomUUID() })).status, 400);
    assert.equal(await access.balance(orgs[0].id), 3);
    assert.equal((await access.current(orgs[0].id, 'scraper.pages.monthly')).used, 2);
    assert.equal(await db.scraperJob.count({ where: { orgId: orgs[0].id } }), 1);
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
    const csv = await (await fetch(local((await (await call(`/jobs/${id}/export/csv`, 0)).json()).data.url))).text();
    assert.deepEqual(csv.split('\r\n'), ['url,title,status', `"https://${fixtureHost}/","Synthetic page","200"`,
      `"https://${fixtureHost}/next","Synthetic page","200"`]);
    const xlsx = Buffer.from(await (await fetch(local((await (await call(`/jobs/${id}/export/xlsx`, 0)).json()).data.url))).arrayBuffer());
    assert.equal(xlsx.subarray(0, 2).toString(), 'PK');
    // Phase 01: 401 on the start page fails the job as AUTHORIZATION_REQUIRED, asked once. Billing
    // is unchanged: units are reserved once at submission (idempotent by requestId), never refunded.
    const protectedInput = { url: `https://${fixtureHost}/members-only`, maxPages: 1, requestId: randomUUID() };
    const protectedStart = await call('/jobs', 0, protectedInput);
    assert.equal(protectedStart.status, 201, await protectedStart.clone().text());
    const protectedId = (await protectedStart.json()).data.id;
    let protectedJob;
    for (let attempt = 0; attempt < 60; attempt++) {
      protectedJob = await db.scraperJob.findUnique({ where: { id: protectedId } });
      if (['complete', 'failed'].includes(protectedJob.status)) break;
      await sleep(125);
    }
    assert.deepEqual([protectedJob.status, protectedJob.errorCode], ['failed', 'AUTHORIZATION_REQUIRED']);
    assert.equal(egressRequests.filter((path) => path === '/members-only').length, 1, 'never retried');
    assert.equal((await call(`/jobs/${protectedId}/export/json`, 0)).status, 404);
    assert.equal((await call('/jobs', 0, protectedInput)).status, 201);
    assert.equal(await access.balance(orgs[0].id), 2, 'charged once, as before Phase 01');
    assert.equal((await access.current(orgs[0].id, 'scraper.pages.monthly')).used, 3);
    // The worker's diagnostics record: engine, plan and outcome, without secrets or page content.
    // Log transports are asynchronous; the format is JSON or pino-pretty depending on NODE_ENV.
    for (let attempt = 0; attempt < 50 && !output.includes('Scraper execution finished'); attempt++) await sleep(100);
    const plain = output.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '');
    const diagnostics = plain.slice(plain.indexOf('Scraper execution finished'), plain.indexOf('Scraper execution finished') + 3000);
    assert.ok(plain.includes('Scraper execution finished'), plain.slice(-2000));
    assert.match(diagnostics, /"?engineId"?:\s*"plan-k-crawler"/);
    assert.match(diagnostics, /"?outcome"?:\s*"success"/);
    assert.match(diagnostics, /"?correlationId"?:\s*"[0-9a-f-]{36}"/);
    for (const secret of [egressToken, jwtSecret, 'Synthetic page', process.env.PLATFORM_STORAGE_TEST_SECRET_KEY].filter(Boolean)) {
      assert.equal(output.includes(secret), false, 'logs must not contain secrets or page content');
    }
  } finally {
    await Promise.all(children.map(stop));
    await new Promise((done) => server.close(done));
    await db.$disconnect();
  }
});
