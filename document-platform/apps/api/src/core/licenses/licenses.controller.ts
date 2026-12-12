import { Query } from '@nestjs/common';
import { cursorPage, optionalCursor } from '../../common/cursor-page';
import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  Req,
  Ip,
  Param,
  Delete,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { LicensesService } from './licenses.service';
import { JwtAuthGuard } from '@docconv/platform-sdk';
import { IsNotEmpty, IsString, IsOptional, IsUUID, Matches } from 'class-validator';
import { RequireFeatures } from '../feature-flags/require-features.decorator';

export class ActivateLicenseDto {
  @IsString()
  @IsNotEmpty()
  key!: string;

  @IsString()
  @IsNotEmpty()
  machineHash!: string;

  @IsString()
  @IsOptional()
  deviceInfo?: string;
}

export class ValidateActivationDto {
  @IsUUID()
  activationId!: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  machineHash!: string;
}

@Controller('licenses')
@RequireFeatures('storeCheckout')
export class LicensesController {
  constructor(private readonly licensesService: LicensesService) {}

  /**
   * Activate machine with license key (Public API called by CLI/Desktop app).
   */
  @Post('activate')
  async activateLicense(@Body() dto: ActivateLicenseDto, @Ip() ip: string) {
    const data = await this.licensesService.activateLicense({
      key: dto.key,
      machineHash: dto.machineHash,
      deviceInfo: dto.deviceInfo,
      ipAddress: ip,
    });
    return { success: true, data };
  }

  /** Periodic online check from installed apps (no account login required). */
  @Post('validate')
  @HttpCode(HttpStatus.OK)
  async validate(@Body() dto: ValidateActivationDto) {
    return { success: true, data: await this.licensesService.validateActivation(dto) };
  }

  /**
   * Get user's purchased licenses and activation seats.
   */
  @Get('my-licenses')
  @UseGuards(JwtAuthGuard)
  async getMyLicenses(@Req() req: any, @Query('after') after?: string, @Query('limit') limit?: string) {
    const page = optionalCursor(after, limit);
    const rows = await this.licensesService.getUserLicenses(req.user.userId, page);
    return { success: true, ...(page ? cursorPage(rows, page.take - 1) : { data: rows }) };
  }

  @Get('certificate-public-key')
  @RequireFeatures('blogDesktopSales')
  getCertificatePublicKey() {
    return {
      success: true,
      data: { algorithm: 'Ed25519', publicKey: this.licensesService.getSigningPublicKey() },
    };
  }

  @Delete('activations/:activationId')
  @UseGuards(JwtAuthGuard)
  async deactivate(@Req() req: any, @Param('activationId') activationId: string) {
    return {
      success: true,
      data: await this.licensesService.deactivateLicense(req.user.userId, activationId),
    };
  }
}
