import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TenancyModule } from '../tenancy/tenancy.module';
import { PlatformCatalogController } from './platform-catalog.controller';
import { PlatformImpersonationController, PlatformImpersonationService } from './platform-impersonation.controller';
import { PlatformLogsController } from './platform-logs.controller';
import { PlatformStaffController } from './platform-staff.controller';
import { PlatformStaffService } from './platform-staff.service';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformTenantsService } from './platform-tenants.service';

@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [PlatformTenantsController, PlatformCatalogController, PlatformStaffController, PlatformLogsController, PlatformImpersonationController],
  providers: [PlatformTenantsService, PlatformStaffService, PlatformImpersonationService],
})
export class PlatformModule {}
