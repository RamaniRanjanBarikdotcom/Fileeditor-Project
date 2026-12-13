import { Public } from '../access/decorators';
import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { FeatureFlagsService } from './feature-flags.service';

@ApiTags('feature-flags')
@Controller('feature-flags')
export class FeatureFlagsController {
  constructor(private readonly featureFlagsService: FeatureFlagsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Get active platform feature flags' })
  getFeatureFlags() {
    return {
      success: true,
      data: this.featureFlagsService.getFlags(),
    };
  }
}
