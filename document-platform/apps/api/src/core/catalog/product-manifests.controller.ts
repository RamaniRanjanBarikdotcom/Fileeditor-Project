import { PublicReadCache } from '../../common/public-read-cache';
import { Controller, Get, Inject, Optional, Req, UseGuards } from '@nestjs/common';
import { OptionalJwtAuthGuard, PLATFORM_SDK, type PlatformSdk } from '@docconv/platform-sdk';
import { isProductManifestEnabled, listCommercialProductManifests } from '@docconv/tool-registry';
import type { Request } from 'express';

@Controller('platform/products')
export class ProductManifestsController {
  constructor(
    @Optional() @Inject(PLATFORM_SDK) private readonly sdk?: PlatformSdk,
    @Optional() private readonly cache?: PublicReadCache,
  ) {}

  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  async list(@Req() request: Request & { user?: { orgId?: string } }) {
    const orgId = request.user?.orgId;
    const manifests = listCommercialProductManifests();
    const key = manifests.map((product) => [product.key, product.flag ? process.env[product.flag] : undefined]);
    const visible = async () => manifests.filter((product) => product.published && isProductManifestEnabled(product, process.env));
    const products = this.cache ? await this.cache.read('registry', [manifests, key], visible) : await visible();
    const data = await Promise.all(products.map(async (manifest) => ({
      ...manifest,
      access: orgId && this.sdk && manifest.requiredEntitlement
        ? await this.sdk.entitlements.has(orgId, manifest.requiredEntitlement)
        : null,
    })));
    return { success: true, data };
  }
}
