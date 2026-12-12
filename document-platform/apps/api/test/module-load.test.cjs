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
    const { BlogStudioModule } = require('./dist/products/blog-studio/blog-studio.module');
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule);
    const enabled = process.env.FEATURE_BLOG_STUDIO === 'true';
    assert.equal(imports.some((mod) => mod.name === 'BlogStudioModule'), enabled);
    assert.equal(imports.some((mod) => mod.name === 'AiMemoryModule'), false);
    assert.equal(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, BlogStudioModule)
      .some((provider) => provider.name === 'BlogSchedulerService'), false);
    const { BlogStudioController } = require('./dist/products/blog-studio/blog-studio.controller');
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

test('core API boots without product routes when all product flags are disabled', () => {
  const result = require('node:child_process').spawnSync(process.execPath, ['-e', `
    require('reflect-metadata');
    const assert = require('node:assert/strict');
    const { Test } = require('@nestjs/testing');
    const { AppModule } = require('./dist/app.module');
    const { PLATFORM_SDK } = require('@docconv/platform-sdk');
    const { PrismaService } = require('./dist/common/prisma.service');
    async function main() {
      const compiled = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService).useValue({}).compile();
      const app = compiled.createNestApplication();
      try {
        await app.init();
        assert.equal(typeof app.get(PLATFORM_SDK).entitlements.limit, 'function');
        const server = app.getHttpAdapter().getInstance();
        const routes = server.router.stack.map((entry) => entry.route?.path).filter(Boolean);
        assert.ok(routes.includes('/auth/login'));
        assert.ok(routes.includes('/health/live'));
        for (const prefix of ['/tools', '/files', '/conversions', '/capabilities', '/blog-studio', '/invoicing', '/public/invoices', '/inventory', '/ai']) {
          assert.equal(routes.some((route) => route === prefix || route.startsWith(prefix + '/')), false, prefix);
        }
        const names = [...app.container.getModules().values()].map((item) => item.metatype?.name);
        for (const name of ['DocsProductModule', 'EventsModule', 'ConversionsModule', 'AiMemoryModule', 'BlogStudioModule', 'InvoicingModule']) {
          assert.equal(names.includes(name), false, name);
        }
      } finally {
        await app.close();
      }
    }
    main().catch((error) => { console.error(error); process.exitCode = 1; });
  `], {
    cwd: require('node:path').join(__dirname, '..'),
    env: {
      ...process.env, REDIS_ENABLED: 'false', FEATURE_PUBLIC_TOOLS: 'false', FEATURE_DOCS: 'false',
      FEATURE_BLOG_STUDIO: 'false', MEMORY_ENABLED: 'false', FEATURE_INVOICING: 'false',
      FEATURE_PLATFORM_ENTITLEMENTS: 'true',
    },
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.equal(result.status, 0, result.stderr);
});
