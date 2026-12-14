import { ALL_PERMISSIONS } from '@docconv/app-registry';
import type { RoleBundle } from '@prisma/client';
import type { AccessContext } from '../access/access-context';
import { tenantGrants } from '../access/access.service';
import { AccessError } from '../access/errors';

export interface DelegatableRole {
  key: string;
  bundle: RoleBundle;
  isSystem: boolean;
  permissions: readonly { permissionKey: string }[];
}

export function expandedRole(ceiling: ReadonlySet<string>, role: DelegatableRole): Set<string> {
  return tenantGrants(ceiling, [{ bundle: role.bundle, permissionKeys: role.permissions.map(({ permissionKey }) => permissionKey) }], []);
}

export function assertGrantableTenantKeys(actor: AccessContext, keys: readonly string[]): void {
  const catalog = [...new Set(keys)].sort().map((key) => ({ key, permission: ALL_PERMISSIONS.get(key) }));
  const missingPlan = catalog.filter(({ key, permission }) =>
    permission?.scope === 'TENANT' && permission.planFeature && !actor.ceiling.has(key),
  ).map(({ key }) => key);
  if (missingPlan.length) throw new AccessError('NOT_IN_TENANT_PLAN', undefined, { missing: missingPlan });

  const missing = catalog.filter(({ key, permission }) =>
    permission?.scope !== 'TENANT' || permission.deprecated || permission.grantable === false ||
    !actor.ceiling.has(key) || (!actor.isSuperAdmin && !actor.tenantPermissions.has(key)),
  ).map(({ key }) => key);
  if (missing.length) throw new AccessError('PERMISSION_DELEGATION_EXCEEDED', undefined, { missing });
}

export function assertEditableRole(role: DelegatableRole): void {
  if (role.isSystem) throw new AccessError('SYSTEM_ROLE_READ_ONLY');
}

export function assertRoleDelegable(actor: AccessContext, role: DelegatableRole): void {
  if (!role.isSystem) assertGrantableTenantKeys(actor, role.permissions.map(({ permissionKey }) => permissionKey));
  if (actor.isSuperAdmin) return;
  const missing = [...expandedRole(actor.ceiling, role)].filter((key) => !actor.tenantPermissions.has(key)).sort();
  if (missing.length || (role.isSystem && role.key === 'owner' && !actor.roleKeys.includes('owner'))) {
    throw new AccessError('PERMISSION_DELEGATION_EXCEEDED', undefined, { missing });
  }
}

export function assertOtherMember(actor: AccessContext, targetUserId: string): void {
  if (!actor.isSuperAdmin && actor.userId === targetUserId) throw new AccessError('SELF_ASSIGNMENT_FORBIDDEN');
}

export function assertTargetWithinAccess(actor: AccessContext, target: ReadonlySet<string>): void {
  if (!actor.isSuperAdmin && [...target].some((key) => !actor.tenantPermissions.has(key))) {
    throw new AccessError('TARGET_OUTRANKS_ACTOR');
  }
}

const MAX_CASCADE_GRANTS = 10_000;
const MAX_CASCADE_DEPTH = 20;

export async function runGrantCascade(
  seeds: readonly string[],
  visit: (userId: string, remaining: number) => Promise<{ checked: number; affected: string[] }>,
): Promise<number> {
  const queue = [...new Set(seeds)].map((userId) => ({ userId, depth: 0 }));
  let checked = 0;
  let revoked = 0;
  for (const { userId, depth } of queue) {
    if (depth > MAX_CASCADE_DEPTH) throw new AccessError('CASCADE_TOO_LARGE');
    const result = await visit(userId, MAX_CASCADE_GRANTS - checked);
    checked += result.checked;
    revoked += result.affected.length;
    if (checked > MAX_CASCADE_GRANTS) throw new AccessError('CASCADE_TOO_LARGE');
    // Revisit nodes only after a real revocation. A cycle cannot create grants.
    queue.push(...[...new Set(result.affected)].map((affected) => ({ userId: affected, depth: depth + 1 })));
  }
  return revoked;
}
