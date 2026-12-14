import { CrossWorkspaceLookup, AuthenticatedOnly, Public } from '../access/decorators';
import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import {
  AuthService,
  REFRESH_COOKIE_NAME,
  RegisterDto,
  LoginDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  VerifyEmailDto,
  SwitchTenantDto,
} from './auth.service';
import { AUTHENTICATED_PRINCIPAL, type AccessRequest } from '../access/guards/access-request';
import { AccessError } from '../access/errors';
import { MeService } from '../me/me.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { Throttle } from '@nestjs/throttler';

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
@CrossWorkspaceLookup()
export class AuthController {
  constructor(private readonly authService: AuthService, private readonly meService: MeService) {}

  @Public()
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
    this.setRefreshTokenCookie(res, result.refreshToken);

    return {
      success: true,
      data: {
        accessToken: result.accessToken,
        user: result.user,
        ...(result.invitation && { invitation: result.invitation }),
      },
    };
  }

  @Public()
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

  @AuthenticatedOnly({ allowDuringImpersonation: false })
  @Post('switch-tenant')
  @Throttle(TOKEN_THROTTLE)
  @HttpCode(HttpStatus.OK)
  async switchTenant(@Body() dto: SwitchTenantDto, @Req() req: AccessRequest, @Res({ passthrough: true }) res: ExpressResponse) {
    const principal = req[AUTHENTICATED_PRINCIPAL];
    if (!principal) throw new AccessError('AUTH_REQUIRED');
    const cookie: unknown = req.cookies?.[REFRESH_COOKIE_NAME];
    const result = await this.authService.switchTenant(principal, dto.organizationId,
      typeof cookie === 'string' ? cookie : undefined);
    const access = await this.meService.getAccess(result.principal);
    res.setHeader('X-Access-Version', `${access.versions.user}.${access.versions.tenant}`);
    return { success: true, data: { accessToken: result.accessToken, access } };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token using the rotating HttpOnly cookie' })
  async refresh(
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ) {
    this.authService.forbidImpersonationBearer(req.headers.authorization);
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

  @AuthenticatedOnly({ allowDuringImpersonation: false, acceptRefreshSession: true })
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

  @Public()
  @Post('forgot-password')
  @Throttle(CREDENTIAL_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset' })
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: ExpressRequest) {
    this.authService.forbidImpersonationBearer(req.headers.authorization);
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Post('reset-password')
  @Throttle(TOKEN_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password using token' })
  async resetPassword(@Body() dto: ResetPasswordDto, @Req() req: ExpressRequest) {
    this.authService.forbidImpersonationBearer(req.headers.authorization);
    return this.authService.resetPassword(dto);
  }

  @AuthenticatedOnly({ allowDuringImpersonation: false })
  @Post('verify-email/request')
  @Throttle(CREDENTIAL_THROTTLE)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request email verification token' })
  async requestEmailVerification(@Request() req: any) {
    return this.authService.requestEmailVerification(req.user.userId);
  }

  @Public()
  @Post('verify-email/confirm')
  @Throttle(TOKEN_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm email verification' })
  async confirmEmailVerification(@Body() dto: VerifyEmailDto, @Req() req: ExpressRequest) {
    this.authService.forbidImpersonationBearer(req.headers.authorization);
    return this.authService.confirmEmailVerification(dto);
  }

  @AuthenticatedOnly()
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
    const useSecureCookie = this.useSecureCookies();
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
      httpOnly: true,
      secure: useSecureCookie,
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    });
  }

  private clearRefreshTokenCookie(res: ExpressResponse) {
    const useSecureCookie = this.useSecureCookies();
    res.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: useSecureCookie,
      sameSite: 'lax',
      path: '/api/v1/auth',
    });
  }

  private useSecureCookies() {
    if (process.env.COOKIE_SECURE !== undefined) {
      return process.env.COOKIE_SECURE === 'true';
    }
    return (process.env.PUBLIC_WEB_URL || process.env.APP_URL || '').startsWith('https://');
  }
}
