import { Module } from '@nestjs/common';
import { GrantService } from './grant.service';
import { TenantController } from './tenant.controller';
import { TenantService } from './tenant.service';

@Module({
  controllers: [TenantController],
  providers: [GrantService, TenantService],
  exports: [GrantService, TenantService],
})
export class TenancyModule {}
