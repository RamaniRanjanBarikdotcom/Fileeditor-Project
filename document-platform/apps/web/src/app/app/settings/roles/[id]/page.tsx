'use client';

import { APP_MANIFESTS } from '@docconv/app-registry';
import { LockKeyhole } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState, type FormEvent } from 'react';
import { AdminDialog, AdminHeading, AdminMessage, AdminPanel, useAccessResource } from '../../../../../components/AccessAdmin';
import { useAccess, useCan } from '../../../../../lib/access';
import { fetchApi } from '../../../../../lib/api';
import type { PermissionGroup, WorkspaceRole } from '../../../../../lib/tenant-admin';

export default function RoleMatrixPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const creating = id === 'new';
  const router = useRouter();
  const { access } = useAccess();
  const canManage = useCan('tenant.roles.manage');
  const canRead = useCan('tenant.roles.read');
  const tenantId = access?.tenant?.id;
  const roles = useAccessResource<WorkspaceRole[]>(canRead && !creating ? '/tenant/roles' : null, tenantId);
  const permissions = useAccessResource<PermissionGroup[]>(canRead ? '/tenant/permissions' : null, tenantId);
  const role = roles.data?.find((item) => item.id === id);
  const ready = !!permissions.data && (creating ? canManage : !!role);
  const editable = canManage && !role?.isSystem;
  const checked = new Set(role?.isSystem ? role.effectivePermissions : role?.permissionKeys);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const allowedApps = new Set(access?.apps.map(({ key }) => key));
  const groups = APP_MANIFESTS.filter(({ key }) => allowedApps.has(key)).flatMap((app) => {
    const group = permissions.data?.find(({ appKey }) => appKey === app.key);
    const known = new Set(group?.permissions.map(({ key }) => key));
    const locked = app.permissions.filter(({ key, planFeature }) => !known.has(key) && (planFeature || checked.has(key)))
      .map((permission) => ({ ...permission, canGrant: false, locked: true }));
    const entries = [...(group?.permissions ?? []).map((permission) => ({ ...permission, locked: false })), ...locked];
    return entries.length ? [{ name: app.name, entries }] : [];
  });
  const listed = new Set(groups.flatMap(({ entries }) => entries.map(({ key }) => key)));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable) return;
    setBusy(true);
    setError(undefined);
    setSuccess(undefined);
    const fields = new FormData(event.currentTarget);
    const response = await fetchApi<WorkspaceRole>(creating ? '/tenant/roles' : `/tenant/roles/${id}`, {
      method: creating ? 'POST' : 'PATCH',
      body: JSON.stringify({ name: fields.get('name'), description: fields.get('description') || null,
        permissionKeys: fields.getAll('permissionKeys') }),
    });
    setBusy(false);
    if (!response.success || !response.data) {
      const missing = response.error?.missing;
      setError(`${response.error?.message ?? 'Could not save the role.'}${missing?.length ? ` ${missing.join(', ')}` : ''}`);
      return;
    }
    if (creating) router.replace(`/app/settings/roles/${response.data.id}`);
    else { await roles.reload(); setSuccess('Role saved.'); }
  }

  async function remove() {
    setBusy(true);
    setError(undefined);
    const response = await fetchApi(`/tenant/roles/${id}`, { method: 'DELETE' });
    setBusy(false);
    if (response.success) router.replace('/app/settings/roles');
    else setError(response.error?.message ?? 'Could not delete the role.');
  }

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/app/settings/roles" className="mb-3 inline-block text-sm font-semibold text-indigo-700 dark:text-indigo-300">Back to roles</Link>
      <AdminHeading title={creating ? 'Create role' : role?.name ?? 'Role permissions'}>
        {role?.isSystem && <span className="badge badge-neutral">Read-only template</span>}
        {role && editable && <button className="btn btn-secondary btn-sm" onClick={() => { setError(undefined); setConfirm(true); }}>Delete role</button>}
      </AdminHeading>
      <AdminMessage loading={permissions.loading || roles.loading}
        error={!canRead || (creating && !canManage) ? 'You need permission to manage this role.' :
          permissions.error ?? roles.error ?? (roles.data && !role ? 'Role not found.' : undefined)} />
      {!confirm && <AdminMessage error={error} success={success} />}
      {ready && <form key={role?.id ?? 'new'} onSubmit={save}>
        <AdminPanel title="Details">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Name<input name="name" className="input mt-1" defaultValue={role?.name} required maxLength={80} readOnly={!editable} /></label>
            <label className="text-sm">Description<input name="description" className="input mt-1" defaultValue={role?.description ?? ''} maxLength={500} readOnly={!editable} /></label>
          </div>
        </AdminPanel>
        {groups.map((group) => <AdminPanel key={group.name} title={group.name}>
          <div className="grid gap-3 sm:grid-cols-2">
            {group.entries.map(({ key, description, risk, canGrant, planFeature, locked }) => {
              const disabled = !editable || !canGrant;
              return <label key={key} className="flex items-start gap-2 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700"
                title={editable && !canGrant ? "You can't grant this because you don't have it." : undefined}>
                <input name="permissionKeys" value={key} type="checkbox" defaultChecked={checked.has(key)} disabled={disabled} className="mt-1" />
                <span className="min-w-0 text-sm">
                  <span className="block break-words font-medium">{description}</span>
                  <span className="block break-all text-xs text-slate-500 dark:text-slate-400">{key}</span>
                  {risk === 'HIGH' && <span className="badge badge-neutral mt-1">High risk</span>}
                  {planFeature && <span className="mt-1 flex items-center gap-1 text-xs"><LockKeyhole aria-hidden="true" className="h-3 w-3" />
                    {locked ? 'Plan required' : 'Plan feature'}</span>}
                </span>
                {editable && disabled && checked.has(key) && <input name="permissionKeys" type="hidden" value={key} />}
              </label>;
            })}
          </div>
        </AdminPanel>)}
        {editable && [...checked].filter((key) => !listed.has(key)).map((key) =>
          <input key={key} name="permissionKeys" type="hidden" value={key} />)}
        {editable && <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{creating ? 'Create role' : 'Save role'}</button>}
      </form>}
      <AdminDialog title="Delete role" open={confirm} onClose={() => setConfirm(false)}>
        <AdminMessage error={error} />
        <p className="mb-4 text-sm">Deleting this role also removes access that depended on it.</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void remove()}>Delete role</button>
          <button className="btn btn-secondary btn-sm" onClick={() => setConfirm(false)}>Cancel</button>
        </div>
      </AdminDialog>
    </div>
  );
}
