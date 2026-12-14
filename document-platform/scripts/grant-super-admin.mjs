#!/usr/bin/env node

import { createRequire } from 'node:module';
import { loadEnvFile } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const usage = 'Usage: node scripts/grant-super-admin.mjs --email <email> [--revoke]';

async function main() {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, revoke: { type: 'boolean' }, help: { type: 'boolean' } },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const email = values.email?.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^@\s]+@[^@\s]+$/.test(email)) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }

  try {
    loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is required.');
    process.exitCode = 2;
    return;
  }

  const enabled = !values.revoke;
  const confirmation = `${enabled ? 'GRANT' : 'REVOKE'} ${email}`;
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const reply = await prompt.question(`Type ${confirmation} to confirm: `);
    if (reply.trim() !== confirmation) {
      console.log('Cancelled.');
      return;
    }
  } finally {
    prompt.close();
  }

  const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
  const { PrismaClient } = requireFromApi('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { email }, select: { id: true } });
      if (!user) return 'missing';

      const updated = await tx.user.updateMany({
        where: { id: user.id, isSuperAdmin: !enabled },
        data: { isSuperAdmin: enabled, accessVersion: { increment: 1 } },
      });
      if (!updated.count) return 'unchanged';

      await tx.auditLog.create({
        data: {
          userId: user.id,
          category: 'SECURITY', actorType: 'SYSTEM',
          beforeJson: { isSuperAdmin: !enabled }, afterJson: { isSuperAdmin: enabled },
          action: enabled ? 'access.super_admin.granted' : 'access.super_admin.revoked',
          resourceType: 'User',
          resourceId: user.id,
          metadataJson: { category: 'SECURITY', actorType: 'SYSTEM', source: 'cli', before: !enabled, after: enabled },
        },
      });
      return 'updated';
    });
    if (outcome === 'missing') {
      console.error('No user matches that email address.');
      process.exitCode = 1;
    } else {
      console.log(outcome === 'updated' ? 'Super-admin status updated.' : 'Super-admin status already matches.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  if (error?.code?.startsWith('ERR_PARSE_ARGS')) console.error(usage);
  else console.error('Unable to update super-admin status. Check the database connection and permissions.');
  process.exitCode = 1;
});
