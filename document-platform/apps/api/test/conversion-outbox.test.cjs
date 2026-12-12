const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { QUEUE_NAMES } = require('@docconv/shared-types');
const { ConversionOutboxService } = require('../dist/products/docs/conversions/conversion-outbox.service');

for (const [eventType, expectedId] of [
  ['CONVERSION_REQUESTED', 'conversion-1'],
  ['CONVERSION_SUPPORT_RETRY_1', 'event-1'],
]) test(`outbox delivers ${eventType} with its stable queue ID`, async () => {
  const queueCalls = [];
  const updates = [];
  const queue = {
    add: async (...args) => {
      queueCalls.push(args);
    },
  };
  const prisma = {
    outboxEvent: {
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => ({
        id: 'event-1',
        eventType,
        aggregateId: 'conversion-1',
        attemptCount: 1,
        payloadJson: {
          queueName: 'conversion-pdf',
          jobData: { conversionId: 'conversion-1' },
        },
      }),
      update: async (request) => {
        updates.push(request);
      },
    },
  };
  const service = new ConversionOutboxService(
    prisma,
    queue,
    queue,
    queue,
    queue,
    queue,
    queue,
    queue,
  );

  assert.equal(await service.publish('event-1'), true);
  assert.equal(queueCalls.length, 1);
  assert.equal(queueCalls[0][0], 'convert');
  assert.equal(queueCalls[0][2].jobId, expectedId);
  assert.equal(updates[0].data.status, 'PUBLISHED');
});

test('outbox keeps failed delivery retryable', async () => {
  const updates = [];
  const queue = { add: async () => Promise.reject(new Error('queue unavailable')) };
  const prisma = {
    outboxEvent: {
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => ({
        id: 'event-2',
        eventType: 'CONVERSION_REQUESTED',
        aggregateId: 'conversion-2',
        attemptCount: 2,
        payloadJson: {
          queueName: 'conversion-html',
          jobData: { conversionId: 'conversion-2' },
        },
      }),
      update: async (request) => {
        updates.push(request);
      },
    },
  };
  const service = new ConversionOutboxService(
    prisma,
    queue,
    queue,
    queue,
    queue,
    queue,
    queue,
    queue,
  );

  assert.equal(await service.publish('event-2'), false);
  assert.equal(updates[0].data.status, 'FAILED');
  assert.match(updates[0].data.lastError, /queue unavailable/);
  assert.ok(updates[0].data.nextAttemptAt > new Date());
});

test('chargeable OCR is debited idempotently before dispatch', async () => {
  const calls = [];
  const prisma = {
    outboxEvent: {
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => ({
        aggregateId: 'job', eventType: 'CONVERSION_REQUESTED', attemptCount: 1,
        payloadJson: { queueName: QUEUE_NAMES.IMAGE, jobData: { conversionId: 'job' }, platformCreditCost: 3 },
      }),
      update: async () => undefined,
    },
    conversionJob: {
      findUnique: async () => ({ organizationId: 'org', platformCreditCost: 3, status: 'QUEUED' }),
      updateMany: async () => ({ count: 1 }),
    },
  };
  const queue = { add: async () => calls.push('dispatched') };
  const sdk = { credits: { consume: async (...args) => calls.push(args) } };
  const outbox = new ConversionOutboxService(prisma, queue, queue, queue, queue, queue, queue, queue, sdk);
  assert.equal(await outbox.publish('id'), true);
  assert.deepEqual(calls, [['org', 3, 'docs.ocr', 'docs.ocr:org:job'], 'dispatched']);
});
