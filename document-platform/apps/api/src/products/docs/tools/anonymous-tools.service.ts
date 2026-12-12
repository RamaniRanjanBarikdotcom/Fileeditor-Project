import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma.service';
import { RedisService } from '../../../common/redis.service';
import { FilesService } from '../files/files.service';
import { ConversionsService } from '../conversions/conversions.service';
import { ToolsService } from './tools.service';
import { anonymousFileCacheKey } from './anonymous-conversion-cache';
import { AnonymousQuotaService } from './anonymous-quota.service';
import { anonymousOwnerHash } from './anonymous-claim.service';
import { OutputFormat, featureEnabled, isServerPdfOperation, uploadLimitForCapability } from '@docconv/shared-types';
import { getExtension } from '@docconv/file-validation';
import { getToolDefinition } from '@docconv/tool-registry';
import { PlatformRole } from '@prisma/client';

const ANONYMOUS_EMAIL = 'anonymous@internal.toolsuite.local';
const ANONYMOUS_ORG_SLUG = 'internal-anonymous-tools';
const JOB_TTL_SECONDS = 60 * 60;

/**
 * The tool being executed, never the client, decides the server PDF
 * operation. Otherwise a request to one tool could run another tool's
 * (possibly more expensive or tier-restricted) operation.
 */
export function toolSettings(slug: string, settings: Record<string, unknown> | undefined) {
  const { pdfOperation: _ignored, ...rest } = settings ?? {};
  const operation = getToolDefinition(slug)?.operation;
  return isServerPdfOperation(operation) ? { ...rest, pdfOperation: operation } : rest;
}

@Injectable()
export class AnonymousToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly files: FilesService,
    private readonly conversions: ConversionsService,
    private readonly tools: ToolsService,
    private readonly quota: AnonymousQuotaService,
  ) {}

  async execute(params: {
    slug: string;
    anonId: string;
    ip: string;
    targetFormat?: string;
    url?: string;
    file?: Express.Multer.File;
    settings?: Record<string, unknown>;
    password?: string;
  }) {
    const tool = await this.tools.getToolBySlug(params.slug);
    if (!tool.anonymousEnabled) {
      throw new BadRequestException('This tool requires a free AppToolkitLab account.');
    }

    const targetFormat = (params.targetFormat || tool.outputFormats[0] || '').toLowerCase();
    if (!tool.outputFormats.includes(targetFormat)) {
      throw new BadRequestException(
        `Unsupported output '${targetFormat}'. Choose: ${tool.outputFormats.join(', ')}.`,
      );
    }

    const isUrlTool = tool.acceptedFormats.includes('url');
    if (isUrlTool && !params.url) {
      throw new BadRequestException('A public http:// or https:// URL is required.');
    }
    if (!isUrlTool && !params.file) {
      throw new BadRequestException('A source file is required.');
    }

    const inputFormat = isUrlTool ? 'url' : getExtension(params.file!.originalname) || '';
    const inputSize = isUrlTool ? Buffer.byteLength(params.url!, 'utf8') : params.file!.size;
    await this.tools.validateToolExecution(params.slug, null, inputSize, inputFormat);

    let quotaConsumed = false;
    try {
      await this.quota.consumeQuota(params.ip, params.anonId);
      quotaConsumed = true;

      const principal = await this.getAnonymousPrincipal();
      const cacheKey = !isUrlTool && featureEnabled(process.env.FEATURE_ANONYMOUS_CONVERSION_CACHE)
        ? anonymousFileCacheKey({
          anonId: params.anonId, slug: params.slug, target: targetFormat,
          filename: params.file?.originalname, body: params.file?.buffer,
          settings: toolSettings(params.slug, params.settings), password: params.password,
        })
        : undefined;
      if (cacheKey) {
        const cached = await this.redis.get(cacheKey);
        if (cached && await this.redis.get(this.jobOwnerKey(cached)) === params.anonId) {
          const previous = await this.conversions.getJobStatus(cached, principal.organizationId, principal.userId).catch(() => null);
          if (previous?.status === 'COMPLETED' && previous.outputFileId) {
            return { id: cached, status: previous.status, qualityLevel: previous.qualityLevel };
          }
        }
      }
      const limit = uploadLimitForCapability('anonymous', process.env);
      const storedFile = isUrlTool
        ? await this.files.uploadPastedContent(
            principal.userId,
            principal.organizationId,
            params.url!,
            'url',
            limit,
          )
        : await this.files.uploadFile(principal.userId, principal.organizationId, params.file!, limit);

      const isPdfImageArchive = params.slug === 'pdf-to-images';
      const imageFormat: 'png' | 'jpg' = targetFormat === 'jpg' ? 'jpg' : 'png';
      const conversion = await this.conversions.createConversion(
        principal.userId,
        principal.organizationId,
        {
          sourceFileId: storedFile.id,
          targetFormat: (isPdfImageArchive ? OutputFormat.ZIP : targetFormat) as OutputFormat,
          settings: {
            ...toolSettings(params.slug, params.settings),
            ...(isPdfImageArchive ? { imageFormat } : {}),
          },
        },
        { password: params.password },
        params.slug,
        { ownerHash: featureEnabled(process.env.FEATURE_ANONYMOUS_CLAIM) ? anonymousOwnerHash(params.anonId) : undefined },
      );

      await this.redis.set(this.jobOwnerKey(conversion.id), params.anonId, JOB_TTL_SECONDS);
      if (cacheKey) await this.redis.set(cacheKey, conversion.id, 180);

      return conversion;
    } catch (error) {
      if (quotaConsumed) {
        await this.quota.releaseQuota(params.ip, params.anonId);
      }
      throw error;
    }
  }

  async executeAuthenticated(params: {
    slug: string;
    userId: string;
    organizationId: string;
    platformRole: PlatformRole;
    targetFormat?: string;
    url?: string;
    file?: Express.Multer.File;
    settings?: Record<string, unknown>;
    password?: string;
  }) {
    const tool = await this.tools.getToolBySlug(params.slug);
    const targetFormat = (params.targetFormat || tool.outputFormats[0] || '').toLowerCase();
    if (!tool.outputFormats.includes(targetFormat)) {
      throw new BadRequestException(
        `Unsupported output '${targetFormat}'. Choose: ${tool.outputFormats.join(', ')}.`,
      );
    }

    const isUrlTool = tool.acceptedFormats.includes('url');
    if (isUrlTool && !params.url) {
      throw new BadRequestException('A public http:// or https:// URL is required.');
    }
    if (!isUrlTool && !params.file) {
      throw new BadRequestException('A source file is required.');
    }

    const access = await this.tools.getAuthenticatedAccess(params.userId, params.organizationId);
    const inputFormat = isUrlTool ? 'url' : getExtension(params.file!.originalname) || '';
    const inputSize = isUrlTool ? Buffer.byteLength(params.url!, 'utf8') : params.file!.size;
    await this.tools.validateToolExecution(
      params.slug,
      access,
      inputSize,
      inputFormat,
    );

    const limit = await access.uploadLimitBytes(process.env);
    const storedFile = isUrlTool
      ? await this.files.uploadPastedContent(
          params.userId,
          params.organizationId,
          params.url!,
          'url',
          limit,
        )
      : await this.files.uploadFile(params.userId, params.organizationId, params.file!, limit);
    const isPdfImageArchive = params.slug === 'pdf-to-images';
    const imageFormat: 'png' | 'jpg' = targetFormat === 'jpg' ? 'jpg' : 'png';
    return this.conversions.createConversion(params.userId, params.organizationId, {
      sourceFileId: storedFile.id,
      targetFormat: (isPdfImageArchive ? OutputFormat.ZIP : targetFormat) as OutputFormat,
      settings: {
        ...toolSettings(params.slug, params.settings),
        ...(isPdfImageArchive ? { imageFormat } : {}),
      },
    }, { password: params.password }, params.slug);
  }

  getAuthenticatedStatus(jobId: string, userId: string, organizationId: string) {
    return this.conversions.getJobStatus(jobId, organizationId, userId);
  }

  getAuthenticatedDownloadUrl(jobId: string, userId: string, organizationId: string) {
    return this.conversions.getDownloadUrl(jobId, organizationId, userId);
  }

  cancelAuthenticated(jobId: string, userId: string, organizationId: string) {
    return this.conversions.cancelConversion(jobId, organizationId, userId);
  }

  async getStatus(jobId: string, anonId: string) {
    await this.assertJobOwner(jobId, anonId);
    const principal = await this.getAnonymousPrincipal();
    return this.conversions.getJobStatus(jobId, principal.organizationId);
  }

  async getDownloadUrl(jobId: string, anonId: string) {
    await this.assertJobOwner(jobId, anonId);
    const principal = await this.getAnonymousPrincipal();
    return this.conversions.getDownloadUrl(jobId, principal.organizationId);
  }

  async cancel(jobId: string, anonId: string) {
    await this.assertJobOwner(jobId, anonId);
    const principal = await this.getAnonymousPrincipal();
    return this.conversions.cancelConversion(jobId, principal.organizationId);
  }

  private async assertJobOwner(jobId: string, anonId: string) {
    const owner = await this.redis.get(this.jobOwnerKey(jobId));
    if (!owner || owner !== anonId) {
      throw new NotFoundException('Anonymous conversion not found or expired.');
    }
  }

  private jobOwnerKey(jobId: string) {
    return `tools:anonymous-job:${jobId}`;
  }

  private async getAnonymousPrincipal() {
    const [user, organization] = await Promise.all([
      this.prisma.user.findUnique({ where: { email: ANONYMOUS_EMAIL } }),
      this.prisma.organization.findUnique({ where: { slug: ANONYMOUS_ORG_SLUG } }),
    ]);
    if (!user || !organization) {
      throw new NotFoundException(
        'Anonymous tools are not initialized. Run the AppToolkitLab database seed.',
      );
    }
    return { userId: user.id, organizationId: organization.id };
  }
}
