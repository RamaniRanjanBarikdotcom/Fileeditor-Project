import { ALL_PERMISSIONS } from '@docconv/app-registry';
import type { Request } from 'express';
import type { AccessError } from '../access/errors';
import { AUTHENTICATED_PRINCIPAL, type AccessRequest } from '../access/guards/access-request';
import type { AuditService } from './audit.service';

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
