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
        for (const prefix of ['/tools', '/files', '/conversions', '/capabilities', '/blog-studio', '/invoicing', '/public/invoices', '/inventory', '/ai', '/scraper', '/commerce', '/admin/support']) {
          assert.equal(routes.some((route) => route === prefix || route.startsWith(prefix + '/')), false, prefix);
        }
        const names = [...app.container.getModules().values()].map((item) => item.metatype?.name);
        for (const name of ['DocsProductModule', 'EventsModule', 'ConversionsModule', 'AiMemoryModule', 'BlogStudioModule', 'InvoicingModule', 'ScraperModule', 'SellerCommerceModule', 'AdminModule']) {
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
      FEATURE_PLATFORM_ENTITLEMENTS: 'true', FEATURE_SCRAPER: 'false', FEATURE_COMMERCE: 'false', FEATURE_ADMIN_PORTAL: 'false',
    },
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.equal(result.status, 0, result.stderr);
});

test('the standalone Blog Studio deployment registers its own product and the shared core', () => {
  const result = require('node:child_process').spawnSync(process.execPath, ['-e', `
    require('reflect-metadata');
    const assert = require('node:assert/strict');
    const { MODULE_METADATA } = require('@nestjs/common/constants');
    const { AppModule } = require('./dist/app.module');
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule).map((entry) => entry.name);
    for (const required of ['BlogStudioModule', 'AuthModule', 'HealthModule', 'BlogCoreExportsModule']) {
      assert.ok(imports.includes(required), required);
    }
    for (const unused of ['DocsProductModule', 'InvoicingModule', 'AiMemoryModule', 'PaymentsModule']) {
      assert.equal(imports.includes(unused), false, unused);
    }
  `], {
    cwd: require('node:path').join(__dirname, '..'),
    env: {
      ...process.env, APP_RUNTIME: 'blog', BLOG_CORE_API_URL: 'http://127.0.0.1:4201',
      FEATURE_BLOG_STUDIO: 'true', FEATURE_DOCS: 'true', FEATURE_INVOICING: 'true', MEMORY_ENABLED: 'true',
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});

test('standalone Blog Studio exports forward the caller credential to core conversion routes', async () => {
  const previousUrl = process.env.BLOG_CORE_API_URL;
  const previousFetch = global.fetch;
  const { Test } = require('@nestjs/testing');
  const { PlatformDocumentExports } = require('@docconv/platform-sdk');
  const { BlogCoreExportsModule, withBlogExportAuthorization } = require('../dist/core/blog-core-exports.module');
  const compiled = await Test.createTestingModule({ imports: [BlogCoreExportsModule] }).compile();
  const exports = compiled.get(PlatformDocumentExports);
  const calls = [];
  try {
    process.env.BLOG_CORE_API_URL = 'https://core.example.test';
    global.fetch = async (url, options) => {
      calls.push([url.href, options.headers.authorization, options.redirect]);
      const id = calls.length === 1 ? 'source' : 'job';
      return new Response(JSON.stringify({ data: { id } }));
    };
    await assert.rejects(exports.queue('user', 'org', '<p>Fixture</p>', 'pdf'), /unavailable/i);
    assert.deepEqual(await withBlogExportAuthorization('Bearer synthetic', () =>
      exports.queue('user', 'org', '<p>Fixture</p>', 'pdf')), { id: 'job' });
    assert.deepEqual(calls, [
      ['https://core.example.test/api/v1/files/paste', 'Bearer synthetic', 'error'],
      ['https://core.example.test/api/v1/conversions', 'Bearer synthetic', 'error'],
    ]);
  } finally {
    global.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.BLOG_CORE_API_URL;
    else process.env.BLOG_CORE_API_URL = previousUrl;
    await compiled.close();
  }
});
