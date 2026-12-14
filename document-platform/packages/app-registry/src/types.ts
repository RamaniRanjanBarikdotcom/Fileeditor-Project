export type PermissionScope = 'PLATFORM' | 'TENANT';
export type TemplateRole = 'member' | 'viewer';

export interface PermissionDefinition {
  key: string;
  description: string;
  scope?: PermissionScope;
  risk?: 'LOW' | 'HIGH';
  grantable?: boolean;
  planFeature?: string;
  defaultFor?: readonly TemplateRole[];
  blockedDuringImpersonation?: boolean;
  deprecated?: boolean;
}

export interface NavItem {
  label: string;
  href: string;
  icon?: string;
  permission: string;
  area: 'app' | 'tenant-admin' | 'platform';
  discoverWithAny?: readonly string[];
  deploymentFlagsAny?: readonly string[];
}

export interface AppManifest {
  key: string;
  name: string;
  description: string;
  status: 'ACTIVE' | 'BETA' | 'RETIRED';
  isCore?: boolean;
  defaultEnabled: boolean;
  deploymentFlag?: string;
  saasProductSlug?: string;
  permissions: readonly PermissionDefinition[];
  nav?: readonly NavItem[];
}
