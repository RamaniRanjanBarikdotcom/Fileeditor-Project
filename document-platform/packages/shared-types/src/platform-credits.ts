import { featureEnabled } from './feature-environment';

const CREDIT_PRICES = {
  'docs.ocr': 1,
  'blog.image': 4,
  'blog.storefront': 1,
  'scraper.page': 1,
};

export type CreditAction = keyof typeof CREDIT_PRICES;

export function creditCost(action: CreditAction, units = 1): number {
  const cost = CREDIT_PRICES[action] * units;
  if (!Number.isSafeInteger(units) || units <= 0 || !Number.isSafeInteger(cost)) {
    throw new RangeError('Credit units must be a positive safe integer.');
  }
  return cost;
}

export function platformCreditsEnabled(env: Record<string, string | undefined>): boolean {
  return featureEnabled(env.FEATURE_PLATFORM_ENTITLEMENTS) && featureEnabled(env.FEATURE_PLATFORM_CREDITS);
}
