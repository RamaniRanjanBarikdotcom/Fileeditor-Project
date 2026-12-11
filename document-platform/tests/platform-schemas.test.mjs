import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const prisma = read('../apps/api/prisma/schema.prisma');
const inventory = read('../docs/CURRENT-STATE.md').split('## Prisma models')[1].split('## Queues')[0];
const legacy = [...inventory.matchAll(/^\| `(\w+)` \| `(\w+)` \|/gm)];
const schemas = ['platform', 'docs', 'blog', 'invoice', 'memory', 'scraper', 'commerce'];

test('legacy Prisma models stay in public and have a reviewed relocation map', () => {
  assert.equal(legacy.length, 78);
  const plan = read('../docs/SCHEMA-MIGRATION-PLAN.md');
  for (const [, model, table] of legacy) {
    const definition = prisma.match(new RegExp(`^model ${model} \\{([\\s\\S]*?)^\\}`, 'm'))?.[1] ?? '';
    assert.match(definition, /@@schema\("public"\)/, model);
    assert.ok(definition.includes(`@@map("${table}")`), model);
    assert.ok(plan.includes(`| \`public.${table}\` | `), table);
  }
});

test('C1 migration creates namespaces with no changes to existing objects', () => {
  const migration = read('../apps/api/prisma/migrations/20261212000000_platform_schemas/migration.sql');
  const statements = migration.split('\n').filter((line) => line && !line.startsWith('--'));
  assert.deepEqual(statements, schemas.map((schema) => `CREATE SCHEMA IF NOT EXISTS "${schema}";`));
  assert.match(prisma, /schemas\s*=\s*\["public", "platform", "docs", "blog", "invoice", "memory", "scraper", "commerce"\]/);
});
