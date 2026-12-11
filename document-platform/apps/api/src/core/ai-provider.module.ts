import { Global, Module } from '@nestjs/common';
import { AiProvider } from '@docconv/platform-sdk';
import { OpenAiCompatibleProvider } from './ai-provider.service';

@Global()
@Module({
  providers: [
    OpenAiCompatibleProvider,
    { provide: AiProvider, useExisting: OpenAiCompatibleProvider },
  ],
  exports: [AiProvider],
})
export class AiProviderModule {}
