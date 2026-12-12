import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RazorpayService } from '../../payments/razorpay.service';
import { type BillingCheckoutInput, type BillingProvider, type BillingWebhook, webhookDate } from './types';

@Injectable()
export class RazorpayBillingProvider implements BillingProvider {
  readonly key = 'razorpay';

  constructor(
    private readonly razorpay: RazorpayService,
    private readonly config: ConfigService,
  ) {}

  private assertSandbox() {
    if (!/^rzp_test_\S+$/.test(this.config.get<string>('RAZORPAY_KEY_ID') ?? '') ||
      !this.config.get<string>('RAZORPAY_KEY_SECRET')) {
      throw new ServiceUnavailableException('Razorpay sandbox credentials are required.');
    }
  }

  async createCheckout(input: BillingCheckoutInput) {
    this.assertSandbox();
    const result = await this.razorpay.createSubscription({
      organizationId: input.orgId,
      productId: input.productId ?? 'platform-bundle',
      providerPlanId: input.priceRef,
      platformPlanId: input.planId,
      trialDays: input.trialDays,
    });
    return { url: hostedUrl(result.checkoutUrl), reference: result.subscriptionId };
  }

  async createPortalSession(subscriptionId: string, _returnUrl: string) {
    this.assertSandbox();
    const subscription = await this.razorpay.retrieveSubscription(subscriptionId);
    return { url: hostedUrl(subscription.short_url) };
  }

  parseWebhook(raw: Buffer, signature: string, eventId?: string): BillingWebhook {
    this.assertSandbox();
    if (!signature || !this.razorpay.verifyWebhookSignature(raw, signature)) {
      throw new BadRequestException('Invalid Razorpay webhook signature.');
    }
    if (!eventId || !/^[\w-]{1,192}$/.test(eventId)) throw new BadRequestException('Invalid Razorpay event ID.');
    let event;
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid Razorpay event.');
    }
    if (typeof event?.event !== 'string' || !event.payload || Array.isArray(event.payload)) {
      throw new BadRequestException('Invalid Razorpay event.');
    }
    return {
      provider: this.key, id: eventId, type: event.event, occurredAt: webhookDate(event.created_at),
      payload: event.payload as Record<string, unknown>,
    };
  }

  async cancel(subscriptionId: string): Promise<void> {
    this.assertSandbox();
    await this.razorpay.cancelSubscriptionAtCycleEnd(subscriptionId);
  }
}

function hostedUrl(value?: string): string {
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password &&
        (url.hostname === 'rzp.io' || url.hostname === 'razorpay.com' || url.hostname.endsWith('.razorpay.com'))) {
        return url.href;
      }
    } catch {
      // The provider did not return a usable HTTPS URL.
    }
  }
  throw new ServiceUnavailableException('Razorpay did not return a hosted subscription link.');
}
