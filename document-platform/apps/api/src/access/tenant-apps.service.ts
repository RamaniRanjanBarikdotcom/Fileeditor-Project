import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { APP_MANIFESTS } from '@docconv/app-registry';

@Injectable()
export class TenantAppsService {
  async provisionDefaults(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
    const apps = APP_MANIFESTS.filter((app) => app.defaultEnabled && !app.isCore && app.status !== 'RETIRED');
    await tx.tenantApp.createMany({
      data: apps.map((app) => ({ organizationId, appKey: app.key, status: 'ENABLED', source: 'DEFAULT' })),
      skipDuplicates: true,
    });
  }

  async backfill(tx: Prisma.TransactionClient, manifestHash: string): Promise<string[]> {
    const added = await tx.$queryRaw<{ organizationId: string }[]>`
      INSERT INTO tenant_apps (id, organization_id, app_key, status, source, updated_at)
      SELECT gen_random_uuid()::text, tenant.id, app.key, 'ENABLED', 'DEFAULT', now()
      FROM organizations tenant
      CROSS JOIN access_apps app
      WHERE NOT app.is_core
        AND app.status <> 'RETIRED'
        AND app.manifest_hash = ${manifestHash}
        AND NOT EXISTS (
          SELECT 1 FROM tenant_apps existing WHERE existing.organization_id = tenant.id
        )
      ON CONFLICT (organization_id, app_key) DO NOTHING
      RETURNING organization_id AS "organizationId"
    `;
    return [...new Set(added.map(({ organizationId }) => organizationId))];
  }
}
