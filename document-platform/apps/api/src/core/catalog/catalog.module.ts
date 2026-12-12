import { Module } from '@nestjs/common';
import { ProductsService } from './products.service';
import { ProductManifestsController } from './product-manifests.controller';
import { ProductsController } from './products.controller';
import { PrismaModule } from '../../common/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [ProductsController, ProductManifestsController],
  providers: [ProductsService],
  exports: [ProductsService],
})
export class CatalogModule {}
