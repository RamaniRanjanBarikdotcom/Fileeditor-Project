import { BadRequestException, Injectable } from '@nestjs/common';
import { APP_MANIFESTS } from '@docconv/app-registry';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { RequestContext } from '../access/request-context';
import { TenantAppsService } from '../access/tenant-apps.service';
import { AuditService } from '../audit/audit.service';

export const ANONYMOUS_WORKSPACE_SLUG = 'internal-anonymous-tools';
export const ANONYMOUS_ACCOUNT_EMAIL = 'anonymous@internal.toolsuite.local';

@Injectable()
export class TenantProvisioningService {
  constructor(private readonly tenantApps: TenantAppsService, private readonly audit: AuditService) {}

  async provision(tx: Prisma.TransactionClient, input: {
    name: string;
    ownerUserId: string;
    apps?: readonly string[];
  }) {
    const name = input.name.trim();
    if (!name) throw new BadRequestException('Enter a workspace name.');
    const selected = input.apps ? new Set(input.apps) : undefined;
    const optional = APP_MANIFESTS.filter((app) => !app.isCore && app.status !== 'RETIRED');
    if (selected && [...selected].some((key) => !optional.some((app) => app.key === key))) {
      throw new BadRequestException('Choose valid workspace apps.');
    }
    const organization = await tx.organization.create({
      data: { name, slug: `org-${randomUUID()}`, ownerUserId: input.ownerUserId },
    });
    const role = await tx.role.findFirstOrThrow({
      where: { organizationId: null, scope: 'TENANT', key: 'owner', isSystem: true, deletedAt: null },
      select: { id: true },
    });
    const membership = await tx.organizationMember.create({
      data: { organizationId: organization.id, userId: input.ownerUserId, role: 'OWNER',
        memberRoles: { create: { roleId: role.id } } },
    });
    if (selected) {
      await tx.tenantApp.createMany({
        data: optional.map(({ key }) => ({
          organizationId: organization.id, appKey: key, status: selected.has(key) ? 'ENABLED' : 'DISABLED', source: 'MANUAL',
        })),
      });
    } else {
      await this.tenantApps.provisionDefaults(tx, organization.id);
    }
    await this.audit.record({
      category: 'ACCESS', action: 'tenant.created', organizationId: organization.id,
      userId: RequestContext.access()?.userId ?? input.ownerUserId,
      resourceType: 'Organization', resourceId: organization.id, beforeJson: null,
      afterJson: { name, status: organization.status, ownerUserId: input.ownerUserId, membershipId: membership.id,
        ...(selected && { apps: [...selected] }) },
    }, tx);
    return { organization, membership };
  }
}
