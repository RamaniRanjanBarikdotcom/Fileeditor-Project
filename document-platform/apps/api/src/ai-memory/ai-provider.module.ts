import { Module } from '@nestjs/common';
import { AiProvider, OpenAiCompatibleProvider } from './ai-provider.service';

@Module({
  providers: [
    OpenAiCompatibleProvider,
    { provide: AiProvider, useExisting: OpenAiCompatibleProvider },
  ],
  exports: [AiProvider],
})
export class AiProviderModule {}
