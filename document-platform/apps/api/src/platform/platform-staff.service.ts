import { ALL_PERMISSIONS, type PermissionKey } from '@docconv/app-registry';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { AccessContext } from '../access/access-context';
import { AccessService, liveGrant } from '../access/access.service';
import { AccessError } from '../access/errors';
import { RequestContext } from '../access/request-context';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../common/prisma.service';
import { GrantService, lockPlatformGrants } from '../tenancy/grant.service';
import { futureExpiry, type ReplaceMemberRolesDto, type CreateTenantRoleDto, type UpdateTenantRoleDto } from '../tenancy/tenant.dto';
import { ANONYMOUS_ACCOUNT_EMAIL, ANONYMOUS_WORKSPACE_SLUG } from '../tenancy/tenant-provisioning.service';

type Tx = Prisma.TransactionClient;
const roleScope = { scope: 'PLATFORM', organizationId: null, deletedAt: null } as const;
const permissions = { permissions: { select: { permissionKey: true } } } as const;
const userFields = {
  id: true, email: true, firstName: true, lastName: true, status: true,
  isSuperAdmin: true, createdAt: true, emailVerifiedAt: true, tokensValidAfter: true,
} satisfies Prisma.UserSelect;
const visibleUser = { email: { not: ANONYMOUS_ACCOUNT_EMAIL } };
const keys = (role: { permissions: readonly { permissionKey: string }[] }) =>
  role.permissions.map(({ permissionKey }) => permissionKey).sort();

function delegated(actor: AccessContext, list: readonly string[], scope: 'TENANT' | 'PLATFORM' = 'PLATFORM') {
  const missing = [...new Set(list)].filter((key) => {
    const permission = ALL_PERMISSIONS.get(key);
    return permission?.scope !== scope || permission.deprecated || permission.grantable === false ||
      (scope === 'PLATFORM' && !actor.isSuperAdmin && !actor.platformPermissions.has(key));
  }).sort();
  if (missing.length) throw new AccessError('PERMISSION_DELEGATION_EXCEEDED', undefined, { missing });
}

@Injectable()
export class PlatformStaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly grants: GrantService,
  ) {}

  async users(filters: { search?: string; cursor?: string; limit?: number; status?: 'ACTIVE' | 'SUSPENDED' }) {
    const search = filters.search?.trim();
    const limit = filters.limit ?? 50;
    const records = await this.prisma.user.findMany({
      where: { ...visibleUser, status: filters.status, id: filters.cursor ? { gt: filters.cursor } : undefined,
        OR: search ? [
          { email: { contains: search, mode: 'insensitive' } },
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
        ] : undefined },
      select: userFields, orderBy: { id: 'asc' }, take: limit + 1,
    });
    const items = records.slice(0, limit);
    return { items, nextCursor: records.length > limit ? items.at(-1)?.id ?? null : null };
  }

  async user(id: string) {
    const row = await this.prisma.user.findFirst({
      where: { id, ...visibleUser },
      select: { ...userFields,
        memberships: { where: { organization: { slug: { not: ANONYMOUS_WORKSPACE_SLUG } } }, select: {
          id: true, status: true, organization: { select: { id: true, name: true, status: true } },
          memberRoles: { where: { ...liveGrant(new Date()), role: { deletedAt: null } },
            select: { role: { select: { id: true, name: true, key: true } }, expiresAt: true } },
        } },
        platformRoleAssignments: { where: { ...liveGrant(new Date()), role: roleScope },
          select: { id: true, role: { select: { id: true, name: true } }, expiresAt: true } },
        refreshSessions: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20,
          select: { id: true, createdAt: true, expiresAt: true, revokedAt: true, activeOrganizationId: true } },
      },
    });
    if (!row) throw new NotFoundException('User not found.');
    return row;
  }

  changeUser(id: string, action: 'suspend' | 'reactivate' | 'sign-out', reason?: string) {
    const cleanReason = reason?.trim();
    if (action === 'suspend' && !cleanReason) throw new BadRequestException('Enter a reason for suspension.');
    return this.write('platform.users.manage', async (tx, actor) => {
      await tx.$executeRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
      const before = await this.findUser(tx, id);
      if (actor.userId === id) throw new AccessError('SELF_ASSIGNMENT_FORBIDDEN');
      if (before.isSuperAdmin && !actor.isSuperAdmin) throw new AccessError('TARGET_OUTRANKS_ACTOR');
      if (before.status === 'ACTIVE' && !actor.isSuperAdmin) {
        const target = await this.access.resolveUncached(id, null, tx);
        if ([...target.platformPermissions].some((key) => !actor.platformPermissions.has(key))) {
          throw new AccessError('TARGET_OUTRANKS_ACTOR');
        }
      }
      const revokes = action !== 'reactivate';
      const cutoff = revokes ? new Date(Math.max(Date.now() + 1, (before.tokensValidAfter?.getTime() ?? 0) + 1)) : undefined;
      const after = await tx.user.update({
        where: { id }, select: userFields, data: {
          status: action === 'suspend' ? 'SUSPENDED' : action === 'reactivate' ? 'ACTIVE' : undefined,
          tokensValidAfter: cutoff, accessVersion: { increment: 1 },
        },
      });
      const sessions = revokes ? await tx.refreshSession.updateMany({
        where: { userId: id, revokedAt: null }, data: { revokedAt: cutoff },
      }) : undefined;
      await this.audit.record({
        category: 'ACCESS', action: `platform.user.${action}`, organizationId: null, resourceType: 'User', resourceId: id,
        beforeJson: { status: before.status, tokensValidAfter: before.tokensValidAfter },
        afterJson: { status: after.status, tokensValidAfter: after.tokensValidAfter },
        metadataJson: { reason: cleanReason, revokedSessions: sessions?.count },
      }, tx);
      return after;
    });
  }

  roles() {
    return this.prisma.role.findMany({ where: roleScope, include: permissions, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  }

  role(id: string) {
    return this.findRole(this.prisma, id);
  }

  createRole(dto: CreateTenantRoleDto) {
    return this.write('platform.staff.manage', async (tx, actor) => {
      delegated(actor, dto.permissionKeys);
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('Enter a role name.');
      const role = await tx.role.create({
        data: { scope: 'PLATFORM', key: `platform-${randomUUID()}`, name, description: dto.description,
          createdByUserId: actor.userId, permissions: { create: dto.permissionKeys.map((permissionKey) => ({ permissionKey })) } },
        include: permissions,
      });
      await this.roleAudit(tx, 'platform.role.created', role.id, null, { name, permissionKeys: keys(role) });
      return role;
    });
  }

  changeRole(id: string, dto: UpdateTenantRoleDto | null) {
    return this.write('platform.staff.manage', async (tx, actor) => {
      const previous = await this.findRole(tx, id);
      if (previous.isSystem) throw new AccessError('SYSTEM_ROLE_READ_ONLY');
      delegated(actor, keys(previous));
      if (dto?.permissionKeys) delegated(actor, dto.permissionKeys);
      const name = dto?.name?.trim();
      if (name === '') throw new BadRequestException('Enter a role name.');
      const before = { name: previous.name, description: previous.description, permissionKeys: keys(previous) };
      const assignmentUsers = await tx.platformRoleAssignment.findMany({
        where: { roleId: id, ...liveGrant(new Date()) }, select: { userId: true },
      });
      if (!dto) {
        await tx.role.update({ where: { id }, data: { deletedAt: new Date() } });
        await tx.platformRoleAssignment.deleteMany({ where: { roleId: id } });
        await this.invalidate(tx, assignmentUsers, true);
        await this.roleAudit(tx, 'platform.role.deleted', id, before, null);
        return { deleted: true };
      }
      if (dto.permissionKeys) await this.replaceKeys(tx, id, dto.permissionKeys);
      const after = await tx.role.update({ where: { id }, data: { name, description: dto.description }, include: permissions });
      const afterKeys = new Set(keys(after));
      await this.invalidate(tx, assignmentUsers, before.permissionKeys.some((key) => !afterKeys.has(key)));
      await this.roleAudit(tx, 'platform.role.updated', id, before, { name: after.name, description: after.description, permissionKeys: [...afterKeys] });
      return after;
    });
  }

  assign(id: string, dto: ReplaceMemberRolesDto) {
    return this.write('platform.staff.manage', async (tx, actor) => {
      if (actor.userId === id) throw new AccessError('SELF_ASSIGNMENT_FORBIDDEN');
      const target = await this.findUser(tx, id);
      if (target.isSuperAdmin && !actor.isSuperAdmin) throw new AccessError('TARGET_OUTRANKS_ACTOR');
      const roles = await Promise.all(dto.roleIds.map((roleId) => this.findRole(tx, roleId)));
      roles.forEach((role) => delegated(actor, keys(role)));
      const existing = await tx.platformRoleAssignment.findMany({
        where: { userId: id }, include: { role: { include: permissions } }, orderBy: { roleId: 'asc' },
      });
      const now = new Date();
      const existingLive = existing.filter(({ role, expiresAt }) => !role.deletedAt && (!expiresAt || expiresAt > now));
      existingLive.forEach(({ role }) => delegated(actor, keys(role)));
      const expiresAt = futureExpiry(dto.expiresAt);
      await tx.platformRoleAssignment.deleteMany({ where: { userId: id, roleId: { notIn: dto.roleIds } } });
      for (const { id: roleId } of roles) {
        await tx.platformRoleAssignment.upsert({
          where: { userId_roleId: { userId: id, roleId } },
          create: { userId: id, roleId, expiresAt, grantedByUserId: actor.userId },
          update: expiresAt === undefined ? {} : { expiresAt, grantedByUserId: actor.userId },
        });
      }
      const value = (row: { roleId: string; expiresAt: Date | null }) => ({ roleId: row.roleId, expiresAt: row.expiresAt });
      const after = (await tx.platformRoleAssignment.findMany({
        where: { userId: id }, orderBy: { roleId: 'asc' },
      })).map(value);
      await this.invalidate(tx, [{ userId: id }], existingLive.some(({ roleId }) => !dto.roleIds.includes(roleId)));
      await this.roleAudit(tx, 'platform.staff.roles_replaced', id, existing.map(value), after, 'User');
      return after;
    });
  }

  updateTemplate(key: string, permissionKeys: readonly string[]) {
    if (key !== 'member' && key !== 'viewer') throw new AccessError('SYSTEM_ROLE_READ_ONLY');
    return this.write('platform.role_templates.manage', async (tx, actor) => {
      delegated(actor, permissionKeys, 'TENANT');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('access-catalog-sync'))`;
      const role = await tx.role.findFirstOrThrow({
        where: { key, organizationId: null, isSystem: true, scope: 'TENANT', deletedAt: null }, include: permissions,
      });
      const organizations = await tx.organizationMember.findMany({
        where: { memberRoles: { some: { roleId: role.id, ...liveGrant(new Date()) } } },
        distinct: ['organizationId'], select: { organizationId: true }, orderBy: { organizationId: 'asc' },
      });
      for (const { organizationId } of organizations) await this.grants.lockTenant(tx, organizationId);
      await this.replaceKeys(tx, role.id, permissionKeys);
      await tx.role.update({ where: { id: role.id }, data: { templateCustomized: true } });
      if (keys(role).some((permissionKey) => !permissionKeys.includes(permissionKey))) {
        const members = await tx.organizationMember.findMany({
          where: { status: 'ACTIVE', memberRoles: { some: { roleId: role.id, ...liveGrant(new Date()) } } },
          select: { organizationId: true, userId: true },
        });
        for (const member of members) await this.grants.cascadeFrom(member.organizationId, member.userId, tx);
      }
      await tx.organization.updateMany({ data: { accessVersion: { increment: 1 } } });
      await this.roleAudit(tx, 'platform.role_template.updated', role.id, { permissionKeys: keys(role) }, { permissionKeys });
      return { id: role.id, key, permissionKeys };
    });
  }

  private async invalidate(tx: Tx, assignments: readonly { userId: string }[], cascade: boolean) {
    const ids = [...new Set(assignments.map(({ userId }) => userId))];
    if (cascade) for (const id of ids) await this.grants.cascadePlatformFrom(id, tx);
    await tx.user.updateMany({ where: { id: { in: ids } }, data: { accessVersion: { increment: 1 } } });
  }

  private async replaceKeys(tx: Tx, roleId: string, keys: readonly string[]) {
    await tx.rolePermission.deleteMany({ where: { roleId, permissionKey: { notIn: [...keys] } } });
    await tx.rolePermission.createMany({ data: keys.map((permissionKey) => ({ roleId, permissionKey })), skipDuplicates: true });
  }

  private async findUser(tx: Tx, id: string) {
    const user = await tx.user.findFirst({ where: { id, ...visibleUser }, select: userFields });
    if (!user) throw new NotFoundException('User not found.');
    return user;
  }

  private async findRole(tx: Tx, id: string) {
    const role = await tx.role.findFirst({ where: { id, ...roleScope }, include: permissions });
    if (!role) throw new NotFoundException('Platform role not found.');
    return role;
  }

  private async write<T>(permission: PermissionKey, work: (tx: Tx, actor: AccessContext) => Promise<T>) {
    const context = RequestContext.access();
    if (!context) throw new AccessError('AUTH_REQUIRED');
    return this.prisma.$transaction(async (tx) => {
      await lockPlatformGrants(tx);
      const current = await this.access.resolve(context.userId, null, { tx, impersonation: context.impersonation });
      this.access.assert(permission, current);
      return work(tx, current);
    }, { timeout: 60_000 });
  }

  private roleAudit(tx: Tx, action: string, resourceId: string, beforeJson: unknown, afterJson: unknown, resourceType = 'Role') {
    return this.audit.record({
      category: 'ACCESS', action, organizationId: null, resourceType, resourceId, beforeJson, afterJson,
    }, tx);
  }
}
