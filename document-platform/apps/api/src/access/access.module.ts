import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma.module';
import { CatalogSyncService } from './catalog-sync.service';
import { TenantAppsService } from './tenant-apps.service';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [CatalogSyncService, TenantAppsService],
  exports: [TenantAppsService],
})
export class AccessModule {}
