const assert = require('node:assert/strict');
const test = require('node:test');
const { Writable } = require('node:stream');
const { createLogger, runWithLogContext, updateLogContext, summarizeMetric } = require('@docconv/logging');
const { metricTokenMatches, requestProduct } = require('../dist/core/health/platform-metrics');

test('all log fields are present and contexts stay isolated across requests', async () => {
  let output = '';
  const destination = new Writable({ write(chunk, _encoding, next) { output += chunk; next(); } });
  const logger = createLogger({ serviceName: 'test', pretty: false, destination });
  logger.info('startup');
  await Promise.all([
    runWithLogContext({ product: 'docs', requestId: 'request' }, async () => {
      await Promise.resolve();
      updateLogContext({ orgId: 'tenant' });
      logger.info({ token: 'protected' }, 'handled');
    }),
    runWithLogContext({ product: 'blog', jobId: 'job' }, async () => {
      await Promise.resolve();
      logger.info('job started');
    }),
  ]);
  const [startup, handled, job] = output.trim().split('\n').map(JSON.parse);
  assert.deepEqual([startup.product, startup.orgId, startup.jobId, startup.requestId], ['platform', null, null, null]);
  assert.deepEqual([handled.product, handled.orgId, handled.jobId, handled.requestId], ['docs', 'tenant', null, 'request']);
  assert.equal(handled.token, '[REDACTED]');
  assert.deepEqual([job.product, job.orgId, job.jobId, job.requestId], ['blog', null, 'job', null]);
});

test('metric labels are bounded and bearer access uses an exact configured token', () => {
  assert.equal(requestProduct('/api/v1/tools/pdf-to-images'), 'docs');
  assert.equal(requestProduct('/api/v1/a-customer-value'), 'platform');
  assert.equal(requestProduct('/blog-studio/blogs'), 'blog');
  assert.equal(metricTokenMatches(undefined, undefined), false);
  assert.equal(metricTokenMatches('a-token', 'a-token'), false);
  assert.equal(metricTokenMatches('a-token', 'Bearer a-tokem'), false);
  assert.equal(metricTokenMatches('a-token', 'Bearer a-token'), true);
  assert.deepEqual(summarizeMetric({ count: '20', failures: '1', durationMs: '1500', 'le:100': '19', overflow: '1' }),
    { count: 20, errors: 1, errorRate: 0.05, meanMs: 75, p95Ms: 100 });
});

test('core-only readiness skips document worker heartbeats', async () => {
  const { HealthController } = require('../dist/core/health/health.controller');
  const previous = process.env.FEATURE_DOCS;
  process.env.FEATURE_DOCS = 'false';
  const health = new HealthController({ $queryRaw: async () => [{}] }, {
    isEnabled: () => true,
    ping: async () => true,
    keys: async () => [],
  }, { get: () => undefined });
  health.storageClient = { list: async () => [] };
  try {
    const response = { status(code) { this.code = code; return this; }, json(body) { return body; } };
    const result = await health.ready(response);
    assert.equal(response.code, 200);
    assert.equal(result.services.workers.status, 'disabled');
  } finally {
    if (previous === undefined) delete process.env.FEATURE_DOCS;
    else process.env.FEATURE_DOCS = previous;
  }
});
