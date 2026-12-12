import { Query } from '@nestjs/common';
import { cursorPage, optionalCursor } from '../../common/cursor-page';
import { Controller, Get, Post, Body, Param, UseGuards, Req } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { JwtAuthGuard } from '@docconv/platform-sdk';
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

  @Post('checkout')
  async createCheckout(@Req() req: any, @Body() dto: CreateCheckoutSessionDto) {
    const data = await this.ordersService.createCheckoutSession(req.user.userId, dto);
    return { success: true, data };
  }

  @Post('verify-razorpay')
  async verifyRazorpayPayment(@Req() req: any, @Body() dto: ClientVerifyRazorpayDto) {
    const data = await this.ordersService.verifyClientRazorpayPayment(req.user.userId, dto);
    return { success: true, data };
  }

  @Get()
  async getMyOrders(@Req() req: any, @Query('after') after?: string, @Query('limit') limit?: string) {
    const page = optionalCursor(after, limit);
    const rows = await this.ordersService.getUserOrders(req.user.userId, page);
    return { success: true, ...(page ? cursorPage(rows, page.take - 1) : { data: rows }) };
  }

  @Get(':id')
  async getOrder(@Req() req: any, @Param('id') id: string) {
    const data = await this.ordersService.getOrderById(req.user.userId, id);
    return { success: true, data };
  }
}
