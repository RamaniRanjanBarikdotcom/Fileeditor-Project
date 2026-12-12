import { Body, Controller, Get, Headers, Module, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@docconv/platform-sdk';
import { RequireFeatures } from '../feature-flags/require-features.decorator';
import { PlatformDataModule } from '../platform-data/platform-runtime.module';
import { AdminService, type AdminActor, type SupportAction } from './admin.service';

@Controller('admin/support')
@RequireFeatures('adminPortalEnabled')
@UseGuards(JwtAuthGuard)
class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('overview')
  global(@Req() request: { user: AdminActor }) {
    return this.admin.global(request.user);
  }

  @Get('organizations/:orgId')
  lookup(@Req() request: { user: AdminActor }, @Param('orgId') orgId: string, @Query('preview') preview?: string) {
    return this.admin.lookup(request.user, orgId, preview === 'true');
  }

  @Post('organizations/:orgId/actions')
  act(@Req() request: { user: AdminActor }, @Param('orgId') orgId: string, @Body() action: SupportAction,
    @Headers('x-support-preview') preview?: string) {
    return this.admin.act(request.user, orgId, action, preview === 'true');
  }
}

@Module({ imports: [PlatformDataModule], controllers: [AdminController], providers: [AdminService] })
export class AdminModule {}
