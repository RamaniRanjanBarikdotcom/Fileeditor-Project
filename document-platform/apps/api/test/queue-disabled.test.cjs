const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { ConversionsService } = require('../dist/products/docs/conversions/conversions.service');

test('server conversion fails closed before database or queue access when Redis is disabled', async () => {
  const previous = process.env.REDIS_ENABLED;
  process.env.REDIS_ENABLED = 'false';
  try {
    const unreachable = new Proxy(
      {},
      {
        get() {
          throw new Error('A disabled conversion must not access infrastructure');
        },
      },
    );
    const service = new ConversionsService(
      unreachable,
      unreachable,
      unreachable,
      unreachable,
      unreachable,
      unreachable,
      unreachable,
      unreachable,
      unreachable,
      unreachable,
    );
    await assert.rejects(
      service.createConversion('user', 'organization', {
        sourceFileId: 'file',
        targetFormat: 'pdf',
      }),
      (error) => error?.status === 503 && error?.getResponse().code === 'UNSUPPORTED_CONVERSION' &&
        /workers are disabled/i.test(error.message),
    );
  } finally {
    if (previous === undefined) delete process.env.REDIS_ENABLED;
    else process.env.REDIS_ENABLED = previous;
  }
});


test('queue-disabled startup rejects flags that require heavy workers', () => {
  const { validateEnvironment } = require('../dist/common/env.validator');
  const { createProcessingContext } = require('@docconv/processing-core');
  const env = {
    DEPLOYMENT_MODE: 'HOSTINGER',
    REDIS_ENABLED: 'false',
    PROCESSING_NATIVE_ENABLED: 'true',
    FEATURE_BLOG_STUDIO_SCRAPING: 'true',
    DATABASE_URL: 'postgresql://database.example/test',
  };
  assert.throws(() => validateEnvironment(env), /PROCESSING_NATIVE_ENABLED.*Redis[\s\S]+FEATURE_BLOG_STUDIO_SCRAPING.*Redis/);
  assert.equal(createProcessingContext(env).nativeEnabled, false);
});
