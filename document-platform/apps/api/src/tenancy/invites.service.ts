import {
  ConflictException, HttpException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { OrganizationInvite, Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import type { AccessContext } from '../access/access-context';
import { AccessService } from '../access/access.service';
import { AccessError } from '../access/errors';
import { AuditService } from '../audit/audit.service';
import { TransactionalEmailService } from '../auth/transactional-email.service';
import { PrismaService } from '../common/prisma.service';
import { GrantService } from './grant.service';

const DAY_MS = 86_400_000;
type Tx = Prisma.TransactionClient;
const active = { acceptedAt: null, revokedAt: null };
const summary = ({ id, email, expiresAt, roleIds, invitedByUserId, acceptedAt, revokedAt, createdAt }: OrganizationInvite) =>
  ({ id, email, expiresAt, roleIds, invitedByUserId, acceptedAt, revokedAt, createdAt });
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export interface InviteAcceptance {
  organizationId: string;
  membershipId: string;
  roleIds: string[];
  droppedRoleIds: string[];
}

@Injectable()
export class InvitesService {
  private readonly expiryDays: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly grants: GrantService,
    private readonly audit: AuditService,
    private readonly email: TransactionalEmailService,
    config: ConfigService,
  ) {
    this.expiryDays = Number(config.get<string>('INVITE_EXPIRY_DAYS', '7'));
  }

  async list(organizationId: string, cursor?: string) {
    const rows = await this.prisma.organizationInvite.findMany({
      where: { organizationId, id: cursor ? { lt: cursor } : undefined },
      take: 101,
      orderBy: { id: 'desc' },
    });
    const items = rows.slice(0, 100).map(summary);
    return { items, nextCursor: rows.length > 100 ? items.at(-1)?.id ?? null : null };
  }

  async create(requested: AccessContext, input: { email: string; roleIds: readonly string[] }) {
    this.email.assertConfigured();
    const token = randomBytes(32).toString('base64url');
    const email = input.email.trim().toLowerCase();
    const result = await this.change(requested, async (tx, actor, organizationId) => {
      const now = new Date();
      await this.enforceDailyCap(tx, organizationId, now);
      await this.requireUniquePending(tx, organizationId, email, now);
      const roles = await this.grants.inviteRoleIds(tx, actor, organizationId, input.roleIds);
      const row = await tx.organizationInvite.create({
        data: {
          organizationId, email, invitedByUserId: actor.userId, roleIds: roles.accepted,
          expiresAt: new Date(now.getTime() + this.expiryDays * DAY_MS), tokenHash: hash(token),
        },
        include: { organization: { select: { name: true } } },
      });
      await this.record(tx, actor.userId, row, 'access.invite.created', null, summary(row));
      return row;
    });
    await this.deliver(result.email, result.organization.name, token);
    return summary(result);
  }

  async resend(requested: AccessContext, id: string) {
    this.email.assertConfigured();
    const token = randomBytes(32).toString('base64url');
    const result = await this.change(requested, async (tx, actor, organizationId) => {
      const now = new Date();
      const original = await this.requirePending(tx, organizationId, id);
      await this.requireUniquePending(tx, organizationId, original.email, now, original.id);
      await this.enforceDailyCap(tx, organizationId, now);
      const roles = await this.grants.inviteRoleIds(tx, actor, organizationId, original.roleIds);
      const row = await tx.organizationInvite.update({
        where: { id },
        data: { tokenHash: hash(token), expiresAt: new Date(now.getTime() + this.expiryDays * DAY_MS), invitedByUserId: actor.userId,
          roleIds: roles.accepted },
        include: { organization: { select: { name: true } } },
      });
      await this.record(tx, actor.userId, row, 'access.invite.resent', summary(original), summary(row));
      return row;
    });
    await this.deliver(result.email, result.organization.name, token);
    return summary(result);
  }

  async revoke(requested: AccessContext, id: string) {
    return this.change(requested, async (tx, actor, organizationId) => {
      const original = await this.requirePending(tx, organizationId, id);
      const row = await tx.organizationInvite.update({ where: { id }, data: { revokedAt: new Date() } });
      await this.record(tx, actor.userId, row, 'access.invite.revoked', summary(original), summary(row));
      return summary(row);
    });
  }

  async preview(token: string) {
    const row = await this.findLive(this.prisma, token);
    const inviter = await this.prisma.user.findUnique({
      where: { id: row.invitedByUserId }, select: { firstName: true, lastName: true },
    });
    return { tenantName: row.organization.name, inviter, expiresAt: row.expiresAt };
  }

  async accept(token: string, userId: string): Promise<InviteAcceptance> {
    return this.prisma.$transaction((tx) => this.consume(tx, token, userId, false), { timeout: 60_000 });
  }

  async acceptRegistration(tx: Tx, token: string, userId: string): Promise<InviteAcceptance> {
    return this.consume(tx, token, userId, true);
  }

  private async consume(tx: Tx, token: string, userId: string, verifiesEmail: boolean): Promise<InviteAcceptance> {
    const pending = await this.findLive(tx, token);
    const organizationId = pending.organizationId;
    await this.grants.lockTenant(tx, organizationId);
    const invite = await this.findLive(tx, token);
    const user = await tx.user.findUnique({
      where: { id: userId }, select: { email: true, emailVerifiedAt: true, status: true },
    });
    if (user?.status !== 'ACTIVE' || user.email.toLowerCase() !== invite.email ||
        (!user.emailVerifiedAt && !verifiesEmail)) {
      throw new AccessError('PERMISSION_DENIED');
    }
    const inviter = await this.currentInviter(tx, invite);
    const roleIds = inviter
      ? await this.grants.inviteRoleIds(tx, inviter, organizationId, invite.roleIds, true)
      : { accepted: [], dropped: invite.roleIds };
    const existing = await tx.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      include: { memberRoles: { select: { roleId: true } } },
    });
    if (existing?.status === 'SUSPENDED') {
      if (!inviter || !this.access.can('tenant.members.invite', inviter)) throw new AccessError('MEMBERSHIP_SUSPENDED');
      await this.grants.assertInviteReactivation(tx, inviter, organizationId, existing.id);
    }
    const claimed = await tx.organizationInvite.updateMany({
      where: { id: invite.id, tokenHash: hash(token), ...active, expiresAt: { gt: new Date() } },
      data: { acceptedAt: new Date(), acceptedByUserId: userId },
    });
    if (claimed.count !== 1) throw new NotFoundException('Invitation not found or expired.');

    if (verifiesEmail && !user.emailVerifiedAt) {
      await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    }
    const membership = await tx.organizationMember.upsert({
      where: { organizationId_userId: { organizationId, userId } },
      create: { organizationId, userId, status: 'ACTIVE', invitedByUserId: invite.invitedByUserId },
      update: { status: 'ACTIVE', invitedByUserId: existing?.invitedByUserId ?? invite.invitedByUserId },
    });
    await tx.memberRole.createMany({
      data: roleIds.accepted.map((roleId) => ({
        roleId, membershipId: membership.id, grantedByUserId: invite.invitedByUserId,
      })),
      skipDuplicates: true,
    });
    await tx.organization.update({ where: { id: organizationId }, data: { accessVersion: { increment: 1 } } });
    await this.record(tx, userId, invite, 'access.invite.accepted',
      { status: existing?.status ?? null, roleIds: existing?.memberRoles.map(({ roleId }) => roleId) ?? [] },
      { status: membership.status, membershipId: membership.id, roleIds: roleIds.accepted, droppedRoleIds: roleIds.dropped });
    return { organizationId, membershipId: membership.id, roleIds: roleIds.accepted, droppedRoleIds: roleIds.dropped };
  }

  private async currentInviter(tx: Tx, invite: OrganizationInvite) {
    try {
      return await this.access.resolve(invite.invitedByUserId, invite.organizationId, { tx });
    } catch (error) {
      if (error instanceof AccessError && ['AUTH_REQUIRED', 'PERMISSION_DENIED', 'MEMBERSHIP_SUSPENDED'].includes(error.accessCode)) {
        return undefined;
      }
      throw error;
    }
  }

  private async findLive(tx: Tx, token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new NotFoundException('Invitation not found or expired.');
    const invite = await tx.organizationInvite.findFirst({
      where: { tokenHash: hash(token), ...active, expiresAt: { gt: new Date() }, organization: { status: 'ACTIVE' } },
      include: { organization: { select: { name: true } } },
    });
    if (!invite) throw new NotFoundException('Invitation not found or expired.');
    return invite;
  }

  private async requirePending(tx: Tx, organizationId: string, id: string) {
    const invite = await tx.organizationInvite.findFirst({ where: { id, organizationId, ...active } });
    if (!invite) throw new NotFoundException('Pending invitation not found.');
    return invite;
  }

  private async requireUniquePending(tx: Tx, organizationId: string, email: string, now: Date, excluding?: string) {
    const duplicate = await tx.organizationInvite.findFirst({
      where: { organizationId, email, id: excluding ? { not: excluding } : undefined, ...active, expiresAt: { gt: now } },
      select: { id: true },
    });
    if (duplicate) throw new ConflictException('This email already has a pending invitation.');
  }

  private async enforceDailyCap(tx: Tx, organizationId: string, now: Date) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const sent = await tx.auditLog.count({ where: {
      organizationId, createdAt: { gte: start }, action: { in: ['access.invite.created', 'access.invite.resent'] },
    } });
    if (sent >= 50) throw new HttpException('This workspace has reached the daily invitation limit.', HttpStatus.TOO_MANY_REQUESTS);
  }

  private change<T>(
    requested: AccessContext,
    work: (tx: Tx, actor: AccessContext, organizationId: string) => Promise<T>,
  ): Promise<T> {
    const organizationId = requested.organizationId;
    if (!organizationId) throw new AccessError('TENANT_REQUIRED');
    return this.prisma.$transaction(async (tx) => {
      await this.grants.lockTenant(tx, organizationId);
      const actor = await this.access.resolve(requested.userId, organizationId, { tx, impersonation: requested.impersonation });
      this.access.assert('tenant.members.invite', actor);
      return work(tx, actor, organizationId);
    }, { timeout: 60_000 });
  }

  private async deliver(email: string, tenantName: string, token: string) {
    try {
      await this.email.sendText(email, 'Your AppToolkitLab workspace invitation',
        `You have been invited to join ${tenantName}. Open this link within ${this.expiryDays} ${this.expiryDays === 1 ? 'day' : 'days'}:\n\n${this.email.webUrl()}/invite/${token}`);
    } catch {
      throw new ServiceUnavailableException('The invitation was saved. Resend it when email delivery is available.');
    }
  }

  private async record(tx: Tx, userId: string, row: OrganizationInvite, action: string, beforeJson: unknown, afterJson: unknown) {
    await this.audit.record({
      category: 'ACCESS', action, organizationId: row.organizationId, userId,
      resourceType: 'OrganizationInvite', resourceId: row.id, beforeJson, afterJson,
    }, tx);
  }
}
