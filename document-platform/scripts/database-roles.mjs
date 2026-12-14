import { createRequire } from 'node:module';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

try {
  loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

const requireApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = requireApi('@prisma/client');

const roles = [
  ['docconv_owner', process.env.DATABASE_ROLE_OWNER_URL || process.env.DATABASE_MIGRATION_URL, 'BYPASSRLS'],
  ['docconv_app', process.env.DATABASE_APP_URL || process.env.DATABASE_URL, 'NOBYPASSRLS'],
  ['docconv_worker', process.env.DATABASE_WORKER_URL, 'BYPASSRLS'],
];
const bootstrap = process.env.DATABASE_BOOTSTRAP_URL;
if (!bootstrap || roles.some(([, url]) => !url)) {
  throw new Error('Set DATABASE_BOOTSTRAP_URL, DATABASE_MIGRATION_URL, DATABASE_URL and DATABASE_WORKER_URL.');
}
const root = new URL(bootstrap);
const accounts = roles.map(([name, value, bypass]) => {
  const url = new URL(value);
  if (decodeURIComponent(url.username) !== name || url.pathname !== root.pathname || url.hostname !== root.hostname || url.port !== root.port) {
    throw new Error(`The ${name} URL must use the expected login and the bootstrap server and database.`);
  }
  return { name, password: decodeURIComponent(url.password), bypass };
});

const prisma = new PrismaClient({ datasourceUrl: bootstrap });
try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('database-role-bootstrap'))`;
    for (const { name, password, bypass } of accounts) {
      const [role] = await tx.$queryRaw`SELECT rolname FROM pg_roles WHERE rolname = ${name}`;
      const [sql] = await tx.$queryRaw`SELECT format('%s ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION %s PASSWORD %L',
        ${role ? 'ALTER' : 'CREATE'}::text, ${name}::text, ${bypass}::text, ${password || null}::text) AS statement`;
      await tx.$executeRawUnsafe(sql.statement);
    }

    await tx.$executeRawUnsafe('GRANT USAGE, CREATE ON SCHEMA public TO docconv_owner');
    await tx.$executeRawUnsafe('GRANT USAGE ON SCHEMA public TO docconv_app, docconv_worker');
    const relations = await tx.$queryRaw`SELECT relname, relkind FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'S')`;
    for (const { relname, relkind } of relations) {
      const [sql] = await tx.$queryRaw`SELECT format('ALTER %s public.%I OWNER TO docconv_owner',
        ${relkind === 'S' ? 'SEQUENCE' : 'TABLE'}::text, ${relname}::text) AS statement`;
      await tx.$executeRawUnsafe(sql.statement);
    }
    const enums = await tx.$queryRaw`SELECT typname FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e'`;
    for (const { typname } of enums) {
      const [sql] = await tx.$queryRaw`SELECT format('ALTER TYPE public.%I OWNER TO docconv_owner', ${typname}::text) AS statement`;
      await tx.$executeRawUnsafe(sql.statement);
    }
    await tx.$executeRawUnsafe('ALTER FUNCTION public.audit_logs_append_only() OWNER TO docconv_owner');
    await tx.$executeRawUnsafe('ALTER FUNCTION public.delete_retained_audit_logs(timestamp, timestamp, integer) OWNER TO docconv_owner');
    await tx.$executeRawUnsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO docconv_app');
    await tx.$executeRawUnsafe('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO docconv_app');
    await tx.$executeRawUnsafe('REVOKE ALL ON public."_prisma_migrations" FROM docconv_app, docconv_worker');
    await tx.$executeRawUnsafe('REVOKE UPDATE, DELETE ON public.audit_logs FROM docconv_app');
    await tx.$executeRawUnsafe('GRANT EXECUTE ON FUNCTION public.delete_retained_audit_logs(timestamp, timestamp, integer) TO docconv_app');
    await tx.$executeRawUnsafe('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM docconv_worker');
    await tx.$executeRawUnsafe('GRANT SELECT ON public.organizations TO docconv_worker');
    await tx.$executeRawUnsafe('GRANT SELECT, INSERT, UPDATE ON public.conversion_jobs, public.conversion_events, public.stored_files, public.quota_reservations, public.usage_records TO docconv_worker');
    await tx.$executeRawUnsafe('ALTER DEFAULT PRIVILEGES FOR ROLE docconv_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO docconv_app');
    await tx.$executeRawUnsafe('ALTER DEFAULT PRIVILEGES FOR ROLE docconv_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO docconv_app');
  }, { timeout: 60_000 });
  console.log('Provisioned database owner, application and worker permissions.');
} catch {
  throw new Error('Database role bootstrap failed. Check the server, login privileges and migrations.');
} finally {
  await prisma.$disconnect();
}
