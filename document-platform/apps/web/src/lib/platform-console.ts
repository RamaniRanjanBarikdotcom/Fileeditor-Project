import type { CursorPage, TenantMember, WorkspaceRole, EffectivePermissions, GrantOverride } from './tenant-admin';

export const platformTenantTabs = ['overview', 'apps', 'members', 'roles', 'overrides', 'audit'] as const;
export function platformTenantTab(value: string | null | undefined) {
  return platformTenantTabs.find((tab) => tab === value) ?? 'overview';
}

export function minutesRemaining(expiresAt: string, now: number) {
  const remaining = Date.parse(expiresAt) - now;
  return Number.isFinite(remaining) ? Math.max(0, Math.ceil(remaining / 60_000)) : 0;
}

export function validImpersonationExit(response: { success: boolean; error?: { code: string } }) {
  return response.success || response.error?.code === 'SESSION_REVOKED' || response.error?.code === 'AUTH_REQUIRED';
}

export interface PlatformTenant {
  id: string;
  name: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING_DELETION';
  ownerUserId: string;
  owner?: { email: string };
  createdAt: string;
  suspendedReason: string | null;
  plan?: { name: string } | null;
  _count?: { members: number };
}

export interface PlatformTenantApp {
  key: string;
  name: string;
  isCore: boolean;
  catalogStatus: string;
  source?: string;
  status?: 'ENABLED' | 'DISABLED';
  enabled: boolean;
  expiresAt?: string | null;
  reason?: string | null;
}

export interface CatalogPermission {
  key: string;
  appKey: string;
  description: string;
  scope: 'PLATFORM' | 'TENANT';
  risk: 'HIGH' | 'LOW';
  grantable: boolean;
  deprecatedAt: string | null;
  planFeature: string | null;
  roles: { id: string; name: string; key: string; scope: string; organizationId: string | null }[];
}

export interface PlatformTenantDetail extends PlatformTenant {
  members?: CursorPage<TenantMember>;
  roles?: (Omit<WorkspaceRole, 'effectivePermissions' | 'permissionKeys'> & { permissions: { permissionKey: string }[] })[];
  apps?: PlatformTenantApp[];
  overrides?: GrantOverride[];
  usage: { operation: string; units: number }[];
  subscriptions: { status: string; product: { slug: string }; plan: { name: string } | null }[];
}

export interface PlatformUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  status: 'ACTIVE' | 'SUSPENDED';
  isSuperAdmin: boolean;
  createdAt: string;
  tokensValidAfter: string | null;
  memberships?: { id: string; status: string; organization: { id: string; name: string }; memberRoles: unknown[] }[];
  platformRoleAssignments?: { id: string; role: { id: string; name: string }; expiresAt: string | null }[];
  refreshSessions?: { id: string; createdAt: string; expiresAt: string; revokedAt: string | null }[];
}

export interface PlatformRole {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: { permissionKey: string }[];
}

export interface ImpersonationRecord {
  id: string;
  actorUserId: string;
  targetUserId: string;
  organizationId: string;
  reason: string;
  startedAt: string;
  expiresAt: string;
  endedAt: string | null;
}
export type PlatformMemberAccess = EffectivePermissions;
