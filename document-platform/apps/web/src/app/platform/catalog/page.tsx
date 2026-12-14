'use client';

import { useState } from 'react';
import { AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../components/AccessAdmin';
import type { CatalogPermission } from '../../../lib/platform-console';

interface CatalogApp { key: string; name: string; description: string; status: string; isCore: boolean; defaultEnabled: boolean }

export default function PlatformCatalogPage() {
  const apps = useAccessResource<CatalogApp[]>('/platform/apps');
  const permissions = useAccessResource<CatalogPermission[]>('/platform/permissions');
  const [search, setSearch] = useState('');
  const [retired, setRetired] = useState(false);
  const visible = permissions.data?.filter(({ key, description, deprecatedAt }) =>
    (retired || !deprecatedAt) && `${key} ${description}`.toLowerCase().includes(search.toLowerCase())) ?? [];
  return (
    <div className="mx-auto max-w-7xl">
      <AdminHeading title="App catalog" />
      <AdminPanel title="Registered apps">
        <AdminMessage error={apps.error} loading={apps.loading} />
        <AdminTable label="Registered apps" columns={['App', 'Description', 'Status', 'Default']}>
          {apps.data?.map((app) => <tr key={app.key}><td>{app.name}</td><td className="max-w-[32rem]">{app.description}</td>
            <td>{app.status}</td><td>{app.isCore ? 'Core' : app.defaultEnabled ? 'Enabled' : 'Optional'}</td></tr>)}
        </AdminTable>
      </AdminPanel>
      <AdminPanel title="Permissions">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 text-sm">Search permissions<input type="search" className="input mt-1" value={search}
            onChange={(event) => setSearch(event.target.value)} /></label>
          <label className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" checked={retired} onChange={(event) => setRetired(event.target.checked)} />Show deprecated</label>
        </div>
        <AdminMessage error={permissions.error} loading={permissions.loading} />
        <AdminTable label="Permission catalog" columns={['Permission', 'Scope', 'Risk', 'Grantable', 'Roles']}>
          {visible.map((permission) => <tr key={permission.key}>
            <td><strong>{permission.key}</strong><div className="max-w-[28rem] text-xs text-slate-600 dark:text-slate-300">{permission.description}</div>
              {permission.deprecatedAt && <span className="badge badge-neutral">Deprecated</span>}</td>
            <td>{permission.scope}</td><td>{permission.risk}</td><td>{permission.grantable ? 'Yes' : 'No'}</td>
            <td><details><summary className="cursor-pointer">{permission.roles.length} roles</summary>
              <ul>{permission.roles.map(({ id, name }) => <li key={id}>{name}</li>)}</ul></details></td>
          </tr>)}
          {!permissions.loading && !visible.length && <tr><td colSpan={5}>No matching permissions.</td></tr>}
        </AdminTable>
      </AdminPanel>
    </div>
  );
}
