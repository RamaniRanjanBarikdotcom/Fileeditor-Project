import { Module } from '@nestjs/common';
import { TenancyModule } from '../tenancy/tenancy.module';
import { PlatformCatalogController } from './platform-catalog.controller';
import { PlatformLogsController } from './platform-logs.controller';
import { PlatformStaffController } from './platform-staff.controller';
import { PlatformStaffService } from './platform-staff.service';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformTenantsService } from './platform-tenants.service';

@Module({
  imports: [TenancyModule],
  controllers: [PlatformTenantsController, PlatformCatalogController, PlatformStaffController, PlatformLogsController],
  providers: [PlatformTenantsService, PlatformStaffService],
})
export class PlatformModule {}
