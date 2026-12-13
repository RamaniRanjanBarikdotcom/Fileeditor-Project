import { RequirePermission } from '../access/decorators';
import { Controller, Get, Post, Param, UseGuards, Req, Ip, Headers } from '@nestjs/common';
import { DownloadsService } from './downloads.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequireFeatures } from '../feature-flags/require-features.decorator';

@Controller('downloads')
@UseGuards(JwtAuthGuard)
@RequireFeatures('storeCheckout')
export class DownloadsController {
  constructor(private readonly downloadsService: DownloadsService) {}

  /**
   * Get user's purchased digital library.
   */
  @RequirePermission('store.downloads.use')
  @Get('library')
  async getMyLibrary(@Req() req: any) {
    const data = await this.downloadsService.getUserLibrary(req.user.userId);
    return { success: true, data };
  }

  /**
   * Request short-lived signed download URL for a purchased product.
   */
  @RequirePermission('store.downloads.use')
  @Post(':productId/sign')
  async getSignedDownloadUrl(
    @Req() req: any,
    @Param('productId') productId: string,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const data = await this.downloadsService.getDownloadUrl({
      userId: req.user.userId,
      productId,
      ipAddress: ip,
      userAgent,
    });
    return { success: true, data };
  }
}
