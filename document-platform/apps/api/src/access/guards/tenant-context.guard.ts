import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { AuditService } from '../../audit/audit.service';
import { auditDenial } from '../../audit/audit-request';
import { AccessService } from '../access.service';
import { ACCESS_RULE, type AccessRule } from '../decorators';
import { AccessError } from '../errors';
import { RequestContext } from '../request-context';
import { ACCESS_DENIAL, AUTHENTICATED_PRINCIPAL, getEnforcement, type AccessRequest } from './access-request';

@Injectable()
export class TenantContextGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(host: ExecutionContext): Promise<boolean> {
    const enforcement = getEnforcement(this.config);
    if (enforcement === 'off') return true;

    const request = host.switchToHttp().getRequest<AccessRequest>();
    const user = request[AUTHENTICATED_PRINCIPAL];
    if (!user) return true;
    const rule = this.reflector.getAllAndOverride<AccessRule>(ACCESS_RULE, [host.getHandler(), host.getClass()]);
    const controller = this.reflector.get<string>(PATH_METADATA, host.getClass());
    const accountRoute = controller === 'me' || controller === 'auth' ||
      controller === 'platform' || controller?.startsWith('platform/');
    const allowInactiveTenant = accountRoute ||
      (rule?.kind === 'permission' && rule.keys.length > 0 &&
        rule.keys.every((key) => key === 'tenant.billing.manage' || key === 'tenant.billing.read'));
    try {
      const options = {
        allowInactiveTenant,
        principal: {
          id: user.userId,
          status: 'ACTIVE' as const,
          accessVersion: user.accessVersion,
          isSuperAdmin: user.isSuperAdmin,
        },
        impersonation: user.impersonation,
      };
      const context = await this.access.resolve(user.userId, user.orgId ?? null, options).catch((error: unknown) => {
        if (!accountRoute || user.impersonation || !(error instanceof AccessError) ||
            error.accessCode !== 'PERMISSION_DENIED') throw error;
        return this.access.resolve(user.userId, null, options);
      });
      const store = RequestContext.get();
      if (store) store.access = context;
      host.switchToHttp().getResponse<Response>().setHeader(
        'X-Access-Version', `${context.versions.user}.${context.versions.tenant}`,
      );
      return true;
    } catch (error) {
      if (enforcement === 'enforce') {
        if (error instanceof AccessError) auditDenial(this.audit, error, request, false);
        throw error;
      }
      request[ACCESS_DENIAL] = error instanceof AccessError ? error.accessCode : 'PERMISSION_DENIED';
      return true;
    }
  }
}
