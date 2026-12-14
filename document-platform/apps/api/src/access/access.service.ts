import { Injectable } from '@nestjs/common';
import type { Prisma, RoleBundle, UserStatus } from '@prisma/client';
import {
  ALL_PERMISSIONS, getPermission, MANIFEST_HASH, type PermissionKey,
} from '@docconv/app-registry';
import { PrismaService } from '../common/prisma.service';
import { AccessCacheService } from './access-cache.service';
import type { AccessContext } from './access-context';
import { CeilingService, type PermissionOverride } from './ceiling.service';
import { AccessError, type AccessErrorCode } from './errors';
import { RequestContext } from './request-context';

export interface AccessPrincipal {
  id: string;
  status: UserStatus;
  isSuperAdmin: boolean;
  accessVersion: number;
}

interface RoleGrant {
  bundle: RoleBundle;
  permissionKeys: readonly string[];
}

interface ResolveOptions {
  principal?: AccessPrincipal;
  tx?: Prisma.TransactionClient;
  allowInactiveTenant?: boolean;
  impersonation?: AccessContext['impersonation'];
}

interface Resolution {
  context: AccessContext;
  roles: Array<RoleGrant & { key: string }>;
  overrides: PermissionOverride[];
}

const roleSelection = {
  key: true,
  bundle: true,
  permissions: { select: { permissionKey: true } },
} satisfies Prisma.RoleSelect;

export function liveGrant(now: Date) {
  return { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
}

function roleContains(grant: RoleGrant, key: string): boolean {
  const permission = ALL_PERMISSIONS.get(key);
  if (!permission || permission.deprecated) return false;
  if (grant.bundle === 'ALL_IN_CEILING') return true;
  if (permission.grantable === false) return false;
  return grant.bundle === 'ALL_GRANTABLE_IN_CEILING' || grant.permissionKeys.includes(key);
}

export function tenantGrants(
  ceiling: ReadonlySet<string>, roles: readonly RoleGrant[], overrides: readonly PermissionOverride[],
): Set<string> {
  const effects = new Map(overrides.map(({ permissionKey, effect }) => [permissionKey, effect]));
  const ownerBundle = roles.some(({ bundle }) => bundle === 'ALL_IN_CEILING');
  const administratorBundle = roles.some(({ bundle }) => bundle === 'ALL_GRANTABLE_IN_CEILING');
  const explicitPermissions = new Set<string>();
  if (!ownerBundle && !administratorBundle) {
    for (const { permissionKeys } of roles) {
      for (const key of permissionKeys) explicitPermissions.add(key);
    }
  }
  const granted = new Set<string>();
  for (const key of ceiling) {
    const effect = effects.get(key);
    const permission = ALL_PERMISSIONS.get(key);
    if (effect === 'DENY' || !permission || permission.deprecated) continue;
    if (ownerBundle || (permission.grantable !== false &&
      (administratorBundle || effect === 'ALLOW' || explicitPermissions.has(key)))) {
      granted.add(key);
    }
  }
  return granted;
}

@Injectable()
export class AccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ceilingService: CeilingService,
    private readonly cache: AccessCacheService,
  ) {}

  async resolve(userId: string, organizationId: string | null, options: ResolveOptions = {}): Promise<AccessContext> {
    return (await this.load(userId, organizationId, options, true)).context;
  }

  async resolveUncached(
    userId: string, organizationId: string | null, tx: Prisma.TransactionClient = this.prisma,
  ): Promise<AccessContext> {
    return (await this.load(userId, organizationId, { tx }, false)).context;
  }

  private async load(
    userId: string, organizationId: string | null, options: ResolveOptions, useCache: boolean,
  ): Promise<Resolution> {
    const db = options.tx ?? this.prisma;
    const now = new Date();
    const [user, tenant] = await Promise.all([
      !options.tx && options.principal?.id === userId ? options.principal : db.user.findUnique({
        where: { id: userId },
        select: { id: true, status: true, isSuperAdmin: true, accessVersion: true },
      }),
      organizationId ? db.organization.findUnique({
        where: { id: organizationId },
        select: {
          id: true, status: true, accessVersion: true,
          members: { where: { userId }, select: { id: true, status: true }, take: 1 },
        },
      }) : null,
    ]);
    if (!user || user.status !== 'ACTIVE') throw new AccessError('AUTH_REQUIRED');
    const superAdmin = user.isSuperAdmin && !options.impersonation;
    const membership = tenant?.members[0];
    if (organizationId && (!tenant || (!membership && !superAdmin))) throw new AccessError('PERMISSION_DENIED');
    if (membership && membership.status !== 'ACTIVE' && !superAdmin && !options.allowInactiveTenant) {
      throw new AccessError('MEMBERSHIP_SUSPENDED');
    }
    if (tenant && tenant.status !== 'ACTIVE' && !options.allowInactiveTenant) {
      throw new AccessError('TENANT_SUSPENDED');
    }
    const usableMembership = membership?.status === 'ACTIVE' ? membership : undefined;
    const deployment = this.ceilingService.deployment();
    const canCache = useCache && !options.tx && !options.impersonation;
    const cacheKey = AccessCacheService.key(
      userId, organizationId, user.accessVersion, tenant?.accessVersion ?? 0, MANIFEST_HASH, deployment.hash,
    );
    if (canCache) {
      const cached = await this.cache.get(cacheKey);
      if (cached) return { context: cached, roles: [], overrides: [] };
    }

    const [platformGrants, memberRoles, overrides, tenantCeiling] = await Promise.all([
      superAdmin ? [] : db.platformRoleAssignment.findMany({
        where: { userId, ...liveGrant(now), role: { scope: 'PLATFORM', organizationId: null, deletedAt: null } },
        select: { expiresAt: true, role: { select: roleSelection } },
      }),
      usableMembership && tenant ? db.memberRole.findMany({
        where: {
          membershipId: usableMembership.id,
          ...liveGrant(now),
          role: {
            scope: 'TENANT',
            deletedAt: null,
            OR: [{ organizationId: tenant.id }, { organizationId: null, isSystem: true }],
          },
        },
        select: { expiresAt: true, role: { select: roleSelection } },
      }) : [],
      usableMembership ? db.memberPermissionOverride.findMany({
        where: { membershipId: usableMembership.id, ...liveGrant(now) },
        select: { permissionKey: true, effect: true, expiresAt: true },
      }) : [],
      tenant ? this.ceilingService.resolve(tenant.id, deployment, db, now) : undefined,
    ]);
    const roles = memberRoles.map(({ role }) => ({
      key: role.key, bundle: role.bundle, permissionKeys: role.permissions.map(({ permissionKey }) => permissionKey),
    }));
    const platformKeys = superAdmin ? [...ALL_PERMISSIONS.keys()] :
      platformGrants.flatMap(({ role }) => role.permissions.map(({ permissionKey }) => permissionKey));
    const platformPermissions = new Set(platformKeys.filter((key) => {
      const permission = ALL_PERMISSIONS.get(key);
      return permission?.scope === 'PLATFORM' && !permission.deprecated &&
        deployment.apps.has(permission.appKey);
    }));
    const ceiling = tenantCeiling?.ceiling ?? new Set<string>();
    const granted = superAdmin ? new Set(ceiling) : tenantGrants(ceiling, roles, overrides);
    const context: AccessContext = {
      userId,
      organizationId,
      isSuperAdmin: superAdmin,
      apiKeysEnabled: deployment.apiKeysEnabled,
      ...(options.impersonation && { impersonation: options.impersonation }),
      ...(tenant && { tenantStatus: tenant.status }),
      ...(membership && { membershipId: membership.id, memberStatus: membership.status }),
      roleKeys: [...new Set([...roles.map(({ key }) => key), ...platformGrants.map(({ role }) => role.key)])].sort(),
      apps: superAdmin && tenant ? deployment.apps : tenantCeiling?.apps ?? new Set(),
      ceiling,
      tenantPermissions: granted,
      platformPermissions,
      versions: { user: user.accessVersion, tenant: tenant?.accessVersion ?? 0, manifest: MANIFEST_HASH },
    };
    if (canCache) {
      await this.cache.set(cacheKey, context, Math.min(
        tenantCeiling?.nextExpiry ?? Infinity,
        ...[...platformGrants, ...memberRoles, ...overrides].map(({ expiresAt }) => expiresAt?.getTime() ?? Infinity),
      ));
    }
    return { context, roles, overrides };
  }

  can(key: PermissionKey, context = RequestContext.access()): boolean {
    const permission = getPermission(key);
    if (!context || permission.deprecated || (context.impersonation && permission.blockedDuringImpersonation)) return false;
    if (permission.scope === 'PLATFORM') return context.isSuperAdmin || context.platformPermissions.has(key);
    if (!context.organizationId || !context.apps.has(permission.appKey)) return false;
    if (key === 'tenant.api_keys.manage' && !context.apiKeysEnabled) return false;
    if (context.tenantStatus && context.tenantStatus !== 'ACTIVE' &&
      key !== 'tenant.billing.read' && key !== 'tenant.billing.manage') return false;
    if (context.isSuperAdmin) return true;
    if (context.memberStatus && context.memberStatus !== 'ACTIVE') return false;
    return context.tenantPermissions.has(key);
  }

  async canBypassLimits(userId: string, organizationId: string, tx?: Prisma.TransactionClient): Promise<boolean> {
    const request = RequestContext.access();
    if (request?.impersonation) return false;
    const actor = request?.userId === userId && request.organizationId === organizationId
      ? request
      : tx ? await this.resolveUncached(userId, null, tx) : await this.resolve(userId, null);
    return this.can('platform.limits.bypass', actor);
  }

  assert(key: PermissionKey, context = RequestContext.access()): void {
    if (!this.can(key, context)) throw new AccessError(this.reasonFor(context, [key]), key);
  }

  async assertForUser(key: PermissionKey, userId: string, organizationId: string | null): Promise<void> {
    const request = RequestContext.access();
    const actor = request?.userId === userId && request.organizationId === organizationId
      ? request
      : await this.resolve(userId, organizationId);
    this.assert(key, actor);
  }

  reasonFor(context: AccessContext | undefined, keys: readonly PermissionKey[]): AccessErrorCode {
    if (!context) return 'AUTH_REQUIRED';
    const permissions = keys.map(getPermission);
    if (context.impersonation && permissions.some((permission) => permission.blockedDuringImpersonation)) {
      return 'IMPERSONATION_BLOCKED';
    }
    const tenant = permissions.filter((permission) => permission.scope === 'TENANT');
    if (tenant.length > 0 && !context.organizationId) return 'TENANT_REQUIRED';
    if (tenant.length > 0) {
      if (!context.isSuperAdmin && context.memberStatus && context.memberStatus !== 'ACTIVE') return 'MEMBERSHIP_SUSPENDED';
      if (context.tenantStatus && context.tenantStatus !== 'ACTIVE' &&
        tenant.some(({ key }) => key !== 'tenant.billing.read' && key !== 'tenant.billing.manage')) return 'TENANT_SUSPENDED';
    }
    if (tenant.some((permission) => !context.apps.has(permission.appKey) ||
      (permission.key === 'tenant.api_keys.manage' && !context.apiKeysEnabled))) return 'APP_DISABLED';
    if (tenant.some((permission) => permission.planFeature && !context.ceiling.has(permission.key))) {
      return 'NOT_IN_TENANT_PLAN';
    }
    return 'PERMISSION_DENIED';
  }

  forUser(userId: string, organizationId: string): Promise<AccessContext> {
    return this.resolve(userId, organizationId);
  }

  async forSystem(organizationId: string | null): Promise<AccessContext> {
    const tenant = organizationId ? await this.prisma.organization.findUnique({
      where: { id: organizationId }, select: { status: true, accessVersion: true },
    }) : null;
    const deployment = this.ceilingService.deployment();
    const resolved = organizationId && tenant?.status === 'ACTIVE'
      ? await this.ceilingService.resolve(organizationId, deployment, this.prisma, new Date())
      : undefined;
    const ceiling = resolved?.ceiling ?? new Set<string>();
    return {
      userId: 'system',
      organizationId,
      actorType: 'SYSTEM',
      apiKeysEnabled: deployment.apiKeysEnabled,
      isSuperAdmin: false,
      ...(tenant && { tenantStatus: tenant.status }),
      roleKeys: [],
      apps: resolved?.apps ?? new Set(),
      ceiling,
      tenantPermissions: ceiling,
      platformPermissions: new Set(),
      versions: { user: 0, tenant: tenant?.accessVersion ?? 0, manifest: MANIFEST_HASH },
    };
  }

  isSuperAdmin(context = RequestContext.access()): boolean {
    return context?.isSuperAdmin ?? false;
  }

  async explain(userId: string, organizationId: string) {
    const { context, roles, overrides } = await this.load(userId, organizationId, { allowInactiveTenant: true }, false);
    const effects = new Map(overrides.map(({ permissionKey, effect }) => [permissionKey, effect]));
    return [...ALL_PERMISSIONS.values()].filter((permission) => permission.scope === 'TENANT').map((permission) => {
      const key = permission.key as PermissionKey;
      const allowed = this.can(key, context);
      return {
        key,
        allowed,
        roleKeys: allowed ? roles.filter((role) => roleContains(role, key)).map((role) => role.key) : [],
        override: effects.get(key),
        ...(allowed ? { superAdmin: context.isSuperAdmin } : { reason: this.reasonFor(context, [key]) }),
      };
    });
  }
}
