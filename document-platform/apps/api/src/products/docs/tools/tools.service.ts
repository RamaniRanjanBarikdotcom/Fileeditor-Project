import { type CursorListArgs } from '../../../common/cursor-page';
import { PublicReadCache } from '../../../common/public-read-cache';
import { getOrganizationAccess, type OrganizationAccess } from '../../../common/organization-access';
import {
  Injectable,
  Inject,
  Optional,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma.service';
import { PlatformRole } from '@prisma/client';
import { createProcessingContext } from '@docconv/processing-core';
import { getToolDefinition } from '@docconv/tool-registry';
import { PLATFORM_SDK, type PlatformSdk } from '@docconv/platform-sdk';

@Injectable()
export class ToolsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(PLATFORM_SDK) private readonly sdk?: PlatformSdk,
    @Optional() private readonly cache?: PublicReadCache,
  ) {}

  /**
   * Get all published tools for directory and navigation.
   */
  async getPublishedTools(category?: string, featuredOnly?: boolean, page?: CursorListArgs) {
    const context = createProcessingContext(process.env);
    const load = () => this.loadPublishedTools(context, category, featuredOnly, page);
    return this.cache ? this.cache.read('tools', [context, category, featuredOnly, page], load) : load();
  }

  private async loadPublishedTools(context: ReturnType<typeof createProcessingContext>, category?: string, featuredOnly?: boolean, page?: CursorListArgs) {
    const where: any = { isPublished: true };
    if (category && category !== 'all') {
      where.category = { equals: category, mode: 'insensitive' };
    }
    if (featuredOnly) {
      where.isFeatured = true;
    }

    const tools = await this.prisma.tool.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      ...page,
    });

    return tools.map((tool) => this.withCapabilities(tool, context));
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
    const load = async () => {
      const rows = await this.prisma.tool.groupBy({ by: ['category'], where: { isPublished: true },
        _count: { _all: true }, orderBy: { category: 'asc' } });
      return rows.map(({ category, _count }) => ({ category, count: _count._all }));
    };
    return this.cache ? this.cache.read('tools', ['categories'], load) : load();
  }

  /**
   * Server-authoritative validation before job execution.
   */
  async validateToolExecution(
    toolSlug: string,
    access: OrganizationAccess | null,
    fileSizeBytes: number,
    inputFormat: string,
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

    if (access?.platformRole !== PlatformRole.ADMIN) {
      if (!access && !tool.anonymousEnabled) {
        throw new ForbiddenException(`Tool '${tool.name}' requires an account.`);
      }
      const allowed = access
        ? await access.hasEntitlement(tool.requiredEntitlement)
        : tool.requiredEntitlement === 'docs.access';
      if (!allowed) {
        throw new ForbiddenException(`Tool '${tool.name}' requires an additional workspace capability.`);
      }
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

  getAuthenticatedAccess(userId: string, organizationId: string) {
    return getOrganizationAccess(this.prisma, userId, organizationId, this.sdk);
  }

  private withCapabilities<T extends { slug: string; maxFileSizeBytes: bigint }>(
    tool: T, context = createProcessingContext(process.env),
  ) {
    const definition = getToolDefinition(tool.slug);
    if (!definition) return { ...tool, maxFileSizeBytes: Number(tool.maxFileSizeBytes) };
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
