import { ALL_PERMISSIONS, APP_MANIFESTS, type PermissionKey } from '@docconv/app-registry';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SubscriptionPlanTier, type Prisma, type TenantStatus } from '@prisma/client';
import type { AccessContext } from '../access/access-context';
import { AccessService } from '../access/access.service';
import { CeilingService } from '../access/ceiling.service';
import { AccessError } from '../access/errors';
import { RequestContext } from '../access/request-context';
import { AuditQueryService } from '../audit/audit-query.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../common/prisma.service';
import { GrantService } from '../tenancy/grant.service';
import { futureExpiry, type ReplaceMemberRolesDto, type TenantMembersQueryDto } from '../tenancy/tenant.dto';
import { ANONYMOUS_WORKSPACE_SLUG, TenantProvisioningService } from '../tenancy/tenant-provisioning.service';
import { TenantService } from '../tenancy/tenant.service';
import type {
  PlatformTenantsQueryDto, ProvisionPlatformTenantDto, TenantAppChangeDto, TenantCeilingOverridesDto,
} from './platform-tenants.dto';

type Tx = Prisma.TransactionClient;
type PlatformTenant = Prisma.OrganizationGetPayload<{ select: typeof tenantSelect }>;
const tenantSelect = {
  id: true, name: true, slug: true, ownerUserId: true, status: true, accessVersion: true, planId: true,
  suspendedAt: true, suspendedReason: true, createdAt: true, updatedAt: true,
} satisfies Prisma.OrganizationSelect;
const appSelect = {
  id: true, appKey: true, status: true, source: true, expiresAt: true, reason: true, changedByUserId: true,
} satisfies Prisma.TenantAppSelect;
const overrideSelect = {
  permissionKey: true, effect: true, reason: true, createdByUserId: true,
} satisfies Prisma.TenantPermissionOverrideSelect;
const visibleTenant = { slug: { not: ANONYMOUS_WORKSPACE_SLUG } };
const statusAction = {
  ACTIVE: 'platform.tenant.reactivated',
  SUSPENDED: 'platform.tenant.suspended',
  PENDING_DELETION: 'platform.tenant.delete_requested',
} as const;
const statusSnapshot = ({ status, suspendedAt, suspendedReason }: PlatformTenant) => ({ status, suspendedAt, suspendedReason });

function actorId() {
  const actor = RequestContext.access();
  if (!actor) throw new AccessError('AUTH_REQUIRED');
  return actor.userId;
}

function requiredReason(value: string) {
  const reason = value.trim();
  if (!reason) throw new BadRequestException('Enter a reason for this change.');
  return reason;
}

@Injectable()
export class PlatformTenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly ceiling: CeilingService,
    private readonly audit: AuditService,
    private readonly auditQuery: AuditQueryService,
    private readonly grants: GrantService,
    private readonly provisioning: TenantProvisioningService,
    private readonly tenants: TenantService,
  ) {}

  async list(filters: PlatformTenantsQueryDto) {
    const search = filters.search?.trim();
    const app = APP_MANIFESTS.find(({ key }) => key === filters.app);
    if (filters.app && !app) throw new BadRequestException('Choose a valid app.');
    if (filters.createdBefore && filters.createdAfter && new Date(filters.createdBefore) < new Date(filters.createdAfter)) {
      throw new BadRequestException('The tenant creation date range is invalid.');
    }
    const now = new Date();
    const limit = filters.limit ?? 50;
    const tier = Object.values(SubscriptionPlanTier).find((value) => value.toLowerCase() === filters.plan?.toLowerCase());
    const rows = await this.prisma.organization.findMany({
      where: {
        ...visibleTenant, id: filters.cursor ? { gt: filters.cursor } : undefined, status: filters.status,
        createdAt: { gte: filters.createdAfter ? new Date(filters.createdAfter) : undefined,
          lte: filters.createdBefore ? new Date(filters.createdBefore) : undefined },
        OR: search ? [{ name: { contains: search, mode: 'insensitive' } },
          { owner: { email: { contains: search, mode: 'insensitive' } } }] : undefined,
        tenantApps: app && !app.isCore ? { some: { appKey: app.key, status: 'ENABLED',
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } } : undefined,
        AND: filters.plan ? [{ OR: [
          { planId: filters.plan },
          ...(tier ? [{ plan: { tier } }] : []),
          { saasSubscriptions: { some: { status: 'ACTIVE', currentPeriodEnd: { gt: now },
            OR: [{ planId: filters.plan }, { plan: { key: filters.plan } }] } } },
        ] }] : undefined,
      },
      select: { ...tenantSelect, owner: { select: { email: true } },
        _count: { select: { members: true } }, plan: { select: { id: true, tier: true, name: true } } },
      orderBy: { id: 'asc' }, take: limit + 1,
    });
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)?.id ?? null : null };
  }

  async detail(id: string) {
    const tenant = await this.find(id);
    const [members, appDetails, recentAudit, plan, subscriptions, usage] = await Promise.all([
      this.access.can('platform.tenant_members.read') ? this.tenants.listMembers(id, {}) : undefined,
      this.access.can('platform.tenant_apps.read') ? this.apps(id) : undefined,
      this.access.can('platform.audit.read') ? this.auditQuery.list({ limit: 10 }, { organizationId: id }) : undefined,
      tenant.planId ? this.prisma.subscriptionPlan.findUnique({ where: { id: tenant.planId }, select: {
        id: true, tier: true, name: true, monthlyOpsLimit: true, retentionDays: true,
      } }) : null,
      this.prisma.saasSubscription.findMany({
        where: { organizationId: id }, select: {
          status: true, currentPeriodEnd: true, product: { select: { slug: true } },
          plan: { select: { id: true, name: true, key: true } },
        },
      }),
      this.prisma.usageRecord.groupBy({ by: ['operation'], where: { organizationId: id }, _sum: { units: true } }),
    ]);
    const roles = members ? await this.tenantRoles(id) : undefined;
    return { ...tenant, members, roles, ...appDetails, plan, subscriptions,
      usage: usage.map(({ operation, _sum }) => ({ operation, units: _sum.units ?? 0 })), recentAudit: recentAudit?.items };
  }

  async create(dto: ProvisionPlatformTenantDto) {
    return this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, 'platform.tenants.create');
      const owner = await tx.user.findFirst({ where: { id: dto.ownerUserId, status: 'ACTIVE' }, select: { id: true } });
      if (!owner) throw new NotFoundException('An active workspace owner was not found.');
      return (await this.provisioning.provision(tx, dto)).organization;
    });
  }

  rename(id: string, value: string) {
    const name = value.trim();
    if (!name) throw new BadRequestException('Enter a workspace name.');
    return this.change(id, 'platform.tenants.update', async (tx, before) => {
      const after = await tx.organization.update({
        where: { id }, data: { name, accessVersion: { increment: 1 } }, select: tenantSelect,
      });
      await this.record(tx, 'platform.tenant.renamed', id, 'Organization', id, { name: before.name }, { name });
      return after;
    });
  }

  setStatus(id: string, status: TenantStatus, value?: string) {
    const reason = status === 'SUSPENDED' ? requiredReason(value ?? '') : value?.trim();
    const permission = status === 'PENDING_DELETION' ? 'platform.tenants.delete' : 'platform.tenants.suspend';
    return this.change(id, permission, async (tx, before) => {
      if (before.status === status) return before;
      if (before.status === 'PENDING_DELETION' && status === 'SUSPENDED') {
        throw new ConflictException('Reactivate this workspace before suspending it.');
      }
      const blocked = status !== 'ACTIVE';
      const after = await tx.organization.update({
        where: { id }, select: tenantSelect,
        data: { status, accessVersion: { increment: 1 }, suspendedAt: blocked ? new Date() : null,
          suspendedReason: blocked ? reason ?? null : null },
      });
      await this.record(tx, statusAction[status], id, 'Organization', id, statusSnapshot(before), statusSnapshot(after));
      return after;
    });
  }

  async apps(id: string) {
    await this.find(id);
    const [records, overrides, current] = await Promise.all([
      this.prisma.tenantApp.findMany({ where: { organizationId: id }, select: appSelect, orderBy: { appKey: 'asc' } }),
      this.prisma.tenantPermissionOverride.findMany({
        where: { organizationId: id }, select: overrideSelect, orderBy: { permissionKey: 'asc' },
      }),
      this.resolveCeiling(id, this.prisma),
    ]);
    const byKey = new Map(records.map((record) => [record.appKey, record]));
    const apps = APP_MANIFESTS.map(({ key, name, isCore, status }) => ({
      key, name, isCore, catalogStatus: status, enabled: current.apps.has(key), ...byKey.get(key),
    }));
    return { apps, overrides };
  }

  async computedCeiling(id: string) {
    await this.find(id);
    const result = await this.resolveCeiling(id, this.prisma);
    return { apps: [...result.apps].sort(), permissions: [...result.ceiling].sort() };
  }

  setApp(id: string, appKey: string, dto: TenantAppChangeDto) {
    const app = APP_MANIFESTS.find(({ key }) => key === appKey);
    if (!app || app.isCore || app.status === 'RETIRED') throw new BadRequestException('Choose a configurable workspace app.');
    const reason = requiredReason(dto.reason);
    const expiresAt = futureExpiry(dto.expiresAt) ?? null;
    const changedByUserId = actorId();
    return this.change(id, 'platform.tenant_apps.manage', async (tx) => {
      const where = { organizationId_appKey: { organizationId: id, appKey } };
      const before = await tx.tenantApp.findUnique({ where, select: appSelect });
      const data = { status: dto.status, source: 'MANUAL' as const, saasSubscriptionId: null, expiresAt, changedByUserId, reason };
      const after = await tx.tenantApp.upsert({
        where, create: { organizationId: id, appKey, ...data }, update: data, select: appSelect,
      });
      await this.bump(tx, id);
      await this.record(tx, 'platform.tenant.app_changed', id, 'TenantApp', after.id, before, after, appKey);
      return after;
    });
  }

  setOverrides(id: string, dto: TenantCeilingOverridesDto) {
    const createdByUserId = actorId();
    const data = dto.items.map(({ permissionKey, effect, reason }) => {
      const permission = ALL_PERMISSIONS.get(permissionKey);
      if (permission?.scope !== 'TENANT' || permission.deprecated) {
        throw new BadRequestException('Choose a current tenant permission.');
      }
      return { organizationId: id, permissionKey, effect, reason: requiredReason(reason), createdByUserId };
    });
    return this.change(id, 'platform.tenant_apps.manage', async (tx) => {
      const where = { organizationId: id };
      const query = { where, select: overrideSelect, orderBy: { permissionKey: 'asc' } } as const;
      const before = await tx.tenantPermissionOverride.findMany(query);
      await tx.tenantPermissionOverride.deleteMany({ where });
      await tx.tenantPermissionOverride.createMany({ data });
      const after = await tx.tenantPermissionOverride.findMany(query);
      await this.bump(tx, id);
      await this.record(tx, 'platform.tenant.overrides_replaced', id, 'Organization', id, { overrides: before }, { overrides: after });
      return after;
    });
  }

  async members(id: string, filters: TenantMembersQueryDto) {
    await this.find(id);
    return this.tenants.listMembers(id, filters);
  }

  async memberPermissions(id: string, membershipId: string) {
    await this.find(id);
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: membershipId, organizationId: id }, select: { userId: true, user: { select: { status: true } } },
    });
    if (!member) throw new NotFoundException('Workspace member not found.');
    const explanation = member.user.status === 'ACTIVE' ? await this.access.explain(member.userId, id) : [];
    return { permissions: explanation.filter(({ allowed }) => allowed).map(({ key }) => key), explanation };
  }

  async setMemberRoles(id: string, membershipId: string, dto: ReplaceMemberRolesDto) {
    return this.change(id, 'platform.tenant_members.manage', async (tx, _before, staff) => {
      const { ceiling, apps } = await this.resolveCeiling(id, tx);
      const actor = { ...staff, organizationId: id, ceiling, apps, tenantPermissions: ceiling, roleKeys: ['owner'] };
      await this.grants.replaceRoles(actor, membershipId, dto.roleIds, futureExpiry(dto.expiresAt), { tx, organizationId: id });
      return tx.organizationMember.findUniqueOrThrow({
        where: { id: membershipId },
        select: { id: true, userId: true, status: true,
          memberRoles: { select: { roleId: true, expiresAt: true } } },
      });
    });
  }

  private async tenantRoles(id: string) {
    return this.prisma.role.findMany({
      where: { scope: 'TENANT', deletedAt: null, OR: [{ organizationId: id }, { organizationId: null, isSystem: true }] },
      select: { id: true, key: true, name: true, description: true, isSystem: true, bundle: true,
        permissions: { select: { permissionKey: true } } },
      orderBy: [{ isSystem: 'desc' }, { key: 'asc' }],
    });
  }

  private resolveCeiling(id: string, tx: Tx) {
    return this.ceiling.resolve(id, this.ceiling.deployment(), tx, new Date());
  }

  private async find(id: string, tx: Tx = this.prisma) {
    const tenant = await tx.organization.findFirst({ where: { id, ...visibleTenant }, select: tenantSelect });
    if (!tenant) throw new NotFoundException('Workspace not found.');
    return tenant;
  }

  private change<T>(id: string, permission: PermissionKey, work: (tx: Tx, tenant: PlatformTenant, actor: AccessContext) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      await this.grants.lockTenant(tx, id);
      const actor = await this.authorize(tx, permission);
      return work(tx, await this.find(id, tx), actor);
    }, { timeout: 60_000 });
  }

  private async authorize(tx: Tx, permission: PermissionKey) {
    const actor = await this.access.resolve(actorId(), null, { tx, impersonation: RequestContext.access()?.impersonation });
    this.access.assert(permission, actor);
    return actor;
  }

  private async bump(tx: Tx, id: string) {
    await tx.organization.update({ where: { id }, data: { accessVersion: { increment: 1 } } });
  }

  private record(tx: Tx, action: string, organizationId: string, resourceType: string, resourceId: string,
    beforeJson: unknown, afterJson: unknown, appKey?: string) {
    return this.audit.record({ category: 'ACCESS', action, organizationId, resourceType, resourceId, beforeJson, afterJson, appKey }, tx);
  }
}
