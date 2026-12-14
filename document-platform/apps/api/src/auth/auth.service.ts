import { RequestContext } from '../access/request-context';
import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  NotFoundException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { PrismaService } from '../common/prisma.service';
import { RedisService } from '../common/redis.service';
import {
  ANONYMOUS_ACCOUNT_EMAIL, ANONYMOUS_WORKSPACE_SLUG, TenantProvisioningService,
} from '../tenancy/tenant-provisioning.service';
import { AccessError } from '../access/errors';
import { InvitesService, type InviteAcceptance } from '../tenancy/invites.service';
import { AuditService } from '../audit/audit.service';
import { PlatformRole, SubscriptionStatus, UserStatus, type Prisma } from '@prisma/client';
import { TransactionalEmailService } from './transactional-email.service';
import { IsEmail, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';

export const REFRESH_COOKIE_NAME = 'toolsuite_refresh';

const LOGIN_FAILURE_LIMIT = 10;
const LOGIN_LOCKOUT_SECONDS = 15 * 60;
// Compared against when the account does not exist so that response timing
// does not reveal which email addresses are registered.
const TIMING_EQUALIZER_HASH = bcrypt.hashSync('timing-equalizer-not-a-password', 12);

// ─── DTOs ────────────────────────────────────────────────────

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  organizationName?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  inviteToken?: string;
}

export class SwitchTenantDto {
  @IsUUID()
  organizationId!: string;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  password!: string;
}

export class ForgotPasswordDto {
  @IsEmail()
  email!: string;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(1)
  token!: string;

  @IsString()
  @MinLength(8)
  newPassword!: string;
}

export class VerifyEmailDto {
  @IsString()
  @MinLength(1)
  token!: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  invitation?: InviteAcceptance;
  user: {
    id: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
    platformRole: PlatformRole;
    emailVerified: boolean;
    defaultOrganizationId?: string;
  };
}

export interface JwtPayload {
  sub: string; // userId
  email: string;
  platformRole: PlatformRole;
  orgId?: string; // active organization
  sid?: string; // device refresh family
  iat?: number;
  issuedAtMs?: number;
  imp?: { sid: string; act: string };
}

// ─── Auth Service ────────────────────────────────────────────

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly email: TransactionalEmailService,
    private readonly redis: RedisService,
    private readonly provisioning: TenantProvisioningService,
    private readonly audit: AuditService,
    private readonly invites: InvitesService,
  ) {}

  /**
   * Register a new user, create their default organization, and initialize a refresh session.
   */
  async register(
    dto: RegisterDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthTokens> {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
    });

    if (existing) {
      throw new ConflictException('An account with this email already exists.');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    const user = await this.prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email: dto.email.toLowerCase().trim(),
          passwordHash,
          firstName: dto.firstName?.trim(),
          lastName: dto.lastName?.trim(),
          platformRole: PlatformRole.CUSTOMER,
        },
      });

      if (dto.inviteToken) {
        const invitation = await this.invites.acceptRegistration(tx, dto.inviteToken, newUser.id);
        return { ...newUser, emailVerifiedAt: new Date(), orgId: invitation.organizationId, invitation };
      }

      const { organization } = await this.provisioning.provision(tx, {
        name: dto.organizationName?.trim() || 'Personal Workspace', ownerUserId: newUser.id,
      });
      return { ...newUser, orgId: organization.id };
    });

    const tokens = await this.createAuthSession(user, user.orgId, meta);
    return { ...tokens, ...('invitation' in user && { invitation: user.invitation }) };
  }

  /**
   * Authenticate a user with email and password, creating a new refresh session.
   */
  async login(
    dto: LoginDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthTokens> {
    const normalizedEmail = dto.email.toLowerCase().trim();
    const failureKey = `auth:login-failures:${crypto
      .createHash('sha256')
      .update(normalizedEmail)
      .digest('hex')}`;
    const failures = Number((await this.redis.get(failureKey).catch(() => null)) || 0);
    if (failures >= LOGIN_FAILURE_LIMIT) {
      await this.audit.record({ category: 'SECURITY', action: 'auth.login.locked_out', outcome: 'DENIED', statusCode: 429 });
      throw new HttpException(
        'Too many failed sign-in attempts. Try again in 15 minutes or reset your password.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        memberships: this.oldestMembership(),
      },
    });

    const isPasswordValid = await bcrypt.compare(
      dto.password,
      user?.passwordHash || TIMING_EQUALIZER_HASH,
    );
    if (!user || user.status !== UserStatus.ACTIVE || normalizedEmail === ANONYMOUS_ACCOUNT_EMAIL || !isPasswordValid) {
      await this.redis.incrWithTtl(failureKey, LOGIN_LOCKOUT_SECONDS).catch(() => undefined);
      await this.audit.record({
        category: 'SECURITY', action: 'auth.login.failed', outcome: 'DENIED', statusCode: 401, userId: user?.id,
      });
      throw new UnauthorizedException('Invalid email or password.');
    }
    await this.redis.del(failureKey).catch(() => undefined);

    const orgId = user.memberships[0]?.organizationId;
    const tokens = await this.createAuthSession(user, orgId, meta);
    await this.audit.record({
      category: 'SECURITY', action: 'auth.login.succeeded', userId: user.id, organizationId: orgId,
      ...(user.isSuperAdmin && { actorType: 'SUPER_ADMIN' }),
    });
    return tokens;
  }

  /**
   * Refresh session using a rotating refresh token with transactional replay detection.
   */
  async refresh(
    rawRefreshToken: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthTokens> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token is required.');
    }

    const tokenHash = this.hashToken(rawRefreshToken);

    const outcome = await this.prisma.$transaction(async (tx) => {
      const lookup = await tx.refreshSession.findUnique({ where: { tokenHash }, select: { userId: true, familyId: true } });
      if (!lookup) throw new UnauthorizedException('Invalid or expired refresh token.');
      await tx.$executeRaw`SELECT id FROM users WHERE id = ${lookup.userId} FOR UPDATE`;
      await this.lockFamily(tx, lookup.familyId);
      const session = await tx.refreshSession.findUnique({
        where: { tokenHash }, include: { user: { include: { memberships: this.oldestMembership() } } },
      });

      if (!session) {
        throw new UnauthorizedException('Invalid or expired refresh token.');
      }

      // A replay invalidates only the affected device/token family. Return a
      // sentinel instead of throwing here so the revocation transaction commits.
      if (session.revokedAt) {
        return this.terminateReplayedFamily(tx, session);
      }

      if (session.expiresAt < new Date()) {
        throw new UnauthorizedException('Invalid or expired refresh token.');
      }

      if (session.user.status !== UserStatus.ACTIVE || session.user.email === ANONYMOUS_ACCOUNT_EMAIL) {
        throw new UnauthorizedException('Account is not active.');
      }
      if (session.user.tokensValidAfter && session.createdAt < session.user.tokensValidAfter) {
        throw new AccessError('SESSION_REVOKED');
      }

      // Compare-and-set claim. Concurrent refreshes cannot both rotate the
      // same token even when they read it before either update commits.
      const claimed = await tx.refreshSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (claimed.count !== 1) {
        return this.terminateReplayedFamily(tx, session);
      }

      const selected = session.activeOrganizationId
        ? await this.getSwitchTarget(tx, session.user.id, session.user.isSuperAdmin, session.activeOrganizationId)
        : null;
      const orgId = selected?.id ?? session.user.memberships[0]?.organizationId;
      const tokens = await this.createAuthSessionInTx(
        tx,
        session.user,
        orgId,
        meta,
        session.familyId,
      );
      return { replayDetected: false as const, tokens };
    });

    if (outcome.replayDetected) {
      throw new UnauthorizedException(
        'Security alert: Refresh token replay detected. This session family was terminated.',
      );
    }
    return outcome.tokens;
  }

  async switchTenant(
    principal: { userId: string; sessionFamilyId?: string; impersonation?: unknown },
    organizationId: string,
    legacyRefreshToken?: string,
  ) {
    if (principal.impersonation) throw new AccessError('IMPERSONATION_BLOCKED');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM users WHERE id = ${principal.userId} FOR UPDATE`;
      const where = { userId: principal.userId, revokedAt: null };
      const legacy = !principal.sessionFamilyId && legacyRefreshToken
        ? await tx.refreshSession.findFirst({ where: {
            ...where, expiresAt: { gt: new Date() }, tokenHash: this.hashToken(legacyRefreshToken),
          } })
        : undefined;
      const familyId = principal.sessionFamilyId ?? legacy?.familyId;
      if (!familyId) throw new AccessError('SESSION_REVOKED');
      await this.lockFamily(tx, familyId);
      const session = await tx.refreshSession.findFirst({
        where: { ...where, familyId, expiresAt: { gt: new Date() } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: { user: true },
      });
      if (!session || session.user.status !== 'ACTIVE' || session.user.email === ANONYMOUS_ACCOUNT_EMAIL ||
          (session.user.tokensValidAfter && session.createdAt < session.user.tokensValidAfter)) {
        throw new AccessError('SESSION_REVOKED');
      }
      const target = await this.getSwitchTarget(tx, session.userId, session.user.isSuperAdmin, organizationId);
      if (!target || (!session.user.isSuperAdmin && !target.members.length)) throw new AccessError('PERMISSION_DENIED');
      await tx.refreshSession.update({ where: { id: session.id }, data: { activeOrganizationId: organizationId } });
      await this.audit.record({
        category: 'ACCESS', action: target.members.length ? 'auth.tenant.switched' : 'platform.tenant.entered',
        organizationId, userId: session.userId,
        ...(session.user.isSuperAdmin && { actorType: 'SUPER_ADMIN' }),
        resourceType: 'Organization', resourceId: organizationId,
        beforeJson: { organizationId: session.activeOrganizationId }, afterJson: { organizationId },
      }, tx);
      const payload: JwtPayload = {
        sub: session.userId, email: session.user.email, platformRole: session.user.platformRole, orgId: organizationId, sid: familyId,
        issuedAtMs: Math.max(Date.now(), session.user.tokensValidAfter?.getTime() ?? 0),
      };
      return {
        accessToken: this.jwtService.sign(payload, { expiresIn: '15m' }),
        principal: { userId: session.userId, orgId: organizationId, accessVersion: session.user.accessVersion,
          isSuperAdmin: session.user.isSuperAdmin },
      };
    });
  }

  private oldestMembership() {
    return {
      where: { status: 'ACTIVE', organization: { slug: { not: ANONYMOUS_WORKSPACE_SLUG } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 1,
      select: { organizationId: true },
    } satisfies Prisma.OrganizationMemberFindManyArgs;
  }

  private getSwitchTarget(tx: Prisma.TransactionClient, userId: string, superAdmin: boolean, organizationId: string) {
    const membership = { userId, status: 'ACTIVE' } as const;
    return tx.organization.findFirst({
      where: { id: organizationId, slug: { not: ANONYMOUS_WORKSPACE_SLUG },
        ...(!superAdmin && { members: { some: membership } }) },
      select: { id: true, members: { where: membership, select: { id: true }, take: 1 } },
    });
  }

  private async lockFamily(tx: Prisma.TransactionClient, familyId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(2232, hashtext(${familyId}))`;
  }

  private async terminateReplayedFamily(
    tx: Prisma.TransactionClient,
    session: { familyId: string; userId: string; activeOrganizationId: string | null },
  ) {
    await tx.refreshSession.updateMany({
      where: { familyId: session.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      category: 'SECURITY', action: 'auth.refresh.replay', outcome: 'DENIED', statusCode: 401,
      userId: session.userId, organizationId: session.activeOrganizationId,
    }, tx);
    return { replayDetected: true as const };
  }

  async validateRefreshSession(rawToken: string) {
    const tokenHash = this.hashToken(rawToken);
    const session = await this.prisma.refreshSession.findUnique({
      where: { tokenHash },
      select: {
        createdAt: true, revokedAt: true, expiresAt: true, familyId: true,
        user: { select: {
          id: true, email: true, status: true, platformRole: true,
          accessVersion: true, isSuperAdmin: true, tokensValidAfter: true,
        } },
      },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date() ||
      session.user.status !== 'ACTIVE' ||
      (session.user.tokensValidAfter && session.createdAt < session.user.tokensValidAfter)) {
      return null;
    }
    return {
      userId: session.user.id,
      email: session.user.email,
      orgId: undefined,
      sessionFamilyId: session.familyId,
      platformRole: session.user.platformRole,
      accessVersion: session.user.accessVersion,
      isSuperAdmin: session.user.isSuperAdmin,
      tokensValidAfter: session.user.tokensValidAfter,
      impersonation: undefined,
    };
  }

  /**
   * Logout user by revoking their current refresh session.
   */
  async logout(rawRefreshToken?: string): Promise<void> {
    if (!rawRefreshToken) return;

    const tokenHash = this.hashToken(rawRefreshToken);
    await this.prisma.refreshSession.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Request password reset token.
   */
  async forgotPassword(dto: ForgotPasswordDto): Promise<{ success: boolean }> {
    this.email.assertConfigured();
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
    });

    if (!user) {
      // Return success to avoid email enumeration
      return { success: true };
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    await this.email.sendPasswordReset(user.email, rawToken);
    await this.audit.record({ category: 'SECURITY', action: 'auth.password_reset.requested', userId: user.id });
    return { success: true };
  }

  /**
   * Reset password with token, and revoke ALL active refresh sessions.
   */
  async resetPassword(dto: ResetPasswordDto): Promise<{ success: boolean }> {
    const tokenHash = this.hashToken(dto.token);

    const resetToken = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!resetToken || resetToken.usedAt || resetToken.expiresAt < new Date()) {
      throw new BadRequestException('Invalid or expired password reset token.');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: resetToken.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) throw new BadRequestException('Invalid or expired password reset token.');
      await tx.user.update({ where: { id: resetToken.userId }, data: { passwordHash } });
      await tx.refreshSession.updateMany({
        where: { userId: resetToken.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await this.audit.record({
        category: 'SECURITY', action: 'auth.password_reset.completed', userId: resetToken.userId,
      }, tx);
    });

    return { success: true };
  }

  /**
   * Request email verification token.
   */
  async requestEmailVerification(userId: string): Promise<{ success: boolean }> {
    this.email.assertConfigured();
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    if (user.emailVerifiedAt) {
      return { success: true };
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    await this.prisma.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    await this.email.sendEmailVerification(user.email, rawToken);

    return { success: true };
  }

  /**
   * Confirm email verification.
   */
  async confirmEmailVerification(dto: VerifyEmailDto): Promise<{ success: boolean }> {
    const tokenHash = this.hashToken(dto.token);

    const tokenRecord = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash },
    });

    if (!tokenRecord || tokenRecord.usedAt || tokenRecord.expiresAt < new Date()) {
      throw new BadRequestException('Invalid or expired email verification token.');
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: tokenRecord.userId },
        data: { emailVerifiedAt: new Date() },
      }),
      this.prisma.emailVerificationToken.update({
        where: { id: tokenRecord.id },
        data: { usedAt: new Date() },
      }),
    ]);

    return { success: true };
  }

  /**
   * Get current user profile.
   */
  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        platformRole: true,
        status: true,
        emailVerifiedAt: true,
        createdAt: true,
        memberships: {
          select: {
            role: true,
            organization: {
              select: {
                id: true,
                name: true,
                slug: true,
                plan: {
                  select: {
                    id: true,
                    tier: true,
                    name: true,
                    monthlyOpsLimit: true,
                    hasApiAccess: true,
                  },
                },
                subscriptions: {
                  where: {
                    status: SubscriptionStatus.ACTIVE,
                    currentPeriodEnd: { gt: new Date() },
                  },
                  orderBy: { currentPeriodEnd: 'desc' },
                  take: 1,
                  select: {
                    currentPeriodEnd: true,
                    plan: { select: { id: true, tier: true, name: true, monthlyOpsLimit: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found.');
    }

    return user;
  }

  /**
   * Validate a JWT payload (used by JwtStrategy).
   */
  async validateUser(payload: JwtPayload) {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, status: true, platformRole: true,
        isSuperAdmin: true, accessVersion: true, tokensValidAfter: true },
    });

    if (!user || user.status !== UserStatus.ACTIVE || user.email === ANONYMOUS_ACCOUNT_EMAIL) {
      return null;
    }

    if (user.tokensValidAfter &&
      (payload.issuedAtMs ?? (payload.iat ?? 0) * 1000) < user.tokensValidAfter.getTime()) {
      throw new AccessError('SESSION_REVOKED');
    }
    const impersonation = payload.imp ? await RequestContext.runWithDatabaseScope(
      { tenantId: payload.orgId }, () => this.validateImpersonation(payload, user.isSuperAdmin),
    ) : undefined;
    return {
      userId: user.id,
      email: user.email,
      platformRole: user.platformRole,
      orgId: payload.orgId,
      sessionFamilyId: payload.sid,
      isSuperAdmin: user.isSuperAdmin,
      accessVersion: user.accessVersion,
      tokensValidAfter: user.tokensValidAfter,
      impersonation,
    };
  }


  private async validateImpersonation(payload: JwtPayload, targetIsSuperAdmin: boolean) {
    const claim = payload.imp;
    if (!claim || typeof claim.sid !== 'string' || typeof claim.act !== 'string' ||
      !payload.orgId || targetIsSuperAdmin) {
      throw new AccessError('AUTH_REQUIRED');
    }
    const now = new Date();
    const [session, actor, targetPlatformRoles] = await Promise.all([
      this.prisma.impersonationSession.findFirst({
        where: {
          id: claim.sid, actorUserId: claim.act, targetUserId: payload.sub, organizationId: payload.orgId,
          endedAt: null, expiresAt: { gt: now },
        },
        select: { id: true, actorUserId: true, expiresAt: true },
      }),
      this.prisma.user.findUnique({
        where: { id: claim.act },
        select: { isSuperAdmin: true, status: true, tokensValidAfter: true },
      }),
      this.prisma.platformRoleAssignment.count({
        where: {
          userId: payload.sub,
          role: { scope: 'PLATFORM', deletedAt: null },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      }),
    ]);
    if (!session || !actor?.isSuperAdmin || actor.status !== 'ACTIVE' || targetPlatformRoles > 0) {
      throw new AccessError('SESSION_REVOKED');
    }
    if (actor.tokensValidAfter &&
      (payload.issuedAtMs ?? (payload.iat ?? 0) * 1000) < actor.tokensValidAfter.getTime()) {
      throw new AccessError('SESSION_REVOKED');
    }
    return { sessionId: session.id, actorUserId: session.actorUserId, expiresAt: session.expiresAt };
  }

  forbidImpersonationBearer(header?: string): void {
    const token = /^Bearer\s+(\S+)$/i.exec(header ?? '')?.[1];
    if (!token) return;
    let payload: JwtPayload;
    try {
      payload = this.jwtService.verify<JwtPayload>(token, { ignoreExpiration: true });
    } catch {
      return;
    }
    if (payload.imp) {
      this.audit.enqueue({
        category: 'DENIED', outcome: 'DENIED', statusCode: 403, action: 'access.denied',
        userId: payload.sub, impersonatorUserId: payload.imp.act, organizationId: payload.orgId,
        metadataJson: { code: 'IMPERSONATION_BLOCKED' },
      });
      throw new AccessError('IMPERSONATION_BLOCKED');
    }
  }

  // ─── Private Helpers ────────────────────────────────────────

  private async createAuthSession(
    user: {
      id: string;
      email: string;
      firstName?: string | null;
      lastName?: string | null;
      platformRole: PlatformRole;
      emailVerifiedAt?: Date | null;
    },
    orgId?: string,
    meta?: { ipAddress?: string; userAgent?: string },
    familyId?: string,
  ): Promise<AuthTokens> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM users WHERE id = ${user.id} FOR UPDATE`;
      const current = await tx.user.findUnique({
        where: { id: user.id }, select: { status: true, tokensValidAfter: true },
      });
      if (current?.status !== 'ACTIVE') throw new AccessError('SESSION_REVOKED');
      return this.createAuthSessionInTx(tx, { ...user, tokensValidAfter: current.tokensValidAfter }, orgId, meta, familyId);
    });
  }

  private async createAuthSessionInTx(
    tx: Prisma.TransactionClient,
    user: {
      id: string;
      email: string;
      firstName?: string | null;
      lastName?: string | null;
      platformRole: PlatformRole;
      emailVerifiedAt?: Date | null;
      tokensValidAfter?: Date | null;
    },
    orgId?: string,
    meta?: { ipAddress?: string; userAgent?: string },
    familyId: string = crypto.randomUUID(),
  ): Promise<AuthTokens> {
    const issuedAtMs = Math.max(Date.now(), user.tokensValidAfter?.getTime() ?? 0);
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      platformRole: user.platformRole,
      orgId,
      sid: familyId,
      issuedAtMs,
    };

    // Short-lived access token: 15 minutes
    const accessToken = this.jwtService.sign(payload, {
      expiresIn: '15m',
    });

    // 64-byte random hex refresh token
    const rawRefreshToken = crypto.randomBytes(64).toString('hex');
    const tokenHash = this.hashToken(rawRefreshToken);
    const refreshExpiresInDays = 30;
    const expiresAt = new Date(Date.now() + refreshExpiresInDays * 24 * 60 * 60 * 1000);

    // Save refresh session in DB within transaction
    await tx.refreshSession.create({
      data: {
        userId: user.id,
        familyId,
        activeOrganizationId: orgId,
        tokenHash,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        expiresAt,
        createdAt: new Date(issuedAtMs),
      },
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName || null,
        lastName: user.lastName || null,
        platformRole: user.platformRole,
        emailVerified: !!user.emailVerifiedAt,
        defaultOrganizationId: orgId,
      },
    };
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }
}
