import { type CursorListArgs } from '../../common/cursor-page';
import { chargePlatformCredits, PLATFORM_SDK, type PlatformSdk } from '@docconv/platform-sdk';
import { creditCost, platformCreditsEnabled } from '@docconv/shared-types';
import { Inject, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { tenantWhere } from '../../common/tenant-scope';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { UrlSecurityService, validateHttpUrl } from '@docconv/url-security';
import {
  normalizeSourceType,
  productSlug,
  sanitizeScrapeConfig as parseScrapeConfig,
} from '@docconv/blog-engine';
import { PrismaService } from '../../common/prisma.service';
import { CreateBlogProductCollectionDto, CreateBlogProductDto } from './blog-studio.dto';
import { BlogScrapeQueue } from './blog-scrape.queue';

export {
  dedupeProducts,
  detectStorePlatform,
  extractJsonLdProducts,
  extractProductsFromHtml,
  extractStoreProductsFromHtml,
  isProtectedStorefrontHtml,
  normalizeSourceType,
  storefrontAccessError,
} from '@docconv/blog-engine';
export type { ProductScrapeConfig } from '@docconv/blog-engine';

export function sanitizeScrapeConfig(value: unknown) {
  try {
    return parseScrapeConfig(value);
  } catch (error) {
    throw new BadRequestException(error instanceof Error ? error.message : 'Invalid scrape selectors.');
  }
}

@Injectable()
export class BlogProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly urlSecurity: UrlSecurityService,
    private readonly scrapeQueue: BlogScrapeQueue,
    @Optional() @Inject(PLATFORM_SDK) private readonly sdk?: PlatformSdk,
  ) {}

  async listCollections(organizationId: string, cursor?: CursorListArgs) {
    return this.prisma.blogProductCollection.findMany({
      where: { organizationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...cursor,
      include: { _count: { select: { products: true } } },
    });
  }

  async getCollection(organizationId: string, collectionId: string) {
    const collection = await this.prisma.blogProductCollection.findUnique({
      where: tenantWhere(organizationId, { id: collectionId }),
    });
    if (!collection) {
      throw new NotFoundException('Product collection not found');
    }
    return collection;
  }

  async createCollection(organizationId: string, dto: CreateBlogProductCollectionDto) {
    if (dto.sourceUrl) await this.urlSecurity.validateUrl(dto.sourceUrl);
    const sourceType = normalizeSourceType(dto.sourceType);
    const scrapeConfig = sanitizeScrapeConfig(dto.scrapeConfig);
    return this.prisma.blogProductCollection.create({
      data: {
        organizationId,
        name: dto.name,
        sourceUrl: dto.sourceUrl,
        sourceType,
        scrapeConfigJson: scrapeConfig as Prisma.InputJsonValue,
      },
    });
  }

  async deleteCollection(organizationId: string, collectionId: string) {
    await this.getCollection(organizationId, collectionId);
    await this.prisma.blogProductCollection.delete({ where: tenantWhere(organizationId, { id: collectionId }) });
    return { deleted: true };
  }

  async listProducts(organizationId: string, collectionId: string, cursor?: CursorListArgs) {
    await this.getCollection(organizationId, collectionId);
    return this.prisma.blogProduct.findMany({
      where: tenantWhere(organizationId, { collectionId }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...cursor,
    });
  }

  async addProduct(organizationId: string, collectionId: string, dto: CreateBlogProductDto) {
    await this.getCollection(organizationId, collectionId);
    if (dto.productUrl) await this.urlSecurity.validateUrl(dto.productUrl);
    if (dto.imageUrl) await this.urlSecurity.validateUrl(dto.imageUrl);
    return this.prisma.blogProduct.create({
      data: {
        collectionId,
        organizationId,
        title: dto.title,
        externalId: dto.externalId,
        description: dto.description,
        price: dto.price,
        currency: dto.currency,
        imageUrl: dto.imageUrl,
        productUrl: dto.productUrl,
        category: dto.category,
        brand: dto.brand,
        fieldsJson: (dto.fieldsJson || {}) as Prisma.InputJsonValue,
      },
    });
  }

  async deleteProduct(organizationId: string, collectionId: string, productId: string) {
    const deleted = await this.prisma.blogProduct.deleteMany({
      where: tenantWhere(organizationId, { id: productId, collectionId }),
    });
    if (deleted.count !== 1) throw new NotFoundException('Product not found in this collection');
    return { deleted: true };
  }

  async scrapeProductsFromUrl(organizationId: string, collectionId: string, requestedUrl?: string) {
    const collection = await this.getCollection(organizationId, collectionId);
    const url = requestedUrl || collection.sourceUrl;
    if (!url) throw new BadRequestException('A source URL is required.');
    validateHttpUrl(url);
    const scrapeConfig = sanitizeScrapeConfig(collection.scrapeConfigJson);
    await chargePlatformCredits(this.sdk, platformCreditsEnabled(process.env), organizationId,
      'blog.storefront', randomUUID(), creditCost('blog.storefront'));
    const { products, detectedType } = await this.scrapeQueue.scrape({
      url,
      sourceType: normalizeSourceType(collection.sourceType),
      selectors: scrapeConfig,
    }, organizationId);
    if (!products.length) throw new BadGatewayException('No public products were found.');
    let inserted = 0;
    let updated = 0;
    const safeOrigins = new Map<string, boolean>();
    for (const product of products.slice(0, 100)) {
      if (!product.title || !product.title.trim()) continue;
      const externalId = product.externalId || product.productUrl || productSlug(product.title);
      const productUrl = await this.safeScrapedUrl(product.productUrl, safeOrigins);
      const imageUrl = await this.safeScrapedUrl(product.imageUrl, safeOrigins);
      const data = {
        title: product.title.slice(0, 500),
        description: product.description?.slice(0, 20_000) || '',
        price: product.price?.slice(0, 100),
        currency: product.currency?.slice(0, 20),
        imageUrl: imageUrl?.slice(0, 2_000),
        productUrl: productUrl?.slice(0, 2_000),
        category: product.category?.slice(0, 200),
        brand: product.brand?.slice(0, 200),
        fieldsJson: (product.fieldsJson || {}) as Prisma.InputJsonValue,
        lastScrapedAt: new Date(),
      };
      const existing = await this.prisma.blogProduct.findUnique({
        where: tenantWhere(organizationId, { collectionId_externalId: { collectionId, externalId } }),
      });
      if (existing) {
        await this.prisma.blogProduct.update({ where: tenantWhere(organizationId, { id: existing.id }), data });
        updated += 1;
      } else {
        await this.prisma.blogProduct.create({ data: { collectionId, organizationId, externalId, ...data } });
        inserted += 1;
      }
    }
    return {
      scrapedCount: inserted + updated,
      inserted,
      updated,
      detectedPlatform: detectedType,
      usedCustomSelectors: Object.keys(scrapeConfig).length > 0,
    };
  }

  private async safeScrapedUrl(candidate: string | undefined, originCache: Map<string, boolean>) {
    if (!candidate) return undefined;
    try {
      const parsed = new URL(candidate);
      const cached = originCache.get(parsed.origin);
      if (cached === false) return undefined;
      if (cached === undefined) {
        try {
          await this.urlSecurity.validateUrl(parsed.origin);
          originCache.set(parsed.origin, true);
        } catch {
          originCache.set(parsed.origin, false);
          return undefined;
        }
      }
      return parsed.toString();
    } catch {
      return undefined;
    }
  }

}
