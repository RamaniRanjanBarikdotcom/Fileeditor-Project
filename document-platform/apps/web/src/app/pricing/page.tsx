'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getProductManifest } from '@docconv/tool-registry';
import { ArrowRight } from 'lucide-react';
import { fetchApi } from '../../lib/api';
import { billingPrice, type BillingRegion, type PublicPlan } from '../../lib/platform-billing';
import { useFeatureFlags } from '../../lib/use-feature-flags';

export default function PricingPage() {
  const flags = useFeatureFlags();
  const [region, setRegion] = useState<BillingRegion>('US');
  const [result, setResult] = useState<{ region: BillingRegion; plans?: PublicPlan[]; error?: string }>();

  useEffect(() => {
    if (!flags.platformBilling) return;
    let active = true;
    void fetchApi<PublicPlan[]>(`/billing/plans?region=${region}`).then((response) => {
      if (active) setResult({ region, plans: response.data, error: response.error?.message });
    });
    return () => { active = false; };
  }, [flags.platformBilling, region]);

  const current = result?.region === region ? result : undefined;
  return (
    <main className="mx-auto max-w-6xl px-6 py-16 sm:py-24">
      <div className="max-w-2xl">
        <h1 className="text-4xl font-black tracking-tight text-[var(--text-primary)] sm:text-5xl">Plans and pricing</h1>
        <p className="mt-4 text-lg text-[var(--text-secondary)]">Choose a workspace plan for the tools and products you use.</p>
      </div>
      {flags.platformBilling ? (
        <>
          <label className="mt-8 flex w-fit items-center gap-3 text-sm font-semibold">
            Billing region
            <select value={region} onChange={(event) => setRegion(event.target.value as BillingRegion)} className="rounded-lg border border-[var(--border-subtle)] px-3 py-2">
              <option value="US">USD</option>
              <option value="IN">INR</option>
            </select>
          </label>
          {(!current || current.error) && <p className="mt-6" role="status">{current?.error || 'Loading plans…'}</p>}
          <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {current?.plans?.map((plan) => (
              <article key={plan.key} className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6">
                <h2 className="text-xl font-bold">{plan.name}</h2>
                {plan.product && <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  {getProductManifest(plan.productKey ?? '')?.name ?? plan.product}
                </p>}
                <p className="mt-5 text-3xl font-black">{billingPrice(plan)}
                  {plan.checkoutEnabled && <span className="ml-2 text-sm font-normal">/ {plan.interval}</span>}
                </p>
                {plan.trialDays > 0 && <p className="mt-2 text-sm">{plan.trialDays}-day trial</p>}
                {plan.checkoutEnabled ? (
                  <Link href="/app/billing" className="btn btn-primary mt-6">Choose plan <ArrowRight className="h-4 w-4" /></Link>
                ) : plan.amountMinorUnits === 0 ? (
                  <Link href="/register" className="btn btn-secondary mt-6">Create a free workspace</Link>
                ) : null}
              </article>
            ))}
          </div>
        </>
      ) : (
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/register" className="btn btn-primary">Create a free workspace <ArrowRight className="h-4 w-4" /></Link>
          <Link href="/tools" className="btn btn-secondary">Browse free tools</Link>
        </div>
      )}
    </main>
  );
}
