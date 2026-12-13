import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { SubscriptionPlanTier, SubscriptionStatus } from '@prisma/client';
import { createProcessingContext } from '@docconv/processing-core';
import { getToolDefinition } from '@docconv/tool-registry';
import { AccessService } from '../access/access.service';

const PLAN_HIERARCHY: Record<SubscriptionPlanTier, number> = {
  [SubscriptionPlanTier.FREE]: 0,
  [SubscriptionPlanTier.PRO]: 1,
  [SubscriptionPlanTier.BUSINESS]: 2,
};

@Injectable()
export class ToolsService {
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService) {}

  /**
   * Get all published tools for directory and navigation.
   */
  async getPublishedTools(category?: string, featuredOnly?: boolean) {
    const where: any = { isPublished: true };
    if (category && category !== 'all') {
      where.category = { equals: category, mode: 'insensitive' };
    }
    if (featuredOnly) {
      where.isFeatured = true;
    }

    const tools = await this.prisma.tool.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

    return tools.map((tool) => this.withCapabilities(tool));
  }

  /**
   * Get tool details by unique slug.
   */
  async getToolBySlug(slug: string) {
    const tool = await this.prisma.tool.findUnique({
      where: { slug: slug.toLowerCase() },
    });

    if (!tool || !tool.isPublished) {
      throw new NotFoundException(`Tool '${slug}' not found or unavailable.`);
    }

    return this.withCapabilities(tool);
  }

  /**
   * Get distinct categories with tool counts.
   */
  async getCategories() {
    const tools = await this.prisma.tool.findMany({
      where: { isPublished: true },
      select: { category: true },
    });

    const categoryMap: Record<string, number> = {};
    for (const t of tools) {
      categoryMap[t.category] = (categoryMap[t.category] || 0) + 1;
    }

    return Object.entries(categoryMap).map(([category, count]) => ({
      category,
      count,
    }));
  }

  /**
   * Server-authoritative validation before job execution.
   */
  async validateToolExecution(
    toolSlug: string,
    userTier: SubscriptionPlanTier | null,
    fileSizeBytes: number,
    inputFormat: string,
    bypassLimits = false,
  ) {
    const tool = await this.getToolBySlug(toolSlug);

    const definition = getToolDefinition(toolSlug);
    const context = createProcessingContext(process.env);
    const serverAvailable = Boolean(
      definition &&
      ((definition.capability.node.supported && context.nodeEnabled) ||
        (definition.capability.native.supported && context.nativeEnabled)),
    );
    if (definition && !serverAvailable) {
      throw new BadRequestException(
        definition.capability.browser.supported && context.browserEnabled
          ? `Tool '${tool.name}' is available only as private in-browser processing in this deployment.`
          : `Tool '${tool.name}' is unavailable in the current deployment.`,
      );
    }

    // 1. Check anonymous support if not logged in
    if (!userTier && !tool.anonymousEnabled) {
      throw new ForbiddenException(
        `Tool '${tool.name}' requires at least a Free registered account.`,
      );
    }

    // 2. Check minimum subscription tier
    // Anonymous visitors receive FREE-tier tool access only when the tool
    // explicitly opts in via anonymousEnabled.
    const userRank = userTier ? PLAN_HIERARCHY[userTier] : PLAN_HIERARCHY.FREE;
    const requiredRank = PLAN_HIERARCHY[tool.minimumPlan];
    if (!bypassLimits && userRank < requiredRank) {
      throw new ForbiddenException(
        `Tool '${tool.name}' requires the ${tool.minimumPlan} plan or higher. Please upgrade to access.`,
      );
    }

    // 3. Validate accepted input format
    const normalizedFormat = inputFormat.toLowerCase().trim();
    if (
      tool.acceptedFormats.length > 0 &&
      !tool.acceptedFormats.includes(normalizedFormat) &&
      !tool.acceptedFormats.includes('*')
    ) {
      throw new BadRequestException(
        `Unsupported input format '${inputFormat}' for ${tool.name}. Allowed: [${tool.acceptedFormats.join(', ')}]`,
      );
    }

    // 4. Validate file size against tool limit
    if (fileSizeBytes > tool.maxFileSizeBytes) {
      const maxMb = Math.round(tool.maxFileSizeBytes / (1024 * 1024));
      throw new BadRequestException(
        `File exceeds the maximum allowed size of ${maxMb}MB for this tool.`,
      );
    }

    return tool;
  }

  async getAuthenticatedAccess(userId: string, organizationId: string) {
    const now = new Date();
    const [user, organization] = await Promise.all([
      this.prisma.user.findFirst({
        where: {
          id: userId,
          memberships: { some: { organizationId } },
        },
        select: { id: true },
      }),
      this.prisma.organization.findUnique({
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
      bypassLimits: await this.access.canBypassLimits(userId, organizationId),
      tier:
        organization.subscriptions[0]?.plan.tier ||
        organization.plan?.tier ||
        SubscriptionPlanTier.FREE,
    };
  }

  private withCapabilities<T extends { slug: string; maxFileSizeBytes: bigint }>(tool: T) {
    const definition = getToolDefinition(tool.slug);
    if (!definition) return { ...tool, maxFileSizeBytes: Number(tool.maxFileSizeBytes) };
    const context = createProcessingContext(process.env);
    const capability = {
      ...definition.capability,
      browser: {
        ...definition.capability.browser,
        supported: definition.capability.browser.supported && context.browserEnabled,
      },
      node: {
        ...definition.capability.node,
        supported: definition.capability.node.supported && context.nodeEnabled,
      },
      native: {
        ...definition.capability.native,
        supported: definition.capability.native.supported && context.nativeEnabled,
      },
    };
    return {
      ...tool,
      maxFileSizeBytes: Number(tool.maxFileSizeBytes),
      operation: definition.operation,
      availability: definition.availability,
      capability,
      privacy: definition.privacy,
    };
  }
}
