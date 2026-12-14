const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { ConfigService } = require('@nestjs/config');
const { PrismaClient } = require('@prisma/client');
const { AccessService } = require('../dist/access/access.service');
const { AccessCacheService } = require('../dist/access/access-cache.service');
const { CeilingService } = require('../dist/access/ceiling.service');
const { ScheduledAccessService } = require('../dist/access/scheduled-access.service');
const { AuditService } = require('../dist/audit/audit.service');
const { SaasEntitlementsService } = require('../dist/saas-plans/saas-entitlements.service');
const { FeatureFlagsService } = require('../dist/feature-flags/feature-flags.service');
const { InvoicingAutomationService } = require('../dist/invoicing/automation.service');
const { BlogSchedulerService } = require('../dist/blog-studio/blog-scheduler.service');
const { BlogStudioProcessor } = require('../dist/blog-studio/blog-studio.processor');
const { MemoryJobsService } = require('../dist/ai-memory/memory-jobs.service');

const prisma = new PrismaClient();
const config = new ConfigService({ FEATURE_INVOICING: 'true', FEATURE_BLOG_STUDIO: 'true' });
const access = new AccessService(prisma,
  new CeilingService(new FeatureFlagsService(config), new SaasEntitlementsService(prisma), config),
  new AccessCacheService({ isEnabled: () => false }, config));
const notices = [];
const mail = { isConfigured: () => true, sendText: async (recipient) => notices.push(recipient) };
const scheduled = new ScheduledAccessService(access, prisma, new AuditService(prisma), mail);
const missing = new Proxy({}, { get: () => () => assert.fail('A paused job must not reach a provider') });
const api = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.E2E_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
let owner;

async function post(path, body, token) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(api + path, { method: 'POST', headers, body: JSON.stringify(body) });
  const result = await response.json();
  assert.equal(response.status, 201, JSON.stringify(result));
  return result.data;
}

before(async () => {
  const email = `jobs-${randomUUID()}@fixture.invalid`;
  const data = await post('/auth/register', { email, password: 'Local-job-fixture-55!' });
  const claims = JSON.parse(Buffer.from(data.accessToken.split('.')[1], 'base64url'));
  const member = await prisma.organizationMember.findUniqueOrThrow({ where: {
    organizationId_userId: { organizationId: claims.orgId, userId: claims.sub },
  } });
  owner = { email, token: data.accessToken, userId: claims.sub, organizationId: claims.orgId, membershipId: member.id };
});
after(() => prisma.$disconnect());

async function deny(key) {
  await prisma.$transaction([
    prisma.memberPermissionOverride.create({ data: { membershipId: owner.membershipId, permissionKey: key, effect: 'DENY' } }),
    prisma.organization.update({ where: { id: owner.organizationId }, data: { accessVersion: { increment: 1 } } }),
  ]);
}

test('suspended tenants do not claim recurring profiles, and lost issue access pauses them with a durable audit', async () => {
  const organizationId = owner.organizationId;
  const plan = await prisma.saasPlan.findFirstOrThrow({ where: { key: 'pro', product: { slug: 'invoice-studio' } } });
  const now = new Date();
  await prisma.saasSubscription.create({ data: {
    organizationId, productId: plan.productId, planId: plan.id, provider: 'STRIPE',
    providerSubId: `background-${randomUUID()}`, status: 'ACTIVE', currency: 'USD',
    currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 86_400_000),
  } });
  const business = await post('/invoicing/businesses', { name: 'Automation fixture', country: 'US' }, owner.token);
  const date = now.toISOString().slice(0, 10);
  const invoice = await post('/invoicing/documents', {
    businessId: business.id, documentType: 'TAX_INVOICE', issueDate: date, buyer: { name: 'Fixture buyer' },
    lines: [{ description: 'Fixture work', quantity: '1', unitPrice: '10', taxRate: '0', supplyKind: 'SERVICES' }],
  }, owner.token);
  const profile = await post('/invoicing/recurring', {
    sourceDocumentId: invoice.id, frequency: 'MONTHLY', startOn: date, autoIssue: true,
  }, owner.token);
  const automation = new InvoicingAutomationService(prisma, missing, missing, mail, scheduled);
  const run = () => automation.runRecurring(now, { organizationId, profileId: profile.id });
  await prisma.organization.update({ where: { id: organizationId }, data: { status: 'SUSPENDED' } });
  try {
    assert.equal(await run(), 0);
    const waiting = await prisma.invRecurringProfile.findUniqueOrThrow({ where: { id: profile.id } });
    assert.equal(waiting.active, true);
    assert.equal(waiting.runCount, 0);
  } finally {
    await prisma.organization.update({ where: { id: organizationId }, data: { status: 'ACTIVE' } });
  }
  await deny('invoice.documents.issue');
  assert.equal(await run(), 0);
  const paused = await prisma.invRecurringProfile.findUniqueOrThrow({ where: { id: profile.id } });
  assert.equal(paused.active, false);
  assert.equal(paused.lastError, 'CREATOR_LOST_ACCESS');
  const event = await prisma.auditLog.findFirstOrThrow({ where: {
    organizationId, resourceId: profile.id, category: 'DENIED', actorType: 'SYSTEM',
  } });
  assert.equal(event.userId, owner.userId);
  assert.ok(notices.includes(owner.email));
});

test('a blog schedule and an old retry stop when the creator loses generation permission', async () => {
  const { organizationId, userId } = owner;
  const schedule = await prisma.blogSchedule.create({ data: {
    organizationId, createdByUserId: userId, jobType: 'generate', scheduledAt: new Date(),
    inputJson: { topic: 'Fixture topic' },
  } });
  const job = await prisma.blogGenerationJob.create({ data: {
    organizationId, userId, createdAt: new Date(Date.now() - 7_200_000), inputJson: { topic: 'Fixture topic' },
  } });
  await deny('blog.generate');
  const scheduler = new BlogSchedulerService(prisma, missing, missing, missing, scheduled);
  assert.deepEqual(await scheduler.processSchedule(schedule.id, organizationId), { skipped: true, reason: 'CREATOR_LOST_ACCESS' });
  const scheduleAfter = await prisma.blogSchedule.findUniqueOrThrow({ where: { id: schedule.id }, include: { runs: true } });
  assert.equal(scheduleAfter.status, 'FAILED');
  assert.equal(scheduleAfter.runs[0].errorMessage, 'CREATOR_LOST_ACCESS');
  let released = false;
  const processor = new BlogStudioProcessor(prisma, missing, { release: async () => { released = true; } },
    scheduler, missing, missing, missing, scheduled);
  assert.deepEqual(await processor.process({ name: 'generate-blog', data: { jobId: job.id }, attemptsMade: 1 }),
    { skipped: true, reason: 'CREATOR_LOST_ACCESS' });
  assert.equal(released, true);
  assert.equal((await prisma.blogGenerationJob.findUniqueOrThrow({ where: { id: job.id } })).errorCode, 'CREATOR_LOST_ACCESS');
});

test('memory jobs never extract from a conversation after its member leaves', async () => {
  const { organizationId, userId } = owner;
  const project = await prisma.aiProject.create({ data: { organizationId, createdByUserId: userId, name: 'Memory jobs fixture' } });
  const conversation = await prisma.aiConversation.create({
    data: { organizationId, projectId: project.id, userId, title: 'Fixture conversation' },
  });
  const message = await prisma.aiMessage.create({ data: {
    organizationId, conversationId: conversation.id, userId, role: 'USER', content: 'Fixture memory text',
  } });
  await prisma.organizationMember.delete({ where: { id: owner.membershipId } });
  const jobs = new MemoryJobsService(missing, missing, prisma);
  assert.deepEqual(await jobs.maintainConversation({
    conversationId: conversation.id, sourceMessageId: message.id, projectId: project.id,
    organizationId, actorUserId: userId,
  }), { skipped: true, reason: 'creator_lost_access' });
});
