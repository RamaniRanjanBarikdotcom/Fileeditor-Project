'use client';

import { useEffect, useState } from 'react';
import { fetchApi } from '../../../lib/api';
import { billingPrice, type BillingRegion, type PublicPlan } from '../../../lib/platform-billing';

type PlatformSubscription = {
  id: string;
  status: string;
  provider: string;
  currentPeriodEnd: string;
  cancelAt?: string | null;
  plan: { name: string };
};

export function PlatformSubscriptions() {
  const [region, setRegion] = useState<BillingRegion>('US');
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<PlatformSubscription[]>([]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchApi<PublicPlan[]>(`/billing/plans?region=${region}`).then((response) => {
      if (active) setPlans(response.data ?? []);
    });
    return () => { active = false; };
  }, [region]);

  useEffect(() => {
    let active = true;
    void fetchApi<PlatformSubscription[]>('/billing/subscriptions').then((response) => {
      if (active) setSubscriptions(response.data ?? []);
    });
    return () => { active = false; };
  }, []);

  async function redirect(path: string, body: Record<string, string>) {
    setBusy(true);
    setNotice('');
    const response = await fetchApi<{ url: string }>(path, { method: 'POST', body: JSON.stringify(body) });
    setBusy(false);
    if (response.success && response.data?.url) window.location.assign(response.data.url);
    else setNotice(response.error?.message ?? 'Billing is temporarily unavailable.');
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <h2 className="text-xl font-bold">Workspace subscriptions</h2>
      {notice && <p role="alert" className="mt-3 text-sm">{notice}</p>}
      {subscriptions.map((item) => (
        <div key={item.id} className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <p className="font-semibold">{item.plan.name}</p>
            <p className="text-sm capitalize text-slate-500">{item.status.replaceAll('_', ' ')}</p>
            {item.cancelAt && <p className="text-sm text-slate-500">Ends {new Date(item.cancelAt).toLocaleDateString()}</p>}
          </div>
          <button type="button" disabled={busy} onClick={() => void redirect('/billing/portal', { subscriptionId: item.id })} className="btn btn-secondary">
            {item.provider === 'stripe' ? 'Manage billing' : 'Open Razorpay subscription'}
          </button>
        </div>
      ))}
      <label className="mt-5 flex items-center gap-3 text-sm font-semibold">
        Billing region
        <select value={region} onChange={(event) => setRegion(event.target.value as BillingRegion)} className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700">
          <option value="US">USD</option>
          <option value="IN">INR</option>
        </select>
      </label>
      {plans.filter((plan) => plan.checkoutEnabled).map((plan) => (
        <div key={plan.key} className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span>{plan.name} · {billingPrice(plan)} / {plan.interval}</span>
          <button type="button" disabled={busy} onClick={() => void redirect('/billing/checkout', { planKey: plan.key, region, requestId: crypto.randomUUID() })} className="btn btn-primary">
            Continue to checkout
          </button>
        </div>
      ))}
    </section>
  );
}
