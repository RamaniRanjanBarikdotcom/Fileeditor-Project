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
const PRODUCT_PAGE = '<!doctype html><html><head><title>Fixture kettle</title>'
  + '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Fixture kettle","sku":"FK-1",'
  + '"offers":{"@type":"Offer","price":"20.00","priceCurrency":"EUR"}}</script>'
  + '<script>track("fixture-tracking-code");</script></head>'
  + '<body><main><h1>Fixture kettle</h1><span class="price">=1+1</span><span class="sku">FK-1</span></main></body></html>';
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
    // Phase 02: the HTTP acquisition engine speaks egress v2 (JSON in, raw bytes out).
    if ((request.headers['content-type'] ?? '').startsWith('application/json')) {
      const { url: target, maxBytes } = JSON.parse(body);
      const url = new URL(target);
      assert.equal(url.hostname, fixtureHost);
      assert.ok(Number.isSafeInteger(maxBytes) && maxBytes <= 2 * 1024 * 1024);
      egressRequests.push('v2:' + url.pathname);
      const html = url.pathname === '/robots.txt' ? '' : PRODUCT_PAGE;
      const bytes = Buffer.from(html);
      response.setHeader('content-type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/robots.txt' ? { status: 404, bodyBase64: '', byteLength: 0, headers: {} }
        : url.pathname === '/challenge' ? { status: 200, bodyBase64: bytes.toString('base64'), byteLength: bytes.length, headers: { 'content-type': 'text/html' }, challenge: true }
        : { status: 200, bodyBase64: bytes.toString('base64'), byteLength: bytes.length, headers: { 'content-type': 'text/html; charset=utf-8' } }));
    }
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
      // Each egress request reserves its full byte cap first: 512 KiB per crawl request, and for an
      // extract job 512 KiB (robots.txt) + 2 MiB (page). Phase 01 uses ~2.6 MB, Phase 02 ~5.3 MB.
      SCRAPER_ORG_MONTHLY_BANDWIDTH_BYTES: '10000000',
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
    // Phase 02: a one-page extract job through the HTTP acquisition engine and both extractors.
    const waitFor = async (jobId) => {
      let row;
      for (let attempt = 0; attempt < 80; attempt++) {
        row = await db.scraperJob.findUnique({ where: { id: jobId } });
        if (['complete', 'failed'].includes(row.status)) break;
        await sleep(125);
      }
      return row;
    };
    // The shape the web client sends (page.tsx fieldDefinition).
    const css = (key, selector, extra = {}) => ({ key, type: 'string', required: false, source: { kind: 'css', selector, extract: 'text' }, ...extra });
    const fields = [css('sku', '.sku'), css('price', '.price'), css('colour', '.colour', { required: true })];
    const extractInput = { url: `https://${fixtureHost}/kettle`, maxPages: 1, mode: 'extract', requestId: randomUUID(), extraction: { fields } };
    // More allowance for the Phase 02 jobs (Phase 01 used 3 of 5 pages and credits).
    await access.setOverride({ orgId: orgs[0].id, entitlementKey: 'scraper.pages.monthly', value: 20, reason: 'Local fixture' });
    await access.changeCredits(orgs[0].id, 10, 'Local fixture', randomUUID());
    const balanceBefore = await access.balance(orgs[0].id);
    for (const [body, why] of [
      [{ ...extractInput, requestId: randomUUID(), maxPages: 2 }, 'extract reads one page'],
      [{ ...extractInput, requestId: randomUUID(), mode: 'crawl' }, 'extraction options belong to extract jobs'],
      [{ ...extractInput, requestId: randomUUID(), extraction: { fields: [{ key: 'x', type: 'string', source: { kind: 'css', selector: 'p', extract: 'script' } }] } }, 'no executable modes'],
      [{ ...extractInput, requestId: randomUUID(), extraction: { template: '{{x}}' } }, 'unknown options are refused'],
      [{ ...extractInput, requestId: randomUUID(), mode: 'render' }, 'unknown mode'],
    ]) assert.equal((await call('/jobs', 0, body)).status, 400, why);
    assert.equal(await access.balance(orgs[0].id), balanceBefore, 'refused requests are not charged');
    const extractStart = await call('/jobs', 0, extractInput);
    assert.equal(extractStart.status, 201, await extractStart.clone().text());
    const extractId = (await extractStart.json()).data.id;
    assert.equal((await call('/jobs', 0, { ...extractInput, extraction: { fields: fields.slice(0, 1) } })).status, 409, 'a reused request ID must match its job');
    assert.equal(await access.balance(orgs[0].id), balanceBefore - 1, 'one page, one credit');
    const extracted = await waitFor(extractId);
    assert.deepEqual([extracted.status, extracted.mode, extracted.outcome, extracted.pageCount, extracted.errorCode], ['complete', 'extract', 'partial', 1, null], output.slice(-2000));
    assert.deepEqual(egressRequests.filter((path) => path.startsWith('v2:')), ['v2:/robots.txt', 'v2:/kettle']);
    assert.equal((await call(`/jobs/${extractId}/result`, 1)).status, 404, 'another workspace cannot read the result');
    assert.equal((await call(`/jobs/${id}/result`, 0)).status, 404, 'crawl jobs have no extraction result');
    const view = (await (await call(`/jobs/${extractId}/result`, 0)).json()).data;
    assert.equal(view.job.outcome, 'partial');
    const custom = view.result.records.find((record) => record.group === 'custom');
    assert.equal(custom.fields.sku.value, 'FK-1');
    assert.equal(custom.fields.colour.status, 'missing');
    assert.ok(view.result.records.some((record) => record.group === 'product' && record.fields.name.value === 'Fixture kettle'));
    assert.ok(view.result.evidence.every((item) => item.artifactRef.startsWith('artifact:') && item.contentHash.startsWith('sha256:')));
    const extractCsv = await (await fetch(local((await (await call(`/jobs/${extractId}/export/csv`, 0)).json()).data.url))).text();
    assert.match(extractCsv, /"'=1\+1"/, 'formula text is neutralised in CSV');
    const extractXlsx = Buffer.from(await (await fetch(local((await (await call(`/jobs/${extractId}/export/xlsx`, 0)).json()).data.url))).arrayBuffer());
    assert.equal(extractXlsx.subarray(0, 2).toString(), 'PK');
    const listed = (await (await call('/jobs', 0)).json()).data.find((row) => row.id === extractId);
    assert.equal(listed.requestJson, undefined, 'the stored request is not listed');
    // A 200 challenge page is restricted, never extracted.
    const challenged = await waitFor((await (await call('/jobs', 0, { ...extractInput, url: `https://${fixtureHost}/challenge`, requestId: randomUUID() })).json()).data.id);
    assert.deepEqual([challenged.status, challenged.errorCode], ['failed', 'BOT_CHALLENGE']);
    // Retention: once expired, the sweep deletes the stored objects and marks the job purged.
    const prefix = `scraper/${orgs[0].id}/${extractId}/`;
    assert.ok((await storage.list('outputs', prefix, 100)).length >= 4, 'result, artifact and three exports were stored');
    // The stored artifact is the minimized copy (SD-043): the source's identity for the evidence, the copy's own beside it.
    const storedCopy = JSON.parse((await storage.downloadBuffer('outputs', `${prefix}artifact.json`)).toString('utf8'));
    assert.ok(view.result.evidence.some((item) => item.contentHash === storedCopy.contentHash), 'evidence cites the acquired source');
    assert.match(storedCopy.stored.contentHash, /^sha256:/);
    assert.notEqual(storedCopy.stored.contentHash, storedCopy.contentHash);
    assert.doesNotMatch(storedCopy.content, /fixture-tracking-code/, 'no script code is stored');
    assert.match(storedCopy.content, /"sku":"FK-1"/, 'structured data is kept');
    for (const format of ['png', 'screenshot', 'artifact', 'artifact-1', 'result']) {
      assert.equal((await call(`/jobs/${extractId}/export/${format}`, 0)).status, 404, `no ${format} through the export endpoint`);
    }
    assert.doesNotMatch(JSON.stringify(view), /fixture-tracking-code/, 'the result endpoint carries no artifact content');
    assert.ok((view.result.artifacts ?? []).every((artifact) => !('content' in artifact)), 'artifact summaries only');
    // A completed crawl job whose exports expired: downloads already refuse it; the sweep now deletes its objects too.
    const expiredCrawl = await waitFor((await (await call('/jobs', 0, { url: `https://${fixtureHost}/`, maxPages: 1, requestId: randomUUID() })).json()).data.id);
    assert.equal(expiredCrawl.status, 'complete');
    const crawlPrefix = `scraper/${orgs[0].id}/${expiredCrawl.id}/`;
    assert.equal((await storage.list('outputs', crawlPrefix, 100)).length, 3);
    await db.scraperJob.update({ where: { id: expiredCrawl.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await call(`/jobs/${expiredCrawl.id}/export/csv`, 0)).status, 404, 'an expired crawl export is refused');
    await db.scraperJob.update({ where: { id: extractId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    let purged;
    for (let attempt = 0; attempt < 90 && !purged?.purgedAt; attempt++) {
      await sleep(500);
      purged = await db.scraperJob.findUnique({ where: { id: extractId } });
    }
    assert.ok(purged.purgedAt, 'the retention sweep ran');
    // The sweep deletes the objects first and sets purged_at only after the prefix is confirmed empty,
    // so wait for purged_at (the final state), then check that nothing is left.
    let crawlPurged;
    for (let attempt = 0; attempt < 60 && !crawlPurged?.purgedAt; attempt++) {
      if (attempt) await sleep(500);
      crawlPurged = await db.scraperJob.findUnique({ where: { id: expiredCrawl.id } });
    }
    assert.ok(crawlPurged.purgedAt, 'the expired crawl job is marked purged');
    assert.deepEqual(await storage.list('outputs', crawlPrefix, 100), [], 'expired crawl exports are deleted (SD-032)');
    assert.deepEqual(await storage.list('outputs', prefix, 100), []);
    // The same sweep left the unexpired crawl job and its exports alone.
    const activeCrawl = await db.scraperJob.findUnique({ where: { id } });
    assert.equal(activeCrawl.purgedAt, null);
    assert.equal((await storage.list('outputs', `scraper/${orgs[0].id}/${id}/`, 100)).length, 3, 'crawl exports still stored');
    assert.equal((await call(`/jobs/${id}/export/json`, 0)).status, 200);
    assert.equal((await call(`/jobs/${extractId}/result`, 0)).status, 404);
    assert.equal((await call(`/jobs/${extractId}/export/json`, 0)).status, 404);
    for (const secret of ['FK-1', 'Fixture kettle']) assert.equal(output.includes(secret), false, 'logs carry no page content');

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
