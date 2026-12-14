'use client';

import { APP_MANIFESTS } from '@docconv/app-registry';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AdminDialog, AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../components/AccessAdmin';
import { useCan } from '../../../lib/access';
import { fetchApi } from '../../../lib/api';
import type { PlatformTenant } from '../../../lib/platform-console';
import { formatDate, queryParameters, type CursorPage } from '../../../lib/tenant-admin';

export default function PlatformTenantsPage() {
  const router = useRouter();
  const canCreate = useCan('platform.tenants.create');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [cursor, setCursor] = useState<string>();
  const [open, setOpen] = useState(false);
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const tenants = useAccessResource<CursorPage<PlatformTenant>>(`/platform/tenants${queryParameters({ ...filters, cursor })}`);
  const apps = APP_MANIFESTS.filter(({ isCore, status }) => !isCore && status !== 'RETIRED');

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const fields = new FormData(event.currentTarget);
    const result = await fetchApi<PlatformTenant>('/platform/tenants', { method: 'POST',
      body: JSON.stringify({ name: fields.get('name'), ownerUserId: fields.get('ownerUserId'), ...(manual && { apps: fields.getAll('apps') }) }),
    });
    setBusy(false);
    if (result.success && result.data) router.push(`/platform/tenants/${result.data.id}`);
    else setError(result.error?.message ?? 'Could not create the workspace.');
  }

  return (
    <div className="mx-auto max-w-7xl">
      <AdminHeading title="Tenants">{canCreate && <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>Create tenant</button>}</AdminHeading>
      <AdminPanel title="Filters">
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => {
          event.preventDefault();
          setFilters(Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value)])));
          setCursor(undefined);
        }}>
          <label className="text-sm">Search<input className="input mt-1" name="search" type="search" placeholder="Workspace or owner email" /></label>
          <label className="text-sm">Status<select className="input mt-1" name="status">
            <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option>
            <option value="PENDING_DELETION">Pending deletion</option>
          </select></label>
          <label className="text-sm">App<select name="app" className="input mt-1">
            <option value="">All apps</option>{apps.map(({ key, name }) => <option key={key} value={key}>{name}</option>)}
          </select></label>
          <label className="text-sm">Plan<input name="plan" className="input mt-1" placeholder="Plan key or ID" /></label>
          <label className="text-sm">Created from<input name="createdAfter" type="date" className="input mt-1" /></label>
          <label className="text-sm">Created before<input name="createdBefore" type="date" className="input mt-1" /></label>
          <button className="btn btn-secondary btn-sm justify-self-start">Apply filters</button>
        </form>
      </AdminPanel>
      <AdminPanel title="Workspaces">
        <AdminMessage error={tenants.error} loading={tenants.loading} />
        <AdminTable label="Workspaces" columns={['Workspace', 'Owner', 'Status', 'Members', 'Created']}>
          {tenants.data?.items.map((tenant) => <tr key={tenant.id}>
            <td><Link href={`/platform/tenants/${tenant.id}`} className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300">{tenant.name}</Link></td>
            <td>{tenant.owner?.email ?? tenant.ownerUserId}</td><td>{tenant.status.replaceAll('_', ' ')}</td>
            <td>{tenant._count?.members ?? '—'}</td><td>{formatDate(tenant.createdAt)}</td>
          </tr>)}
          {!tenants.loading && !tenants.data?.items.length && <tr><td colSpan={5}>No matching workspaces.</td></tr>}
        </AdminTable>
        <div className="mt-3 flex gap-2">
          {cursor && <button className="btn btn-secondary btn-sm" onClick={() => setCursor(undefined)}>First page</button>}
          {tenants.data?.nextCursor && <button className="btn btn-secondary btn-sm"
            onClick={() => setCursor(tenants.data?.nextCursor ?? undefined)}>Next page</button>}
        </div>
      </AdminPanel>
      <AdminDialog title="Create tenant" open={open} onClose={() => setOpen(false)}>
        <AdminMessage error={error} />
        <form onSubmit={(event) => void create(event)} className="space-y-4">
          <label className="block text-sm">Workspace name<input name="name" className="input mt-1" maxLength={120} required /></label>
          <label className="block text-sm">Active owner user ID<input name="ownerUserId" className="input mt-1" required /></label>
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={manual} onChange={(event) => setManual(event.target.checked)} />Choose apps manually</label>
          {manual && <fieldset className="space-y-2"><legend className="mb-2 text-sm font-semibold">Optional workspace apps</legend>
            {apps.map(({ key, name }) => <label className="flex gap-2 text-sm" key={key}><input name="apps" value={key} type="checkbox" />{name}</label>)}
          </fieldset>}
          <div className="flex gap-2"><button className="btn btn-primary btn-sm" disabled={busy}>Create workspace</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>Cancel</button></div>
        </form>
      </AdminDialog>
    </div>
  );
}
