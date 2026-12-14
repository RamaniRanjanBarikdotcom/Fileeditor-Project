import { BullModule } from '@nestjs/bullmq';
import { AccessExpiryProcessor } from './access-expiry.processor';
import { ACCESS_EXPIRY_QUEUE, AccessExpiryService } from './access-expiry.service';
import { Module } from '@nestjs/common';
import { GrantService } from './grant.service';
import { TenantController } from './tenant.controller';
import { TenantProvisioningService } from './tenant-provisioning.service';
import { TenantService } from './tenant.service';

const redisEnabled = process.env.REDIS_ENABLED !== 'false';

@Module({
  imports: redisEnabled ? [BullModule.registerQueue({ name: ACCESS_EXPIRY_QUEUE })] : [],
  controllers: [TenantController],
  providers: [GrantService, TenantService, TenantProvisioningService, AccessExpiryService,
    ...(redisEnabled ? [AccessExpiryProcessor] : []),
  ],
  exports: [GrantService, TenantService, TenantProvisioningService],
})
export class TenancyModule {}
