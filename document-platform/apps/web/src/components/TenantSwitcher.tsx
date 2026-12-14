'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAccess } from '../lib/access';
import { fetchApi, setAccessToken } from '../lib/api';

type TenantChoice = NonNullable<ReturnType<typeof useAccess>['access']>['tenant'];

export function TenantSwitcher() {
  const { access } = useAccess();
  const router = useRouter();
  const userId = access?.user.id;
  const tenantId = access?.tenant?.id;
  const [tenants, setTenants] = useState<NonNullable<TenantChoice>[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (userId) void fetchApi<NonNullable<TenantChoice>[]>('/me/tenants').then((result) => {
      if (active) setTenants(result.data ?? []);
    });
    return () => { active = false; };
  }, [userId, tenantId]);

  if (!userId || access?.impersonation || tenants.length < 2) return null;

  async function select(organizationId: string) {
    if (!organizationId || organizationId === tenantId) return;
    setBusy(true);
    setError('');
    const response = await fetchApi<{ accessToken: string }>('/auth/switch-tenant', {
      method: 'POST', body: JSON.stringify({ organizationId }),
    });
    if (response.success && response.data) {
      setAccessToken(response.data.accessToken);
      router.replace('/app');
    } else {
      setError(response.error?.message ?? 'Could not switch workspaces.');
    }
    setBusy(false);
  }

  return (
    <div className="min-w-0">
      <label className="sr-only" htmlFor="active-workspace">Switch workspace</label>
      <select id="active-workspace" value={tenantId ?? ''} disabled={busy}
        className="block w-full min-w-0 truncate rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        onChange={(event) => void select(event.target.value)}>
        {!tenants.some(({ id }) => id === tenantId) && <option value={tenantId ?? ''}>{access?.tenant?.name ?? 'Choose workspace'}</option>}
        {tenants.map(({ id, name, status }) => (
          <option key={id} value={id} disabled={status !== 'ACTIVE'}>{name}{status !== 'ACTIVE' ? ' (suspended)' : ''}</option>
        ))}
      </select>
      {error && <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">{error}</p>}
    </div>
  );
}
