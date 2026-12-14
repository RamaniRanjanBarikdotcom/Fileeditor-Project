const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { PrismaService } = require('../dist/common/prisma.service');
const { RequestContext } = require('../dist/access/request-context');

assert.equal(process.env.RLS_ENABLED, 'true', 'this suite validates the enforced RLS configuration');
assert.ok(process.env.DATABASE_MIGRATION_URL, 'owner credentials are required for fixture setup');
const app = new PrismaService();
const owner = new PrismaClient({ datasourceUrl: process.env.DATABASE_MIGRATION_URL });
after(() => Promise.all([app.$disconnect(), owner.$disconnect()]));

test('deployment application role has no bypass and cannot modify audit history', async () => {
  const [identity] = await app.$queryRaw`
    SELECT current_user AS "name", rolbypassrls AS "bypass", rolsuper AS "superuser"
    FROM pg_roles WHERE rolname = current_user
  `;
  assert.deepEqual(identity, { name: 'docconv_app', bypass: false, superuser: false });
  const [audit] = await app.$queryRaw`SELECT
    has_table_privilege(current_user, 'audit_logs', 'SELECT') AS "canRead",
    has_table_privilege(current_user, 'audit_logs', 'INSERT') AS "canInsert",
    has_table_privilege(current_user, 'audit_logs', 'UPDATE') AS "canChange",
    has_table_privilege(current_user, 'audit_logs', 'DELETE') AS "canDelete"`;
  assert.deepEqual(audit, { canRead: true, canInsert: true, canChange: false, canDelete: false });
  await assert.rejects(app.auditLog.deleteMany({ where: { id: 'absent-fixture-audit' } }), /permission denied/);
  await assert.rejects(app.$queryRaw`SELECT public.delete_retained_audit_logs(now()::timestamp, now()::timestamp, 1)`,
    /invalid audit retention cutoff/);
});

test('all organization-id tables are forced and a context-free invoice query sees zero rows', async () => {
  const tables = await owner.$queryRaw`
    SELECT c.table_name AS "tableName", tbl.relrowsecurity AS "enabled", tbl.relforcerowsecurity AS "forced"
    FROM information_schema.columns c JOIN pg_class tbl ON tbl.relname = c.table_name
    JOIN pg_namespace n ON n.oid = tbl.relnamespace AND n.nspname = c.table_schema
    WHERE c.table_schema = 'public' AND c.column_name = 'organization_id'
    ORDER BY c.table_name
  `;
  assert.ok(tables.length >= 50);
  assert.deepEqual(tables.filter(({ tableName, enabled, forced }) => (tableName === 'audit_logs' ? enabled : !enabled || !forced)), []);
  const invoice = await owner.invDocument.findFirstOrThrow({ select: { id: true, organizationId: true } });
  assert.deepEqual(await app.$queryRaw`SELECT id FROM inv_documents LIMIT 1`, []);
  const matching = await RequestContext.runWithDatabaseScope({ tenantId: invoice.organizationId }, () =>
    app.invDocument.findUnique({ where: { id: invoice.id }, select: { id: true } }));
  assert.equal(matching?.id, invoice.id);
  const missing = await RequestContext.runWithDatabaseScope({ tenantId: 'different-fixture' }, () =>
    app.invDocument.findUnique({ where: { id: invoice.id }, select: { id: true } }));
  assert.equal(missing, null);
  const template = await owner.role.findFirstOrThrow({ where: { key: 'owner', isSystem: true } });
  const globalRole = await RequestContext.runWithDatabaseScope({ tenantId: invoice.organizationId }, () =>
    app.role.findUnique({ where: { id: template.id }, select: { id: true } }));
  assert.equal(globalRole?.id, template.id);
  const removed = await RequestContext.runWithDatabaseScope({ tenantId: invoice.organizationId }, () =>
    app.role.deleteMany({ where: { id: template.id } }));
  assert.equal(removed.count, 0);
});
