import { RequirePermission } from '../access/decorators';
import { Controller, Get, Post, Body, Param, UseGuards, Req } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrencyCode } from '@prisma/client';
import { IsNotEmpty, IsString, IsEnum, IsOptional, IsUrl } from 'class-validator';
import { RequireFeatures } from '../feature-flags/require-features.decorator';

export class CreateCheckoutSessionDto {
  @IsString()
  @IsOptional()
  productId?: string;

  @IsEnum(CurrencyCode)
  @IsNotEmpty()
  currency!: CurrencyCode;

  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @IsNotEmpty()
  successUrl!: string;

  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @IsNotEmpty()
  cancelUrl!: string;
}

export class ClientVerifyRazorpayDto {
  @IsString()
  @IsNotEmpty()
  orderId!: string;

  @IsString()
  @IsNotEmpty()
  razorpayOrderId!: string;

  @IsString()
  @IsNotEmpty()
  razorpayPaymentId!: string;

  @IsString()
  @IsNotEmpty()
  razorpaySignature!: string;
}

@Controller('orders')
@UseGuards(JwtAuthGuard)
@RequireFeatures('storeCheckout')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @RequirePermission('store.orders.read', 'store.cart.use')
  @Post('checkout')
  async createCheckout(@Req() req: any, @Body() dto: CreateCheckoutSessionDto) {
    const data = await this.ordersService.createCheckoutSession(req.user.userId, dto);
    return { success: true, data };
  }

  @RequirePermission('store.orders.read', 'store.cart.use')
  @Post('verify-razorpay')
  async verifyRazorpayPayment(@Req() req: any, @Body() dto: ClientVerifyRazorpayDto) {
    const data = await this.ordersService.verifyClientRazorpayPayment(req.user.userId, dto);
    return { success: true, data };
  }

  @RequirePermission('store.orders.read')
  @Get()
  async getMyOrders(@Req() req: any) {
    const data = await this.ordersService.getUserOrders(req.user.userId);
    return { success: true, data };
  }

  @RequirePermission('store.orders.read')
  @Get(':id')
  async getOrder(@Req() req: any, @Param('id') id: string) {
    const data = await this.ordersService.getOrderById(req.user.userId, id);
    return { success: true, data };
  }
}
