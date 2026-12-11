import { ForbiddenException } from '@nestjs/common';
import { SubscriptionPlanTier, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from './prisma.service';

export async function getOrganizationAccess(prisma: PrismaService, userId: string, organizationId: string) {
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
  return {
    platformRole: user.platformRole,
    tier:
      organization.subscriptions[0]?.plan.tier ||
      organization.plan?.tier ||
      SubscriptionPlanTier.FREE,
  };
}
