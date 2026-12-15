// Plan §§8.3 P3 and 20: is_super_admin is changed only by scripts/grant-super-admin.mjs
// (and the seed), never by API code. This scans the API source for any write.
const assert = require('node:assert/strict');
const { readdirSync, readFileSync, statSync } = require('node:fs');
const { join, relative, resolve } = require('node:path');
const { test } = require('node:test');

const root = resolve(__dirname, '../src');

function sources(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

function superAdminWrites(text) {
  const writes = [];
  // Prisma create/update/upsert payloads: `data: { … isSuperAdmin … }`, nested braces included.
  for (const match of text.matchAll(/\b(?:data|create|update)\s*:\s*\{/g)) {
    let depth = 0;
    let end = match.index + match[0].length - 1;
    for (; end < text.length; end += 1) {
      if (text[end] === '{') depth += 1;
      if (text[end] === '}' && --depth === 0) break;
    }
    if (/isSuperAdmin/.test(text.slice(match.index, end))) writes.push('Prisma payload');
  }
  if (/\b(UPDATE|INSERT\s+INTO)\s+"?users"?[\s\S]{0,200}is_super_admin/i.test(text)) writes.push('raw SQL');
  if (/\bclass\s+\w*Dto\b[^{]*\{[^}]*\bisSuperAdmin\b/.test(text)) writes.push('DTO field');
  return writes;
}

test('the scanner flags each kind of write and ignores reads', () => {
  assert.deepEqual(superAdminWrites(
    'prisma.user.update({ where: { id }, data: { accessVersion: { increment: 1 }, isSuperAdmin: true } })'), ['Prisma payload']);
  assert.deepEqual(superAdminWrites("tx.$executeRaw`UPDATE users SET is_super_admin = true WHERE id = ${id}`"), ['raw SQL']);
  assert.deepEqual(superAdminWrites('export class ProfileDto { @IsBoolean() isSuperAdmin?: boolean; }'), ['DTO field']);
  assert.deepEqual(superAdminWrites(
    'prisma.user.findUnique({ where: { id }, select: { isSuperAdmin: true } }); if (ctx.isSuperAdmin) return;'), []);
});

test('no API source writes isSuperAdmin or is_super_admin', () => {
  const writes = sources(root).flatMap((file) =>
    superAdminWrites(readFileSync(file, 'utf8')).map((kind) => `${relative(root, file)}: ${kind}`));
  assert.deepEqual(writes, []);
});
