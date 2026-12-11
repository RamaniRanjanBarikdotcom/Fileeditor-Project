import { PlatformPlanAccess } from '@docconv/platform-sdk';
import { Global, Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { SaasEntitlementsService } from './saas-entitlements.service';
import { SaasPlansController } from './saas-plans.controller';

@Global()
@Module({
  imports: [PaymentsModule],
  controllers: [SaasPlansController],
  providers: [SaasEntitlementsService, { provide: PlatformPlanAccess, useExisting: SaasEntitlementsService }],
  exports: [SaasEntitlementsService, PlatformPlanAccess],
})
export class SaasPlansModule {}
