import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toTenantOverride, queryParameters, canOfferRole } from '../src/lib/tenant-admin.ts';

test('administration queries omit empty filters and retain the opaque page cursor', () => {
  assert.equal(queryParameters({ from: '', category: 'ACCESS', cursor: 'a/b+c=', limit: 25 }),
    '?category=ACCESS&cursor=a%2Fb%2Bc%3D&limit=25');
  assert.equal(queryParameters({ date: undefined }), '');
});

test('overrides preserve their expiry and reason when assigning another permission', () => {
  assert.deepEqual(toTenantOverride({ permissionKey: 'invoice.documents.issue', effect: 'DENY',
    expiresAt: '2030-12-01T07:00:00.000Z', reason: 'Temporary duty' }), {
    permissionKey: 'invoice.documents.issue', effect: 'DENY',
    expiresAt: '2030-12-01T07:00:00.000Z', reason: 'Temporary duty',
  });
});

test('assignable roles respect all effective permissions and the owner floor', () => {
  const own = new Set(['invoice.documents.read']);
  const viewer = { key: 'viewer', isSystem: true, effectivePermissions: ['invoice.documents.read'] };
  assert.equal(canOfferRole(viewer, own, false), true);
  assert.equal(canOfferRole({ ...viewer, key: 'owner' }, own, false), false);
  assert.equal(canOfferRole({ ...viewer, effectivePermissions: ['invoice.documents.issue'] }, own, false), false);
  assert.equal(canOfferRole({ ...viewer, key: 'owner' }, own, true), true);
});
