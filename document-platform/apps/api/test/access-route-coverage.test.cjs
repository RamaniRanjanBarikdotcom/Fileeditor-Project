const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { Controller, Get, Post, Sse } = require('@nestjs/common');
const { DiscoveryService } = require('@nestjs/core');
const { Test } = require('@nestjs/testing');
const { ALL_PERMISSIONS } = require('@docconv/app-registry');
const { Public, RequirePermission, RequirePermissionWhenAuthenticated } = require('../dist/access/decorators');
const { discoverAccessRoutes, assertAccessRouteCoverage, renderAccessRouteMap } = require('../dist/access/route-coverage');
const { FeatureFlagsService } = require('../dist/feature-flags/feature-flags.service');

process.env.REDIS_ENABLED = 'false';
const { AppModule } = require('../dist/app.module');
const mapPath = resolve(__dirname, '../../../docs/ACCESS_ROUTE_MAP.md');

test('every registered API handler has a valid rule and appears in the committed map', async () => {
  const app = await Test.createTestingModule({ imports: [AppModule] }).compile();
  try {
    const routes = discoverAccessRoutes(app.get(DiscoveryService));
    assertAccessRouteCoverage(routes, app.get(FeatureFlagsService).getFlags());
    const markdown = renderAccessRouteMap(routes);
    assert.match(markdown, /GET \| `\/api\/v1\/tools\/jobs\/:jobId\/events`/);
    assert.match(markdown, /POST \| `\/api\/v1\/tools\/:slug\/execute` \| dynamic, optional auth \| `ToolPermissionResolver`/);
    if (process.env.UPDATE_ACCESS_ROUTE_MAP === 'true') writeFileSync(mapPath, markdown);
    assert.equal(readFileSync(mapPath, 'utf8'), markdown, 'Regenerate docs/ACCESS_ROUTE_MAP.md after access changes.');
  } finally {
    await app.close();
  }
});

test('coverage reports all absent, empty, unknown, deprecated and public namespace rules', async () => {
  class TenantController {
    missing() {}
    empty() {}
    deprecated() {}
    public() {}
  }
  class PlatformController {
    unknown() {}
    optional() {}
  }
  Controller(['tenant', 'tenant/alias'])(TenantController);
  Controller('platform')(PlatformController);
  const decorate = (controller, method, ...decorators) => {
    const descriptor = Object.getOwnPropertyDescriptor(controller.prototype, method);
    for (const decorator of decorators) decorator(controller.prototype, method, descriptor);
  };
  decorate(TenantController, 'missing', Sse('missing'));
  decorate(TenantController, 'empty', Post('empty'), RequirePermission());
  decorate(TenantController, 'deprecated', Get('deprecated'), RequirePermission('tenant.delete'));
  decorate(TenantController, 'public', Get('public'), Public());
  decorate(PlatformController, 'unknown', Post(['unknown', 'other']), RequirePermission('platform.unknown.write'));
  decorate(PlatformController, 'optional', Get('optional'), RequirePermissionWhenAuthenticated('platform.impersonate'));

  const app = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [TenantController, PlatformController],
  }).compile();
  try {
    const routes = discoverAccessRoutes(app.get(DiscoveryService));
    const flags = app.get(FeatureFlagsService).getFlags();
    delete flags.blogStudio;
    const catalog = new Map(ALL_PERMISSIONS);
    catalog.set('tenant.delete', { ...catalog.get('tenant.delete'), deprecated: true });
    assert.throws(() => assertAccessRouteCoverage(routes, flags, catalog), (error) => {
      assert.match(error.message, /GET \/api\/v1\/tenant\/missing.*no access rule/);
      assert.match(error.message, /GET \/api\/v1\/tenant\/alias\/missing.*no access rule/);
      assert.match(error.message, /POST \/api\/v1\/tenant\/empty.*no permission keys/);
      assert.match(error.message, /GET \/api\/v1\/tenant\/deprecated.*deprecated permission tenant.delete/);
      assert.match(error.message, /GET \/api\/v1\/tenant\/public.*allows anonymous access/);
      assert.match(error.message, /POST \/api\/v1\/platform\/unknown.*unknown permission platform.unknown.write/);
      assert.match(error.message, /POST \/api\/v1\/platform\/other.*unknown permission platform.unknown.write/);
      assert.match(error.message, /GET \/api\/v1\/platform\/optional.*allows anonymous access/);
      assert.match(error.message, /blog.*unknown deployment flag blogStudio/);
      return true;
    });
  } finally {
    await app.close();
  }
});
