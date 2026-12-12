import { Injectable, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PaymentsModule } from '../../payments/payments.module';
import { RazorpayBillingProvider } from './razorpay';
import { StripeBillingProvider } from './stripe';
import { billingProviderKey, type BillingProvider, type BillingProviderKey } from './types';

@Injectable()
export class BillingProviders {
  constructor(
    private readonly stripe: StripeBillingProvider,
    private readonly razorpay: RazorpayBillingProvider,
    private readonly config: ConfigService,
  ) {}

  select(region?: string): BillingProvider {
    return this.get(billingProviderKey(region, this.config.get<string>('BILLING_PROVIDER')));
  }

  get(key: BillingProviderKey): BillingProvider {
    return key === 'stripe' ? this.stripe : this.razorpay;
  }
}

@Module({
  imports: [ConfigModule, PaymentsModule],
  providers: [StripeBillingProvider, RazorpayBillingProvider, BillingProviders],
  exports: [BillingProviders],
})
export class BillingProvidersModule {}
