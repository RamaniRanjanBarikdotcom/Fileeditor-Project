const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { after, test } = require('node:test');
const { PrismaClient } = require('@prisma/client');

const apiUrl = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.E2E_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
const prisma = new PrismaClient();

after(() => prisma.$disconnect());

async function request(path, body, token) {
  const requestId = randomUUID();
  const headers = { Origin: origin, 'X-Request-Id': requestId };
  if (token) headers.Authorization = `Bearer ${token}`;
  const options = { headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(`${apiUrl}${path}`, options);
  assert.equal(response.headers.get('x-request-id'), requestId);
  return { response, requestId };
}

async function audit(requestId, action) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const row = await prisma.auditLog.findFirst({ where: { requestId, action } });
    if (row) return row;
    await delay(100);
  }
  assert.fail(`Missing audit event ${action}`);
}

test('authentication writes synchronous security audits and buffers route denials', async () => {
  const account = { email: `audit-${randomUUID()}@fixture.invalid`, password: 'Audit-fixture-54!' };
  assert.equal((await request('/auth/register', account)).response.status, 201);

  const wrong = await request('/auth/login', { ...account, password: 'Wrong-fixture-23!' });
  assert.equal(wrong.response.status, 401);
  const denied = await prisma.auditLog.findFirstOrThrow({ where: {
    requestId: wrong.requestId, action: 'auth.login.failed',
  } });
  assert.equal(denied.category, 'SECURITY');
  assert.equal(denied.outcome, 'DENIED');

  const login = await request('/auth/login', account);
  assert.equal(login.response.status, 200);
  const allowed = await prisma.auditLog.findFirstOrThrow({ where: {
    requestId: login.requestId, action: 'auth.login.succeeded',
  } });
  assert.equal(allowed.category, 'SECURITY');
  assert.equal(allowed.outcome, 'ALLOWED');
  assert.equal(allowed.userId, denied.userId);
  assert.ok(allowed.organizationId);
  assert.doesNotMatch(JSON.stringify([denied, allowed]), /Audit-fixture|Wrong-fixture|@fixture\.invalid/);

  const missing = await request('/me/access');
  assert.equal(missing.response.status, 401);
  const route = await audit(missing.requestId, 'access.denied');
  assert.equal(route.category, 'DENIED');
  assert.equal(route.outcome, 'DENIED');
  assert.equal(route.path, '/api/v1/me/access');
  assert.equal(route.httpMethod, 'GET');
  assert.equal(route.statusCode, 401);
});
