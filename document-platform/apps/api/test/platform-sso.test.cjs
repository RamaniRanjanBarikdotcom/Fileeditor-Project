require('reflect-metadata');
const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const cookieParser = require('cookie-parser');
const { Test } = require('@nestjs/testing');
const { StorageClient } = require('@docconv/storage');

test('a shared login reaches Docs and Invoicing and rotated refresh tokens detect reuse', async (t) => {
  t.mock.method(StorageClient.prototype, 'ensureAllBuckets', async () => undefined);
  Object.assign(process.env, {
    NODE_ENV: 'test',
    FEATURE_DOCS: 'true',
    FEATURE_INVOICING: 'true',
    FEATURE_INVENTORY: 'false',
    FEATURE_BLOG_STUDIO: 'false',
    MEMORY_ENABLED: 'false',
    REDIS_ENABLED: 'false',
    FEATURE_PLATFORM_SSO: 'true',
    AUTH_COOKIE_DOMAIN: '.platform.test',
    COOKIE_SECURE: 'false',
    JWT_SECRET: 'fixture-jwt-signing-key',
  });
  const { AppModule } = require('../dist/app.module');
  const { PrismaService } = require('../dist/common/prisma.service');
  const { RedisService } = require('../dist/common/redis.service');
  const user = {
    id: 'user-sso', email: 'sso@example.test', status: 'ACTIVE', platformRole: 'CUSTOMER',
    passwordHash: await bcrypt.hash('synthetic-password', 4),
    memberships: [{ organizationId: 'org-sso', role: 'OWNER' }],
  };
  const sessions = new Map();
  const seen = new Set();
  const prisma = {
    user: { findUnique: async () => user },
    refreshSession: {
      create: async ({ data }) => sessions.set(data.tokenHash, { ...data, id: data.tokenHash, user }),
      findUnique: async ({ where }) => sessions.get(where.tokenHash),
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const entry of sessions.values()) {
          if (!entry.revokedAt && (!where.id || where.id === entry.id) &&
              (!where.familyId || where.familyId === entry.familyId)) {
            entry.revokedAt = data.revokedAt;
            count++;
          }
        }
        return { count };
      },
    },
    $transaction: async (operation) => operation(prisma),
    storedFile: { findMany: async () => [] },
    conversionJob: {
      updateManyAndReturn: async () => [],
      findMany: async ({ where }) => {
        assert.deepEqual(where, { organizationId: 'org-sso', userId: 'user-sso' });
        seen.add('docs');
        return [];
      },
      count: async () => 0,
    },
    invBusiness: {
      findMany: async ({ where }) => {
        assert.equal(where.organizationId, 'org-sso');
        seen.add('invoice');
        return [];
      },
    },
  };
  const testModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService).useValue(prisma)
    .overrideProvider(RedisService).useValue({ isEnabled: () => false, get: async () => null, del: async () => undefined })
    .compile();
  const app = testModule.createNestApplication({ logger: false });
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());

  try {
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
    const call = (host, path, options = {}) => fetch(base + path, {
      ...options, headers: { host, ...options.headers },
    });
    const login = await call('auth.platform.test', '/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: 'synthetic-password' }),
    });
    assert.equal(login.status, 200);
    const loginCookie = login.headers.getSetCookie().find((cookie) => cookie.includes('Domain='));
    for (const part of ['Domain=.platform.test', 'Path=/api/v1/auth', 'Secure', 'HttpOnly', 'SameSite=Lax']) {
      assert.ok(loginCookie?.includes(part), part);
    }
    const { data } = await login.json();
    const headers = { authorization: `Bearer ${data.accessToken}` };
    assert.equal((await call('docs.platform.test', '/conversions', { headers })).status, 200);
    assert.equal((await call('invoice.platform.test', '/invoicing/businesses', { headers })).status, 200);
    assert.deepEqual([...seen], ['docs', 'invoice']);

    const refresh = (cookie) => call('invoice.platform.test', '/auth/refresh', {
      method: 'POST', headers: { cookie: cookie.split(';')[0] },
    });
    const rotated = await refresh(loginCookie);
    assert.equal(rotated.status, 200);
    const nextCookie = rotated.headers.getSetCookie().find((cookie) => cookie.includes('Domain='));
    assert.ok(nextCookie?.includes('Domain=.platform.test'));
    assert.notEqual(nextCookie.split(';')[0], loginCookie.split(';')[0]);
    assert.equal((await refresh(loginCookie)).status, 401);
    assert.equal((await refresh(nextCookie)).status, 401);
  } finally {
    await app.close();
  }
});

test('shared cookie scope is opt-in and requires a valid parent domain', () => {
  const { refreshCookieOptions } = require('../dist/core/auth/auth.controller');
  assert.equal(refreshCookieOptions({ AUTH_COOKIE_DOMAIN: '.platform.test' }).domain, undefined);
  assert.equal(refreshCookieOptions({ FEATURE_PLATFORM_SSO: 'true' }).domain, '.apptoolkitlab.com');
  assert.throws(() => refreshCookieOptions({
    FEATURE_PLATFORM_SSO: 'true', AUTH_COOKIE_DOMAIN: 'https://platform.test/path',
  }), /parent DNS domain/);
});
