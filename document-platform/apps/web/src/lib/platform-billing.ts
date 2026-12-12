export type BillingRegion = 'US' | 'IN';

export type PublicPlan = {
  key: string;
  name: string;
  product: string | null;
  productKey?: string | null;
  interval: 'month' | 'year';
  amountMinorUnits: number | null;
  currency: 'USD' | 'INR';
  trialDays: number;
  checkoutEnabled: boolean;
};

export function billingPrice(plan: PublicPlan): string {
  if (plan.amountMinorUnits === null) return 'Price unavailable';
  return new Intl.NumberFormat(plan.currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency', currency: plan.currency, maximumFractionDigits: 2,
  }).format(plan.amountMinorUnits / 100);
}
