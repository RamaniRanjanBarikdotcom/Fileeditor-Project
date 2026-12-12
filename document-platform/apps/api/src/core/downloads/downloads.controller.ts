import { Query } from '@nestjs/common';
import { optionalCursor } from '../../common/cursor-page';
import { Controller, Get, Post, Param, UseGuards, Req, Ip, Headers } from '@nestjs/common';
import { DownloadsService } from './downloads.service';
import { JwtAuthGuard } from '@docconv/platform-sdk';
import { RequireFeatures } from '../feature-flags/require-features.decorator';

@Controller('downloads')
@UseGuards(JwtAuthGuard)
@RequireFeatures('storeCheckout')
export class DownloadsController {
  constructor(private readonly downloadsService: DownloadsService) {}

  /**
   * Get user's purchased digital library.
   */
  @Get('library')
  async getMyLibrary(@Req() req: any, @Query('after') after?: string, @Query('limit') limit?: string) {
    const result = await this.downloadsService.getUserLibrary(req.user.userId, optionalCursor(after, limit));
    return { success: true, ...result };
  }

  /**
   * Request short-lived signed download URL for a purchased product.
   */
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
