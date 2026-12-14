import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef, Reflector } from '@nestjs/core';
import { getPermission, type PermissionKey } from '@docconv/app-registry';
import { auditDenial } from '../../audit/audit-request';
import { AuditService } from '../../audit/audit.service';
import { AccessService } from '../access.service';
import { ACCESS_OTHER_MEMBER, ACCESS_RULE, type AccessRule } from '../decorators';
import { AccessError, type AccessErrorCode } from '../errors';
import { RequestContext } from '../request-context';
import { ACCESS_DENIAL, AUTHENTICATED_PRINCIPAL, RESOLVED_ACCESS_KEYS, getEnforcement, type AccessRequest } from './access-request';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly access: AccessService,
    private readonly moduleRef: ModuleRef,
    private readonly audit: AuditService,
  ) {}

  async canActivate(host: ExecutionContext): Promise<boolean> {
    const enforcement = getEnforcement(this.config);
    if (enforcement === 'off') return true;
    const deny = (code: AccessErrorCode, key?: PermissionKey) => this.deny(host, enforcement, code, key);

    const rule = this.reflector.getAllAndOverride<AccessRule>(ACCESS_RULE, [host.getHandler(), host.getClass()]);
    if (!rule) return deny('ROUTE_HAS_NO_ACCESS_RULE');

    const request = host.switchToHttp().getRequest<AccessRequest>();
    const context = RequestContext.access();
    if (request[ACCESS_DENIAL]) return deny(request[ACCESS_DENIAL]);
    if (rule.kind === 'public') return true;
    if ('optionalAuth' in rule && rule.optionalAuth && !request[AUTHENTICATED_PRINCIPAL]) return true;
    if (!context) return deny('AUTH_REQUIRED');
    if (this.reflector.get<boolean>(ACCESS_OTHER_MEMBER, host.getHandler()) && !context.isSuperAdmin &&
        context.membershipId && request.params.membershipId === context.membershipId) {
      return deny('SELF_ASSIGNMENT_FORBIDDEN');
    }
    if (rule.kind === 'authenticated') {
      return context.impersonation && !rule.allowDuringImpersonation ? deny('IMPERSONATION_BLOCKED') : true;
    }
    if (rule.kind === 'permission' && rule.allowOwnImpersonation && context.impersonation &&
        request.params.id === context.impersonation.sessionId) return true;

    let keys: readonly PermissionKey[];
    if (rule.kind === 'dynamic') {
      try {
        const key = await this.moduleRef.get(rule.resolver, { strict: false }).resolve(request);
        keys = key ? [key] : [];
      } catch (error) {
        if (enforcement === 'enforce') throw error;
        return deny('PERMISSION_DENIED');
      }
    } else {
      keys = rule.keys;
    }
    if (keys.length === 0) return deny('ROUTE_HAS_NO_ACCESS_RULE');
    request[RESOLVED_ACCESS_KEYS] = keys;
    const results = keys.map((permission) => ({ permission, allowed: this.access.can(permission, context) }));
    const failed = results.filter((result) => !result.allowed).map((result) => result.permission);
    if (rule.kind === 'permission' && rule.mode === 'any' ? failed.length < keys.length : failed.length === 0) {
      if (keys.every((key) => getPermission(key).scope === 'PLATFORM')) {
        RequestContext.setDatabaseScope({ tenantId: context.organizationId, bypass: true });
      }
      return true;
    }
    if (failed.some((permission) => getPermission(permission).scope === 'TENANT') && !context.organizationId) {
      return deny('TENANT_REQUIRED', failed[0]);
    }
    return deny(this.access.reasonFor(context, failed), failed[0]);
  }

  private deny(
    host: ExecutionContext, enforcement: 'shadow' | 'enforce', code: AccessErrorCode, permission?: PermissionKey,
  ): boolean {
    const error = new AccessError(code, permission);
    auditDenial(this.audit, error, host.switchToHttp().getRequest<AccessRequest>(), enforcement === 'shadow');
    if (enforcement === 'shadow') return true;
    throw error;
  }
}
