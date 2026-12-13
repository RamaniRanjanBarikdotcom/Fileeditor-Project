import { HttpException, HttpStatus } from '@nestjs/common';
import type { PermissionKey } from '@docconv/app-registry';

const accessErrors = {
  AUTH_REQUIRED: [HttpStatus.UNAUTHORIZED, 'Sign in to continue.'],
  TENANT_REQUIRED: [HttpStatus.BAD_REQUEST, 'Select an active workspace.'],
  TENANT_SUSPENDED: [HttpStatus.FORBIDDEN, 'This workspace is suspended.'],
  MEMBERSHIP_SUSPENDED: [HttpStatus.FORBIDDEN, 'Your membership is inactive.'],
  APP_DISABLED: [HttpStatus.FORBIDDEN, 'This app is unavailable in your workspace.'],
  NOT_IN_TENANT_PLAN: [HttpStatus.UNPROCESSABLE_ENTITY, 'This action is unavailable on your workspace plan.'],
  IMPERSONATION_BLOCKED: [HttpStatus.FORBIDDEN, 'This action is unavailable while impersonating.'],
  PERMISSION_DENIED: [HttpStatus.FORBIDDEN, 'You do not have permission to perform this action.'],
} as const;

export type AccessErrorCode = keyof typeof accessErrors;

export class AccessError extends HttpException {
  constructor(code: AccessErrorCode, permission?: PermissionKey) {
    const [statusCode, message] = accessErrors[code];
    super({ statusCode, code, message, ...(permission && { permission }) }, statusCode);
  }
}
