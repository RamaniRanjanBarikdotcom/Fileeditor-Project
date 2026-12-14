const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { test } = require('node:test');
const { ALL_PERMISSIONS } = require('@docconv/app-registry');
const { AccessService, tenantGrants } = require('../dist/access/access.service');

function p95(samples) {
  return samples.sort((a, b) => a - b)[Math.floor(samples.length * 0.95)];
}

test('permission evaluation covers 200 roles with 300 distinct permissions each', () => {
  const open = Array.from({ length: 300 }, (_, index) => `benchmark.tenant.read${index}`);
  const outside = Array.from({ length: 300 }, (_, index) => `benchmark.outside.read${index}`);
  for (const key of [...open, ...outside]) ALL_PERMISSIONS.set(key, { key, appKey: 'benchmark', scope: 'TENANT' });
  try {
    const roles = Array.from({ length: 200 }, (_, index) => ({
      bundle: 'NONE', permissionKeys: index === 199 ? open : [...outside],
    }));
    const ceiling = new Set(open);
    const grantTimes = [];
    for (let index = 0; index < 40; index += 1) {
      const started = performance.now();
      const granted = tenantGrants(ceiling, roles, []);
      grantTimes.push(performance.now() - started);
      assert.deepEqual(granted, ceiling);
    }
    const grantsP95Ms = p95(grantTimes);
    console.log(JSON.stringify({ roles: roles.length, permissionsPerRole: open.length, grantsP95Ms }));
    assert.ok(grantsP95Ms < 25, `grants p95 ${grantsP95Ms}ms exceeds 25ms`);
  } finally {
    for (const key of [...open, ...outside]) ALL_PERMISSIONS.delete(key);
  }
});

test('warm permission checks meet the 1ms target', () => {
  const service = new AccessService();
  const access = { organizationId: 'benchmark-tenant', apps: new Set(['invoice']),
    tenantPermissions: new Set(['invoice.documents.read']) };
  const samples = [];
  for (let index = 0; index < 1_000; index += 1) {
    const started = performance.now();
    const allowed = service.can('invoice.documents.read', access);
    const denied = service.can('invoice.documents.void', access);
    samples.push((performance.now() - started) / 2);
    assert.equal(allowed, true);
    assert.equal(denied, false);
  }
  const warmP95Ms = p95(samples);
  console.log(JSON.stringify({ permissionChecks: 2 * samples.length, warmP95Ms }));
  assert.ok(warmP95Ms < 1, `warm p95 ${warmP95Ms}ms exceeds 1ms`);
});
