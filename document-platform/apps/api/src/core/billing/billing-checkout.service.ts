import { PublicReadCache } from '../../common/public-read-cache';
import { Optional, BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Role } from '@docconv/platform-sdk';
import { featureEnabled } from '@docconv/shared-types';
import type { PlatformPlan, PlatformProduct } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PlatformDataService } from '../platform-data/platform-data.service';
import { BillingProviders } from './providers/providers.module';
import type { BillingProviderKey } from './providers/types';

export type BillingUser = { orgId: string; email: string; roles: Role[] };

function pricing(plan: Pick<PlatformPlan, 'priceRefStripe' | 'priceRefRazorpay' | 'priceStripeMinorUnits' | 'priceRazorpayMinorUnits'>, provider: BillingProviderKey) {
  return provider === 'razorpay'
    ? { currency: 'INR', priceRef: plan.priceRefRazorpay, amount: plan.priceRazorpayMinorUnits }
    : { currency: 'USD', priceRef: plan.priceRefStripe, amount: plan.priceStripeMinorUnits };
}

function isVisible(product: Pick<PlatformProduct, 'status' | 'flagKey'> | null) {
  return !product || product.status === 'active' && (!product.flagKey || featureEnabled(process.env[product.flagKey]));
}

@Injectable()
export class BillingCheckoutService {
  constructor(
    private readonly data: PlatformDataService,
    private readonly providers: BillingProviders,
    private readonly config: ConfigService,
    @Optional() private readonly cache?: PublicReadCache,
  ) {}

  async plans(region?: string) {
    const provider = this.providers.select(region).key;
    const query = () => this.data.db.platformPlan.findMany({
      where: { isPublic: true },
      select: {
        key: true, name: true, interval: true, trialDays: true, priceRefStripe: true, priceRefRazorpay: true,
        priceStripeMinorUnits: true, priceRazorpayMinorUnits: true,
        product: { select: { key: true, name: true, status: true, flagKey: true } },
        entitlements: { select: { entitlementKey: true, valueInt: true, valueBool: true } },
      },
      orderBy: { name: 'asc' },
    });
    const plans = this.cache ? await this.cache.read('plans', [], query) : await query();
    return plans.filter((plan) => isVisible(plan.product)).map((plan) => {
      const price = pricing(plan, provider);
      return {
        key: plan.key, name: plan.name, product: plan.product?.name ?? null, productKey: plan.product?.key ?? null, interval: plan.interval,
        amountMinorUnits: plan.key === 'free' ? 0 : price.amount,
        currency: price.currency, trialDays: plan.trialDays,
        checkoutEnabled: Boolean(price.priceRef && price.amount && price.amount > 0),
        entitlements: plan.entitlements.map((entitlement) => ({
          key: entitlement.entitlementKey, value: entitlement.valueInt ?? entitlement.valueBool,
        })),
      };
    });
  }

  async checkout(user: BillingUser, planKey: string, region: string | undefined, requestId: string) {
    this.assertBillingManager(user);
    if (!/^[a-zA-Z0-9-]{1,100}$/.test(requestId)) throw new BadRequestException('A checkout request ID is required.');
    const provider = this.providers.select(region);
    const now = new Date();
    return this.data.withOrganization(user.orgId, async (tx) => {
      const plan = await tx.platformPlan.findUnique({ where: { key: planKey }, include: { product: true } });
      if (!plan?.isPublic || !isVisible(plan.product)) throw new NotFoundException('Plan not available.');
      const price = pricing(plan, provider.key);
      if (!price.priceRef || !price.amount || price.amount <= 0) {
        throw new ConflictException('This plan has no checkout price in the selected region.');
      }
      const key = { orgId_requestId: { orgId: user.orgId, requestId } };
      const previous = await tx.platformCheckoutSession.findUnique({ where: key });
      if (previous) {
        if (previous.planId !== plan.id || previous.provider !== provider.key) {
          throw new ConflictException('This checkout request belongs to a different selection.');
        }
        if (previous.expiresAt <= now) throw new ConflictException('This checkout expired. Start a new checkout.');
        return { url: previous.url };
      }
      const ongoing = await tx.platformSubscription.findFirst({
        where: {
          orgId: user.orgId, plan: { productId: plan.productId },
          OR: [
            { status: { in: ['active', 'trialing'] }, currentPeriodEnd: { gt: now } },
            { status: 'past_due', graceUntil: { gt: now } },
          ],
        },
      });
      if (ongoing) throw new ConflictException('Manage this subscription in the billing portal.');
      const idempotencyKey = createHash('sha256').update(JSON.stringify([user.orgId, requestId])).digest('hex');
      const checkout = await provider.createCheckout({
        orgId: user.orgId, productId: plan.productId, planId: plan.id,
        priceRef: price.priceRef, email: user.email, successUrl: this.returnUrl('submitted'),
        cancelUrl: this.returnUrl('cancelled'), idempotencyKey, trialDays: plan.trialDays,
      });
      const values = {
        orgId: user.orgId, requestId, planId: plan.id, provider: provider.key, ...checkout,
        expiresAt: new Date(now.getTime() + 30 * 60_000),
      };
      await tx.platformCheckoutSession.upsert({ where: key, create: values, update: {} });
      return { url: checkout.url };
    });
  }

  async subscriptions(user: BillingUser) {
    if (!user.orgId) throw new ForbiddenException('A workspace is required for billing.');
    return this.data.db.platformSubscription.findMany({
      where: { orgId: user.orgId }, take: 30, orderBy: { currentPeriodEnd: 'desc' },
      select: {
        id: true, provider: true, status: true, currentPeriodEnd: true, cancelAt: true,
        plan: { select: { name: true, product: { select: { name: true } } } },
      },
    });
  }

  async portal(user: BillingUser, subscriptionId: string) {
    this.assertBillingManager(user);
    const subscription = await this.data.db.platformSubscription.findUnique({
      where: { id: subscriptionId, orgId: user.orgId },
      select: { provider: true, providerSubId: true },
    });
    if (!subscription || subscription.provider !== 'stripe' && subscription.provider !== 'razorpay') {
      throw new NotFoundException('Subscription not available.');
    }
    return this.providers.get(subscription.provider).createPortalSession(subscription.providerSubId, this.returnUrl());
  }

  private assertBillingManager(user: BillingUser) {
    if (!user.orgId || !user.roles?.some((role) => role === 'OWNER' || role === 'ADMIN')) {
      throw new ForbiddenException('Workspace owner or administrator access is required for billing.');
    }
  }

  private returnUrl(status?: string) {
    const web = this.config.get<string>('PUBLIC_WEB_URL') ?? this.config.get<string>('APP_URL') ?? 'http://localhost:3000';
    const url = new URL('/app/billing', web);
    if (status) url.searchParams.set('checkout', status);
    return url.href;
  }
}
