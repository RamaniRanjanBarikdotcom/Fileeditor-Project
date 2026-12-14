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
import { TenantAppsService } from '../access/tenant-apps.service';
import { AccessError } from '../access/errors';
import { InvitesService, type InviteAcceptance } from '../tenancy/invites.service';
import { AuditService } from '../audit/audit.service';
import { PlatformRole, SubscriptionStatus, UserStatus, type Prisma } from '@prisma/client';
import { TransactionalEmailService } from './transactional-email.service';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';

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
  iat?: number;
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
    private readonly tenantApps: TenantAppsService,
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

      // Default organization
      const slug = `org-${newUser.id.slice(0, 8)}`;
      const org = await tx.organization.create({
        data: {
          name: dto.organizationName?.trim() || 'Personal Workspace',
          slug,
          ownerUserId: newUser.id,
        },
      });

      const ownerRole = await tx.role.findFirstOrThrow({
        where: { organizationId: null, scope: 'TENANT', key: 'owner', isSystem: true, deletedAt: null },
        select: { id: true },
      });
      await tx.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: newUser.id,
          role: 'OWNER',
          memberRoles: { create: { roleId: ownerRole.id } },
        },
      });
      await this.tenantApps.provisionDefaults(tx, org.id);

      return { ...newUser, orgId: org.id };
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
        memberships: {
          // Deterministic default workspace: the oldest membership.
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { organizationId: true },
        },
      },
    });

    const isPasswordValid = await bcrypt.compare(
      dto.password,
      user?.passwordHash || TIMING_EQUALIZER_HASH,
    );
    if (!user || user.status !== UserStatus.ACTIVE || !isPasswordValid) {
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
      const session = await tx.refreshSession.findUnique({
        where: { tokenHash },
        include: {
          user: {
            include: {
              memberships: {
                orderBy: { createdAt: 'asc' },
                take: 1,
                select: { organizationId: true },
              },
            },
          },
        },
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

      if (session.user.status !== UserStatus.ACTIVE) {
        throw new UnauthorizedException('Account is not active.');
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

      const orgId = session.user.memberships[0]?.organizationId;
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
        createdAt: true, revokedAt: true, expiresAt: true,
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

    if (!user || user.status !== UserStatus.ACTIVE) {
      return null;
    }

    if (user.tokensValidAfter &&
      (typeof payload.iat !== 'number' || payload.iat * 1000 < user.tokensValidAfter.getTime())) {
      throw new AccessError('SESSION_REVOKED');
    }
    const impersonation = payload.imp ? await this.validateImpersonation(payload, user.isSuperAdmin) : undefined;
    return {
      userId: user.id,
      email: user.email,
      platformRole: user.platformRole,
      orgId: payload.orgId,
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
        select: { id: true, actorUserId: true },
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
      (typeof payload.iat !== 'number' || payload.iat * 1000 < actor.tokensValidAfter.getTime())) {
      throw new AccessError('SESSION_REVOKED');
    }
    return { sessionId: session.id, actorUserId: session.actorUserId };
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
    return this.createAuthSessionInTx(this.prisma, user, orgId, meta, familyId);
  }

  private async createAuthSessionInTx(
    tx: any,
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
    familyId: string = crypto.randomUUID(),
  ): Promise<AuthTokens> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      platformRole: user.platformRole,
      orgId,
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
        tokenHash,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        expiresAt,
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
