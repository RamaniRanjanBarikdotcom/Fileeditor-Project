import { Module } from '@nestjs/common';
import { TierUploadInterceptor } from './tier-upload.interceptor';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { UrlInspectorService } from './url-inspector.service';
import { UrlSecurityService } from '@docconv/url-security';
import { TempFileCleanupService } from './temp-file-cleanup.service';

@Module({
  controllers: [FilesController],
  providers: [FilesService, UrlInspectorService, UrlSecurityService, TempFileCleanupService, TierUploadInterceptor],
  exports: [FilesService, UrlSecurityService, TierUploadInterceptor],
})
export class FilesModule {}
