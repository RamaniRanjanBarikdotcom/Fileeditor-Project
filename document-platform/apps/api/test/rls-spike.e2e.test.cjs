const assert = require('node:assert/strict');
const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { after, test } = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { scopedPrisma } = require('../dist/common/scoped-prisma');

const base = new PrismaClient();
const scope = new AsyncLocalStorage();
const tables = ['inv_documents', 'stored_files', 'blog_provider_credentials'];
const role = 'docconv_rls_probe';
after(() => base.$disconnect());

async function tenantFixture(label) {
  const id = randomUUID();
  const user = await base.user.create({ data: { email: `rls-${label}-${id}@fixture.invalid`, passwordHash: 'fixture' } });
  const { id: organizationId } = await base.organization.create({ data: { name: label, slug: `rls-${id}`, ownerUserId: user.id } });
  const business = await base.invBusiness.create({ data: { name: label, organizationId, country: 'US', currency: 'USD', taxRegime: 'GENERIC' } });
  const invoice = { organizationId, businessId: business.id, documentType: 'TAX_INVOICE', issueDate: new Date(), template: 'classic',
    createdByUserId: user.id, currency: 'USD', language: 'en' };
  await base.invDocument.create({ data: invoice });
  await base.storedFile.create({ data: { organizationId, userId: user.id, originalFilename: 'fixture.txt',
    storageKey: `fixture/${id}`, extension: 'txt', mimeType: 'text/plain', sizeBytes: 1n } });
  await base.blogProviderCredential.create({ data: { organizationId, providerType: 'OPENAI', label,
    maskedIdentifier: 'fixture', encryptedCredential: 'fixture' } });
  return { organizationId, invoice };
}

function percentile(samples) {
  return [...samples].sort((a, b) => a - b)[Math.floor(samples.length * 0.95)];
}

test('pilot RLS isolates three real tables through standalone and transactional Prisma flows', async () => {
  const a = await tenantFixture('first');
  const b = await tenantFixture('second');

  await base.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} NOLOGIN NOBYPASSRLS; END IF; END $$`);
  const added = [];
  try {
    for (const table of tables) {
      const [setting] = await base.$queryRaw`SELECT relrowsecurity AS enabled FROM pg_class WHERE oid = ${table}::regclass`;
      assert.equal(setting.enabled, false, 'pilot uses the isolated pre-rollout database');
      await base.$executeRawUnsafe(`GRANT SELECT, INSERT, UPDATE ON ${table} TO ${role}`);
      await base.$executeRawUnsafe(`CREATE POLICY access_spike_isolation ON ${table} TO ${role}
        USING (organization_id = current_setting('app.tenant_id', true) OR current_setting('app.bypass_rls', true) = 'on')
        WITH CHECK (organization_id = current_setting('app.tenant_id', true) OR current_setting('app.bypass_rls', true) = 'on')`);
      added.push(table);
      await base.$executeRawUnsafe(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await base.$executeRawUnsafe(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    const client = scopedPrisma(base, () => scope.getStore() ?? {}, (db) => {
      return db.$queryRawUnsafe(`SELECT set_config('role', '${role}', true)`);
    });
    assert.equal((await client.$queryRaw`SELECT count(*)::int AS count FROM inv_documents`)[0].count, 0);
    await scope.run({ tenantId: a.organizationId }, async () => {
      const [invoices, files, providers] = await Promise.all([
        client.invDocument.findMany(), client.storedFile.findMany(), client.blogProviderCredential.findMany(),
      ]);
      for (const rows of [invoices, files, providers]) assert.deepEqual(rows.map(({ organizationId }) => organizationId), [a.organizationId]);
      await assert.rejects(client.invDocument.create({ data: b.invoice }), /row-level security policy/);
      const batch = await client.$transaction([client.storedFile.count(), client.invDocument.count()]);
      assert.deepEqual(batch, [1, 1]);
      await client.$transaction(async (tx) => {
        assert.equal(await tx.blogProviderCredential.count(), 1);
        assert.equal((await tx.$queryRaw`SELECT current_setting('app.tenant_id') AS tenant`)[0].tenant, a.organizationId);
      });
    });
    await Promise.all(Array.from({ length: 12 }, (_, index) => {
      const fixture = index % 2 ? a : b;
      return scope.run({ tenantId: fixture.organizationId }, async () =>
        assert.deepEqual((await client.storedFile.findMany()).map(({ organizationId }) => organizationId), [fixture.organizationId]));
    }));
    assert.equal(await client.invDocument.count(), 0, 'pooled connections retain no workspace setting');
    await scope.run({ bypass: true }, async () => assert.ok(await client.invDocument.count() >= 2));

    const ordinary = [];
    const isolated = [];
    const query = { where: { organizationId: a.organizationId }, select: { id: true } };
    for (let index = 0; index < 100; index += 1) {
      let at = performance.now();
      await base.invDocument.findMany(query);
      ordinary.push(performance.now() - at);
      at = performance.now();
      const rows = await scope.run({ tenantId: a.organizationId }, async () => await client.invDocument.findMany(query));
      assert.equal(rows.length, 1);
      isolated.push(performance.now() - at);
    }
    const standard = percentile(ordinary);
    const scoped = percentile(isolated);
    console.log(JSON.stringify({ sampleCount: 100, baselineP95Ms: standard, rlsP95Ms: scoped, overheadP95Ms: scoped - standard }));
  } finally {
    for (const table of added.reverse()) {
      await base.$executeRawUnsafe(`DROP POLICY access_spike_isolation ON ${table}`);
      await base.$executeRawUnsafe(`ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY`);
      await base.$executeRawUnsafe(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
      await base.$executeRawUnsafe(`REVOKE SELECT, INSERT, UPDATE ON ${table} FROM ${role}`);
    }
  }
});
