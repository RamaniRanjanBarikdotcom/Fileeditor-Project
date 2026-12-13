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

function run(command, args, url, input) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...process.env, DATABASE_URL: url },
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
    run(prismaBin, ['migrate', 'deploy', '--schema', schemaPath], url);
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
  await createDatabase(backfillName);
  await checkAccessBackfill(databaseUrl(backfillName));
  console.log('Fresh and adopted database migrations and access backfill passed.');
} finally {
  await dropDatabase(freshName).catch(() => undefined);
  await dropDatabase(adoptedName).catch(() => undefined);
  await dropDatabase(backfillName).catch(() => undefined);
  await admin.$disconnect();
}
