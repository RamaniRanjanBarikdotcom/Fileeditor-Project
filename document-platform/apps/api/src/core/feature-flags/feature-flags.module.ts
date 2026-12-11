import { PlatformFeatureQuery } from '@docconv/platform-sdk';
import { Module, Global } from '@nestjs/common';
import { FeatureFlagsService } from './feature-flags.service';
import { FeatureFlagsController } from './feature-flags.controller';
import { FeatureFlagsGuard } from './feature-flags.guard';

@Global()
@Module({
  controllers: [FeatureFlagsController],
  providers: [FeatureFlagsService, FeatureFlagsGuard, { provide: PlatformFeatureQuery, useExisting: FeatureFlagsService }],
  exports: [FeatureFlagsService, FeatureFlagsGuard, PlatformFeatureQuery],
})
export class FeatureFlagsModule {}
