import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accessVersion, accessError, shouldRefreshAccess } from '../src/lib/access-state.ts';

test('access version changes invalidate loaded access for the same session', () => {
  const loaded = accessVersion({ user: 3, tenant: 8 });
  assert.equal(loaded, '3.8');
  assert.equal(shouldRefreshAccess(loaded, '3.8'), false);
  assert.equal(shouldRefreshAccess(loaded, '3.9'), true);
  assert.equal(shouldRefreshAccess(loaded, '4.8'), true);
  assert.equal(shouldRefreshAccess(loaded, '0.0'), false);
  assert.equal(shouldRefreshAccess(loaded, 'other'), false);
  assert.equal(shouldRefreshAccess(loaded, null), false);
});

test('access failures produce actionable messages and optionally offer checkout', () => {
  const disabled = accessError({ code: 'APP_DISABLED', message: 'Raw access error' });
  assert.equal(disabled.message, "Your organization doesn't have this app. Ask your administrator.");
  assert.equal(disabled.action, undefined);
  const paid = { code: 'NOT_IN_TENANT_PLAN', message: 'Upgrade required' };
  assert.equal(accessError(paid).action, undefined);
  assert.equal(accessError(paid, true).action.href, '/app/billing');
  assert.equal(accessError({ message: ['Name is required.', 'Email is invalid.'] }).message,
    'Name is required. Email is invalid.');
  assert.equal(accessError({ code: 'SESSION_REVOKED' }).message, 'Your session ended. Sign in again.');
  assert.deepEqual(accessError({ code: 'PERMISSION_DELEGATION_EXCEEDED', missing: ['invoice.documents.void'] }).missing,
    ['invoice.documents.void']);
});
