import type { Prisma } from '@prisma/client';
import type { BillingWebhook } from './providers/types';

export type SubscriptionProjection = {
  subscriptionId: string;
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'unpaid' | 'incomplete';
  kind: 'subscription' | 'invoice';
  orgId?: string;
  planId?: string;
  priceRef?: string;
  periodStart?: string;
  periodEnd?: string;
  cancelAt?: string | null;
};

function object(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
}

function string(input: unknown): string | undefined {
  return typeof input === 'string' && input.length > 0 && input.length <= 192 ? input : undefined;
}

function id(input: unknown) {
  return string(input) ?? string(object(input).id);
}

function isoDate(input: unknown) {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0) return undefined;
  const value = new Date(input * 1_000);
  return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
}

function lifecycle(raw: unknown): SubscriptionProjection['status'] | undefined {
  switch (raw) {
    case 'active': return 'active';
    case 'trialing': return 'trialing';
    case 'past_due':
    case 'pending':
    case 'halted': return 'past_due';
    case 'canceled':
    case 'cancelled':
    case 'completed':
    case 'expired':
    case 'incomplete_expired': return 'canceled';
    case 'paused':
    case 'unpaid': return 'unpaid';
    case 'created':
    case 'authenticated':
    case 'incomplete': return 'incomplete';
    default: return undefined;
  }
}

export function normalizeBillingWebhook(webhook: BillingWebhook): SubscriptionProjection | undefined {
  const { payload, type } = webhook;
  if (webhook.provider === 'stripe') {
    if (type === 'invoice.payment_failed' || type === 'invoice.paid') {
      const parent = object(object(payload.parent).subscription_details);
      const subscriptionId = id(payload.subscription) ?? id(parent.subscription);
      if (!subscriptionId) return undefined;
      return { subscriptionId, status: type === 'invoice.paid' ? 'active' : 'past_due', kind: 'invoice' };
    }
    if (!type.startsWith('customer.subscription.')) return undefined;
    const status = type === 'customer.subscription.deleted' ? 'canceled' : lifecycle(payload.status);
    const subscriptionId = id(payload.id);
    if (!status || !subscriptionId) return undefined;
    const metadata = object(payload.metadata);
    const items = object(payload.items).data;
    const item = object(Array.isArray(items) ? items[0] : undefined);
    const periodEnd = isoDate(payload.current_period_end ?? item.current_period_end);
    return {
      subscriptionId, status, kind: 'subscription',
      orgId: metadata.billingSource === 'platform' ? string(metadata.organizationId) : undefined,
      planId: string(metadata.platformPlanId),
      priceRef: id(item.price),
      periodStart: isoDate(payload.current_period_start ?? item.current_period_start),
      periodEnd,
      cancelAt: isoDate(payload.cancel_at) ?? (payload.cancel_at_period_end ? periodEnd : null),
    };
  }

  if (!type.startsWith('subscription.')) return undefined;
  const entity = object(object(payload.subscription).entity);
  const notes = object(entity.notes);
  const status = lifecycle(entity.status);
  const subscriptionId = id(entity.id);
  if (!status || !subscriptionId) return undefined;
  return {
    subscriptionId, status, kind: 'subscription',
    orgId: notes.billingSource === 'platform' ? string(notes.organizationId) : undefined,
    planId: string(notes.platformPlanId),
    priceRef: id(entity.plan_id),
    periodStart: isoDate(entity.current_start ?? entity.start_at),
    periodEnd: isoDate(entity.current_end ?? entity.end_at),
    cancelAt: isoDate(entity.end_at),
  };
}

export function persistedProjection(input: Prisma.JsonValue): SubscriptionProjection | undefined {
  const value = object(input);
  if (!string(value.subscriptionId) || !lifecycle(value.status)) return undefined;
  return value as SubscriptionProjection;
}
