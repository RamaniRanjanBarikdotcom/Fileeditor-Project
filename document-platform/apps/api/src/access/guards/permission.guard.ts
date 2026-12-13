import { Injectable, Logger, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef, Reflector } from '@nestjs/core';
import { getPermission, type PermissionKey } from '@docconv/app-registry';
import { PrismaService } from '../../common/prisma.service';
import { AccessService } from '../access.service';
import { ACCESS_RULE, type AccessRule } from '../decorators';
import { AccessError, type AccessErrorCode } from '../errors';
import { RequestContext } from '../request-context';
import { ACCESS_DENIAL, AUTHENTICATED_PRINCIPAL, getEnforcement, type AccessRequest } from './access-request';

@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger(PermissionGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly access: AccessService,
    private readonly moduleRef: ModuleRef,
    private readonly prisma: PrismaService,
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
    if (rule.kind === 'authenticated') {
      return context.impersonation && !rule.allowDuringImpersonation ? deny('IMPERSONATION_BLOCKED') : true;
    }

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
    const results = keys.map((permission) => ({ permission, allowed: this.access.can(permission, context) }));
    const failed = results.filter((result) => !result.allowed).map((result) => result.permission);
    if (rule.kind === 'permission' && rule.mode === 'any' ? failed.length < keys.length : failed.length === 0) {
      return true;
    }
    if (failed.some((permission) => getPermission(permission).scope === 'TENANT') && !context.organizationId) {
      return deny('TENANT_REQUIRED', failed[0]);
    }
    return deny(this.access.reasonFor(context, failed), failed[0]);
  }

  private async deny(
    host: ExecutionContext, enforcement: 'shadow' | 'enforce', code: AccessErrorCode, permission?: PermissionKey,
  ): Promise<boolean> {
    const request = host.switchToHttp().getRequest<AccessRequest>();
    const store = RequestContext.get();
    const context = store?.access;
    const principal = request[AUTHENTICATED_PRINCIPAL];
    const path: unknown = request.route?.path;
    try {
      await this.prisma.auditLog.create({
        data: {
          action: 'access.denied',
          // Use only verified account and tenant records for foreign keys.
          userId: context?.userId ?? principal?.userId,
          organizationId: context?.organizationId,
          ipAddress: store?.ip,
          userAgent: store?.userAgent,
          metadataJson: {
            code,
            shadow: enforcement === 'shadow',
            method: request.method,
            path: typeof path === 'string' ? path : host.getHandler().name,
            ...(store?.requestId && { requestId: store.requestId }),
            ...(permission && { permission }),
          },
        },
      });
    } catch {
      this.logger.error({ requestId: store?.requestId, code }, 'Could not persist the access denial');
    }
    if (enforcement === 'shadow') return true;
    throw new AccessError(code, permission);
  }
}
