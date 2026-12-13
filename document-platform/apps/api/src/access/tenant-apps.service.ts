import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

@Injectable()
export class TenantAppsService {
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
