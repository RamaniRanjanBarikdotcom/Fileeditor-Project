import { Module } from '@nestjs/common';
import { MetricsController } from './metrics.controller';
import { HealthController } from './health.controller';

@Module({
  controllers: [HealthController, ...(process.env.FEATURE_PLATFORM_OBSERVABILITY === 'true' ? [MetricsController] : [])],
})
export class HealthModule {}
