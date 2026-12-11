const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');

// Loading the root module evaluates every controller, service and module file
// in the API. Import-time failures (for example a constant that uses a module
// before its import is initialised) crash the container on startup, so they
// must fail here rather than only in a live deployment.
test('every API module loads without import-time errors', () => {
  const { AppModule } = require('../dist/app.module');
  assert.equal(typeof AppModule, 'function');
});

test('disabled optional products are absent from the application module and routes', () => {
  const { spawnSync } = require('node:child_process');
  const script = `
    require('reflect-metadata');
    const assert = require('node:assert/strict');
    const { MODULE_METADATA, METHOD_METADATA } = require('@nestjs/common/constants');
    const { AppModule } = require('./dist/app.module');
    const { BlogStudioModule } = require('./dist/blog-studio/blog-studio.module');
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule);
    const enabled = process.env.FEATURE_BLOG_STUDIO === 'true';
    assert.equal(imports.some((mod) => mod.name === 'BlogStudioModule'), enabled);
    assert.equal(imports.some((mod) => mod.name === 'AiMemoryModule'), false);
    assert.equal(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, BlogStudioModule)
      .some((provider) => provider.name === 'BlogSchedulerService'), false);
    const { BlogStudioController } = require('./dist/blog-studio/blog-studio.controller');
    assert.equal(Reflect.hasMetadata(METHOD_METADATA, BlogStudioController.prototype.listSchedules), false);
    assert.equal(Reflect.hasMetadata(METHOD_METADATA, BlogStudioController.prototype.create), true);
  `;
  for (const FEATURE_BLOG_STUDIO of ['false', 'true']) {
    const result = spawnSync(process.execPath, ['-e', script], {
      cwd: require('node:path').join(__dirname, '..'),
      env: {
        ...process.env,
        FEATURE_BLOG_STUDIO,
        MEMORY_ENABLED: 'false',
        FEATURE_BLOG_STUDIO_FULL_SUITE: 'false',
        FEATURE_BLOG_STUDIO_SCRAPING: 'false',
        FEATURE_BLOG_STUDIO_SCHEDULER: 'false',
      },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
  }
});
