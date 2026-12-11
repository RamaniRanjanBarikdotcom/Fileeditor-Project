import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
  Logger,
  Optional,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import {
  AuthService,
  RegisterDto,
  LoginDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './auth.service';
import { JwtAuthGuard, PlatformAnonymousClaim } from '@docconv/platform-sdk';
import { featureEnabled } from '@docconv/shared-types';
import { CookieOptions, Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { Throttle } from '@nestjs/throttler';

const REFRESH_COOKIE_NAME = 'toolsuite_refresh';

// Per-IP limits for credential and token endpoints, on top of the global
// throttler. Login additionally has a per-account lockout in AuthService.
// AUTH_THROTTLE_PER_MINUTE may be raised for automated end-to-end suites.
const authPerMinute = () => Math.max(1, Number(process.env.AUTH_THROTTLE_PER_MINUTE || 10));
const CREDENTIAL_THROTTLE = {
  short: { limit: authPerMinute, ttl: 60_000 },
  medium: { limit: () => authPerMinute() * 4, ttl: 15 * 60_000 },
};
const TOKEN_THROTTLE = {
  short: { limit: () => authPerMinute() * 2, ttl: 60_000 },
  medium: { limit: () => authPerMinute() * 8, ttl: 15 * 60_000 },
};

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly cookieOptions = refreshCookieOptions(process.env);

  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    @Optional() private readonly anonymousClaim?: PlatformAnonymousClaim,
  ) {}

  @Post('register')
  @Throttle(CREDENTIAL_THROTTLE)
  @ApiOperation({ summary: 'Register a new account' })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ) {
    const meta = {
      ipAddress: req.ip || (req.headers['x-forwarded-for'] as string),
      userAgent: req.headers['user-agent'],
    };

    const result = await this.authService.register(dto, meta);
    const orgId = result.user.defaultOrganizationId;
    const claimedJobs = orgId
      ? await this.anonymousClaim?.claim(req.cookies, result.user.id, orgId).catch(() => {
        this.logger.warn('The browser can retry its anonymous tool claim after signup.');
        return 0;
      })
      : 0;
    this.setRefreshTokenCookie(res, result.refreshToken);

    return {
      success: true,
      data: {
        accessToken: result.accessToken,
        user: result.user,
        ...(claimedJobs && { claimedJobs }),
      },
    };
  }

  @Post('login')
  @Throttle(CREDENTIAL_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in with email and password' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ) {
    const meta = {
      ipAddress: req.ip || (req.headers['x-forwarded-for'] as string),
      userAgent: req.headers['user-agent'],
    };

    const result = await this.authService.login(dto, meta);
    this.setRefreshTokenCookie(res, result.refreshToken);

    return {
      success: true,
      data: {
        accessToken: result.accessToken,
        user: result.user,
      },
    };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token using the rotating HttpOnly cookie' })
  async refresh(
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ) {
    const token = req.cookies?.[REFRESH_COOKIE_NAME];
    const meta = {
      ipAddress: req.ip || (req.headers['x-forwarded-for'] as string),
      userAgent: req.headers['user-agent'],
    };

    const result = await this.authService.refresh(token, meta);
    this.setRefreshTokenCookie(res, result.refreshToken);

    return {
      success: true,
      data: {
        accessToken: result.accessToken,
        user: result.user,
      },
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout and revoke refresh session' })
  async logout(
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ) {
    const token = req.cookies?.[REFRESH_COOKIE_NAME];
    await this.authService.logout(token);
    this.clearRefreshTokenCookie(res);

    return { success: true, message: 'Logged out successfully.' };
  }

  @Post('forgot-password')
  @Throttle(CREDENTIAL_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Post('reset-password')
  @Throttle(TOKEN_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password using token' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Post('verify-email/request')
  @Throttle(CREDENTIAL_THROTTLE)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request email verification token' })
  async requestEmailVerification(@Request() req: any) {
    return this.authService.requestEmailVerification(req.user.userId);
  }

  @Post('verify-email/confirm')
  @Throttle(TOKEN_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm email verification' })
  async confirmEmailVerification(@Body() dto: VerifyEmailDto) {
    return this.authService.confirmEmailVerification(dto);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current user profile' })
  async me(@Request() req: any) {
    const profile = await this.authService.getProfile(req.user.userId);
    return { success: true, data: profile };
  }

  // ─── Private Cookie Helpers ─────────────────────────────────

  private setRefreshTokenCookie(res: ExpressResponse, refreshToken: string) {
    this.clearHostOnlyCookie(res);
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
      ...this.cookieOptions,
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }

  private clearRefreshTokenCookie(res: ExpressResponse) {
    this.clearHostOnlyCookie(res);
    res.clearCookie(REFRESH_COOKIE_NAME, this.cookieOptions);
  }

  private clearHostOnlyCookie(res: ExpressResponse) {
    if (!this.cookieOptions.domain) return;
    const { domain: _domain, ...hostOnlyOptions } = this.cookieOptions;
    res.clearCookie(REFRESH_COOKIE_NAME, hostOnlyOptions);
  }
}

export function refreshCookieOptions(env: NodeJS.ProcessEnv): CookieOptions {
  const domain = featureEnabled(env.FEATURE_PLATFORM_SSO)
    ? (env.AUTH_COOKIE_DOMAIN?.trim() || '.apptoolkitlab.com')
    : undefined;
  if (domain && !/^\.?(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(domain)) {
    throw new Error('AUTH_COOKIE_DOMAIN must be a parent DNS domain.');
  }
  const secure = env.COOKIE_SECURE === undefined
    ? (env.PUBLIC_WEB_URL || env.APP_URL || '').startsWith('https://')
    : env.COOKIE_SECURE === 'true';

  return { domain, secure: Boolean(domain) || secure, httpOnly: true, sameSite: 'lax', path: '/api/v1/auth' };
}
