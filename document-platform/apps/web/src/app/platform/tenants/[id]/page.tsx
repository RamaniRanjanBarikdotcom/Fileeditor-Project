'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState, type FormEvent } from 'react';
import { AdminDialog, AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../../components/AccessAdmin';
import { AccessAuditTable } from '../../../../components/AccessAuditTable';
import { useAccess, useCan } from '../../../../lib/access';
import { fetchApi, setAccessToken } from '../../../../lib/api';
import { platformTenantTabs, type CatalogPermission, type PlatformMemberAccess, type PlatformTenantDetail } from '../../../../lib/platform-console';
import { formatDate, personName, queryParameters, type CursorPage, type GrantOverride, type TenantMember } from '../../../../lib/tenant-admin';

export default function PlatformTenantPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { access } = useAccess();
  const updateTenant = useCan('platform.tenants.update');
  const suspendTenant = useCan('platform.tenants.suspend');
  const deleteTenant = useCan('platform.tenants.delete');
  const readApps = useCan('platform.tenant_apps.read');
  const manageApps = useCan('platform.tenant_apps.manage');
  const readMembers = useCan('platform.tenant_members.read');
  const manageMembers = useCan('platform.tenant_members.manage');
  const readAudit = useCan('platform.audit.read');
  const exportAudit = useCan('platform.audit.export');
  const readCatalog = useCan('platform.catalog.read');
  const path = `/platform/tenants/${id}`;
  const tenant = useAccessResource<PlatformTenantDetail>(path);
  const [tab, setTab] = useState<typeof platformTenantTabs[number]>('overview');
  const [action, setAction] = useState<'suspend' | 'reactivate' | 'delete-request'>();
  const [memberId, setMemberId] = useState('');
  const [memberPage, setMemberPage] = useState<string>();
  const [draft, setDraft] = useState<GrantOverride[]>();
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const [busy, setBusy] = useState(false);
  const members = useAccessResource<CursorPage<TenantMember>>(tab === 'members' && readMembers
    ? `${path}/members${queryParameters({ cursor: memberPage })}` : null);
  const member = useAccessResource<PlatformMemberAccess>(tab === 'members' && memberId && readMembers
    ? `${path}/members/${memberId}/effective-permissions` : null);
  const catalog = useAccessResource<CatalogPermission[]>(tab === 'overrides' && manageApps && readCatalog ? '/platform/permissions' : null);
  const ceiling = useAccessResource<{ permissions: string[] }>(tab === 'overrides' && readApps ? `${path}/ceiling` : null);
  const overrides = draft ?? tenant.data?.overrides ?? [];
  const visibleTabs = platformTenantTabs.filter((value) => value === 'overview' ||
    (['apps', 'overrides'].includes(value) && readApps) || (['members', 'roles'].includes(value) && readMembers) ||
    (value === 'audit' && readAudit));

  async function mutate(endpoint: string, method: 'POST' | 'PUT' | 'PATCH', body?: unknown) {
    setBusy(true);
    setMessage({});
    const result = await fetchApi(endpoint, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    setBusy(false);
    if (result.success) {
      setMessage({ success: 'Workspace updated.' });
      setAction(undefined);
      await Promise.all([tenant.reload(), member.reload(), members.reload(), ceiling.reload()]);
      return true;
    }
    setMessage({ error: result.error?.message ?? 'Could not update the workspace.' });
    return false;
  }

  async function enter() {
    const result = await fetchApi<{ accessToken: string }>('/auth/switch-tenant', { method: 'POST',
      body: JSON.stringify({ organizationId: id }) });
    if (result.success && result.data) { setAccessToken(result.data.accessToken); router.push('/app'); }
    else setMessage({ error: result.error?.message ?? 'Could not enter the workspace.' });
  }

  function updateOverride(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const permissionKey = String(values.get('permissionKey') ?? '').trim();
    if (!permissionKey) return;
    setDraft([...overrides.filter((item) => item.permissionKey !== permissionKey), {
      permissionKey, effect: values.get('effect') === 'DENY' ? 'DENY' : 'ALLOW', reason: String(values.get('reason') ?? '').trim(),
    }]);
    event.currentTarget.reset();
  }

  function saveRoles(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const roleIds = new FormData(event.currentTarget).getAll('roles');
    void mutate(`${path}/members/${id}/roles`, 'PUT', { roleIds });
  }

  return (
    <div className="mx-auto max-w-7xl">
      <Link href="/platform/tenants" className="mb-3 inline-block text-sm text-indigo-700 dark:text-indigo-300">Back to tenants</Link>
      <AdminHeading title={tenant.data?.name ?? 'Tenant details'}>{tenant.data && <span className="badge badge-neutral">{tenant.data.status.replaceAll('_', ' ')}</span>}</AdminHeading>
      <AdminMessage error={tenant.error ?? (!action ? message.error : undefined)} loading={tenant.loading} success={message.success} />
      {tenant.data && <>
        <nav aria-label="Tenant sections" className="mb-4 flex max-w-full gap-2 overflow-x-auto pb-2">
          {visibleTabs.map((value) => <button key={value} type="button" aria-current={tab === value ? 'page' : undefined}
            className={`btn btn-sm shrink-0 capitalize ${tab === value ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => { setTab(value); setMessage({}); }}>{value}</button>)}
        </nav>
        {tab === 'overview' && <>
          <AdminPanel title="Overview">
            <dl className="mb-4 grid gap-3 break-all text-sm sm:grid-cols-2">
              <div><dt className="font-semibold">Workspace ID</dt><dd>{tenant.data.id}</dd></div>
              <div><dt className="font-semibold">Owner ID</dt><dd>{tenant.data.ownerUserId}</dd></div>
              <div><dt className="font-semibold">Created</dt><dd>{formatDate(tenant.data.createdAt)}</dd></div>
              <div><dt className="font-semibold">Plan</dt><dd>{tenant.data.plan?.name ?? 'Default plan'}</dd></div>
              {tenant.data.suspendedReason && <div><dt className="font-semibold">Status reason</dt><dd>{tenant.data.suspendedReason}</dd></div>}
            </dl>
            {updateTenant && <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={(event) => {
              event.preventDefault(); void mutate(path, 'PATCH', { name: new FormData(event.currentTarget).get('name') });
            }}>
              <label className="min-w-0 flex-1 text-sm">Workspace name<input name="name" className="input mt-1" required maxLength={120} defaultValue={tenant.data.name} /></label>
              <button className="btn btn-primary btn-sm" disabled={busy}>Rename workspace</button>
            </form>}
            <div className="flex flex-wrap gap-2">
              {access?.isSuperAdmin && tenant.data.status === 'ACTIVE' && <button className="btn btn-secondary btn-sm" onClick={() => void enter()}>Enter workspace</button>}
              {suspendTenant && <button className="btn btn-secondary btn-sm" onClick={() => setAction(tenant.data?.status === 'ACTIVE' ? 'suspend' : 'reactivate')}>
                {tenant.data.status === 'ACTIVE' ? 'Suspend workspace' : 'Reactivate workspace'}
              </button>}
              {deleteTenant && tenant.data.status !== 'PENDING_DELETION' && <button className="btn btn-secondary btn-sm" onClick={() => setAction('delete-request')}>Request deletion</button>}
            </div>
          </AdminPanel>
          <AdminPanel title="Plan and usage">
            <ul className="space-y-2 text-sm">
              {tenant.data.subscriptions.map(({ product, plan, status }) => <li key={product.slug}>{product.slug}: {plan?.name || status} ({status})</li>)}
              {tenant.data.usage.map(({ operation, units }) => <li key={operation}>{operation}: {units.toLocaleString()}</li>)}
              {!tenant.data.usage.length && !tenant.data.subscriptions.length && <li>No subscription or usage records.</li>}
            </ul>
          </AdminPanel>
        </>}
        {tab === 'apps' && <AdminPanel title="Workspace apps">
          {tenant.data.apps?.map((app) => <div key={app.key} className="mb-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{app.name}</h3>
              <span className="badge badge-neutral">{app.enabled ? 'Enabled' : 'Disabled'}{app.source ? ` · ${app.source}` : ''}</span></div>
            {app.expiresAt && <p className="mt-1 text-xs">Expires {formatDate(app.expiresAt)}</p>}
            {manageApps && !app.isCore && app.catalogStatus !== 'RETIRED' && <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              const expiry = String(fields.get('expiresAt') ?? '');
              void mutate(`${path}/apps/${app.key}`, 'PUT', { status: fields.get('status'), reason: fields.get('reason'),
                expiresAt: expiry ? new Date(expiry).toISOString() : fields.get('clearExpiry') ? null : app.expiresAt ?? null });
            }}>
              <label className="text-sm">Status<select name="status" className="input mt-1" defaultValue={app.status ?? (app.enabled ? 'ENABLED' : 'DISABLED')}>
                <option value="ENABLED">Enabled</option><option value="DISABLED">Disabled</option></select></label>
              <label className="text-sm">Expiry (optional)<input name="expiresAt" type="datetime-local" className="input mt-1" /></label>
              {app.expiresAt && <label className="flex items-center gap-2 text-sm"><input name="clearExpiry" type="checkbox" />Clear existing expiry</label>}
              <label className="text-sm">Reason<input name="reason" required maxLength={500} className="input mt-1" /></label>
              <button className="btn btn-primary btn-sm self-end justify-self-start" disabled={busy}>Save {app.name}</button>
            </form>}
          </div>)}
        </AdminPanel>}
        {tab === 'members' && <AdminPanel title="Workspace members">
          <AdminMessage error={members.error ?? member.error} loading={members.loading || member.loading} />
          <AdminTable label="Workspace members" columns={['Member', 'Roles', 'Status', 'Permissions']}>
            {members.data?.items.map((item) => <tr key={item.id}>
              <td>{personName(item.user)}</td><td>{item.roles.map(({ name }) => name).join(', ') || 'No roles'}</td>
              <td>{item.status}</td><td><button className="btn btn-secondary btn-sm" onClick={() => setMemberId(item.id)}>Inspect access</button></td>
            </tr>)}
            {members.data && !members.data.items.length && <tr><td colSpan={4}>No workspace members.</td></tr>}
          </AdminTable>
          <div className="mt-3 flex gap-2">
            {memberPage && <button className="btn btn-secondary btn-sm" onClick={() => setMemberPage(undefined)}>First page</button>}
            {members.data?.nextCursor && <button className="btn btn-secondary btn-sm" onClick={() => setMemberPage(members.data?.nextCursor ?? undefined)}>Next page</button>}
          </div>
          {member.data && <div className="mt-4">
            <h3 className="mb-2 font-semibold">Effective member access</h3>
            <details><summary className="cursor-pointer text-sm underline">{member.data.permissions.length} allowed permissions</summary>
              <ul className="mt-2 space-y-1 break-all text-sm">
                {member.data.explanation?.filter(({ allowed }) => allowed).map(({ key, roleKeys, override }) => <li key={key}>{key}
                  {override ? ` · ${override} override` : roleKeys.length ? ` · ${roleKeys.join(', ')}` : ''}</li>)}
              </ul>
            </details>
            {manageMembers && tenant.data.roles && <form className="mt-3 space-y-2" key={memberId} onSubmit={(event) => saveRoles(event, memberId)}>
              <fieldset className="grid gap-2 sm:grid-cols-2"><legend className="mb-2 font-semibold">Assign roles</legend>
                {tenant.data.roles.map((role) => <label key={role.id} className="flex gap-2 text-sm">
                  <input name="roles" type="checkbox" value={role.id}
                    defaultChecked={members.data?.items.find((item) => item.id === memberId)?.roles.some(({ id }) => id === role.id)} />{role.name}
                </label>)}
              </fieldset>
              <button className="btn btn-primary btn-sm" disabled={busy}>Save member roles</button>
            </form>}
          </div>}
        </AdminPanel>}
        {tab === 'roles' && <AdminPanel title="Workspace roles">
          <AdminTable label="Workspace roles" columns={['Role', 'Description', 'Type', 'Permissions']}>
            {tenant.data.roles?.map((role) => <tr key={role.id}><td>{role.name}</td><td>{role.description || '—'}</td>
              <td>{role.isSystem ? 'System template' : 'Custom'}</td><td>{role.permissions.length}</td></tr>)}
          </AdminTable>
        </AdminPanel>}
        {tab === 'overrides' && <>
          <AdminPanel title="Workspace permission overrides">
            <AdminTable label="Workspace overrides" columns={['Permission', 'Effect', 'Reason', 'Actions']}>
              {overrides.map((entry) => <tr key={entry.permissionKey}><td>{entry.permissionKey}</td><td>{entry.effect}</td><td>{entry.reason}</td>
                <td>{manageApps && <button className="btn btn-secondary btn-sm" onClick={() => setDraft(overrides.filter((item) => item !== entry))}>Remove</button>}</td></tr>)}
              {!overrides.length && <tr><td colSpan={4}>No workspace overrides.</td></tr>}
            </AdminTable>
            {manageApps && <form className="my-4 grid gap-2 sm:grid-cols-2" onSubmit={updateOverride}>
              <label className="text-sm">Permission<input name="permissionKey" list="tenant-permissions" className="input mt-1" required maxLength={120} /></label>
              <datalist id="tenant-permissions">{catalog.data?.filter((item) => item.scope === 'TENANT' && !item.deprecatedAt)
                .map(({ key }) => <option key={key} value={key} />)}</datalist>
              <label className="text-sm">Effect<select name="effect" className="input mt-1"><option value="ALLOW">Allow</option><option value="DENY">Deny</option></select></label>
              <label className="text-sm">Reason<input name="reason" className="input mt-1" required maxLength={500} /></label>
              <button className="btn btn-secondary btn-sm self-end justify-self-start">Add or replace override</button>
            </form>}
            {manageApps && draft && <button className="btn btn-primary btn-sm" disabled={busy}
              onClick={() => void mutate(`${path}/permission-overrides`, 'PUT', { items: draft.map(({ permissionKey, effect, reason }) => ({ permissionKey, effect, reason })) })
                .then((saved) => { if (saved) setDraft(undefined); })}>Save overrides</button>}
          </AdminPanel>
          <AdminPanel title="Computed ceiling"><AdminMessage error={ceiling.error} loading={ceiling.loading} />
            <ul className="grid gap-1 break-all text-xs sm:grid-cols-2">{ceiling.data?.permissions.map((permission) => <li key={permission}>{permission}</li>)}</ul>
          </AdminPanel>
        </>}
        {tab === 'audit' && <AccessAuditTable endpoint="/platform/audit-logs" scope={id} organizationId={id} canExport={exportAudit} />}
      </>}
      <AdminDialog title={action === 'delete-request' ? 'Request workspace deletion' : action === 'suspend' ? 'Suspend workspace' : 'Reactivate workspace'}
        open={!!action} onClose={() => setAction(undefined)}>
        <AdminMessage error={message.error} />
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (action) void mutate(`${path}/${action}`, 'POST', { reason: new FormData(event.currentTarget).get('reason') || undefined });
        }}>
          {action === 'delete-request' && <p className="text-sm">A deletion request blocks workspace access and preserves its data.</p>}
          {action !== 'reactivate' && <label className="block text-sm">Reason<input name="reason" className="input mt-1" required={action === 'suspend'} maxLength={500} /></label>}
          <div className="flex gap-2"><button className="btn btn-primary btn-sm" disabled={busy}>Confirm</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAction(undefined)}>Cancel</button></div>
        </form>
      </AdminDialog>
    </div>
  );
}
