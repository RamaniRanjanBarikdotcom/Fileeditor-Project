import { Global, Module } from '@nestjs/common';
import { AiProvider } from '@docconv/platform-sdk';
import { AiBudgetService } from './ai-budget.service';
import { OpenAiCompatibleProvider } from './ai-provider.service';

@Global()
@Module({
  providers: [
    AiBudgetService,
    OpenAiCompatibleProvider,
    { provide: AiProvider, useExisting: OpenAiCompatibleProvider },
  ],
  exports: [AiProvider],
})
export class AiProviderModule {}
