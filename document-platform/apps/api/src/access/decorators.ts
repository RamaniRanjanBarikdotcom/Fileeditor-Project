import { SetMetadata, type Type } from '@nestjs/common';
import type { PermissionKey } from '@docconv/app-registry';
import type { Request } from 'express';

export const ACCESS_RULE = 'access:rule';
export const ACCESS_AUDIT = 'access:audit';
export const ACCESS_OTHER_MEMBER = 'access:other_member';
export const ACCESS_CROSS_WORKSPACE_LOOKUP = 'access:cross_workspace_lookup';

export type AccessRule =
  | { kind: 'public'; optionalAuth?: boolean }
  | { kind: 'authenticated'; allowDuringImpersonation: boolean; acceptRefreshSession?: boolean }
  | { kind: 'permission'; mode: 'all' | 'any'; keys: readonly PermissionKey[]; optionalAuth?: boolean; allowOwnImpersonation?: boolean }
  | { kind: 'dynamic'; resolver: Type<PermissionResolver>; optionalAuth?: boolean };

export interface PermissionResolver {
  resolve(request: Request): PermissionKey | null | Promise<PermissionKey | null>;
}

export const Public = (options: { optionalAuth?: boolean } = {}) =>
  SetMetadata<string, AccessRule>(ACCESS_RULE, { kind: 'public', ...options });

export const AuthenticatedOnly = (options: { allowDuringImpersonation?: boolean; acceptRefreshSession?: boolean } = {}) =>
  SetMetadata<string, AccessRule>(ACCESS_RULE, {
    kind: 'authenticated',
    allowDuringImpersonation: options.allowDuringImpersonation ?? true,
    acceptRefreshSession: options.acceptRefreshSession,
  });

export const RequirePermission = (...keys: PermissionKey[]) =>
  SetMetadata<string, AccessRule>(ACCESS_RULE, { kind: 'permission', mode: 'all', keys });

export const RequireImpersonationEnd = () => SetMetadata<string, AccessRule>(ACCESS_RULE, {
  kind: 'permission', mode: 'all', keys: ['platform.impersonate'], allowOwnImpersonation: true,
});

export const RequirePermissionWhenAuthenticated = (...keys: PermissionKey[]) =>
  SetMetadata<string, AccessRule>(ACCESS_RULE, { kind: 'permission', mode: 'all', keys, optionalAuth: true });

export const RequireAnyPermission = (...keys: PermissionKey[]) =>
  SetMetadata<string, AccessRule>(ACCESS_RULE, { kind: 'permission', mode: 'any', keys });

export const PermissionFrom = (resolver: Type<PermissionResolver>, options: { optionalAuth?: boolean } = {}) =>
  SetMetadata<string, AccessRule>(ACCESS_RULE, { kind: 'dynamic', resolver, ...options });

export const ForbidSelfMembershipChange = () => SetMetadata(ACCESS_OTHER_MEMBER, true);
export const CrossWorkspaceLookup = () => SetMetadata(ACCESS_CROSS_WORKSPACE_LOOKUP, true);

export interface AuditOptions {
  action: string;
  resourceType?: string;
  resourceParam?: string;
  capture?: readonly string[];
}

export const Audit = (options: AuditOptions) => SetMetadata(ACCESS_AUDIT, options);
