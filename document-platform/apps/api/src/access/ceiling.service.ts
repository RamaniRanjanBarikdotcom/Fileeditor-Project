import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, GrantEffect } from '@prisma/client';
import { ALL_PERMISSIONS, APP_MANIFESTS } from '@docconv/app-registry';
import { createHash } from 'node:crypto';
import { FeatureFlagsService, type FeatureFlags } from '../feature-flags/feature-flags.service';
import { SaasEntitlementsService } from '../saas-plans/saas-entitlements.service';

export interface PermissionOverride {
  permissionKey: string;
  effect: GrantEffect;
}

interface CeilingInput {
  apps: ReadonlySet<string>;
  features: ReadonlyMap<string, ReadonlySet<string>>;
  overrides: readonly PermissionOverride[];
  apiKeysEnabled: boolean;
}

export function calculateCeiling(input: CeilingInput): Set<string> {
  const overrides = new Map(input.overrides.map(({ permissionKey, effect }) => [permissionKey, effect]));
  const keys = new Set<string>();
  for (const [key, permission] of ALL_PERMISSIONS) {
    if (permission.scope !== 'TENANT' || permission.deprecated || !input.apps.has(permission.appKey)) continue;
    if (key === 'tenant.api_keys.manage' && !input.apiKeysEnabled) continue;
    const effect = overrides.get(key);
    if (effect === 'DENY') continue;
    if (effect === 'ALLOW' || !permission.planFeature || input.features.get(permission.appKey)?.has(permission.planFeature)) {
      keys.add(key);
    }
  }
  return keys;
}

interface Deployment {
  apps: Set<string>;
  apiKeysEnabled: boolean;
  hash: string;
}

@Injectable()
export class CeilingService {
  constructor(
    private readonly featureFlags: FeatureFlagsService,
    private readonly entitlements: SaasEntitlementsService,
    private readonly config: ConfigService,
  ) {}

  deployment(): Deployment {
    const flags = this.featureFlags.getFlags();
    const memoryEnabled = this.config.get<string>('MEMORY_ENABLED', 'true') === 'true';
    const apps = new Set(APP_MANIFESTS.filter((app) =>
      app.status !== 'RETIRED' &&
      (!app.deploymentFlag || flags[app.deploymentFlag as keyof FeatureFlags]) &&
      (app.key !== 'inventory' || flags.invoicing) &&
      (app.key !== 'assistant' || memoryEnabled),
    ).map((app) => app.key));
    const hash = createHash('sha256').update(JSON.stringify({ flags, memoryEnabled })).digest('hex');
    return { apps, apiKeysEnabled: flags.apiKeysEnabled, hash };
  }

  async resolve(
    organizationId: string, deployment: Deployment, tx: Prisma.TransactionClient, now: Date,
  ): Promise<{ apps: Set<string>; ceiling: Set<string>; nextExpiry: number }> {
    const [records, overrides] = await Promise.all([
      tx.tenantApp.findMany({
        where: { organizationId, status: 'ENABLED', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        select: { appKey: true, expiresAt: true },
      }),
      tx.tenantPermissionOverride.findMany({
        where: { organizationId },
        select: { permissionKey: true, effect: true },
      }),
    ]);
    const enabled = new Set(records.map(({ appKey }) => appKey));
    const apps = new Set(APP_MANIFESTS.filter((app) =>
      deployment.apps.has(app.key) && (app.isCore || enabled.has(app.key)),
    ).map((app) => app.key));
    const planApps = APP_MANIFESTS.filter((app) => app.saasProductSlug && apps.has(app.key) &&
      app.permissions.some((permission) => permission.planFeature));
    const products = [...new Set(planApps.flatMap((app) => app.saasProductSlug ? [app.saasProductSlug] : []))];
    const plans = new Map(await Promise.all(products.map(async (slug) => [
      slug, await this.entitlements.activePlan(organizationId, slug, tx),
    ] as const)));
    const features = new Map(planApps.map((app) => [
      app.key, new Set(plans.get(app.saasProductSlug ?? '')?.features),
    ]));
    const nextExpiry = Math.min(
      ...records.map((row) => row.expiresAt?.getTime() ?? Infinity),
      ...[...plans.values()].map((plan) => plan.expiresAt?.getTime() ?? Infinity),
    );
    return {
      apps,
      ceiling: calculateCeiling({ apps, features, overrides, apiKeysEnabled: deployment.apiKeysEnabled }),
      nextExpiry,
    };
  }
}
