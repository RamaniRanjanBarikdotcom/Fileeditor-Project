const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { lastValueFrom, toArray } = require('rxjs');
const { CONVERSION_PROGRESS_CHANNEL } = require('@docconv/shared-types');
const { jobStatusStream } = require('../dist/products/docs/conversions/job-status-stream');
const { ConversionEventsService } = require('../dist/products/docs/events/conversion-events.service');

test('a Redis notification refreshes authorized streams on two API instances', async () => {
  const subscriptions = [];
  const createSubscriber = () => {
    const subscriber = new EventEmitter();
    subscriber.subscribe = async (topic) => assert.equal(topic, CONVERSION_PROGRESS_CHANNEL);
    subscriber.disconnect = () => {};
    subscriptions.push(subscriber);
    return subscriber;
  };
  const redis = { isEnabled: () => true, getClient: () => ({ duplicate: createSubscriber }) };
  const first = new ConversionEventsService(redis);
  const second = new ConversionEventsService(redis);
  first.onModuleInit();
  second.onModuleInit();
  let status = 'PROCESSING';
  const load = async () => ({ status, progress: status === 'PROCESSING' ? 30 : 100, errorMessage: null, outputFileId: null });
  const streams = [first, second].map((service) => lastValueFrom(
    jobStatusStream(load, service.forJob('owned-job')).pipe(toArray()),
  ));
  await new Promise((resolve) => setImmediate(resolve));
  status = 'COMPLETED';
  subscriptions.forEach((subscriber) => subscriber.emit('message', CONVERSION_PROGRESS_CHANNEL, 'owned-job'));
  const results = await Promise.all(streams);
  for (const events of results) assert.deepEqual(events.map(({ data }) => data.status), ['PROCESSING', 'COMPLETED']);
  first.onModuleDestroy();
  second.onModuleDestroy();
});
