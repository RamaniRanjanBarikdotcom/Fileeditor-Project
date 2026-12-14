import { HttpException, HttpStatus } from '@nestjs/common';
import type { PermissionKey } from '@docconv/app-registry';

const accessErrors = {
  ROUTE_HAS_NO_ACCESS_RULE: [HttpStatus.FORBIDDEN, 'Access to this route is unavailable.'],
  SESSION_REVOKED: [HttpStatus.UNAUTHORIZED, 'Your session ended. Sign in again.'],
  AUTH_REQUIRED: [HttpStatus.UNAUTHORIZED, 'Sign in to continue.'],
  TENANT_REQUIRED: [HttpStatus.BAD_REQUEST, 'Select an active workspace.'],
  TENANT_SUSPENDED: [HttpStatus.FORBIDDEN, 'This workspace is suspended.'],
  MEMBERSHIP_SUSPENDED: [HttpStatus.FORBIDDEN, 'Your membership is inactive.'],
  APP_DISABLED: [HttpStatus.FORBIDDEN, 'This app is unavailable in your workspace.'],
  NOT_IN_TENANT_PLAN: [HttpStatus.UNPROCESSABLE_ENTITY, 'This action is unavailable on your workspace plan.'],
  IMPERSONATION_BLOCKED: [HttpStatus.FORBIDDEN, 'This action is unavailable while impersonating.'],
  PERMISSION_DELEGATION_EXCEEDED: [HttpStatus.FORBIDDEN, 'You can only grant permissions you hold.'],
  SELF_ASSIGNMENT_FORBIDDEN: [HttpStatus.FORBIDDEN, 'You cannot change your own grants.'],
  TARGET_OUTRANKS_ACTOR: [HttpStatus.FORBIDDEN, 'This member has access beyond yours.'],
  SYSTEM_ROLE_READ_ONLY: [HttpStatus.FORBIDDEN, 'System roles cannot be edited in a workspace.'],
  LAST_OWNER: [HttpStatus.CONFLICT, 'The workspace needs an active owner.'],
  CASCADE_TOO_LARGE: [HttpStatus.CONFLICT, 'Too many dependent grants must be reviewed for this change.'],
  PERMISSION_DENIED: [HttpStatus.FORBIDDEN, 'You do not have permission to perform this action.'],
} as const;

export type AccessErrorCode = keyof typeof accessErrors;

export class AccessError extends HttpException {
  constructor(
    readonly accessCode: AccessErrorCode,
    readonly permission?: PermissionKey,
    details?: { missing?: readonly string[] },
  ) {
    const [statusCode, message] = accessErrors[accessCode];
    super({ statusCode, code: accessCode, message, ...(permission && { permission }), ...details }, statusCode);
  }
}
