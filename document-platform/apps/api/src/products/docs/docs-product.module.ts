import { Global, Module } from '@nestjs/common';
import { PlatformAnonymousClaim, PlatformDocumentExports } from '@docconv/platform-sdk';
import { OutputFormat } from '@docconv/shared-types';
import { CapabilitiesModule } from './capabilities/capabilities.module';
import { ConversionsModule } from './conversions/conversions.module';
import { ConversionsService } from './conversions/conversions.service';
import { EventsModule } from './events/events.module';
import { FilesModule } from './files/files.module';
import { FilesService } from './files/files.service';
import { PresetsModule } from './presets/presets.module';
import { TemplatesModule } from './templates/templates.module';
import { AnonymousClaimService } from './tools/anonymous-claim.service';
import { ToolsModule } from './tools/tools.module';

@Global()
@Module({
  imports: [CapabilitiesModule, ConversionsModule, EventsModule, FilesModule, PresetsModule, TemplatesModule, ToolsModule],
  providers: [{
    provide: PlatformDocumentExports,
    inject: [FilesService, ConversionsService],
    useFactory: (files: FilesService, conversions: ConversionsService): PlatformDocumentExports => ({
      async queue(userId, orgId, html, format) {
        const source = await files.uploadPastedContent(userId, orgId, html, 'html');
        return conversions.createConversion(userId, orgId, {
          sourceFileId: source.id,
          targetFormat: format === 'docx' ? OutputFormat.DOCX : OutputFormat.PDF,
          settings: {},
        });
      },
      getJobStatus: conversions.getJobStatus.bind(conversions),
      getDownloadUrl: conversions.getDownloadUrl.bind(conversions),
    }),
  }, { provide: PlatformAnonymousClaim, useExisting: AnonymousClaimService }],
  exports: [PlatformDocumentExports, PlatformAnonymousClaim],
})
export class DocsProductModule {}
