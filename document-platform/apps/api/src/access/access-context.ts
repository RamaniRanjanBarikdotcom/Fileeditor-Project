import type { MemberStatus, TenantStatus } from '@prisma/client';

export interface AccessContext {
  userId: string;
  organizationId: string | null;
  isSuperAdmin: boolean;
  actorType?: 'SYSTEM';
  apiKeysEnabled?: boolean;
  impersonation?: { sessionId: string; actorUserId: string; expiresAt?: Date };
  tenantStatus?: TenantStatus;
  membershipId?: string;
  memberStatus?: MemberStatus;
  roleKeys: string[];
  apps: ReadonlySet<string>;
  ceiling: ReadonlySet<string>;
  tenantPermissions: ReadonlySet<string>;
  platformPermissions: ReadonlySet<string>;
  versions: { user: number; tenant: number; manifest: string };
}
