const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  assertGrantableTenantKeys, assertRoleDelegable, assertEditableRole,
  assertOtherMember, assertTargetWithinAccess, runGrantCascade,
} = require('../dist/tenancy/grant-rules');

const issue = 'invoice.documents.issue';
const paid = 'invoice.purchases.manage';
const assign = 'tenant.members.assign_roles';
const transfer = 'tenant.ownership.transfer';
const actor = (changes = {}) => ({
  userId: 'actor', organizationId: 'tenant', roleKeys: ['member'], isSuperAdmin: false,
  ceiling: new Set([issue, assign, transfer]), tenantPermissions: new Set([issue, assign]),
  ...changes,
});
const role = (changes = {}) => ({
  key: 'editor', bundle: 'NONE', isSystem: false, permissions: [{ permissionKey: issue }], ...changes,
});
const code = (expected, missing) => (error) => {
  assert.equal(error.getResponse().code, expected);
  if (missing) assert.deepEqual(error.getResponse().missing, missing);
  return true;
};

test('T1 and T6 allow held grantable tenant capabilities and reject excess, wrong scope and paid exclusions', () => {
  assert.doesNotThrow(() => assertGrantableTenantKeys(actor(), [issue]));
  const excessive = ['tenant.ownership.transfer', 'platform.tenants.read'].sort();
  assert.throws(() => assertGrantableTenantKeys(actor(), excessive), code('PERMISSION_DELEGATION_EXCEEDED', excessive));
  assert.throws(() => assertGrantableTenantKeys(actor(), [paid]), code('NOT_IN_TENANT_PLAN', [paid]));
  assert.throws(() => assertGrantableTenantKeys(actor({ tenantPermissions: new Set() }), [issue]),
    code('PERMISSION_DELEGATION_EXCEEDED', [issue]));
});

test('T2 prohibits edits to all system templates while allowing a custom role', () => {
  assert.doesNotThrow(() => assertEditableRole(role()));
  assert.throws(() => assertEditableRole(role({ key: 'member', isSystem: true })), code('SYSTEM_ROLE_READ_ONLY'));
});

test('T3 and T9 check bundles, ownership and each inviter capability', () => {
  const owner = role({ key: 'owner', bundle: 'ALL_IN_CEILING', isSystem: true });
  const admin = role({ key: 'admin', bundle: 'ALL_GRANTABLE_IN_CEILING', isSystem: true });
  assert.doesNotThrow(() => assertRoleDelegable(actor(), role()));
  assert.doesNotThrow(() => assertRoleDelegable(actor(), admin));
  assert.throws(() => assertRoleDelegable(actor(), owner), code('PERMISSION_DELEGATION_EXCEEDED'));
  assert.throws(() => assertRoleDelegable(actor({ tenantPermissions: new Set([assign]) }), admin),
    code('PERMISSION_DELEGATION_EXCEEDED', [issue]));
  assert.throws(() => assertRoleDelegable(actor({ tenantPermissions: new Set([assign]) }), role()),
    code('PERMISSION_DELEGATION_EXCEEDED', [issue]));
  assert.doesNotThrow(() => assertRoleDelegable(actor({
    roleKeys: ['owner'], tenantPermissions: new Set([issue, assign, transfer]),
  }), owner));
});

test('T4 blocks every self role or override update for ordinary members', () => {
  assert.throws(() => assertOtherMember(actor(), 'actor'), code('SELF_ASSIGNMENT_FORBIDDEN'));
  assert.doesNotThrow(() => assertOtherMember(actor(), 'someone-else'));
  assert.doesNotThrow(() => assertOtherMember(actor({ isSuperAdmin: true }), 'actor'));
});

test('T5 and T7 require the target access to fit inside the actor access', () => {
  assert.doesNotThrow(() => assertTargetWithinAccess(actor(), new Set([issue])));
  assert.throws(() => assertTargetWithinAccess(actor(), new Set([issue, transfer])), code('TARGET_OUTRANKS_ACTOR'));
  assert.doesNotThrow(() => assertTargetWithinAccess(actor({ isSuperAdmin: true }), new Set([transfer])));
});

test('cascades walk chains and revisit a cycle only after a grant is removed', async () => {
  const edges = new Map([['a', ['b']], ['b', ['c']], ['c', ['a']]]);
  const visited = [];
  const changes = await runGrantCascade(['a'], async (id) => {
    visited.push(id);
    const affected = edges.get(id) ?? [];
    edges.delete(id);
    return { checked: affected.length, affected };
  });
  assert.deepEqual(visited, ['a', 'b', 'c', 'a']);
  assert.equal(changes, 3);
});

test('cascade safety limits reject a huge grant set and excessive depth', async () => {
  await assert.rejects(runGrantCascade(['a'], async () => ({ checked: 10_001, affected: [] })),
    code('CASCADE_TOO_LARGE'));
  await assert.rejects(runGrantCascade(['0'], async (id) => ({ checked: 1, affected: [String(Number(id) + 1)] })),
    code('CASCADE_TOO_LARGE'));
});
