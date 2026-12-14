import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';
import { AccessService, liveGrant } from '../access/access.service';
import { RequireImpersonationEnd, RequirePermission } from '../access/decorators';
import { AccessError } from '../access/errors';
import { RequestContext } from '../access/request-context';
import { AuditService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.service';
import { PrismaService } from '../common/prisma.service';
import { lockPlatformGrants } from '../tenancy/grant.service';
import { TenantMembersQueryDto } from '../tenancy/tenant.dto';
import { ANONYMOUS_ACCOUNT_EMAIL, ANONYMOUS_WORKSPACE_SLUG } from '../tenancy/tenant-provisioning.service';
import { PlatformWriteThrottle } from './platform-tenants.controller';

class StartImpersonationDto {
  @IsUUID() targetUserId!: string;
  @IsUUID() organizationId!: string;
  @IsString() @MinLength(1) @MaxLength(500) reason!: string;
  @IsInt() @Min(1) minutes!: number;
}

class ImpersonationQueryDto extends TenantMembersQueryDto {
  @IsOptional() @IsUUID() organizationId?: string;
  @IsOptional() @IsUUID() actorUserId?: string;
  @IsOptional() @IsUUID() targetUserId?: string;
  @IsOptional() @IsIn(['true', 'false']) active?: 'true' | 'false';
}

const sessionFields = { id: true, actorUserId: true, targetUserId: true, organizationId: true,
  reason: true, startedAt: true, expiresAt: true, endedAt: true } as const;
const ok = <T>(data: T) => ({ success: true, data });

@Injectable()
export class PlatformImpersonationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async start(dto: StartImpersonationDto) {
    const store = RequestContext.get();
    const requested = store?.access;
    if (!requested) throw new AccessError('AUTH_REQUIRED');
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('Enter a reason for impersonating this user.');
    const limit = Number(this.config.get<string>('IMPERSONATION_MAX_MINUTES', '60'));
    if (dto.minutes > limit) throw new BadRequestException(`An impersonation can last at most ${limit} minutes.`);

    return this.prisma.$transaction(async (tx) => {
      await lockPlatformGrants(tx);
      const actor = await this.access.resolveUncached(requested.userId, null, tx);
      this.access.assert('platform.impersonate', actor);
      const { targetUserId, organizationId } = dto;
      const [target, workspace] = await Promise.all([
        tx.user.findFirst({ where: { id: targetUserId, status: 'ACTIVE', email: { not: ANONYMOUS_ACCOUNT_EMAIL } },
          select: { id: true, email: true, platformRole: true, isSuperAdmin: true, tokensValidAfter: true,
            _count: { select: { platformRoleAssignments: { where: { ...liveGrant(new Date()),
              role: { scope: 'PLATFORM', deletedAt: null } } } } } },
        }),
        tx.organization.findFirst({
          where: { id: organizationId, status: 'ACTIVE', slug: { not: ANONYMOUS_WORKSPACE_SLUG },
            members: { some: { userId: targetUserId, status: 'ACTIVE' } } },
          select: { id: true },
        }),
      ]);
      if (!target || !workspace) throw new NotFoundException('The active user or workspace membership was not found.');
      if (target.isSuperAdmin || target._count.platformRoleAssignments) throw new AccessError('PERMISSION_DENIED');
      const issuedAtMs = Math.max(Date.now(), target.tokensValidAfter?.getTime() ?? 0);
      const startedAt = new Date(issuedAtMs);
      const expiresAt = new Date((Math.floor(issuedAtMs / 1000) + dto.minutes * 60) * 1000);
      const session = await tx.impersonationSession.create({
        data: { actorUserId: actor.userId, targetUserId, organizationId, reason, startedAt, expiresAt,
          ipAddress: store.ip, userAgent: store.userAgent },
        select: sessionFields,
      });
      const payload: JwtPayload = { sub: target.id, orgId: organizationId, email: target.email,
        platformRole: target.platformRole, issuedAtMs, iat: Math.floor(issuedAtMs / 1000),
        imp: { sid: session.id, act: actor.userId } };
      const accessToken = this.jwt.sign(payload, { expiresIn: dto.minutes * 60 });
      await this.audit.record({
        category: 'ACCESS', action: 'platform.impersonation.started', actorType: 'SUPER_ADMIN',
        organizationId, userId: target.id, impersonatorUserId: actor.userId,
        resourceType: 'ImpersonationSession', resourceId: session.id, beforeJson: null,
        afterJson: { targetUserId, organizationId, expiresAt }, metadataJson: { reason },
      }, tx);
      return { accessToken, session };
    });
  }

  async list(query: ImpersonationQueryDto) {
    const now = new Date();
    const limit = query.limit ?? 50;
    const rows = await this.prisma.impersonationSession.findMany({
      where: { id: query.cursor ? { gt: query.cursor } : undefined,
        organizationId: query.organizationId, targetUserId: query.targetUserId, actorUserId: query.actorUserId,
        ...(query.active === 'true' && { endedAt: null, expiresAt: { gt: now } }),
        ...(query.active === 'false' && { OR: [{ endedAt: { not: null } }, { expiresAt: { lte: now } }] }),
      },
      orderBy: { id: 'asc' }, select: sessionFields, take: limit + 1,
    });
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)?.id ?? null : null };
  }

  async end(id: string) {
    const actor = RequestContext.access();
    if (!actor) throw new AccessError('AUTH_REQUIRED');
    if (actor.impersonation?.sessionId !== id) this.access.assert('platform.impersonate', actor);
    return this.prisma.$transaction(async (tx) => {
      const session = await tx.impersonationSession.findUnique({ where: { id }, select: sessionFields });
      if (!session) throw new NotFoundException('Impersonation session not found.');
      if (session.endedAt) return session;
      const endedAt = new Date();
      const changed = await tx.impersonationSession.updateMany({ where: { id, endedAt: null }, data: { endedAt } });
      if (!changed.count) return tx.impersonationSession.findUniqueOrThrow({ where: { id }, select: sessionFields });
      await this.audit.record({
        category: 'ACCESS', action: 'platform.impersonation.ended', organizationId: session.organizationId,
        userId: session.targetUserId, impersonatorUserId: session.actorUserId,
        resourceType: 'ImpersonationSession', resourceId: id, beforeJson: { endedAt: null },
        afterJson: { endedAt }, metadataJson: { endedByUserId: actor.userId },
      }, tx);
      return { ...session, endedAt };
    });
  }
}

@Controller('platform/impersonations')
export class PlatformImpersonationController {
  constructor(private readonly impersonation: PlatformImpersonationService) {}

  @Get()
  @RequirePermission('platform.impersonate')
  async list(@Query() query: ImpersonationQueryDto) {
    return ok(await this.impersonation.list(query));
  }

  @Post()
  @PlatformWriteThrottle()
  @RequirePermission('platform.impersonate')
  async start(@Body() dto: StartImpersonationDto) {
    return ok(await this.impersonation.start(dto));
  }

  @Post(':id/end')
  @PlatformWriteThrottle()
  @RequireImpersonationEnd()
  async end(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.impersonation.end(id));
  }
}
