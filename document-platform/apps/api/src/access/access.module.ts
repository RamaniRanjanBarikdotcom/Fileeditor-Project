import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma.module';
import { SaasPlansModule } from '../saas-plans/saas-plans.module';
import { AccessCacheService } from './access-cache.service';
import { AccessService } from './access.service';
import { CeilingService } from './ceiling.service';
import { CatalogSyncService } from './catalog-sync.service';
import { TenantAppsService } from './tenant-apps.service';

@Global()
@Module({
  imports: [PrismaModule, SaasPlansModule],
  providers: [AccessService, AccessCacheService, CatalogSyncService, CeilingService, TenantAppsService],
  exports: [AccessService, TenantAppsService],
})
export class AccessModule {}
