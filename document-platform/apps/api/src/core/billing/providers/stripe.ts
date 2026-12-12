import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StripeService } from '../../payments/stripe.service';
import { type BillingCheckoutInput, type BillingProvider, type BillingWebhook, webhookDate } from './types';

@Injectable()
export class StripeBillingProvider implements BillingProvider {
  readonly key = 'stripe';

  constructor(
    private readonly stripe: StripeService,
    private readonly config: ConfigService,
  ) {}

  private assertSandbox() {
    if (!/^(?:sk|rk)_test_\S+$/.test(this.config.get<string>('STRIPE_SECRET_KEY') ?? '')) {
      throw new ServiceUnavailableException('Stripe sandbox credentials are required.');
    }
  }

  async createCheckout(input: BillingCheckoutInput) {
    this.assertSandbox();
    const result = await this.stripe.createSubscriptionCheckout({
      organizationId: input.orgId,
      productId: input.productId ?? 'platform-bundle',
      providerPriceId: input.priceRef,
      userEmail: input.email,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
      platformPlanId: input.planId,
      idempotencyKey: input.idempotencyKey,
      trialDays: input.trialDays,
    });
    return { url: result.checkoutUrl, reference: result.sessionId };
  }

  async createPortalSession(subscriptionId: string, returnUrl: string) {
    this.assertSandbox();
    return this.stripe.createBillingPortalSession(subscriptionId, returnUrl);
  }

  parseWebhook(raw: Buffer, signature: string): BillingWebhook {
    this.assertSandbox();
    let event;
    try {
      event = this.stripe.constructWebhookEvent(raw, signature);
    } catch {
      throw new BadRequestException('Invalid Stripe webhook signature.');
    }
    if (event.livemode !== false) throw new BadRequestException('Stripe webhook must originate in the sandbox.');
    if (!event.id || !event.type || !event.data?.object) throw new BadRequestException('Invalid Stripe event.');
    return {
      provider: this.key, id: event.id, type: event.type,
      occurredAt: webhookDate(event.created), payload: event.data.object as unknown as Record<string, unknown>,
    };
  }

  async cancel(subscriptionId: string): Promise<void> {
    this.assertSandbox();
    await this.stripe.setCancelAtPeriodEnd(subscriptionId, true);
  }
}
