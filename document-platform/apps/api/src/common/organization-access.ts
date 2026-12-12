import type { PlatformSdk } from '@docconv/platform-sdk';
import { uploadLimitForCapability } from '@docconv/shared-types';
import { ForbiddenException } from '@nestjs/common';
import { type PlatformRole, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from './prisma.service';

export interface OrganizationAccess {
  platformRole: PlatformRole;
  hasEntitlement(key: string): Promise<boolean>;
  uploadLimitBytes(env: NodeJS.ProcessEnv): Promise<number>;
}

export function legacyEntitlement(values: unknown, key: string): unknown {
  if (!values || typeof values !== 'object' || !Object.hasOwn(values, key)) return undefined;
  return (values as Record<string, unknown>)[key];
}

export async function getOrganizationAccess(
  prisma: PrismaService, userId: string, organizationId: string, sdk?: PlatformSdk,
): Promise<OrganizationAccess> {
  const now = new Date();
  const [user, organization] = await Promise.all([
    prisma.user.findFirst({
      where: {
        id: userId,
        memberships: { some: { organizationId } },
      },
      select: { platformRole: true },
    }),
    prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        plan: true,
        subscriptions: {
          where: { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: { gt: now } },
          include: { plan: true },
          orderBy: { currentPeriodEnd: 'desc' },
          take: 1,
        },
      },
    }),
  ]);
  if (!user || !organization) {
    throw new ForbiddenException('The requested workspace is not available to this account.');
  }

  const plan = organization.subscriptions[0]?.plan ?? organization.plan;
  const hasEntitlement = async (key: string) => {
    if (sdk) return sdk.entitlements.has(organizationId, key);
    const legacyValue = legacyEntitlement(plan?.entitlementsJson, key);
    return legacyValue === undefined ? key === 'docs.access' : legacyValue === true;
  };
  return {
    platformRole: user.platformRole,
    hasEntitlement,
    async uploadLimitBytes(env) {
      const capability = await hasEntitlement('docs.upload.expanded') ? 'expanded' : 'standard';
      const megabytes = await sdk?.entitlements.limit(organizationId, 'docs.max_file_mb');
      return uploadLimitForCapability(capability, env, typeof megabytes === 'number' ? megabytes * 1024 * 1024 : undefined);
    },
  };
}
