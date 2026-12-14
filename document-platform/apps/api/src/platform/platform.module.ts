import { Module } from '@nestjs/common';
import { TenancyModule } from '../tenancy/tenancy.module';
import { PlatformCatalogController } from './platform-catalog.controller';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformTenantsService } from './platform-tenants.service';

@Module({
  imports: [TenancyModule],
  controllers: [PlatformTenantsController, PlatformCatalogController],
  providers: [PlatformTenantsService],
})
export class PlatformModule {}
