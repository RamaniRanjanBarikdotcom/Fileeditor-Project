import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ALL_PERMISSIONS } from '@docconv/app-registry';
import type { GrantEffect, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { AccessContext } from '../access/access-context';
import { AccessService, liveGrant, tenantGrants } from '../access/access.service';
import { AccessError } from '../access/errors';
import { lockTenant } from '../access/tenant-apps.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../common/prisma.service';
import {
  assertEditableRole, assertGrantableTenantKeys, assertOtherMember, assertRoleDelegable, assertTargetWithinAccess,
  expandedRole, runGrantCascade,
} from './grant-rules';

type Tx = Prisma.TransactionClient;
export const lockPlatformGrants = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform-access-mutations'))`;
const roleDetails = { permissions: true } satisfies Prisma.RoleInclude;
const memberGrants = {
  memberRoles: { include: { role: { include: roleDetails } } },
  overrides: true,
  user: { select: { isSuperAdmin: true } },
} satisfies Prisma.OrganizationMemberInclude;
type Role = Prisma.RoleGetPayload<{ include: typeof roleDetails }>;
type Member = Prisma.OrganizationMemberGetPayload<{ include: typeof memberGrants }>;

export interface TenantRoleInput {
  name: string;
  description?: string | null;
  permissionKeys: readonly string[];
}

export interface MemberOverrideInput {
  permissionKey: string;
  effect: GrantEffect;
  expiresAt?: Date | null;
  reason?: string | null;
}

const roleSnapshot = (role: Role) => ({
  name: role.name,
  description: role.description,
  permissions: role.permissions.map(({ permissionKey }) => permissionKey).sort(),
});
const grantSnapshot = (member: Member) => ({
  status: member.status,
  roles: member.memberRoles.map(({ roleId, expiresAt, grantedByUserId }) => ({ roleId, expiresAt, grantedByUserId })),
  overrides: member.overrides.map(({ permissionKey, effect, expiresAt, grantedByUserId, reason }) =>
    ({ permission: permissionKey, effect, expiresAt, grantedByUserId, reason })),
});
const expiresLater = (value: Date | null, now: Date) => !value || value > now;

@Injectable()
export class GrantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  async lockTenant(tx: Tx, organizationId: string): Promise<void> {
    await lockTenant(tx, organizationId);
  }

  private transaction<T>(
    requested: AccessContext,
    work: (tx: Tx, actor: AccessContext, organizationId: string) => Promise<T>,
  ): Promise<T> {
    const organizationId = requested.organizationId;
    if (!organizationId) throw new AccessError('TENANT_REQUIRED');
    return this.prisma.$transaction(async (tx) => {
      await this.lockTenant(tx, organizationId);
      const actor = await this.access.resolve(requested.userId, organizationId, { tx, impersonation: requested.impersonation });
      return work(tx, actor, organizationId);
    }, { timeout: 60_000 });
  }

  async createRole(requested: AccessContext, input: TenantRoleInput) {
    return this.transaction(requested, async (tx, actor, organizationId) => {
      this.access.assert('tenant.roles.manage', actor);
      assertGrantableTenantKeys(actor, input.permissionKeys);
      const role = await tx.role.create({
        data: {
          organizationId, scope: 'TENANT', key: `custom-${randomUUID()}`,
          name: input.name, description: input.description, createdByUserId: actor.userId,
          permissions: { create: [...new Set(input.permissionKeys)].map((permissionKey) => ({ permissionKey })) },
        },
        include: roleDetails,
      });
      await this.finish(tx, actor, organizationId, 'access.role.created', 'Role', role.id, null, roleSnapshot(role));
      return role;
    });
  }

  async updateRole(requested: AccessContext, id: string, input: Partial<TenantRoleInput>) {
    return this.transaction(requested, async (tx, actor, organizationId) => {
      this.access.assert('tenant.roles.manage', actor);
      const original = await this.role(tx, organizationId, id);
      assertEditableRole(original);
      const before = roleSnapshot(original);
      const keys = [...new Set(input.permissionKeys ?? before.permissions)];
      assertGrantableTenantKeys(actor, keys);
      const removed = before.permissions.some((key) => !keys.includes(key) && actor.ceiling.has(key));
      const role = await tx.role.update({
        where: { id },
        data: {
          name: input.name, description: input.description,
          ...(input.permissionKeys && { permissions: {
            deleteMany: { permissionKey: { notIn: keys } },
            createMany: { data: keys.map((permissionKey) => ({ permissionKey })), skipDuplicates: true },
          } }),
        },
        include: roleDetails,
      });
      if (removed) await this.cascadeRoleHolders(tx, organizationId, id);
      await this.finish(tx, actor, organizationId, 'access.role.edited', 'Role', id, before, roleSnapshot(role));
      return role;
    });
  }

  async deleteRole(requested: AccessContext, id: string) {
    return this.transaction(requested, async (tx, actor, organizationId) => {
      this.access.assert('tenant.roles.manage', actor);
      const role = await this.role(tx, organizationId, id);
      assertEditableRole(role);
      const effective = expandedRole(actor.ceiling, role);
      assertGrantableTenantKeys(actor, [...effective]);
      await tx.role.update({ where: { id }, data: { deletedAt: new Date() } });
      if (effective.size) await this.cascadeRoleHolders(tx, organizationId, id);
      await this.finish(tx, actor, organizationId, 'access.role.deleted', 'Role', id, roleSnapshot(role), null);
      return { deleted: true };
    });
  }

  async replaceRoles(
    requested: AccessContext, membershipId: string, roleIds: readonly string[], expiresAt?: Date | null,
    platformTransaction?: { tx: Tx; organizationId: string },
  ) {
    const replace = async (tx: Tx, actor: AccessContext, organizationId: string) => {
      const member = await this.member(tx, organizationId, membershipId);
      assertOtherMember(actor, member.userId);
      if (!platformTransaction) this.access.assert('tenant.members.assign_roles', actor);
      const affectedRoles = await Promise.all([...new Set(roleIds)].map((id) => this.role(tx, organizationId, id)));
      for (const role of affectedRoles) assertRoleDelegable(actor, role);
      const before = this.effective(actor.ceiling, member);
      assertTargetWithinAccess(actor, before);
      const originalOwner = member.memberRoles.find(({ role }) => role.isSystem && role.key === 'owner');
      const retainsPermanentOwner = affectedRoles.some(({ isSystem, key }) => isSystem && key === 'owner') &&
        (expiresAt === null || (expiresAt === undefined && (!originalOwner || originalOwner.expiresAt === null)));
      if (originalOwner && member.status === 'ACTIVE' && !retainsPermanentOwner) {
        await this.assertRemainingOwner(tx, organizationId, member.id);
      }

      await tx.memberRole.deleteMany({ where: { membershipId, roleId: { notIn: affectedRoles.map(({ id }) => id) } } });
      for (const role of affectedRoles) {
        await tx.memberRole.upsert({
          where: { membershipId_roleId: { membershipId, roleId: role.id } },
          create: { membershipId, roleId: role.id, expiresAt, grantedByUserId: actor.userId },
          update: expiresAt === undefined ? {} : { expiresAt, grantedByUserId: actor.userId },
        });
      }
      const changed = await this.member(tx, organizationId, membershipId);
      await this.cascadeIfShrank(tx, organizationId, actor.ceiling, before, changed);
      await this.finish(tx, actor, organizationId, 'access.member.roles_replaced', 'Membership', member.id,
        grantSnapshot(member), grantSnapshot(changed));
      return changed;
    };
    if (platformTransaction) {
      this.access.assert('platform.tenant_members.manage', requested);
      return replace(platformTransaction.tx, requested, platformTransaction.organizationId);
    }
    return this.transaction(requested, replace);
  }

  async replaceOverrides(requested: AccessContext, membershipId: string, input: readonly MemberOverrideInput[]) {
    return this.transaction(requested, async (tx, actor, organizationId) => {
      const member = await this.member(tx, organizationId, membershipId);
      assertOtherMember(actor, member.userId);
      this.access.assert('tenant.members.assign_roles', actor);
      const before = this.effective(actor.ceiling, member);
      assertTargetWithinAccess(actor, before);
      const items = [...new Map(input.map((item) => [item.permissionKey, item])).values()];
      for (const { permissionKey, effect } of items) {
        const permission = ALL_PERMISSIONS.get(permissionKey);
        if (permission?.scope !== 'TENANT' || permission.deprecated) {
          throw new AccessError('PERMISSION_DELEGATION_EXCEEDED', undefined, { missing: [permissionKey] });
        }
        if (effect === 'ALLOW') assertGrantableTenantKeys(actor, [permissionKey]);
      }
      await tx.memberPermissionOverride.deleteMany({
        where: { membershipId, permissionKey: { notIn: items.map(({ permissionKey }) => permissionKey) } },
      });
      for (const item of items) {
        const previous = member.overrides.find(({ permissionKey }) => permissionKey === item.permissionKey);
        const expiresAt = item.expiresAt === undefined ? previous?.expiresAt ?? null : item.expiresAt;
        const grantChanged = !previous || previous.effect !== item.effect ||
          expiresAt?.getTime() !== previous.expiresAt?.getTime();
        const data = { effect: item.effect, expiresAt, reason: item.reason === undefined ? previous?.reason : item.reason };
        await tx.memberPermissionOverride.upsert({
          where: { membershipId_permissionKey: { membershipId, permissionKey: item.permissionKey } },
          create: { ...data, membershipId, permissionKey: item.permissionKey, grantedByUserId: actor.userId },
          update: { ...data, ...(grantChanged && { grantedByUserId: actor.userId }) },
        });
      }
      const changed = await this.member(tx, organizationId, membershipId);
      await this.cascadeIfShrank(tx, organizationId, actor.ceiling, before, changed);
      await this.finish(tx, actor, organizationId, 'access.member.overrides_replaced', 'Membership', member.id,
        grantSnapshot(member), grantSnapshot(changed));
      return changed;
    });
  }

  async setMemberStatus(requested: AccessContext, membershipId: string, status: 'ACTIVE' | 'SUSPENDED') {
    return this.transaction(requested, async (tx, actor, organizationId) => {
      this.access.assert('tenant.members.suspend', actor);
      const member = await this.member(tx, organizationId, membershipId);
      assertTargetWithinAccess(actor, this.effective(actor.ceiling, member));
      if (member.status === 'ACTIVE' && status === 'SUSPENDED' && this.hasOwnerGrant(member)) {
        await this.assertRemainingOwner(tx, organizationId, membershipId);
      }
      const changed = await tx.organizationMember.update({ where: { id: membershipId }, data: { status } });
      await this.finish(tx, actor, organizationId, status === 'ACTIVE' ? 'access.member.reactivated' : 'access.member.suspended',
        'Membership', membershipId, { status: member.status }, { status });
      return changed;
    });
  }

  async removeMember(requested: AccessContext, membershipId: string, leaving = false) {
    return this.transaction(requested, async (tx, actor, organizationId) => {
      const member = await this.member(tx, organizationId, membershipId);
      if (!leaving || member.userId !== actor.userId) {
        this.access.assert('tenant.members.remove', actor);
        assertTargetWithinAccess(actor, this.effective(actor.ceiling, member));
      }
      if (member.status === 'ACTIVE' && this.hasOwnerGrant(member)) {
        await this.assertRemainingOwner(tx, organizationId, membershipId);
      }
      await tx.organizationMember.delete({ where: { id: membershipId } });
      await this.finish(tx, actor, organizationId, leaving ? 'access.member.left' : 'access.member.removed',
        'Membership', membershipId, grantSnapshot(member), null);
      return { removed: true };
    });
  }

  async assertInviteReactivation(tx: Tx, actor: AccessContext, organizationId: string, membershipId: string) {
    const member = await this.member(tx, organizationId, membershipId);
    assertTargetWithinAccess(actor, this.effective(actor.ceiling, member));
  }

  async inviteRoleIds(tx: Tx, actor: AccessContext, organizationId: string, requested: readonly string[], recheck = false) {
    const roleIds = [...new Set(requested)];
    if (actor.organizationId !== organizationId) throw new AccessError('TENANT_REQUIRED');
    const eligible = this.access.can('tenant.members.invite', actor) &&
      (!roleIds.length || this.access.can('tenant.members.assign_roles', actor));
    if (!eligible) {
      if (recheck) return { accepted: [], dropped: roleIds };
      this.access.assert('tenant.members.invite', actor);
      this.access.assert('tenant.members.assign_roles', actor);
    }
    const accepted: string[] = [];
    const dropped: string[] = [];
    for (const id of roleIds) {
      try {
        const role = await this.role(tx, organizationId, id);
        assertRoleDelegable(actor, role);
        accepted.push(id);
      } catch (error) {
        if (!recheck || (!(error instanceof NotFoundException) &&
          !(error instanceof AccessError && ['PERMISSION_DELEGATION_EXCEEDED', 'NOT_IN_TENANT_PLAN'].includes(error.accessCode)))) throw error;
        dropped.push(id);
      }
    }
    return { accepted, dropped };
  }

  async cascadeFrom(organizationId: string, userId: string, tx: Tx): Promise<number> {
    const revoked = await this.cascade(tx, organizationId, [userId]);
    if (revoked > 0) await this.bump(tx, organizationId);
    return revoked;
  }

  async cascadePlatformFrom(userId: string, tx: Tx): Promise<number> {
    if (this.config.get<string>('ACCESS_GRANT_CASCADE', 'true') === 'false') return 0;
    return runGrantCascade([userId], async (grantorUserId, remaining) => {
      const grantor = await tx.user.findUnique({
        where: { id: grantorUserId }, select: { status: true, isSuperAdmin: true },
      });
      if (grantor?.status !== 'ACTIVE' || grantor.isSuperAdmin) return { checked: 0, affected: [] };
      const actor = await this.access.resolveUncached(grantorUserId, null, tx);
      const assignments = await tx.platformRoleAssignment.findMany({
        where: { grantedByUserId: grantorUserId, ...liveGrant(new Date()),
          role: { scope: 'PLATFORM', organizationId: null, deletedAt: null } },
        include: { role: { include: roleDetails } },
        take: remaining + 1,
      });
      if (assignments.length > remaining) throw new AccessError('CASCADE_TOO_LARGE');
      const affected: string[] = [];
      for (const { id, roleId, userId: recipient, role } of assignments) {
        const exceeds = role.permissions.some(({ permissionKey }) => {
          const definition = ALL_PERMISSIONS.get(permissionKey);
          return definition?.scope === 'PLATFORM' && !definition.deprecated && !actor.platformPermissions.has(permissionKey);
        });
        if (!exceeds) continue;
        await tx.platformRoleAssignment.delete({ where: { id } });
        await tx.user.update({ where: { id: recipient }, data: { accessVersion: { increment: 1 } } });
        await this.audit.record({
          category: 'ACCESS', action: 'access.platform_role.revoked_by_cascade', organizationId: null,
          resourceType: 'PlatformRoleAssignment', resourceId: id,
          beforeJson: { roleId, recipientUserId: recipient, grantorUserId }, afterJson: null,
        }, tx);
        affected.push(recipient);
      }
      return { checked: assignments.length, affected };
    });
  }

  private async cascadeRoleHolders(tx: Tx, organizationId: string, roleId: string): Promise<void> {
    const holders = await tx.memberRole.findMany({
      where: { roleId, ...liveGrant(new Date()), membership: { organizationId, status: 'ACTIVE' } },
      select: { membership: { select: { userId: true } } },
    });
    await this.cascade(tx, organizationId, holders.map(({ membership }) => membership.userId));
  }

  private async cascadeIfShrank(
    tx: Tx, organizationId: string, ceiling: ReadonlySet<string>, before: ReadonlySet<string>, changed: Member,
  ) {
    const after = this.effective(ceiling, changed);
    if ([...before].some((key) => !after.has(key))) await this.cascade(tx, organizationId, [changed.userId]);
  }

  private async cascade(tx: Tx, organizationId: string, initial: string[]): Promise<number> {
    if (this.config.get<string>('ACCESS_GRANT_CASCADE', 'true') === 'false') return 0;
    return runGrantCascade(initial, async (userId, remaining) => {
      const member = await tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        select: { status: true, user: { select: { status: true } } },
      });
      if (member?.status !== 'ACTIVE' || member.user.status !== 'ACTIVE') return { checked: 0, affected: [] };
      const actor = await this.access.resolve(userId, organizationId, { tx, allowInactiveTenant: true });
      if (actor.isSuperAdmin) return { checked: 0, affected: [] };
      const active = liveGrant(new Date());
      const [roles, overrides] = await Promise.all([
        tx.memberRole.findMany({
          where: { grantedByUserId: userId, ...active, membership: { organizationId }, role: { deletedAt: null } },
          include: { membership: { select: { userId: true, status: true } }, role: { include: roleDetails } },
          take: remaining + 1,
        }),
        tx.memberPermissionOverride.findMany({
          where: { grantedByUserId: userId, effect: 'ALLOW', ...active, membership: { organizationId } },
          include: { membership: { select: { userId: true } } },
          take: remaining + 1,
        }),
      ]);
      const checked = roles.length + overrides.length;
      if (checked > remaining) throw new AccessError('CASCADE_TOO_LARGE');
      const affected: string[] = [];
      for (const { id, membership, membershipId, roleId, role } of roles) {
        if (![...expandedRole(actor.ceiling, role)].some((key) => !actor.tenantPermissions.has(key))) continue;
        if (role.isSystem && role.key === 'owner' && membership.status === 'ACTIVE') {
          await this.assertRemainingOwner(tx, organizationId, membershipId);
        }
        await tx.memberRole.delete({ where: { id } });
        await this.cascadeAudit(tx, organizationId, 'role', id, { membershipId, roleId, grantorUserId: userId });
        affected.push(membership.userId);
      }
      for (const { id, membership, membershipId, permissionKey } of overrides) {
        if (!actor.ceiling.has(permissionKey) || actor.tenantPermissions.has(permissionKey)) continue;
        await tx.memberPermissionOverride.delete({ where: { id } });
        await this.cascadeAudit(tx, organizationId, 'override', id, { membershipId, permission: permissionKey, grantorUserId: userId });
        affected.push(membership.userId);
      }
      return { checked, affected };
    });
  }

  private async cascadeAudit(tx: Tx, organizationId: string, kind: 'role' | 'override', id: string, beforeJson: object) {
    await this.audit.record({
      category: 'ACCESS', action: `access.${kind}.revoked_by_cascade`, organizationId,
      resourceType: kind === 'role' ? 'MemberRole' : 'MemberPermissionOverride', resourceId: id,
      beforeJson, afterJson: null,
    }, tx);
  }

  private hasOwnerGrant(member: Member): boolean {
    return member.memberRoles.some(({ role, expiresAt }) =>
      role.isSystem && role.key === 'owner' && !role.deletedAt && expiresLater(expiresAt, new Date()));
  }

  private async assertRemainingOwner(tx: Tx, organizationId: string, membershipId: string) {
    const otherOwner = await tx.memberRole.count({
      where: {
        membershipId: { not: membershipId }, expiresAt: null,
        membership: { organizationId, status: 'ACTIVE', user: { status: 'ACTIVE' } },
        role: { scope: 'TENANT', organizationId: null, key: 'owner', isSystem: true, deletedAt: null },
      },
    });
    if (!otherOwner) throw new AccessError('LAST_OWNER');
  }

  private effective(ceiling: ReadonlySet<string>, member: Member): Set<string> {
    if (member.user.isSuperAdmin) return new Set(ceiling);
    const now = new Date();
    const roles = member.memberRoles.filter(({ role, expiresAt }) => !role.deletedAt &&
      role.scope === 'TENANT' && (role.organizationId === member.organizationId || (role.organizationId === null && role.isSystem)) &&
      expiresLater(expiresAt, now));
    return tenantGrants(ceiling,
      roles.map(({ role }) => ({ bundle: role.bundle, permissionKeys: role.permissions.map(({ permissionKey }) => permissionKey) })),
      member.overrides.filter(({ expiresAt }) => expiresLater(expiresAt, now)));
  }

  private async member(tx: Tx, organizationId: string, id: string): Promise<Member> {
    const member = await tx.organizationMember.findFirst({ where: { id, organizationId }, include: memberGrants });
    if (!member) throw new NotFoundException('Workspace member not found.');
    return member;
  }

  private async role(tx: Tx, organizationId: string, id: string): Promise<Role> {
    const role = await tx.role.findFirst({
      where: { id, scope: 'TENANT', deletedAt: null, OR: [{ organizationId }, { organizationId: null, isSystem: true }] },
      include: roleDetails,
    });
    if (!role) throw new NotFoundException('Workspace role not found.');
    return role;
  }

  private async bump(tx: Tx, organizationId: string): Promise<void> {
    await tx.organization.update({ where: { id: organizationId }, data: { accessVersion: { increment: 1 } } });
  }

  private async finish(
    tx: Tx, actor: AccessContext, organizationId: string, action: string,
    resourceType: string, resourceId: string, beforeJson: unknown, afterJson: unknown,
  ): Promise<void> {
    await this.bump(tx, organizationId);
    await this.audit.record({
      category: 'ACCESS', action, organizationId, userId: actor.userId,
      impersonatorUserId: actor.impersonation?.actorUserId, resourceType, resourceId, beforeJson, afterJson,
      ...(actor.isSuperAdmin && { actorType: 'SUPER_ADMIN' }),
    }, tx);
  }
}
