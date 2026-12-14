import { Module } from '@nestjs/common';
import { GrantService } from './grant.service';
import { TenantController } from './tenant.controller';
import { TenantProvisioningService } from './tenant-provisioning.service';
import { TenantService } from './tenant.service';

@Module({
  controllers: [TenantController],
  providers: [GrantService, TenantService, TenantProvisioningService],
  exports: [GrantService, TenantService, TenantProvisioningService],
})
export class TenancyModule {}
