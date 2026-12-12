import { Controller, Get, Inject, Optional, Req, UseGuards } from '@nestjs/common';
import { OptionalJwtAuthGuard, PLATFORM_SDK, type PlatformSdk } from '@docconv/platform-sdk';
import { isProductManifestEnabled, listCommercialProductManifests } from '@docconv/tool-registry';
import type { Request } from 'express';

@Controller('platform/products')
export class ProductManifestsController {
  constructor(@Optional() @Inject(PLATFORM_SDK) private readonly sdk?: PlatformSdk) {}

  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  async list(@Req() request: Request & { user?: { orgId?: string } }) {
    const orgId = request.user?.orgId;
    const products = listCommercialProductManifests()
      .filter((product) => product.published && isProductManifestEnabled(product, process.env));
    const data = await Promise.all(products.map(async (manifest) => ({
      ...manifest,
      access: orgId && this.sdk && manifest.requiredEntitlement
        ? await this.sdk.entitlements.has(orgId, manifest.requiredEntitlement)
        : null,
    })));
    return { success: true, data };
  }
}
