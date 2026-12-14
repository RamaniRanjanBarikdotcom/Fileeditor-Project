'use client';

import { APP_MANIFESTS } from '@docconv/app-registry';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState, type FormEvent } from 'react';
import { AdminDialog, AdminHeading, AdminMessage, AdminPanel, useAccessResource } from '../../../../components/AccessAdmin';
import { useAccess, useCan } from '../../../../lib/access';
import { fetchApi } from '../../../../lib/api';
import type { PlatformRole } from '../../../../lib/platform-console';

export default function PlatformStaffRole({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { access } = useAccess();
  const canManage = useCan('platform.staff.manage');
  const creating = id === 'new';
  const path = creating ? '/platform/roles' : `/platform/roles/${id}`;
  const role = useAccessResource<PlatformRole>(creating ? null : path);
  const editable = canManage && !role.data?.isSystem;
  const [confirmation, setConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ error?: string; success?: string }>({});
  const catalog = APP_MANIFESTS.flatMap((app) => app.permissions)
    .filter(({ scope, deprecated, grantable }) => scope === 'PLATFORM' && !deprecated && grantable !== false);
  const selected = new Set(role.data?.permissions.map(({ permissionKey }) => permissionKey));

  async function save(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setStatus({});
    setBusy(true);
    const form = event ? new FormData(event.currentTarget) : null;
    const result = await fetchApi<PlatformRole>(path, { method: form ? creating ? 'POST' : 'PATCH' : 'DELETE',
      body: form ? JSON.stringify({ name: form.get('name'), description: form.get('description') || null,
        permissionKeys: form.getAll('permissionKeys') }) : undefined });
    setBusy(false);
    if (!result.success) setStatus({ error: result.error?.message ?? 'Could not save the platform role.' });
    else if (!form) router.replace('/platform/staff');
    else if (creating && result.data) router.replace(`/platform/staff/${result.data.id}`);
    else { setStatus({ success: 'Role saved.' }); await role.reload(); }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/platform/staff" className="mb-3 inline-block text-sm text-indigo-700 dark:text-indigo-300">Back to staff</Link>
      <AdminHeading title={creating ? 'Create platform role' : role.data?.name ?? 'Platform role'}>
        {!creating && editable && <button className="btn btn-secondary btn-sm" onClick={() => setConfirmation(true)}>Delete role</button>}
      </AdminHeading>
      <AdminMessage loading={role.loading} error={role.error ?? (creating && !canManage ? 'You need permission to create roles.' : undefined)} />
      {!confirmation && <AdminMessage {...status} />}
      {(creating ? canManage : role.data) && <form onSubmit={(event) => void save(event)}>
        <AdminPanel title="Role details">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Name<input name="name" required maxLength={80} className="input mt-1" readOnly={!editable} defaultValue={role.data?.name} /></label>
            <label className="text-sm">Description<input name="description" maxLength={500} className="input mt-1" readOnly={!editable} defaultValue={role.data?.description ?? ''} /></label>
          </div>
        </AdminPanel>
        <AdminPanel title="Grantable platform permissions">
          <fieldset className="grid gap-3 sm:grid-cols-2">
            {catalog.map(({ key, description, risk }) => {
              const allowed = editable && access?.platformPermissions.includes(key);
              return <label key={key} className="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700" title={allowed ? undefined : "You can't grant this permission."}>
                <input type="checkbox" name="permissionKeys" value={key} defaultChecked={selected.has(key)} disabled={!allowed} />
                <span className="min-w-0">{description}<span className="block break-all text-xs text-slate-500">{key}</span>
                  {risk === 'HIGH' && <span className="badge badge-neutral mt-1">High risk</span>}</span>
                {!allowed && selected.has(key) && <input type="hidden" name="permissionKeys" value={key} />}
              </label>;
            })}
          </fieldset>
        </AdminPanel>
        {editable && <button className="btn btn-primary btn-sm" disabled={busy}>Save platform role</button>}
      </form>}
      <AdminDialog title="Delete platform role" open={confirmation} onClose={() => setConfirmation(false)}>
        <AdminMessage error={status.error} />
        <p className="mb-3 text-sm">This removes role assignments and dependent grants.</p>
        <div className="flex gap-2"><button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void save()}>Delete role</button>
          <button className="btn btn-secondary btn-sm" onClick={() => setConfirmation(false)}>Cancel</button></div>
      </AdminDialog>
    </div>
  );
}
