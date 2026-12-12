import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';

export type BillingProviderKey = 'stripe' | 'razorpay';

export interface BillingCheckoutInput {
  orgId: string;
  productId?: string | null;
  planId: string;
  priceRef: string;
  email: string;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
  trialDays?: number;
}

export interface BillingWebhook {
  provider: BillingProviderKey;
  id: string;
  type: string;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

export interface BillingProvider {
  readonly key: BillingProviderKey;
  createCheckout(input: BillingCheckoutInput): Promise<{ url: string; reference: string }>;
  createPortalSession(subscriptionId: string, returnUrl: string): Promise<{ url: string }>;
  parseWebhook(raw: Buffer, signature: string, eventId?: string): BillingWebhook;
  cancel(subscriptionId: string): Promise<void>;
}

export function billingProviderKey(region?: string, configured?: string): BillingProviderKey {
  if (configured === 'stripe' || configured === 'razorpay') return configured;
  if (configured) throw new ServiceUnavailableException('The configured billing provider is unavailable.');
  return region?.trim().toUpperCase() === 'IN' ? 'razorpay' : 'stripe';
}

export function webhookDate(seconds: unknown): Date {
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds < 0) {
    throw new BadRequestException('The billing event has an invalid timestamp.');
  }
  const date = new Date(seconds * 1_000);
  if (!Number.isFinite(date.getTime())) throw new BadRequestException('The billing event has an invalid timestamp.');
  return date;
}
