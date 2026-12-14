import { APP_MANIFESTS, type PermissionKey } from '@docconv/app-registry';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { AccessContext } from '../access/access-context';
import { AccessService, liveGrant } from '../access/access.service';
import { AccessError } from '../access/errors';
import { RequestContext } from '../access/request-context';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../common/prisma.service';
import { expandedRole } from './grant-rules';
import { GrantService } from './grant.service';
import type { TenantMembersQueryDto, TransferOwnershipDto } from './tenant.dto';

export function currentTenant(): AccessContext & { organizationId: string } {
  const context = RequestContext.access();
  if (!context?.organizationId) throw new AccessError('TENANT_REQUIRED');
  return { ...context, organizationId: context.organizationId };
}

const memberDetails = {
  user: { select: { id: true, firstName: true, lastName: true, email: true } },
  memberRoles: { include: { role: { select: { id: true, key: true, name: true, deletedAt: true } } } },
} satisfies Prisma.OrganizationMemberInclude;
type MemberSummary = Prisma.OrganizationMemberGetPayload<{ include: typeof memberDetails }>;

@Injectable()
export class TenantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly grants: GrantService,
  ) {}

  async settings(organizationId: string) {
    const tenant = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, slug: true, status: true, ownerUserId: true, createdAt: true },
    });
    if (!tenant) throw new NotFoundException('Workspace not found.');
    return tenant;
  }

  async updateSettings(context: AccessContext & { organizationId: string }, name: string) {
    const cleanName = name.trim();
    if (!cleanName) throw new BadRequestException('Enter a workspace name.');
    return this.change(context, 'tenant.settings.update', async (tx, actor, organizationId) => {
      const before = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } });
      const after = await tx.organization.update({
        where: { id: organizationId },
        data: { name: cleanName, accessVersion: { increment: 1 } },
        select: { id: true, name: true, slug: true, status: true },
      });
      await this.record(tx, actor, organizationId, 'tenant.settings.updated', before, { name: after.name });
      return after;
    });
  }

  async apps(context: AccessContext & { organizationId: string }) {
    const records = await this.prisma.tenantApp.findMany({
      where: { organizationId: context.organizationId },
      select: { appKey: true, status: true, source: true, expiresAt: true },
    });
    const byApp = new Map(records.map((record) => [record.appKey, record]));
    return APP_MANIFESTS.filter(({ key, isCore }) => isCore || byApp.has(key)).map(({ key, name, description }) => ({
      key, name, description, enabled: context.apps.has(key), ...byApp.get(key),
    }));
  }

  async listMembers(organizationId: string, filters: TenantMembersQueryDto) {
    const limit = filters.limit ?? 50;
    const search = filters.search?.trim();
    const records = await this.prisma.organizationMember.findMany({
      where: {
        organizationId, id: filters.cursor ? { gt: filters.cursor } : undefined,
        ...(search && { user: { OR: [
          { email: { contains: search, mode: 'insensitive' } },
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
        ] } }),
      },
      include: memberDetails, orderBy: { id: 'asc' }, take: limit + 1,
    });
    const items = await this.summarizeMembers(organizationId, records.slice(0, limit));
    return { items, nextCursor: records.length > limit ? items.at(-1)?.id ?? null : null };
  }

  async getMember(organizationId: string, membershipId: string) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: membershipId, organizationId }, include: memberDetails,
    });
    if (!member) throw new NotFoundException('Workspace member not found.');
    const [result] = await this.summarizeMembers(organizationId, [member]);
    return result;
  }

  private async summarizeMembers(organizationId: string, members: MemberSummary[]) {
    const [recent, inviters] = await Promise.all([
      this.prisma.auditLog.groupBy({
        by: ['userId'],
        where: { organizationId, userId: { in: members.map(({ userId }) => userId) } },
        _max: { createdAt: true },
      }),
      this.prisma.user.findMany({
        where: { id: { in: [...new Set(members.flatMap(({ invitedByUserId }) => invitedByUserId ? [invitedByUserId] : []))] } },
        select: { id: true, firstName: true, lastName: true, email: true },
      }),
    ]);
    const timestamps = new Map(recent.map((entry) => [entry.userId, entry._max.createdAt]));
    const inviterById = new Map(inviters.map((entry) => [entry.id, entry]));
    const now = new Date();
    return members.map(({ memberRoles, user, id, userId, status, createdAt, updatedAt, invitedByUserId }) => ({
      id, userId, user, status, createdAt, updatedAt,
      roles: memberRoles.filter(({ expiresAt, role }) => !role.deletedAt && (!expiresAt || expiresAt > now))
        .map(({ role, expiresAt }) => ({ id: role.id, key: role.key, name: role.name, expiresAt })),
      invitedBy: invitedByUserId ? inviterById.get(invitedByUserId) ?? null : null,
      lastActivityAt: timestamps.get(userId) ?? null,
    }));
  }

  async memberPermissions(context: AccessContext & { organizationId: string }, membershipId: string) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: membershipId, organizationId: context.organizationId }, select: { userId: true },
    });
    if (!member) throw new NotFoundException('Workspace member not found.');
    const [explanation, overrides] = await Promise.all([
      this.access.explain(member.userId, context.organizationId),
      this.access.can('tenant.members.assign_roles', context) ? this.prisma.memberPermissionOverride.findMany({
        where: { membershipId, ...liveGrant(new Date()) }, orderBy: { permissionKey: 'asc' },
        select: { permissionKey: true, effect: true, expiresAt: true, reason: true },
      }) : undefined,
    ]);
    return {
      permissions: explanation.filter(({ allowed }) => allowed).map(({ key }) => key),
      ...(this.access.can('tenant.roles.read', context) && { explanation }),
      overrides,
    };
  }

  async memberGrants(context: AccessContext & { organizationId: string }, membershipId: string) {
    const organizationId = context.organizationId;
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: membershipId, organizationId }, select: { userId: true },
    });
    if (!member) throw new NotFoundException('Workspace member not found.');
    const grantor = await this.access.resolve(member.userId, organizationId, { allowInactiveTenant: true });
    const valid = liveGrant(new Date());
    const [roles, overrides] = await Promise.all([
      this.prisma.memberRole.findMany({
        where: { grantedByUserId: member.userId, ...valid, membership: { organizationId }, role: { deletedAt: null } },
        include: { role: { include: { permissions: true } } },
      }),
      this.prisma.memberPermissionOverride.findMany({
        where: { grantedByUserId: member.userId, ...valid, membership: { organizationId } },
      }),
    ]);
    return {
      roles: roles.map(({ role, ...grant }) => ({
        ...grant, roleName: role.name,
        exceedsGrantor: !grantor.isSuperAdmin &&
          [...expandedRole(grantor.ceiling, role)].some((key) => !grantor.tenantPermissions.has(key)),
      })),
      overrides: overrides.map((grant) => ({
        ...grant,
        exceedsGrantor: !grantor.isSuperAdmin && grant.effect === 'ALLOW' &&
          grantor.ceiling.has(grant.permissionKey) && !grantor.tenantPermissions.has(grant.permissionKey),
      })),
    };
  }

  async roles(context: AccessContext & { organizationId: string }) {
    const roles = await this.prisma.role.findMany({
      where: { scope: 'TENANT', deletedAt: null, OR: [
        { organizationId: context.organizationId }, { organizationId: null, isSystem: true },
      ] },
      include: { permissions: true }, orderBy: [{ isSystem: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    });
    return roles.map(({ permissions, ...role }) => ({
      ...role, permissionKeys: permissions.map(({ permissionKey }) => permissionKey),
      effectivePermissions: [...expandedRole(context.ceiling, { ...role, permissions })],
    }));
  }

  permissions(context: AccessContext) {
    return APP_MANIFESTS.map((app) => ({
      appKey: app.key, appName: app.name,
      permissions: app.permissions.filter(({ key }) => context.ceiling.has(key)).map((permission) => ({
        ...permission, canGrant: permission.grantable !== false &&
          (context.isSuperAdmin || context.tenantPermissions.has(permission.key)),
      })),
    })).filter(({ permissions }) => permissions.length > 0);
  }

  async transferOwnership(context: AccessContext & { organizationId: string }, dto: TransferOwnershipDto) {
    return this.change(context, 'tenant.ownership.transfer', async (tx, actor, organizationId) => {
      const ownerId = actor.membershipId;
      if (!ownerId || !actor.roleKeys.includes('owner')) throw new AccessError('PERMISSION_DENIED');
      if (ownerId === dto.membershipId) throw new AccessError('SELF_ASSIGNMENT_FORBIDDEN');
      const user = await tx.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { passwordHash: true } });
      if (!await bcrypt.compare(dto.password, user.passwordHash)) throw new AccessError('PERMISSION_DENIED');
      const target = await tx.organizationMember.findFirst({
        where: { id: dto.membershipId, organizationId, status: 'ACTIVE', user: { status: 'ACTIVE' } },
        select: { id: true, userId: true },
      });
      if (!target) throw new NotFoundException('Active workspace member not found.');
      const templates = await tx.role.findMany({ where: {
        organizationId: null, scope: 'TENANT', isSystem: true, deletedAt: null, key: { in: ['owner', 'admin'] },
      } });
      const owner = templates.find(({ key }) => key === 'owner');
      const admin = templates.find(({ key }) => key === 'admin');
      if (!owner || !admin) throw new Error('Ownership role templates are missing.');
      const before = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { ownerUserId: true } });
      await tx.memberRole.upsert({
        where: { membershipId_roleId: { membershipId: target.id, roleId: owner.id } },
        create: { membershipId: target.id, roleId: owner.id },
        update: { expiresAt: null, grantedByUserId: null },
      });
      await tx.memberRole.upsert({
        where: { membershipId_roleId: { membershipId: ownerId, roleId: admin.id } },
        create: { membershipId: ownerId, roleId: admin.id },
        update: { expiresAt: null, grantedByUserId: null },
      });
      await tx.memberRole.delete({ where: { membershipId_roleId: { membershipId: ownerId, roleId: owner.id } } });
      await tx.organizationMember.update({ where: { id: ownerId }, data: { role: 'ADMIN' } });
      await tx.organizationMember.update({ where: { id: target.id }, data: { role: 'OWNER' } });
      const updated = await tx.organization.update({
        where: { id: organizationId }, data: { ownerUserId: target.userId, accessVersion: { increment: 1 } },
        select: { ownerUserId: true },
      });
      await this.grants.cascadeFrom(organizationId, actor.userId, tx);
      await this.record(tx, actor, organizationId, 'tenant.ownership.transferred', before, updated);
      return updated;
    });
  }

  async requestDeletion(context: AccessContext & { organizationId: string }, reason?: string) {
    return this.change(context, 'tenant.delete', async (tx, actor, organizationId) => {
      if (!actor.roleKeys.includes('owner')) throw new AccessError('PERMISSION_DENIED');
      const before = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { status: true } });
      const after = await tx.organization.update({
        where: { id: organizationId },
        data: { status: 'PENDING_DELETION', suspendedAt: new Date(), suspendedReason: reason, accessVersion: { increment: 1 } },
        select: { status: true, suspendedAt: true },
      });
      await this.record(tx, actor, organizationId, 'tenant.delete.requested', before, after);
      return after;
    });
  }

  private change<T>(
    context: AccessContext & { organizationId: string }, permission: PermissionKey,
    work: (tx: Prisma.TransactionClient, actor: AccessContext, organizationId: string) => Promise<T>,
  ) {
    const { organizationId } = context;
    return this.prisma.$transaction(async (tx) => {
      await this.grants.lockTenant(tx, organizationId);
      const fresh = await this.access.resolve(context.userId, organizationId, { tx, impersonation: context.impersonation });
      this.access.assert(permission, fresh);
      return work(tx, fresh, organizationId);
    }, { timeout: 60_000 });
  }

  private async record(
    tx: Prisma.TransactionClient, actor: AccessContext, organizationId: string, action: string,
    beforeJson: unknown, afterJson: unknown,
  ) {
    await this.audit.record({
      category: 'ACCESS', action, organizationId, userId: actor.userId,
      impersonatorUserId: actor.impersonation?.actorUserId,
      resourceType: 'Organization', resourceId: organizationId, beforeJson, afterJson,
    }, tx);
  }
}
