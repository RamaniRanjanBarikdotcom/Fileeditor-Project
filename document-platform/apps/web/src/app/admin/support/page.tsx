'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { fetchApi } from '../../../lib/api';
import { useFeatureFlags } from '../../../lib/use-feature-flags';

type Job = { id: string; status: string; errorCode?: string; organizationId?: string };
type Workspace = {
  organization: { name: string; id: string; slug: string; disabledAt: string | null; plan?: { name: string } };
  readOnly: boolean;
  credits: number;
  resetsAt: string;
  subscriptions: { id: string; provider: string; status: string; currentPeriodEnd: string; plan: { name: string } }[];
  entitlements: { key: string; used: number; limit: number | 'unlimited'; source: string }[];
  jobs: Job[];
};
type Overview = {
  queues: { id: string; depth: number; failed: number }[];
  failures: Job[];
  revenue: { currency: string; interval: string; amountMinorUnits: number; subscriptions: number }[];
};

const inputClass = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const buttonClass = 'rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-slate-200 dark:text-slate-900';

export default function SupportPage() {
  const { adminPortalEnabled } = useFeatureFlags();
  const [overview, setOverview] = useState<Overview>();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [organizationId, setOrganizationId] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [action, setAction] = useState('override');

  useEffect(() => {
    if (!adminPortalEnabled) return;
    void fetchApi<Overview>('/admin/support/overview').then((result) => {
      if (result.success) setOverview(result.data);
      else setMessage(result.error?.message || 'Could not load the support overview.');
    });
  }, [adminPortalEnabled]);

  async function load(id: string, preview: boolean) {
    setPending(true);
    setMessage('');
    const result = await fetchApi<Workspace>(`/admin/support/organizations/${encodeURIComponent(id)}?preview=${preview}`);
    if (result.success) setWorkspace(result.data);
    else {
      setWorkspace(undefined);
      setMessage(result.error?.message || 'Could not load the workspace.');
    }
    setPending(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace || workspace.readOnly || pending) return;
    const form = new FormData(event.currentTarget);
    const value = String(form.get('value') ?? '');
    const body = { action, reason: form.get('reason'),
      ...(action === 'override' && { key: form.get('key'), value: value === 'true' ? true : value === 'false' ? false : value === 'unlimited' ? value : Number(value) }),
      ...(action === 'credits' && { amount: Number(form.get('amount')), requestId: crypto.randomUUID() }),
      ...(action === 'trial' && { subscriptionId: form.get('subscriptionId') }),
      ...(action === 'retry' && { jobId: form.get('jobId') }),
      ...((action === 'override' || action === 'trial') && { expiresAt: new Date(String(form.get('expiresAt'))).toISOString() }),
    };
    setPending(true);
    const id = workspace.organization.id;
    const result = await fetchApi(`/admin/support/organizations/${encodeURIComponent(id)}/actions`, {
      method: 'POST', body: JSON.stringify(body),
    });
    if (result.success) {
      await load(id, false);
      setMessage('Support action applied.');
    } else {
      setMessage(result.error?.message || 'The support action could not be applied.');
    }
    setPending(false);
  }

  if (!adminPortalEnabled) return null;
  const organization = workspace?.organization;

  return (
    <div className="mx-auto max-w-5xl space-y-8 text-slate-900 dark:text-slate-100">
      <h1 className="text-3xl font-semibold">Platform support</h1>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        void load(organizationId.trim(), false);
      }}>
        <label className="grid gap-1 text-sm">Workspace ID
          <input required value={organizationId} onChange={(event) => setOrganizationId(event.target.value)} className={inputClass} />
        </label>
        <button disabled={pending} className={buttonClass}>Look up workspace</button>
      </form>
      {message && <p role="status">{message}</p>}
      {workspace && organization && (
        <section className="space-y-4" aria-label="Workspace details">
          {workspace.readOnly && <p role="status" className="rounded-lg bg-amber-100 p-3 text-amber-950">
            Read-only support preview for {organization.name}. Your access is audited.
          </p>}
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-semibold">{organization.name}</h2>
            <button disabled={pending} className={buttonClass} onClick={() => void load(organization.id, !workspace.readOnly)}>
              {workspace.readOnly ? 'Exit preview' : 'Open read-only preview'}
            </button>
          </div>
          <p>{workspace.credits} credits · {organization.disabledAt ? 'Disabled' : 'Active'} · {organization.plan?.name || 'Free workspace'}</p>
          <h3 className="font-semibold">Subscriptions</h3>
          <ul className="space-y-1 text-sm">
            {workspace.subscriptions.map((item) => <li key={item.id}>{item.plan.name} · {item.status} · {new Date(item.currentPeriodEnd).toLocaleDateString()} · {item.id}</li>)}
            {!workspace.subscriptions.length && <li>No subscriptions</li>}
          </ul>
          <h3 className="font-semibold">Entitlement usage</h3>
          <ul className="grid gap-1 text-sm">
            {workspace.entitlements.map((item) => <li key={item.key}>{item.key} · {item.used} / {item.limit} · {item.source}</li>)}
          </ul>
          <h3 className="font-semibold">Recent document jobs</h3>
          <ul className="grid gap-1 text-sm">
            {workspace.jobs.map((job) => <li key={job.id}>{job.id} · {job.status}{job.errorCode && ` · ${job.errorCode}`}</li>)}
            {!workspace.jobs.length && <li>No document jobs</li>}
          </ul>
          {!organization.disabledAt && !workspace.readOnly && (
            <form onSubmit={submit} className="grid gap-3 rounded-xl border border-slate-300 p-5 dark:border-slate-700">
              <label className="grid gap-1 text-sm">Support action
                <select value={action} onChange={(event) => setAction(event.target.value)} className={inputClass}>
                  <option value="override">Grant entitlement override</option>
                  <option value="credits">Add credits</option>
                  <option value="trial">Extend a trial</option>
                  <option value="retry">Retry a failed document job</option>
                  <option value="disable">Disable workspace</option>
                </select>
              </label>
              {action === 'override' && <>
                <label className="grid gap-1 text-sm">Entitlement key<input name="key" required className={inputClass} /></label>
                <label className="grid gap-1 text-sm">Value (number, true, false or unlimited)<input name="value" required className={inputClass} /></label>
              </>}
              {action === 'credits' && <label className="grid gap-1 text-sm">Credits<input type="number" min="1" step="1" name="amount" required className={inputClass} /></label>}
              {action === 'trial' && <label className="grid gap-1 text-sm">Trial subscription ID<input name="subscriptionId" required className={inputClass} /></label>}
              {action === 'retry' && <label className="grid gap-1 text-sm">Failed job ID<input name="jobId" required className={inputClass} /></label>}
              {(action === 'override' || action === 'trial') && <label className="grid gap-1 text-sm">Expiration<input type="datetime-local" name="expiresAt" required className={inputClass} /></label>}
              <label className="grid gap-1 text-sm">Reason<input name="reason" required maxLength={500} className={inputClass} /></label>
              {action === 'disable' && <label className="text-sm"><input type="checkbox" required /> Confirm workspace disable</label>}
              <button disabled={pending} className={buttonClass}>Apply support action</button>
            </form>
          )}
        </section>
      )}
      {overview && <section className="grid gap-4 lg:grid-cols-3" aria-label="Platform snapshot">
        <div><h2 className="font-semibold">Queues</h2><ul className="text-sm">
          {overview.queues.map((queue) => <li key={queue.id}>{queue.id} · {queue.depth} queued · {queue.failed} failed</li>)}
        </ul></div>
        <div><h2 className="font-semibold">Failed document jobs</h2><ul className="break-all text-sm">
          {overview.failures.map((job) => <li key={job.id}>{job.id} · {job.errorCode || 'Unknown error'}</li>)}
          {!overview.failures.length && <li>No failed jobs</li>}
        </ul></div>
        <div><h2 className="font-semibold">Active subscription value</h2><ul className="text-sm">
          {overview.revenue.map((line) => <li key={`${line.currency}-${line.interval}`}>
            {new Intl.NumberFormat(undefined, { style: 'currency', currency: line.currency }).format(line.amountMinorUnits / 100)} / {line.interval} · {line.subscriptions} subscriptions
          </li>)}
          {!overview.revenue.length && <li>No active paid subscriptions</li>}
        </ul></div>
      </section>}
    </div>
  );
}
