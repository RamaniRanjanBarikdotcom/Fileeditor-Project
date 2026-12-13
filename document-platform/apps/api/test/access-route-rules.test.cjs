const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ACCESS_RULE } = require('../dist/access/decorators');
const { ToolsController } = require('../dist/tools/tools.controller');
const { AuthController } = require('../dist/auth/auth.controller');
const { BlogStudioController } = require('../dist/blog-studio/blog-studio.controller');
const { DocumentsController, PublicInvoicesController } = require('../dist/invoicing/invoicing.controller');
const { ToolPermissionResolver } = require('../dist/tools/tool-permission.resolver');

const rule = (controller, method) => Reflect.getMetadata(ACCESS_RULE, controller.prototype[method]);

test('tool execution resolves only known canonical slugs', () => {
  const resolver = new ToolPermissionResolver();
  assert.equal(resolver.resolve({ params: { slug: 'compress-pdf' } }), 'tools.run.compress-pdf');
  assert.throws(() => resolver.resolve({ params: { slug: 'missing' } }), (error) => error.getStatus() === 404);
  assert.equal(rule(ToolsController, 'executeAnonymousTool').resolver, ToolPermissionResolver);
  assert.equal(rule(ToolsController, 'executeAnonymousTool').optionalAuth, true);
});

test('anonymous tool job routes check permissions once a user signs in', () => {
  const events = rule(ToolsController, 'streamJobEvents');
  assert.equal(events.optionalAuth, true);
  assert.deepEqual(events.keys, ['tools.conversions.read']);
  assert.deepEqual(rule(ToolsController, 'cancelAnonymousJob').keys, ['tools.conversions.cancel']);
});

test('invoice and Blog Studio handlers distinguish reads and risky writes', () => {
  assert.deepEqual(rule(DocumentsController, 'get').keys, ['invoice.documents.read']);
  assert.deepEqual(rule(DocumentsController, 'void').keys, ['invoice.documents.void']);
  assert.deepEqual(rule(BlogStudioController, 'getSettings').keys, ['blog.settings.read']);
  assert.deepEqual(rule(BlogStudioController, 'updateSettings').keys, ['blog.settings.manage']);
  assert.deepEqual(rule(BlogStudioController, 'syncDestination').keys, ['blog.destinations.manage']);
  assert.equal(rule(PublicInvoicesController, 'pdf').kind, 'public');
});

test('logout has a restricted refresh-session credential option', () => {
  const logout = rule(AuthController, 'logout');
  assert.equal(logout.kind, 'authenticated');
  assert.equal(logout.allowDuringImpersonation, false);
  assert.equal(logout.acceptRefreshSession, true);
  assert.equal(rule(AuthController, 'login').kind, 'public');
});
