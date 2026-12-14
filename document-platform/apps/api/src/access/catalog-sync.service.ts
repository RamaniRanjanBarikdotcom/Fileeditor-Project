import { auditWrite } from '../audit/audit-request';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ALL_PERMISSIONS, APP_MANIFESTS, MANIFEST_HASH, type PermissionKey } from '@docconv/app-registry';
import { PrismaService } from '../common/prisma.service';
import { TenantAppsService } from './tenant-apps.service';
import { RequestContext } from './request-context';

const SYSTEM_TEMPLATES = [
  { key: 'owner', name: 'Owner', scope: 'TENANT', bundle: 'ALL_IN_CEILING', isSystem: true },
  { key: 'admin', name: 'Admin', scope: 'TENANT', bundle: 'ALL_GRANTABLE_IN_CEILING', isSystem: true },
  { key: 'member', name: 'Member', scope: 'TENANT', bundle: 'NONE', isSystem: true },
  { key: 'viewer', name: 'Viewer', scope: 'TENANT', bundle: 'NONE', isSystem: true },
  { key: 'support', name: 'Support', scope: 'PLATFORM', bundle: 'NONE', isSystem: true },
] as const satisfies readonly Prisma.RoleCreateManyInput[];

const SUPPORT_KEYS = [
  'platform.tenants.read',
  'platform.tenant_apps.read',
  'platform.tenant_members.read',
  'platform.users.read',
  'platform.audit.read',
  'platform.system_logs.read',
  'platform.catalog.read',
] as const satisfies readonly PermissionKey[];

@Injectable()
export class CatalogSyncService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantApps: TenantAppsService,
  ) {}

  async onModuleInit(): Promise<void> {
    await RequestContext.runAsSystem(null, () => this.sync());
  }

  async sync(): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('access-catalog-sync'))`;
      const manifestApps = APP_MANIFESTS.map((app) => app.key);
      const apps = await tx.accessApp.findMany({
        select: { key: true, manifestHash: true, status: true },
      });
      const currentApps = apps.filter((app) => manifestApps.includes(app.key));
      const sameCatalog = currentApps.length === manifestApps.length &&
        currentApps.every((app) => app.manifestHash === MANIFEST_HASH) &&
        apps.every((app) => manifestApps.includes(app.key) || app.status === 'RETIRED');

      if (!sameCatalog) await this.writeCatalog(tx, manifestApps);
      const initialized = await this.tenantApps.backfill(tx, MANIFEST_HASH);
      if (!sameCatalog || initialized.length > 0) {
        await tx.organization.updateMany({
          where: sameCatalog ? { id: { in: initialized } } : {},
          data: { accessVersion: { increment: 1 } },
        });
      }
    }, { maxWait: 10_000, timeout: 60_000 });
  }

  private async writeCatalog(tx: Prisma.TransactionClient, manifestApps: string[]): Promise<void> {
    const existing = new Map((await tx.permission.findMany({
      select: { key: true, deprecatedAt: true },
    })).map((row) => [row.key, row]));
    const now = new Date();
    const added = [...ALL_PERMISSIONS.keys()].filter((key) => !existing.has(key));
    const newlyDeprecated = [...existing.values()].filter((row) =>
      !row.deprecatedAt && (!ALL_PERMISSIONS.has(row.key) || ALL_PERMISSIONS.get(row.key)?.deprecated),
    ).map(({ key }) => key);

    for (const app of APP_MANIFESTS) {
      const data = {
        name: app.name,
        description: app.description,
        status: app.status,
        isCore: app.isCore ?? false,
        defaultEnabled: app.defaultEnabled,
        manifestHash: MANIFEST_HASH,
      };
      await tx.accessApp.upsert({
        where: { key: app.key },
        create: { key: app.key, ...data },
        update: data,
      });
    }
    await tx.accessApp.updateMany({
      where: { key: { notIn: manifestApps }, status: { not: 'RETIRED' } },
      data: { status: 'RETIRED' },
    });

    for (const permission of ALL_PERMISSIONS.values()) {
      const data = {
        appKey: permission.appKey,
        scope: permission.scope ?? 'TENANT',
        description: permission.description,
        risk: permission.risk ?? 'LOW',
        grantable: permission.grantable ?? true,
        planFeature: permission.planFeature ?? null,
        blockedDuringImpersonation: permission.blockedDuringImpersonation ?? false,
        deprecatedAt: permission.deprecated ? existing.get(permission.key)?.deprecatedAt ?? now : null,
      } as const;
      await tx.permission.upsert({
        where: { key: permission.key },
        create: { key: permission.key, ...data },
        update: data,
      });
    }
    if (newlyDeprecated.length > 0) {
      await tx.permission.updateMany({
        where: { key: { in: newlyDeprecated } },
        data: { deprecatedAt: now },
      });
    }

    const globalRoles = await tx.role.findMany({
      where: { organizationId: null, isSystem: true },
      select: { key: true, scope: true },
    });
    const missingTemplates = SYSTEM_TEMPLATES.filter((template) =>
      !globalRoles.some(({ key, scope }) => template.key === key && template.scope === scope),
    );
    if (missingTemplates.length > 0) {
      await tx.role.createMany({ data: missingTemplates, skipDuplicates: true });
    }
    for (const key of ['member', 'viewer'] as const) {
      const permissions = [...ALL_PERMISSIONS.values()].filter((permission) =>
        !permission.deprecated && permission.scope === 'TENANT' && permission.defaultFor?.includes(key),
      );
      await this.writeTemplate(tx, 'TENANT', key, permissions.map((permission) => permission.key));
    }
    await this.writeTemplate(tx, 'PLATFORM', 'support', SUPPORT_KEYS);
    await tx.auditLog.create({
      data: auditWrite({ category: 'SYSTEM', actorType: 'SYSTEM', action: 'ACCESS_CATALOG_SYNCED', metadataJson: { manifestHash: MANIFEST_HASH, added, deprecated: newlyDeprecated } }),
    });
  }

  private async writeTemplate(
    tx: Prisma.TransactionClient,
    scope: 'TENANT' | 'PLATFORM',
    key: string,
    keys: readonly string[],
  ): Promise<void> {
    const role = await tx.role.findFirstOrThrow({
      where: { organizationId: null, scope, key, isSystem: true },
      select: { id: true, templateCustomized: true },
    });
    if (role.templateCustomized) return;
    await tx.rolePermission.deleteMany({ where: { roleId: role.id, permissionKey: { notIn: [...keys] } } });
    await tx.rolePermission.createMany({
      data: keys.map((permissionKey) => ({ roleId: role.id, permissionKey })),
      skipDuplicates: true,
    });
  }
}
