export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

export interface WorkspaceRole {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissionKeys: string[];
  effectivePermissions: string[];
}

interface Person {
  id: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
}

export interface TenantMember {
  id: string;
  userId: string;
  user: Person;
  status: 'ACTIVE' | 'SUSPENDED' | 'INVITED';
  invitedBy: Person | null;
  lastActivityAt: string | null;
  roles: { id: string; key: string; name: string; expiresAt: string | null }[];
}

export interface TenantInvite {
  id: string;
  email: string;
  expiresAt: string;
  revokedAt: string | null;
  acceptedAt: string | null;
}

export interface GrantOverride {
  permissionKey: string;
  effect: 'ALLOW' | 'DENY';
  expiresAt?: string | null;
  reason?: string | null;
}

export interface EffectivePermissions {
  permissions: string[];
  explanation?: {
    key: string; allowed: boolean; roleKeys: string[]; override?: 'ALLOW' | 'DENY'; reason?: string; superAdmin?: boolean;
  }[];
  overrides?: GrantOverride[];
}

export interface IssuedGrants {
  roles: { id: string; membershipId: string; roleName: string; expiresAt: string | null; exceedsGrantor: boolean }[];
  overrides: (GrantOverride & { id: string; membershipId: string; exceedsGrantor: boolean })[];
}

export interface PermissionGroup {
  appKey: string;
  appName: string;
  permissions: {
    key: string; description: string; risk?: 'LOW' | 'HIGH'; planFeature?: string; canGrant: boolean;
  }[];
}

export function queryParameters(fields: Readonly<Record<string, string | number | undefined | null>>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== '' && value !== undefined && value !== null) params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function toTenantOverride(override: GrantOverride): GrantOverride {
  const { permissionKey, effect, expiresAt, reason } = override;
  return { permissionKey, effect, expiresAt, reason };
}

export function canOfferRole(
  role: Pick<WorkspaceRole, 'key' | 'isSystem' | 'effectivePermissions'>, held: ReadonlySet<string>, owner: boolean,
) {
  return (!role.isSystem || role.key !== 'owner' || owner) && role.effectivePermissions.every((key) => held.has(key));
}

export function formatDate(value?: string | null) {
  if (!value) return '—';
  const time = new Date(value);
  return Number.isNaN(time.valueOf()) ? '—' : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(time);
}

export function personName(person: Person | null | undefined) {
  if (!person) return '—';
  return [person.firstName, person.lastName].filter(Boolean).join(' ') || person.email;
}
