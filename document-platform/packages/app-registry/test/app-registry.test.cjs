const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { TOOL_REGISTRY } = require('@docconv/tool-registry');
const {
  ALL_PERMISSIONS,
  APP_MANIFESTS,
  MANIFEST_HASH,
  PERMISSION_KEYS,
  getPermission,
} = require('../dist');

function catalogSection() {
  const plan = readFileSync(path.resolve(__dirname, '../../../docs/MULTI_TENANT_ACCESS_PLAN.md'), 'utf8');
  return plan.slice(plan.indexOf('### 5.3 Initial catalog'), plan.indexOf('### 5.4 Catalog sync'));
}

test('manifests have unique app and permission keys and meaningful descriptions', () => {
  assert.deepEqual(APP_MANIFESTS.map((app) => app.key), [
    'platform', 'core', 'tools', 'blog', 'invoice', 'inventory', 'assistant', 'store', 'notes',
  ]);
  const permissions = APP_MANIFESTS.flatMap((app) => app.permissions);
  assert.equal(new Set(permissions.map(({ key }) => key)).size, permissions.length);
  assert.equal(ALL_PERMISSIONS.size, permissions.length);
  assert.deepEqual(new Set(PERMISSION_KEYS), new Set(ALL_PERMISSIONS.keys()));
  for (const app of APP_MANIFESTS) {
    assert.match(app.key, /^[a-z][a-z0-9_]*$/);
    assert.ok(app.permissions.length > 0);
    for (const permission of app.permissions) {
      assert.ok(permission.description.trim().length > 5, permission.key);
      assert.equal(getPermission(permission.key).appKey, app.key);
    }
  }
});

test('the catalog contains exactly the documented and generated permission keys', () => {
  const documented = [...catalogSection().matchAll(/^\| `([a-z][a-z0-9_.<>]+)`/gm)]
    .map(([, key]) => key)
    .filter((key) => key !== 'tools.run.<slug>');
  const generated = Object.values(TOOL_REGISTRY).map((tool) => `tools.run.${tool.slug}`);
  assert.equal(generated.length, Object.keys(TOOL_REGISTRY).length);
  // Apps added after the initial catalog (plan §17, e.g. the ACC-802 notes app) are
  // not in §5.3; the initial apps must still match the documented table exactly.
  const initialApps = new Set(['platform', 'core', 'tools', 'blog', 'invoice', 'inventory', 'assistant', 'store']);
  const initialKeys = APP_MANIFESTS.filter((app) => initialApps.has(app.key))
    .flatMap((app) => app.permissions.map(({ key }) => key));
  assert.deepEqual(new Set(initialKeys), new Set([...documented, ...generated]));
  for (const app of APP_MANIFESTS.filter(({ key }) => !initialApps.has(key))) {
    for (const { key } of app.permissions) assert.ok(key.startsWith(`${app.key}.`), `${key} is namespaced by its app`);
  }
  const twoPartKeys = PERMISSION_KEYS.filter((key) => key.split('.').length === 2);
  assert.deepEqual(new Set(twoPartKeys), new Set([
    'tenant.delete', 'blog.generate', 'blog.publish', 'platform.impersonate',
  ]));
  for (const key of PERMISSION_KEYS) {
    if (twoPartKeys.includes(key)) continue;
    const pattern = key.startsWith('tools.run.')
      ? /^tools\.run\.[a-z][a-z0-9_-]*$/
      : /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
    assert.match(key, pattern);
  }
  for (const tool of Object.values(TOOL_REGISTRY)) {
    assert.equal(getPermission(`tools.run.${tool.slug}`).description, tool.title);
  }
});

test('manifest default roles agree with the plan and navigation references permissions', () => {
  for (const [, key, roles] of catalogSection().matchAll(/^\| `([a-z][a-z0-9_.]+)` \| ([MV ]*)\|/gm)) {
    const expected = roles.trim().split(/\s+/).filter(Boolean).map((role) => role === 'M' ? 'member' : 'viewer');
    assert.deepEqual(getPermission(key).defaultFor ?? [], expected, key);
  }
  for (const app of APP_MANIFESTS) {
    for (const item of app.nav ?? []) {
      assert.equal(getPermission(item.permission).appKey, app.key);
      assert.match(item.href, /^\//);
    }
  }
});

test('manifest hash matches the canonical catalog and unknown keys throw', () => {
  function ordered(value) {
    if (Array.isArray(value)) return value.map(ordered);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])]));
  }
  assert.equal(MANIFEST_HASH, createHash('sha256').update(JSON.stringify(ordered(APP_MANIFESTS))).digest('hex'));
  assert.throws(() => getPermission('invoice.documents.typo'), /unknown permission/i);
});

test('owner-only actions stay out of member and viewer templates', () => {
  for (const key of ['tenant.ownership.transfer', 'tenant.delete']) {
    const permission = getPermission(key);
    assert.equal(permission.grantable, false);
    assert.equal(permission.blockedDuringImpersonation, true);
    assert.equal(permission.defaultFor, undefined);
  }
  for (const key of ['invoice.documents.void', 'invoice.payments.delete', 'inventory.receipts.cancel']) {
    assert.equal(getPermission(key).defaultFor, undefined, key);
  }
  assert.deepEqual(getPermission('invoice.contacts.export').defaultFor, ['member', 'viewer']);
  assert.deepEqual(getPermission('invoice.contacts.import_export').defaultFor, ['member']);
});
