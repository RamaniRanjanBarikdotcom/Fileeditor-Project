import { Body, Controller, Get, Module, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@docconv/platform-sdk';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, Length } from 'class-validator';
import type { Request } from 'express';
import { BillingCheckoutService, type BillingUser } from './billing-checkout.service';
import { BillingProvidersModule } from './providers/providers.module';

class CheckoutDto {
  @IsString()
  @Length(1, 80)
  planKey!: string;

  @IsOptional()
  @IsString()
  @Length(2, 2)
  region?: string;

  @IsString()
  @Length(1, 100)
  requestId!: string;
}

class PortalDto {
  @IsString()
  @Length(1, 120)
  subscriptionId!: string;
}

@Controller('billing')
class BillingCheckoutController {
  constructor(private readonly billing: BillingCheckoutService) {}

  @Get('plans')
  async plans(@Query('region') region?: string) {
    return { success: true, data: await this.billing.plans(region) };
  }

  @Get('subscriptions')
  @UseGuards(JwtAuthGuard)
  async subscriptions(@Req() req: Request & { user: BillingUser }) {
    return { success: true, data: await this.billing.subscriptions(req.user) };
  }

  @Post('checkout')
  @UseGuards(JwtAuthGuard)
  @Throttle({ short: { limit: 3, ttl: 60_000 } })
  async checkout(@Req() req: Request & { user: BillingUser }, @Body() input: CheckoutDto) {
    return { success: true, data: await this.billing.checkout(req.user, input.planKey, input.region, input.requestId) };
  }

  @Post('portal')
  @UseGuards(JwtAuthGuard)
  @Throttle({ short: { limit: 5, ttl: 60_000 } })
  async portal(@Req() req: Request & { user: BillingUser }, @Body() input: PortalDto) {
    return { success: true, data: await this.billing.portal(req.user, input.subscriptionId) };
  }
}

@Module({
  imports: [BillingProvidersModule],
  controllers: [BillingCheckoutController],
  providers: [BillingCheckoutService],
})
export class BillingCheckoutModule {}
