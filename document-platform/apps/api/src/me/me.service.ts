import { Injectable } from '@nestjs/common';
import { APP_MANIFESTS, PERMISSION_KEYS, getPermission } from '@docconv/app-registry';
import { AccessService } from '../access/access.service';
import type { AccessContext } from '../access/access-context';
import { AccessError } from '../access/errors';
import { ANONYMOUS_WORKSPACE_SLUG } from '../tenancy/tenant-provisioning.service';
import { PrismaService } from '../common/prisma.service';

export interface MePrincipal {
  userId: string;
  orgId?: string;
  isSuperAdmin: boolean;
  accessVersion: number;
  impersonation?: AccessContext['impersonation'];
}

@Injectable()
export class MeService {
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService) {}

  async getAccess(principal: MePrincipal) {
    const organizationId = principal.orgId ?? null;
    const options = {
      allowInactiveTenant: true,
      impersonation: principal.impersonation,
      principal: {
        id: principal.userId, status: 'ACTIVE' as const,
        accessVersion: principal.accessVersion, isSuperAdmin: principal.isSuperAdmin,
      },
    };
    const [context, user] = await Promise.all([
      this.access.resolve(principal.userId, organizationId, options).catch((error: unknown) => {
        if (!(error instanceof AccessError) || error.accessCode !== 'PERMISSION_DENIED' || principal.impersonation) throw error;
        return this.access.resolve(principal.userId, null, options);
      }),
      this.prisma.user.findUnique({
        where: { id: principal.userId },
        select: { id: true, email: true, firstName: true, lastName: true, emailVerifiedAt: true },
      }),
    ]);
    const tenant = context.organizationId ? await this.prisma.organization.findUnique({
      where: { id: context.organizationId }, select: { id: true, name: true, status: true },
    }) : null;
    if (!user) throw new AccessError('AUTH_REQUIRED');
    const { emailVerifiedAt, ...profile } = user;
    const permissions = PERMISSION_KEYS.filter((key) =>
      getPermission(key).scope === 'TENANT' && this.access.can(key, context),
    );
    return {
      user: { ...profile, emailVerified: emailVerifiedAt !== null },
      isSuperAdmin: context.isSuperAdmin,
      impersonation: context.impersonation ?? null,
      tenant,
      roles: context.roleKeys,
      apps: APP_MANIFESTS.filter((app) =>
        context.apps.has(app.key) && (app.key !== 'platform' || context.platformPermissions.size > 0),
      ).map(({ key, name }) => ({ key, name })),
      permissions: permissions.sort(),
      platformPermissions: [...context.platformPermissions].sort(),
      versions: context.versions,
    };
  }

  async listTenants(userId: string) {
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId, status: 'ACTIVE', organization: { slug: { not: ANONYMOUS_WORKSPACE_SLUG } } },
      select: { organization: { select: { id: true, name: true, status: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return memberships.map(({ organization }) => organization);
  }
}
