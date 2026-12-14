import { Injectable, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { AuditService } from '../../audit/audit.service';
import { auditDenial } from '../../audit/audit-request';
import { AuthService, REFRESH_COOKIE_NAME } from '../../auth/auth.service';
import { ACCESS_CROSS_WORKSPACE_LOOKUP, ACCESS_RULE, type AccessRule } from '../decorators';
import { AccessError } from '../errors';
import { RequestContext } from '../request-context';
import { ACCESS_DENIAL, AUTHENTICATED_PRINCIPAL, getEnforcement, type AccessRequest } from './access-request';

@Injectable()
export class AuthenticationGuard extends AuthGuard('jwt') {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {
    super();
  }

  override async canActivate(host: ExecutionContext): Promise<boolean> {
    const enforcement = getEnforcement(this.config);
    if (enforcement === 'off') return true;

    const rule = this.reflector.getAllAndOverride<AccessRule>(ACCESS_RULE, [host.getHandler(), host.getClass()]);
    const lookup = this.reflector.getAllAndOverride<boolean>(ACCESS_CROSS_WORKSPACE_LOOKUP, [host.getHandler(), host.getClass()]);
    if (lookup) RequestContext.setDatabaseScope({ bypass: true });
    const request = host.switchToHttp().getRequest<AccessRequest>();
    if (rule?.kind === 'public' && !rule.optionalAuth) return true;
    const optional = rule && 'optionalAuth' in rule && rule.optionalAuth;
    if (!request.headers.authorization && rule?.kind === 'authenticated' && rule.acceptRefreshSession) {
      const cookie: unknown = request.cookies?.[REFRESH_COOKIE_NAME];
      const principal = typeof cookie === 'string' ? await this.auth.validateRefreshSession(cookie) : null;
      if (principal) {
        request[AUTHENTICATED_PRINCIPAL] = principal;
        if (!lookup) RequestContext.setDatabaseScope({ tenantId: principal.orgId });
        if (enforcement === 'enforce') request.user = principal;
        return true;
      }
    }
    if (!request.headers.authorization && (optional || enforcement === 'shadow')) return true;

    const previousUser = request.user;
    try {
      await super.canActivate(host);
      request[AUTHENTICATED_PRINCIPAL] = request.user;
      if (!lookup) RequestContext.setDatabaseScope({ tenantId: request.user?.orgId });
      return true;
    } catch (error) {
      const denied = error instanceof AccessError ? error : new AccessError('AUTH_REQUIRED');
      if (enforcement === 'enforce') {
        auditDenial(this.audit, denied, request, false);
        throw denied;
      }
      request[ACCESS_DENIAL] = denied.accessCode;
      return true;
    } finally {
      // Let the legacy controller guards keep ownership of request.user in shadow mode.
      if (enforcement === 'shadow') request.user = previousUser;
    }
  }

  override handleRequest<TUser>(error: unknown, user: TUser): TUser {
    if (error instanceof AccessError) throw error;
    if (error || !user) throw new AccessError('AUTH_REQUIRED');
    return user;
  }
}
