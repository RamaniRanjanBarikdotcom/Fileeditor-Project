import { ALL_PERMISSIONS } from '@docconv/app-registry';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import type { AccessError } from '../access/errors';
import { AUTHENTICATED_PRINCIPAL, type AccessRequest } from '../access/guards/access-request';
import { RequestContext } from '../access/request-context';
import type { AuditService } from './audit.service';
import { redactAuditJson, sanitizeAuditString } from './redact';

export function auditWrite(data: Prisma.AuditLogCreateInput): Prisma.AuditLogCreateInput {
  const store = RequestContext.get();
  const access = store?.access;
  const agent = data.userAgent ?? store?.userAgent;
  return {
    ...data,
    organizationId: data.organizationId ?? access?.organizationId,
    userId: access?.impersonation ? access.userId : data.userId ?? access?.userId,
    impersonatorUserId: access?.impersonation?.actorUserId ?? data.impersonatorUserId,
    actorType: data.actorType ?? store?.actorType ?? (access?.isSuperAdmin ? 'SUPER_ADMIN' :
      access?.platformPermissions.size ? 'PLATFORM_STAFF' : undefined),
    requestId: data.requestId ?? store?.requestId,
    ipAddress: data.ipAddress ?? store?.ip,
    userAgent: agent ? sanitizeAuditString(agent).slice(0, 1024) : undefined,
    metadataJson: redactAuditJson(data.metadataJson),
  };
}

export function auditRoutePath(request: Request): string | undefined {
  const path: unknown = request.route?.path;
  return typeof path === 'string' ? path : undefined;
}

export function auditDenial(audit: AuditService, error: AccessError, request: AccessRequest, shadow: boolean) {
  const principal = request[AUTHENTICATED_PRINCIPAL];
  const path = auditRoutePath(request);
  audit.enqueue({
    category: 'DENIED',
    outcome: 'DENIED',
    action: 'access.denied',
    statusCode: error.getStatus(),
    userId: principal?.userId,
    impersonatorUserId: principal?.impersonation?.actorUserId,
    organizationId: principal?.orgId,
    permissionKey: error.permission,
    appKey: error.permission && ALL_PERMISSIONS.get(error.permission)?.appKey,
    httpMethod: request.method,
    path,
    metadataJson: { code: error.accessCode, shadow, method: request.method, path },
  });
}
