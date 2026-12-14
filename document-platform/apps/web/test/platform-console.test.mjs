import assert from 'node:assert/strict';
import { test } from 'node:test';
import { minutesRemaining, platformTenantTab, validImpersonationExit } from '../src/lib/platform-console.ts';

test('impersonation countdown never shows past time and rounds remaining time up', () => {
  const start = Date.parse('2030-02-01T09:00:00Z');
  assert.equal(minutesRemaining('2030-02-01T09:42:01Z', start), 43);
  assert.equal(minutesRemaining('2030-02-01T09:00:00Z', start), 0);
  assert.equal(minutesRemaining('invalid', start), 0);
});

test('tenant detail opens only supported tabs and termination keeps the impersonation permission boundary', () => {
  assert.equal(platformTenantTab('overrides'), 'overrides');
  assert.equal(platformTenantTab('unknown'), 'overview');
  assert.equal(validImpersonationExit({ success: false, error: { code: 'SESSION_REVOKED' } }), true);
  assert.equal(validImpersonationExit({ success: false, error: { code: 'NETWORK_ERROR' } }), false);
  assert.equal(validImpersonationExit({ success: true }), true);
});
