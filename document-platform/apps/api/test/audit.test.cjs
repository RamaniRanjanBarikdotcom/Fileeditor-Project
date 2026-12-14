const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { HttpException } = require('@nestjs/common');
const { Reflector } = require('@nestjs/core');
const { lastValueFrom, of, throwError } = require('rxjs');
const { Audit, RequirePermission } = require('../dist/access/decorators');
const { RequestContext } = require('../dist/access/request-context');
const { AuditService } = require('../dist/audit/audit.service');
const { AuditInterceptor } = require('../dist/audit/audit.interceptor');

function harness() {
  const batches = [];
  const records = [];
  const prisma = { auditLog: {
    create: async ({ data }) => { records.push(data); },
    createMany: async ({ data, skipDuplicates }) => { batches.push({ data, skipDuplicates }); },
  } };
  return { service: new AuditService(prisma), records, batches, prisma };
}

function withContext(run) {
  const requestId = randomUUID();
  const request = { ip: '127.0.0.1', get: (key) => key === 'X-Request-Id' ? requestId : 'fixture agent' };
  let result;
  RequestContext.middleware(request, { setHeader() {} }, () => {
    RequestContext.get().access = {
      userId: 'member', organizationId: 'tenant', impersonation: { actorUserId: 'staff' },
      roleKeys: [], platformPermissions: new Set(),
    };
    result = run(requestId);
  });
  return result;
}

test('synchronous writes use the supplied transaction, context and recursively redacted JSON', async () => {
  const { service, records } = harness();
  let record;
  await withContext(async (requestId) => {
    await service.record({
      category: 'ACCESS', action: 'access.role.edited', permissionKey: 'tenant.roles.manage',
      beforeJson: { roles: ['member'], password: 'one', nested: { API_KEY: 'two', displayName: 'Fixture' } },
      afterJson: { roles: ['admin'], fileContents: 'three', invoiceLines: ['four'] },
      metadataJson: { items: [{ authorization: 'five', count: 2 }], reason: 'Bearer fixture-token' },
    }, { auditLog: { create: async ({ data }) => { record = data; } } });
    assert.equal(record.requestId, requestId);
  });
  assert.equal(records.length, 0);
  assert.equal(record.organizationId, 'tenant');
  assert.equal(record.userId, 'member');
  assert.equal(record.impersonatorUserId, 'staff');
  assert.equal(record.ipAddress, '127.0.0.1');
  assert.equal(record.userAgent, 'fixture agent');
  assert.equal(record.permissionKey, 'tenant.roles.manage');
  assert.deepEqual(record.beforeJson, { roles: ['member'], nested: { displayName: 'Fixture' } });
  assert.deepEqual(record.afterJson, { roles: ['admin'] });
  assert.deepEqual(record.metadataJson, { items: [{ count: 2 }], reason: '[REDACTED]' });
});

test('buffer flushes at 200 events and at shutdown after preserving request context', async () => {
  const { service, batches } = harness();
  await withContext(async () => {
    for (let index = 0; index < 200; index += 1) service.enqueue({ category: 'ACTIVITY', action: 'fixture.write' });
  });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].data.length, 200);
  assert.equal(batches[0].data[199].userId, 'member');
  assert.equal(batches[0].skipDuplicates, true);
  service.enqueue({ category: 'DENIED', action: 'fixture.denied', outcome: 'DENIED' });
  await service.onApplicationShutdown();
  assert.equal(batches.length, 2);
  assert.equal(batches[1].data[0].category, 'DENIED');
  assert.equal(batches[1].data[0].userId, undefined);
});

test('buffer flushes automatically on the one-second interval', async () => {
  const { service, batches } = harness();
  service.onModuleInit();
  try {
    service.enqueue({ category: 'ACTIVITY', action: 'fixture.timer' });
    for (let elapsed = 0; !batches.length && elapsed < 30; elapsed += 1) await delay(50);
    assert.equal(batches[0]?.data[0].action, 'fixture.timer');
  } finally {
    await service.onApplicationShutdown();
  }
});

test('transient writes retry the same event IDs without duplicating events', async () => {
  const { service, prisma } = harness();
  const attempts = [];
  prisma.auditLog.createMany = async ({ data }) => {
    attempts.push(data.map(({ id }) => id));
    if (attempts.length < 3) throw new Error('Temporary write failure');
  };
  service.enqueue({ category: 'ACTIVITY', action: 'fixture.retry' });
  await service.onApplicationShutdown();
  assert.equal(attempts.length, 3);
  assert.deepEqual(attempts[0], attempts[2]);
  assert.match(attempts[0][0], /^[0-9a-f-]{36}$/);
});

test('a permanent write failure falls back to a redacted log after exactly three tries', async (t) => {
  const { apiLogger } = require('@docconv/logging');
  const errorLog = t.mock.method(apiLogger, 'error', () => {});
  const { service, prisma } = harness();
  let tries = 0;
  prisma.auditLog.createMany = async () => {
    tries += 1;
    throw new Error('This database exception is not logged');
  };
  service.enqueue({
    category: 'DENIED', action: 'fixture.failure', outcome: 'DENIED',
    metadataJson: { password: 'secret password', file: 'private file', allowed: 'fixture value' },
  });
  await service.onApplicationShutdown();
  assert.equal(tries, 3);
  assert.equal(errorLog.mock.calls.length, 1);
  const fallback = errorLog.mock.calls[0].arguments[0].auditEvents[0];
  assert.deepEqual(fallback.metadataJson, { allowed: 'fixture value' });
  assert.doesNotMatch(JSON.stringify(errorLog.mock.calls[0].arguments), /secret password|private file|database exception/);
});

test('interceptor audits only route metadata and explicitly captured safe values', async () => {
  const events = [];
  const interceptor = new AuditInterceptor(new Reflector(), { enqueue: (event) => events.push(event) });
  const controller = class Fixture {};
  const handler = () => undefined;
  const descriptor = { value: handler };
  RequirePermission('invoice.documents.issue')(controller.prototype, 'issue', descriptor);
  const request = {
    method: 'POST', route: { path: '/api/v1/invoicing/documents/:id/issue' },
    originalUrl: '/api/v1/invoicing/documents/fixture/issue?secret=never-capture',
    params: { id: 'fixture' }, body: { reason: 'approved', password: 'never-capture' },
  };
  const context = {
    getType: () => 'http', getHandler: () => handler, getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ statusCode: 201 }) }),
  };
  assert.equal(await lastValueFrom(interceptor.intercept(context, { handle: () => of('never-capture-response') })),
    'never-capture-response');
  assert.equal(events[0].action, 'invoice.documents.issue');
  assert.equal(events[0].path, request.route.path);
  assert.equal(events[0].resourceId, 'fixture');
  assert.equal(events[0].statusCode, 201);
  assert.equal(events[0].metadataJson, undefined);

  Audit({ action: 'invoice.documents.approve', capture: ['reason'], resourceType: 'Invoice' })(controller.prototype, 'issue', descriptor);
  const rejection = new HttpException('Do not log the exception', 422);
  await assert.rejects(lastValueFrom(interceptor.intercept(context, { handle: () => throwError(() => rejection) })),
    (error) => error === rejection);
  assert.equal(events[1].outcome, 'FAILED');
  assert.equal(events[1].statusCode, 422);
  assert.deepEqual(events[1].metadataJson, { reason: 'approved' });
  assert.equal(events[1].resourceType, 'Invoice');
  assert.equal(events[1].action, 'invoice.documents.approve');
  assert.doesNotMatch(JSON.stringify(events), /never-capture|Do not log/);
});
