import { optionalCursor } from '../../common/cursor-page';
import { Controller, Get, Post, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ProductsService, CreateProductDto } from './products.service';
import { ProductType } from '@prisma/client';
import { JwtAuthGuard } from '@docconv/platform-sdk';
import { PlatformRolesGuard } from '../../common/guards/platform-roles.guard';
import { PlatformRoles } from '../../common/decorators/platform-roles.decorator';
import { PlatformRole } from '@prisma/client';
import { RequireFeatures } from '../feature-flags/require-features.decorator';

@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  async getProducts(@Query('type') type?: ProductType, @Query('after') after?: string, @Query('limit') limit?: string) {
    const page = await this.productsService.getPublishedProducts(type, optionalCursor(after, limit));
    return { success: true, ...page };
  }

  @Get(':slug')
  async getProductBySlug(@Param('slug') slug: string) {
    const data = await this.productsService.getProductBySlug(slug);
    return { success: true, data };
  }

  @Post()
  @UseGuards(JwtAuthGuard, PlatformRolesGuard)
  @PlatformRoles(PlatformRole.ADMIN)
  @RequireFeatures('adminPortalEnabled')
  async createProduct(@Body() dto: CreateProductDto) {
    const data = await this.productsService.createProduct(dto);
    return { success: true, data };
  }
}
