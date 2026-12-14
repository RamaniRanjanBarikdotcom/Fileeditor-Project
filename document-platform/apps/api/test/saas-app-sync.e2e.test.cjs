const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test, after } = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { ConfigService } = require('@nestjs/config');
const { SaasSubscriptionsService } = require('../dist/payments/saas-subscriptions.service');
const { TenantAppsService } = require('../dist/access/tenant-apps.service');
const { AuditService } = require('../dist/audit/audit.service');
const { TenantProvisioningService } = require('../dist/tenancy/tenant-provisioning.service');

const prisma = new PrismaClient();
const audit = new AuditService(prisma);
const apps = new TenantAppsService(audit);
const provisioning = new TenantProvisioningService(apps, audit);
const billing = new SaasSubscriptionsService(prisma, {}, {}, new ConfigService(), {}, apps);
after(() => prisma.$disconnect());

test('paid lifecycle events respect manual app decisions and restore free app defaults', async () => {
  const owner = await prisma.user.create({ data: { email: `plan-${randomUUID()}@fixture.invalid`, passwordHash: 'fixture' } });
  const { organization } = await prisma.$transaction((tx) => provisioning.provision(tx, { name: 'Plan sync fixture', ownerUserId: owner.id }));
  const organizationId = organization.id;
  const invoice = await prisma.product.findUniqueOrThrow({ where: { slug: 'invoice-studio' }, include: { saasPlans: true } });
  const paid = invoice.saasPlans.find(({ isFree }) => !isFree);
  const read = (appKey) => prisma.tenantApp.findUniqueOrThrow({ where: { organizationId_appKey: { organizationId, appKey } } });
  const inventory = await read('inventory');
  await prisma.tenantApp.update({ where: { id: inventory.id }, data: { status: 'DISABLED', source: 'MANUAL' } });
  const end = new Date(Date.now() + 86_400_000);
  const fixture = { organizationId, productId: invoice.id, provider: 'STRIPE', providerSubId: `fixture-${randomUUID()}`,
    currency: 'USD', status: 'ACTIVE', currentPeriodStart: new Date(), currentPeriodEnd: end,
    eventType: 'customer.subscription.updated', planId: paid.id };
  const activated = await billing.syncProviderSubscription(fixture);
  assert.equal((await read('invoice')).source, 'PLAN');
  assert.equal((await read('invoice')).saasSubscriptionId, activated.id);
  assert.equal((await read('inventory')).status, 'DISABLED');

  await billing.syncProviderSubscription({ ...fixture, status: 'PAST_DUE' });
  assert.equal((await read('invoice')).source, 'PLAN');
  const result = await prisma.$transaction(async (tx) => apps.syncExpiredPlans(tx, new Date(end.valueOf() + 1), 250));
  assert.ok(result > 0);
  assert.equal((await read('invoice')).status, 'ENABLED');
  assert.equal((await read('invoice')).source, 'DEFAULT');
  assert.equal((await read('inventory')).source, 'MANUAL');
  const events = await prisma.auditLog.findMany({ where: { organizationId, action: 'tenant.app.synced_from_plan' } });
  assert.equal(events.length, 2);
  assert.ok(events.every(({ category, beforeJson, afterJson }) => category === 'ACCESS' && beforeJson && afterJson));
  assert.ok((await prisma.organization.findUniqueOrThrow({ where: { id: organizationId } })).accessVersion > organization.accessVersion);
});

test('cancellation disables a paid-only app and keeps a manual enablement', async () => {
  const owner = await prisma.user.create({ data: { email: `plan-${randomUUID()}@fixture.invalid`, passwordHash: 'fixture' } });
  const { organization } = await prisma.$transaction((tx) => provisioning.provision(tx, { name: 'Paid-only fixture', ownerUserId: owner.id }));
  const organizationId = organization.id;
  const blog = await prisma.product.findUniqueOrThrow({ where: { slug: 'blog-studio-addon' } });
  const fixture = { organizationId, productId: blog.id, provider: 'RAZORPAY', providerSubId: `fixture-${randomUUID()}`,
    currency: 'INR', status: 'ACTIVE', currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 86_400_000),
    eventType: 'subscription.activated' };
  const app = await billing.syncProviderSubscription(fixture);
  const where = { organizationId_appKey: { organizationId, appKey: 'blog' } };
  assert.equal((await prisma.tenantApp.findUniqueOrThrow({ where })).saasSubscriptionId, app.id);
  await billing.syncProviderSubscription({ ...fixture, status: 'CANCELED', eventType: 'subscription.cancelled' });
  assert.equal((await prisma.tenantApp.findUniqueOrThrow({ where })).status, 'DISABLED');

  await prisma.tenantApp.update({ where, data: { source: 'MANUAL', status: 'ENABLED', saasSubscriptionId: null } });
  const other = { ...fixture, providerSubId: `fixture-${randomUUID()}` };
  await billing.syncProviderSubscription(other);
  await billing.syncProviderSubscription({ ...other, status: 'CANCELED' });
  assert.equal((await prisma.tenantApp.findUniqueOrThrow({ where })).status, 'ENABLED');
  assert.equal((await prisma.tenantApp.findUniqueOrThrow({ where })).source, 'MANUAL');
});
