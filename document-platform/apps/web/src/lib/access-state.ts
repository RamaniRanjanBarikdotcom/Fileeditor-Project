import { ACCESS_ERROR_MESSAGES } from '@docconv/shared-types';

export interface AccessSnapshot {
  user: { id: string; email: string; firstName?: string | null; lastName?: string | null; emailVerified: boolean };
  isSuperAdmin: boolean;
  impersonation: { sessionId: string; actorUserId: string; expiresAt: string } | null;
  tenant: { id: string; name: string; status: 'ACTIVE' | 'SUSPENDED' | 'PENDING_DELETION' } | null;
  roles: string[];
  apps: { key: string; name: string }[];
  permissions: string[];
  platformPermissions: string[];
  versions: { user: number; tenant: number; manifest: string };
}

export function accessVersion(versions: Pick<AccessSnapshot['versions'], 'user' | 'tenant'>): string {
  return `${versions.user}.${versions.tenant}`;
}

export function shouldRefreshAccess(loaded: string | undefined, response: string | null): boolean {
  return !!response && response !== '0.0' && /^\d+\.\d+$/.test(response) && response !== loaded;
}

interface ApiFailure {
  code?: unknown;
  message?: unknown;
  missing?: unknown;
}

export function accessError(error: ApiFailure, checkoutEnabled = false) {
  const code = typeof error.code === 'string' ? error.code : 'INTERNAL_ERROR';
  const mapped = Object.entries(ACCESS_ERROR_MESSAGES).find(([key]) => key === code)?.[1];
  const message = mapped ?? (typeof error.message === 'string' ? error.message :
    Array.isArray(error.message) ? error.message.filter((part): part is string => typeof part === 'string').join(' ') : '');
  const missing = Array.isArray(error.missing) ? error.missing.filter((key): key is string => typeof key === 'string') : undefined;
  return { code, message: message || 'The request failed. Please try again.', missing,
    action: checkoutEnabled && code === 'NOT_IN_TENANT_PLAN' ? { label: 'View plans', href: '/app/billing' } : undefined };
}
