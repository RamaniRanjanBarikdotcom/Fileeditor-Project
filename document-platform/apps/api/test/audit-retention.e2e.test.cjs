const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, test } = require('node:test');
const { ConfigService } = require('@nestjs/config');
const { PrismaClient } = require('@prisma/client');
const { AuditRetentionService } = require('../dist/audit/audit-retention.service');

const prisma = new PrismaClient();
const retention = new AuditRetentionService(prisma, new ConfigService());
const day = 86_400_000;
after(() => prisma.$disconnect());

test('audit retention is exclusive, batched and keeps security records longer', async () => {
  const now = new Date();
  const action = `retention-fixture-${randomUUID()}`;
  const rows = Array.from({ length: 5001 }, () => ({ action, category: 'ACTIVITY', createdAt: new Date(now - 366 * day) }));
  rows.push(
    { action, category: 'DENIED', createdAt: new Date(now - 366 * day) },
    { action, category: 'SECURITY', createdAt: new Date(now - 731 * day) },
    { action, category: 'ACCESS', createdAt: new Date(now - 366 * day) },
    { action, category: 'SECURITY', createdAt: now },
    { action, category: 'SYSTEM', createdAt: now },
  );
  await prisma.auditLog.createMany({ data: rows });
  await assert.rejects(prisma.auditLog.deleteMany({ where: { action } }), /append-only/);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('audit-log-retention'))`;
    assert.deepEqual(await retention.run(now), { deleted: 0, batches: 0, skipped: true });
  });
  const result = await retention.run(now);
  assert.ok(result.deleted >= 5003);
  assert.ok(result.batches >= 2);
  assert.equal(result.skipped, false);
  const kept = await prisma.auditLog.findMany({ where: { action }, orderBy: { category: 'asc' }, select: { category: true } });
  assert.deepEqual(kept.map(({ category }) => category).sort(), ['ACCESS', 'SECURITY', 'SYSTEM']);
  assert.equal((await retention.run(now)).deleted, 0);
  await assert.rejects(prisma.auditLog.updateMany({ where: { action }, data: { action: 'changed' } }), /append-only/);
});
