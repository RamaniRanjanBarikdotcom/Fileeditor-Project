import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
try {
  loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for migration tests.');

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = requireFromApi('@prisma/client');
const prismaBin = fileURLToPath(new URL('../apps/api/node_modules/.bin/prisma', import.meta.url));
const suffix = `${Date.now()}_${process.pid}`;
const freshName = `docconv_migration_fresh_${suffix}`;
const adoptedName = `docconv_migration_adopt_${suffix}`;
const backfillName = `docconv_migration_backfill_${suffix}`;
const schemaPath = 'apps/api/prisma/schema.prisma';
const migrationsPath = join(root, 'apps/api/prisma/migrations');
const accessCoreMigration = '20261213021845_access_control_core';

function databaseUrl(name) {
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  url.searchParams.set('schema', 'public');
  return url.toString();
}

function run(command, args, url, input, env = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...process.env, ...env, DATABASE_URL: url },
    encoding: 'utf8',
    input,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stdout || '');
    process.stderr.write(result.stderr || '');
    throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status}`);
  }
  return result.stdout;
}

const adminUrl = databaseUrl('postgres');
const admin = new PrismaClient({ datasourceUrl: adminUrl });

async function createDatabase(name) {
  await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
}

async function dropDatabase(name) {
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
}

async function assertReady(url) {
  const client = new PrismaClient({ datasourceUrl: url });
  try {
    const familyColumns = await client.$queryRawUnsafe(
      "SELECT count(*)::int AS count FROM information_schema.columns WHERE table_schema='public' AND table_name='refresh_sessions' AND column_name='family_id' AND is_nullable='NO'",
    );
    if (Number(familyColumns[0]?.count) !== 1) {
      throw new Error('refresh_sessions.family_id is missing or nullable');
    }
    const [removed] = await client.$queryRaw`
      SELECT to_regtype('public."PlatformRole"') IS NULL AS "platformRoleRemoved",
             to_regtype('public."OrgRole"') IS NULL AS "orgRoleRemoved",
             to_regclass('public.blog_studio_permissions') IS NULL AS "blogPermissionsRemoved",
             NOT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND (table_name, column_name) IN
                 (('users', 'platform_role'), ('organization_members', 'role'))
             ) AS "roleColumnsRemoved"
    `;
    assert.deepEqual(removed, { platformRoleRemoved: true, orgRoleRemoved: true,
      blogPermissionsRemoved: true, roleColumnsRemoved: true });
    const migrationFailures = await client.$queryRawUnsafe(
      'SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL',
    );
    if (Number(migrationFailures[0]?.count) !== 0) {
      throw new Error('migration history contains unfinished or rolled-back migrations');
    }
  } finally {
    await client.$disconnect();
  }
}

async function checkAuditStorage(url) {
  const client = new PrismaClient({ datasourceUrl: url });
  try {
    const { AuditService } = requireFromApi('./dist/audit/audit.service.js');
    const audit = new AuditService(client);
    const original = await client.auditLog.create({
      data: {
        category: 'ACCESS', action: 'fixture.immutable', organizationId: 'removed-fixture-tenant',
        userId: 'removed-fixture-user', beforeJson: { active: true }, afterJson: { active: false },
      },
    });
    await assert.rejects(client.auditLog.update({
      where: { id: original.id }, data: { action: 'fixture.changed' },
    }), /audit_logs is append-only/);
    await assert.rejects(client.auditLog.delete({ where: { id: original.id } }), /audit_logs is append-only/);

    await assert.rejects(client.$transaction(async (tx) => {
      await audit.record({
        category: 'ACCESS', action: 'fixture.rolled_back', beforeJson: { count: 1 }, afterJson: { count: 2 },
      }, tx);
      assert.equal(await tx.auditLog.count({ where: { action: 'fixture.rolled_back' } }), 1);
      throw new Error('rollback-fixture');
    }), /rollback-fixture/);
    assert.equal(await client.auditLog.count({ where: { action: 'fixture.rolled_back' } }), 0);

    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL app.audit_retention = 'on'`;
      await tx.auditLog.delete({ where: { id: original.id } });
    });
    assert.equal(await client.auditLog.count({ where: { id: original.id } }), 0);
    const other = await client.auditLog.create({ data: { action: 'fixture.protected' } });
    await assert.rejects(client.auditLog.delete({ where: { id: other.id } }), /audit_logs is append-only/);
  } finally {
    await client.$disconnect();
  }
}

async function checkAccessCatalog(client) {
  const { CatalogSyncService } = requireFromApi('./dist/access/catalog-sync.service.js');
  const { TenantAppsService } = requireFromApi('./dist/access/tenant-apps.service.js');
  const { APP_MANIFESTS, MANIFEST_HASH, PERMISSION_KEYS } = requireFromApi('@docconv/app-registry');
  const service = new CatalogSyncService(client, new TenantAppsService());
  const tenant = () => client.organization.findUniqueOrThrow({ where: { id: 'fixture' } });
  const catalogEvents = () => client.auditLog.count({ where: { action: 'ACCESS_CATALOG_SYNCED' } });
  const before = await tenant();

  await Promise.all([service.sync(), service.sync()]);
  assert.equal(await catalogEvents(), 1, 'concurrent boots must write one catalog audit event');
  assert.equal((await tenant()).accessVersion, before.accessVersion + 1);
  assert.equal(await client.accessApp.count({ where: { manifestHash: MANIFEST_HASH } }), APP_MANIFESTS.length);
  assert.equal(await client.permission.count(), PERMISSION_KEYS.length);
  const apps = await client.tenantApp.findMany({
    where: { organizationId: 'fixture' },
    select: { appKey: true, status: true, source: true },
    orderBy: { appKey: 'asc' },
  });
  assert.deepEqual(apps, APP_MANIFESTS.filter((app) => !app.isCore)
    .map((app) => ({ appKey: app.key, status: 'ENABLED', source: 'DEFAULT' }))
    .sort((left, right) => left.appKey.localeCompare(right.appKey)));

  const permissionKey = 'invoice.documents.retired_fixture';
  await client.permission.create({
    data: { key: permissionKey, appKey: 'invoice', scope: 'TENANT', description: 'Retired fixture permission' },
  });
  const customRole = await client.role.create({
    data: {
      organizationId: 'fixture',
      scope: 'TENANT',
      key: 'fixture',
      name: 'Custom fixture role',
      permissions: { create: { permissionKey } },
    },
  });
  await client.tenantApp.update({
    where: { organizationId_appKey: { organizationId: 'fixture', appKey: 'invoice' } },
    data: { status: 'DISABLED', source: 'MANUAL' },
  });
  await client.accessApp.update({ where: { key: 'invoice' }, data: { manifestHash: 'outdated' } });

  await service.sync();
  await service.sync();
  assert.equal(await catalogEvents(), 2);
  assert.equal((await tenant()).accessVersion, before.accessVersion + 2);
  assert.ok((await client.permission.findUniqueOrThrow({ where: { key: permissionKey } })).deprecatedAt);
  assert.equal(await client.rolePermission.count({ where: { roleId: customRole.id, permissionKey } }), 1);
  const invoiceApp = await client.tenantApp.findUniqueOrThrow({
    where: { organizationId_appKey: { organizationId: 'fixture', appKey: 'invoice' } },
  });
  assert.equal(invoiceApp.status, 'DISABLED');
  assert.equal(invoiceApp.source, 'MANUAL');
  const viewer = await client.role.findFirstOrThrow({
    where: { organizationId: null, isSystem: true, scope: 'TENANT', key: 'viewer' },
    include: { permissions: true },
  });
  assert.ok(viewer.permissions.some(({ permissionKey }) => permissionKey === 'invoice.documents.read'));
  assert.ok(viewer.permissions.every(({ permissionKey }) => permissionKey !== 'invoice.documents.void'));
  const support = await client.role.findFirstOrThrow({
    where: { organizationId: null, isSystem: true, scope: 'PLATFORM', key: 'support' },
    include: { permissions: true },
  });
  assert.equal(support.permissions.length, 7);
  assert.ok(support.permissions.every(({ permissionKey }) => permissionKey.endsWith('.read')));
}

async function checkAccessEvaluation(client, url) {
  const { ConfigService } = requireFromApi('@nestjs/config');
  const { AccessService } = requireFromApi('./dist/access/access.service.js');
  const { AccessCacheService } = requireFromApi('./dist/access/access-cache.service.js');
  const { CeilingService } = requireFromApi('./dist/access/ceiling.service.js');
  const { FeatureFlagsService } = requireFromApi('./dist/feature-flags/feature-flags.service.js');
  const { SaasEntitlementsService } = requireFromApi('./dist/saas-plans/saas-entitlements.service.js');
  run('corepack', ['pnpm', '--filter', '@docconv/api', 'exec', 'prisma', 'db', 'seed'], url);
  const config = new ConfigService({ NODE_ENV: 'development', FEATURE_INVOICING: 'true' });
  const cache = new AccessCacheService({ isEnabled: () => false }, config);
  const access = new AccessService(client, new CeilingService(
    new FeatureFlagsService(config), new SaasEntitlementsService(client), config,
  ), cache);
  const denyCode = (code) => (error) => error.getResponse().code === code;

  const superAdmin = await access.resolve('owner', 'fixture');
  const viewer = await access.resolve('viewer', 'fixture');
  assert.equal(access.can('invoice.documents.read', superAdmin), true, 'super admin bypasses a manual tenant disable');
  assert.equal(access.can('invoice.documents.read', viewer), false, 'viewer has no access to disabled app');
  assert.equal(access.reasonFor(viewer, ['invoice.documents.read']), 'APP_DISABLED');
  await client.$transaction([
    client.tenantApp.update({
      where: { organizationId_appKey: { organizationId: 'fixture', appKey: 'invoice' } },
      data: { status: 'ENABLED' },
    }),
    client.organization.update({ where: { id: 'fixture' }, data: { accessVersion: { increment: 1 } } }),
    client.user.update({ where: { id: 'owner' }, data: { isSuperAdmin: false, accessVersion: { increment: 1 } } }),
  ]);
  const [owner, admin, member, updatedViewer] = await Promise.all(
    ['owner', 'admin', 'member', 'viewer'].map((id) => access.resolve(id, 'fixture')),
  );
  assert.equal(access.can('tenant.ownership.transfer', owner), true);
  assert.equal(access.can('tenant.ownership.transfer', admin), false);
  assert.equal(access.can('invoice.documents.void', admin), true);
  assert.equal(access.can('invoice.documents.issue', member), true);
  assert.equal(access.can('invoice.documents.void', member), false);
  assert.equal(access.can('invoice.documents.issue', updatedViewer), false);
  assert.equal(access.can('invoice.documents.read', updatedViewer), true);
  assert.equal(access.can('platform.tenants.read', admin), true);
  assert.equal(access.can('platform.tenants.suspend', admin), false);
  assert.equal(access.can('invoice.purchases.manage', member), false, 'free plan lacks purchasing');
  assert.ok((await access.explain('viewer', 'fixture')).some(({ key, allowed, roleKeys }) =>
    key === 'invoice.documents.read' && allowed && roleKeys.includes('viewer')));

  await client.$transaction([
    client.memberPermissionOverride.createMany({
      data: [
        { membershipId: 'member', permissionKey: 'invoice.documents.issue', effect: 'DENY' },
        { membershipId: 'viewer', permissionKey: 'invoice.documents.issue', effect: 'ALLOW', expiresAt: new Date(0) },
      ],
    }),
    client.organization.update({ where: { id: 'fixture' }, data: { accessVersion: { increment: 1 } } }),
  ]);
  assert.equal(access.can('invoice.documents.issue', await access.resolve('member', 'fixture')), false);
  assert.equal(access.can('invoice.documents.issue', await access.resolve('viewer', 'fixture')), false);
  await client.organizationMember.update({ where: { id: 'member' }, data: { status: 'SUSPENDED' } });
  await assert.rejects(access.resolve('member', 'fixture'), denyCode('MEMBERSHIP_SUSPENDED'));
  await client.organization.update({ where: { id: 'fixture' }, data: { status: 'SUSPENDED' } });
  await assert.rejects(access.resolve('viewer', 'fixture'), denyCode('TENANT_SUSPENDED'));
  assert.equal(access.can('invoice.documents.read', await access.forSystem('fixture')), false);
}

async function checkSuperAdminManagement(client, url) {
  const read = (id) => client.user.findUniqueOrThrow({
    where: { id }, select: { isSuperAdmin: true, accessVersion: true },
  });
  const securityEvents = (id) => client.auditLog.findMany({
    where: { resourceId: id, action: { in: ['access.super_admin.granted', 'access.super_admin.revoked'] } },
    orderBy: { createdAt: 'asc' },
  });
  const before = await read('viewer');
  const command = ['scripts/grant-super-admin.mjs', '--email', 'VIEWER@fixture.invalid'];
  assert.match(run(process.execPath, command, url, 'cancel\n'), /Cancelled/);
  assert.deepEqual(await read('viewer'), before);
  run(process.execPath, command, url, 'GRANT viewer@fixture.invalid\n');
  assert.deepEqual(await read('viewer'), { isSuperAdmin: true, accessVersion: before.accessVersion + 1 });
  run(process.execPath, command, url, 'GRANT viewer@fixture.invalid\n');
  assert.deepEqual(await read('viewer'), { isSuperAdmin: true, accessVersion: before.accessVersion + 1 });
  run(process.execPath, [...command, '--revoke'], url, 'REVOKE viewer@fixture.invalid\n');
  assert.deepEqual(await read('viewer'), { isSuperAdmin: false, accessVersion: before.accessVersion + 2 });
  assert.deepEqual((await securityEvents('viewer')).map(({ action, metadataJson }) => [action, metadataJson.category]), [
    ['access.super_admin.granted', 'SECURITY'],
    ['access.super_admin.revoked', 'SECURITY'],
  ]);

  const seedEnv = {
    NODE_ENV: 'development',
    SEED_ADMIN_EMAIL: 'seed-admin@fixture.invalid',
    SEED_ADMIN_PASSWORD: 'Fixture-seed-admin-only-41!',
  };
  const seedArgs = ['pnpm', '--filter', '@docconv/api', 'exec', 'prisma', 'db', 'seed'];
  run('corepack', seedArgs, url, undefined, seedEnv);
  const seeded = await client.user.findUniqueOrThrow({ where: { email: seedEnv.SEED_ADMIN_EMAIL } });
  assert.equal(seeded.isSuperAdmin, true);
  const membership = await client.organizationMember.findFirstOrThrow({
    where: { userId: seeded.id, organization: { slug: 'internal-platform-admin' } },
    select: { memberRoles: { select: { expiresAt: true, role: { select: { key: true } } } } },
  });
  assert.deepEqual(membership.memberRoles, [{ expiresAt: null, role: { key: 'owner' } }]);
  run('corepack', seedArgs, url, undefined, seedEnv);
  assert.deepEqual(await read(seeded.id), { isSuperAdmin: true, accessVersion: seeded.accessVersion });
  assert.equal((await securityEvents(seeded.id)).length, 1);
}

async function checkAccessBackfill(url) {
  const schemaSnapshot = await mkdtemp(join(tmpdir(), 'access-migration-'));
  const client = new PrismaClient({ datasourceUrl: url });
  try {
    const fixtureSchema = join(schemaSnapshot, 'schema.prisma');
    const fixtureMigrations = join(schemaSnapshot, 'migrations');
    await copyFile(join(root, schemaPath), fixtureSchema);
    await mkdir(fixtureMigrations);
    const migrations = await readdir(migrationsPath, { withFileTypes: true });
    assert.ok(migrations.some((entry) => entry.isDirectory() && entry.name === accessCoreMigration), 'M1 migration is missing');
    for (const item of migrations) {
      if (!item.isDirectory() || item.name >= accessCoreMigration) continue;
      await cp(join(migrationsPath, item.name), join(fixtureMigrations, item.name), { recursive: true });
    }
    run(prismaBin, ['migrate', 'deploy', '--schema', fixtureSchema], url);
    const legacyMembers = [
      ['owner', 'ADMIN', 'OWNER'],
      ['admin', 'SUPPORT', 'ADMIN'],
      ['member', 'CUSTOMER', 'MEMBER'],
      ['viewer', 'CUSTOMER', 'VIEWER'],
    ];
    for (const [id, platformRole] of legacyMembers) {
      await client.$executeRaw`
        INSERT INTO users (id, email, password_hash, platform_role, updated_at)
        VALUES (${id}, ${`${id}@fixture.invalid`}, 'fixture hash', ${platformRole}::"PlatformRole", now())
      `;
    }
    await client.$executeRaw`
      INSERT INTO organizations (id, name, slug, owner_user_id, updated_at)
      VALUES ('fixture', 'Fixture tenant', 'fixture', 'owner', now())
    `;
    for (const [id, , orgRole] of legacyMembers) {
      await client.$executeRaw`
        INSERT INTO organization_members (id, organization_id, user_id, role)
        VALUES (${id}, 'fixture', ${id}, ${orgRole}::"OrgRole")
      `;
    }
    await client.$executeRaw`
      INSERT INTO audit_logs (id, organization_id, user_id, action, metadata_json)
      VALUES ('fixture-shadow-denial', 'fixture', 'member', 'access.denied',
        '{"shadow":true,"method":"GET","path":"/api/v1/fixture","permission":"invoice.documents.issue"}'::jsonb)
    `;
    run(prismaBin, ['migrate', 'deploy', '--schema', schemaPath], url);
    const oldDenial = await client.auditLog.findUniqueOrThrow({ where: { id: 'fixture-shadow-denial' } });
    assert.equal(oldDenial.category, 'DENIED');
    assert.equal(oldDenial.outcome, 'DENIED');
    assert.equal(oldDenial.httpMethod, 'GET');
    assert.equal(oldDenial.path, '/api/v1/fixture');
    assert.equal(oldDenial.permissionKey, 'invoice.documents.issue');
    const templates = await client.$queryRaw`
      SELECT key, scope::text, bundle::text FROM roles
      WHERE organization_id IS NULL AND is_system ORDER BY key
    `;
    assert.deepEqual(templates, [
      { key: 'admin', scope: 'TENANT', bundle: 'ALL_GRANTABLE_IN_CEILING' },
      { key: 'member', scope: 'TENANT', bundle: 'NONE' },
      { key: 'owner', scope: 'TENANT', bundle: 'ALL_IN_CEILING' },
      { key: 'support', scope: 'PLATFORM', bundle: 'NONE' },
      { key: 'viewer', scope: 'TENANT', bundle: 'NONE' },
    ]);
    const superAdmins = await client.$queryRaw`SELECT id FROM users WHERE is_super_admin ORDER BY id`;
    assert.deepEqual(superAdmins, [{ id: 'owner' }]);
    const staff = await client.$queryRaw`
      SELECT assignment.user_id, role.key
      FROM platform_role_assignments assignment JOIN roles role ON role.id = assignment.role_id
      ORDER BY assignment.user_id, role.key
    `;
    assert.deepEqual(staff, [{ user_id: 'admin', key: 'support' }]);
    const grants = await client.$queryRaw`
      SELECT member_role.membership_id, role.key
      FROM member_roles member_role JOIN roles role ON role.id = member_role.role_id
      ORDER BY member_role.membership_id, role.key
    `;
    assert.deepEqual(grants, legacyMembers.map(([id]) => ({ membership_id: id, key: id }))
      .sort((a, b) => a.membership_id.localeCompare(b.membership_id)));
    await client.$executeRaw`
      DO $test$
      DECLARE
        rejected_constraint text;
      BEGIN
        INSERT INTO roles (id, scope, key, name, updated_at)
        VALUES ('duplicate', 'TENANT', 'owner', 'Duplicate owner', now());
        RAISE EXCEPTION 'A duplicate global role key was accepted';
      EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
        IF rejected_constraint IS DISTINCT FROM 'roles_global_key_unique' THEN
          RAISE;
        END IF;
      END
      $test$
    `;
    await checkAccessCatalog(client);
    await checkAccessEvaluation(client, url);
    await checkSuperAdminManagement(client, url);
  } finally {
    await client.$disconnect();
    await rm(schemaSnapshot, { recursive: true, force: true });
  }
}

try {
  await createDatabase(freshName);
  const freshUrl = databaseUrl(freshName);
  run(prismaBin, ['migrate', 'deploy', '--schema', 'apps/api/prisma/schema.prisma'], freshUrl);
  // Run the seed through the workspace package so Prisma launches the
  // configured `ts-node prisma/seed.ts` command from apps/api rather than the
  // repository root.
  run(
    'corepack',
    ['pnpm', '--filter', '@docconv/api', 'exec', 'prisma', 'db', 'seed'],
    freshUrl,
  );
  await assertReady(freshUrl);
  await checkAuditStorage(freshUrl);

  await createDatabase(adoptedName);
  const adoptedUrl = databaseUrl(adoptedName);
  // Reproduce the legacy schema without creating Prisma migration history.
  const legacySchema = run(
    prismaBin,
    ['migrate', 'diff', '--from-empty', '--to-schema-datamodel', schemaPath, '--script'],
    adoptedUrl,
  );
  run(prismaBin, ['db', 'execute', '--stdin', '--schema', schemaPath], adoptedUrl, legacySchema);
  run(process.execPath, ['scripts/adopt-migrations.mjs', '--confirm-backup'], adoptedUrl);
  run(prismaBin, ['migrate', 'deploy', '--schema', 'apps/api/prisma/schema.prisma'], adoptedUrl);
  await assertReady(adoptedUrl);
  await checkAuditStorage(adoptedUrl);
  await createDatabase(backfillName);
  await checkAccessBackfill(databaseUrl(backfillName));
  console.log('Fresh and adopted database migrations, access backfill, catalog sync, access evaluation, super-admin management and audit immutability passed.');
} finally {
  await dropDatabase(freshName).catch(() => undefined);
  await dropDatabase(adoptedName).catch(() => undefined);
  await dropDatabase(backfillName).catch(() => undefined);
  await admin.$disconnect();
}
